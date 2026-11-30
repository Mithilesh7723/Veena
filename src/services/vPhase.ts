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
    deadbandMs: 2.0,
    maxRateSlew: 0.0006,       // Max ±0.06% speed adjustment
    coarseThresholdMs: 450.0,  // Only hard-seek on true scrubs or track jumps
    seekCooldownMs: 3000.0,    // Hard-seek rate limiter to guarantee zero word repetition
    kp: 0.000008,              // Proportional gain: 100ms error -> 0.0008 slew (clamped to maxRateSlew)
  };

  private currentRate = 1.0;
  private lastHardSeekTime = 0;
  private consecutiveDeadbandHits = 0;

  constructor(customConfig?: Partial<VPhaseConfig>) {
    if (customConfig) {
      this.config = { ...this.config, ...customConfig };
    }
  }

  /**
   * Resets the phase controller state.
   */
  public reset(): void {
    this.currentRate = 1.0;
    this.lastHardSeekTime = 0;
    this.consecutiveDeadbandHits = 0;
  }

  /**
   * Computes the required synchronization action for the current audio frame.
   *
   * @param localSeconds - Current playhead position of client audio element
   * @param targetSeconds - Ground-truth host target position from V-Clock
   * @param nowMonotonic - Current high-resolution monotonic time (ms)
   */
  public computeAdjustment(
    localSeconds: number,
    targetSeconds: number,
    nowMonotonic: number
  ): VPhaseAdjustment {
    const errorSeconds = targetSeconds - localSeconds;
    const errorMs = errorSeconds * 1000;
    const absErrorMs = Math.abs(errorMs);

    // ------------------------------------------------------------------------
    // Rule 1: Catastrophic Jump Barrier (Anti-Hunting & Zero-Repeat Guard)
    // ------------------------------------------------------------------------
    // Hard seeks only occur on massive discrepancies (e.g. track scrub),
    // and are strictly throttled by seekCooldownMs to prevent word repetition loops.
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
      // If within cooldown, do NOT seek again! Slew at max rate to prevent broken-record loop
    }

    // ------------------------------------------------------------------------
    // Rule 2: Hysteresis Deadband Filter (Phase Lock)
    // ------------------------------------------------------------------------
    // Within ±2.0ms, human hearing perceives the sound as unified acoustic source.
    // Zero adjustment is made to eliminate hunting noise and micro-jitter.
    if (absErrorMs <= this.config.deadbandMs) {
      this.consecutiveDeadbandHits++;
      // Gently return rate to exact 1.0 once locked
      if (this.currentRate !== 1.0) {
        this.currentRate = this.currentRate * 0.8 + 1.0 * 0.2; // Exponential decay to 1.0
        if (Math.abs(this.currentRate - 1.0) < 0.00002) {
          this.currentRate = 1.0;
        }
      }
      return {
        action: 'none',
        playbackRate: this.currentRate,
        errorMs,
      };
    }

    // ------------------------------------------------------------------------
    // Rule 3: Adaptive Micro-Rate Slew (V-Phase Modulation)
    // ------------------------------------------------------------------------
    // Smoothly nudges playback speed by fractions of a percent (e.g. 1.0004x).
    // The pitch shift is completely imperceptible to human ear (< 2 cents).
    this.consecutiveDeadbandHits = 0;

    const rawDelta = errorMs * this.config.kp;
    const clampedDelta = Math.max(-this.config.maxRateSlew, Math.min(this.config.maxRateSlew, rawDelta));
    const targetRate = 1.0 + clampedDelta;

    // Smooth low-pass rate slew: avoid instantaneous step changes on the audio clock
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
