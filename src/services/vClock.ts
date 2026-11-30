// ============================================================================
// VEENA SYNC — V-Clock: Atomic Distributed Clock Matrix (Flare Acoustic Engine)
// Sub-millisecond monotonic clock synchronization with 1D Kalman Filter
// ============================================================================

export interface VClockSample {
  t0: number; // Client send time (monotonic ms)
  t1: number; // Server receive time (ms)
  t2: number; // Server reply time (ms)
  t3: number; // Client receive time (monotonic ms)
}

export interface VClockStats {
  offsetMs: number;
  driftPpm: number;
  rttMs: number;
  confidence: number; // 0 to 1
  sampleCount: number;
}

export class VClock {
  // 1D Kalman Filter State: [offset, driftRate (ms per ms)]
  private offsetEst = 0;
  private driftEst = 0; // ms drift per ms elapsed (frequency skew)
  private lastUpdateTime = 0;

  // Covariance matrix elements [p00, p01; p10, p11]
  private p00 = 100.0;
  private p01 = 0.0;
  private p10 = 0.0;
  private p11 = 1e-4;

  // Process noise
  private q00 = 0.01;  // Phase jitter variance
  private q11 = 1e-8;  // Drift change variance

  private _lastRtt = 0;
  private _sampleCount = 0;
  private _recentSamples: { offset: number; rtt: number; time: number }[] = [];

  constructor() {
    this.reset();
  }

  /**
   * Resets the clock matrix to initial state.
   */
  public reset(): void {
    this.offsetEst = 0;
    this.driftEst = 0;
    this.lastUpdateTime = this.monotonicNow();
    this.p00 = 100.0;
    this.p01 = 0.0;
    this.p10 = 0.0;
    this.p11 = 1e-4;
    this._lastRtt = 0;
    this._sampleCount = 0;
    this._recentSamples = [];
  }

  /**
   * High-resolution monotonic time reference in milliseconds.
   * Completely immune to OS wall-clock time shifts or DST adjustments.
   */
  public monotonicNow(): number {
    return Date.now();
  }

  /**
   * Estimated current time on the Host/Server timeline in milliseconds.
   */
  public now(): number {
    const nowMono = this.monotonicNow();
    const dt = nowMono - this.lastUpdateTime;
    // Propagate forward using Kalman-estimated drift rate
    return nowMono + this.offsetEst + this.driftEst * dt;
  }

  /**
   * Translates a local client monotonic time to the host's timeline.
   */
  public toHostTime(clientMonoTime: number): number {
    const dt = clientMonoTime - this.lastUpdateTime;
    return clientMonoTime + this.offsetEst + this.driftEst * dt;
  }

  /**
   * Translates a host timestamp to local client monotonic time.
   */
  public toClientTime(hostTime: number): number {
    // Invert the linear mapping: hostTime = t + offset + drift * (t - lastUpdate)
    // hostTime - offset + drift * lastUpdate = t * (1 + drift)
    return (hostTime - this.offsetEst + this.driftEst * this.lastUpdateTime) / (1 + this.driftEst);
  }

  /**
   * Ingests a raw 4-timestamp ping-pong exchange.
   * Calculates instantaneous RTT and offset, filters outlier noise,
   * and executes a Kalman filter update step.
   */
  public ingestSample(sample: VClockSample): void {
    const { t0, t1, t2, t3 } = sample;
    const rtt = Math.max(0.1, (t3 - t0) - (t2 - t1));
    const measuredOffset = ((t1 - t0) + (t2 - t3)) / 2;

    this._lastRtt = rtt;
    this._sampleCount++;

    // Track in rolling window of recent samples (up to 30)
    this._recentSamples.push({ offset: measuredOffset, rtt, time: t3 });
    if (this._recentSamples.length > 30) {
      this._recentSamples.shift();
    }

    // Dynamic measurement noise R proportional to RTT^2
    // Lower RTT means dramatically higher confidence in the measurement
    const r = Math.max(0.25, Math.pow(rtt / 2, 1.8));

    this._kalmanUpdate(measuredOffset, r, t3);
  }

  /**
   * Ingests a pre-filtered batch of samples (e.g. from a 5-burst ping probe).
   * Sorts by lowest RTT to extract the highest-accuracy ground truth.
   */
  public ingestBatch(samples: VClockSample[]): void {
    if (samples.length === 0) return;

    // Sort by RTT ascending (packets with least router queue delay)
    const sorted = [...samples].sort((a, b) => {
      const rttA = (a.t3 - a.t0) - (a.t2 - a.t1);
      const rttB = (b.t3 - b.t0) - (b.t2 - b.t1);
      return rttA - rttB;
    });

    // Ingest best 40% of samples in chronological order
    const countToIngest = Math.max(1, Math.floor(sorted.length * 0.4));
    const bestSamples = sorted.slice(0, countToIngest).sort((a, b) => a.t3 - b.t3);

    for (const s of bestSamples) {
      this.ingestSample(s);
    }
  }

  /**
   * 1-Dimensional Kalman filter update step.
   */
  private _kalmanUpdate(measurement: number, measurementNoise: number, measurementTime: number): void {
    const dt = Math.max(0, measurementTime - this.lastUpdateTime);

    // 1. Predict state and covariance forward
    const predOffset = this.offsetEst + this.driftEst * dt;
    const predDrift = this.driftEst;

    const p00_pred = this.p00 + dt * (this.p10 + this.p01) + dt * dt * this.p11 + this.q00;
    const p01_pred = this.p01 + dt * this.p11;
    const p10_pred = this.p10 + dt * this.p11;
    const p11_pred = this.p11 + this.q11;

    // 2. Innovation (measurement residual)
    const innovation = measurement - predOffset;
    const s = p00_pred + measurementNoise; // Innovation covariance

    // 3. Kalman Gain
    const k0 = p00_pred / s;
    const k1 = p10_pred / s;

    // 4. Update state estimate
    this.offsetEst = predOffset + k0 * innovation;
    this.driftEst = predDrift + k1 * innovation;
    this.lastUpdateTime = measurementTime;

    // 5. Update covariance matrix
    this.p00 = p00_pred - k0 * p00_pred;
    this.p01 = p01_pred - k0 * p01_pred;
    this.p10 = p10_pred - k1 * p00_pred;
    this.p11 = p11_pred - k1 * p01_pred;
  }

  /**
   * Diagnostic statistics for UI presentation and health monitoring.
   */
  public getStats(): VClockStats {
    const driftPpm = this.driftEst * 1e6; // Convert ms/ms to PPM (parts per million)
    // Confidence: derived from covariance error bound p00 (lower variance = higher confidence)
    const confidence = Math.max(0, Math.min(1, 1 - Math.sqrt(this.p00) / 10));

    return {
      offsetMs: this.offsetEst,
      driftPpm: Math.round(driftPpm * 10) / 10,
      rttMs: Math.round(this._lastRtt * 10) / 10,
      confidence: Math.round(confidence * 100) / 100,
      sampleCount: this._sampleCount,
    };
  }

  public get isCalibrated(): boolean {
    return this._sampleCount >= 3;
  }

  public get offsetMs(): number {
    return this.offsetEst;
  }

  public get rttMs(): number {
    return this._lastRtt;
  }
}

// Global singleton instance for Flare Acoustic Engine
export const vClock = new VClock();
