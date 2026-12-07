// ============================================================================
// VEENA SYNC — V-Phase: Anti-Hunting Adaptive Drift Resampler (Flare Engine)
// Eliminates cyclic oscillation and word repetition via deadband slew rate modulation
// ============================================================================

export interface VPhaseConfig {
  deadbandMs: number;       // Range in which error is treated as 0 (default: 2.0ms)
  maxRateSlew: number;      // Maximum playback rate deviation (default: 0.0005 = ±0.05%)
  coarseThresholdMs: number;// Threshold requiring a hard seek (default: 450ms)
  seekCooldownMs: number;   // Minimum ms between any hard seeks (default: 3000ms)
  kp: number;               // Proportional gain for phase correction
}

export interface VPhaseAdjustment {
  action: 'none' | 'slew' | 'hard_seek';
  playbackRate: number;      // Target playback rate (e.g. 1.0003 or 0.9997)
  seekTargetSeconds?: number;// Position to seek to if action is 'hard_seek'
  errorMs: number;
}

export class VPhase {
  private config: VPhaseConfig = {
    deadbandMs: 12.0,          // Sub-12ms lock while absorbing Chromium currentTime quantization
    maxRateSlew: 0.012,        // Max ±1.2% subtle adaptive speed slew without audible pitch warp
    coarseThresholdMs: 280.0,  // Snap via seek when drift > 280ms
    seekCooldownMs: 2500.0,    // Hard-seek rate limiter to guarantee zero word repetition
    kp: 0.00038,               // Proportional gain for crisp phase convergence
  };

  private currentRate = 1.0;
  private lastHardSeekTime = 0;
  private consecutiveDeadbandHits = 0;
  private forceSnapPending = false;

  constructor(customConfig?: Partial<VPhaseConfig>) {
    if (customConfig) {
      this.config = { ...this.config, ...customConfig };
    }
  }

  public reset(): void {
    this.currentRate = 1.0;
    this.lastHardSeekTime = 0;
    this.consecutiveDeadbandHits = 0;
    this.forceSnapPending = false;
  }

  public requestImmediateSnap(): void {
    this.forceSnapPending = true;
    this.lastHardSeekTime = 0;
  }

  /**
   * Computes the required synchronization action for the current audio frame.
   */
  public computeAdjustment(
    localSeconds: number,
    targetSeconds: number,
    nowMonotonic: number
  ): VPhaseAdjustment {
    const errorMs = (targetSeconds - localSeconds) * 1000;
    const absErrorMs = Math.abs(errorMs);

    // Immediate snap when user explicitly adjusts V-Lock latency without DelayNode
    if (this.forceSnapPending) {
      this.forceSnapPending = false;
      if (absErrorMs > 12) {
        this.lastHardSeekTime = nowMonotonic;
        this.currentRate = 1.0;
        this.consecutiveDeadbandHits = 0;
        return {
          action: 'hard_seek',
          playbackRate: 1.0,
          seekTargetSeconds: Math.max(0, targetSeconds),
          errorMs,
        };
      }
    }

    // Rule 1: Catastrophic Jump Barrier (> 360ms)
    if (absErrorMs > this.config.coarseThresholdMs) {
      const timeSinceLastSeek = nowMonotonic - this.lastHardSeekTime;
      if (timeSinceLastSeek > this.config.seekCooldownMs) {
        this.lastHardSeekTime = nowMonotonic;
        this.currentRate = 1.0;
        this.consecutiveDeadbandHits = 0;
        return {
          action: 'hard_seek',
          playbackRate: 1.0,
          seekTargetSeconds: targetSeconds,
          errorMs,
        };
      }
    }

    // Rule 2: Deadband Phase Lock (±22ms)
    if (absErrorMs <= this.config.deadbandMs) {
      this.consecutiveDeadbandHits++;
      if (this.currentRate !== 1.0) {
        this.currentRate = this.currentRate * 0.8 + 1.0 * 0.2;
        if (Math.abs(this.currentRate - 1.0) < 0.00005) {
          this.currentRate = 1.0;
        }
      }
      return {
        action: this.currentRate === 1.0 ? 'none' : 'slew',
        playbackRate: this.currentRate,
        errorMs,
      };
    }

    // Rule 3: Smooth Adaptive Micro-Rate Slew
    this.consecutiveDeadbandHits = 0;
    const rawDelta = errorMs * this.config.kp;
    const clampedDelta = Math.max(-this.config.maxRateSlew, Math.min(this.config.maxRateSlew, rawDelta));
    const targetRate = 1.0 + clampedDelta;
    this.currentRate = this.currentRate * 0.7 + targetRate * 0.3;

    return {
      action: 'slew',
      playbackRate: Math.round(this.currentRate * 100000) / 100000,
      errorMs,
    };
  }

  public get activeRate(): number {
    return this.currentRate;
  }
}

// Global singleton instance for Flare Acoustic Engine
export const vPhase = new VPhase();
