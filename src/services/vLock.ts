// ============================================================================
// VEENA SYNC — V-Lock: Hardware Latency & Route Calibrator (Flare Engine)
// Dynamic audio route compensation (Bluetooth A2DP vs Speaker) + Manual fine-tuning
// ============================================================================

export type AudioRouteType = 'speaker' | 'wired' | 'bluetooth_a2dp' | 'bluetooth_le' | 'usb_dac' | 'unknown';

export interface VLockRouteProfile {
  type: AudioRouteType;
  label: string;
  defaultLatencyMs: number;
}

export const ROUTE_PROFILES: Record<AudioRouteType, VLockRouteProfile> = {
  speaker: {
    type: 'speaker',
    label: 'Built-in Speaker',
    defaultLatencyMs: 0,
  },
  wired: {
    type: 'wired',
    label: 'Wired Headphones / Aux',
    defaultLatencyMs: 5,
  },
  bluetooth_a2dp: {
    type: 'bluetooth_a2dp',
    label: 'Bluetooth Speaker / TWS (A2DP)',
    defaultLatencyMs: 135,
  },
  bluetooth_le: {
    type: 'bluetooth_le',
    label: 'Low-Latency Bluetooth / aptX',
    defaultLatencyMs: 60,
  },
  usb_dac: {
    type: 'usb_dac',
    label: 'USB-C Audiophile DAC',
    defaultLatencyMs: 8,
  },
  unknown: {
    type: 'unknown',
    label: 'Default Audio Device',
    defaultLatencyMs: 0,
  },
};

export class VLock {
  private activeRoute: AudioRouteType = 'speaker';
  private manualOffsetMs = 0; // User manual nudge from -200ms to +200ms

  constructor() {
    this._loadSavedSettings();
  }

  private _loadSavedSettings(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        const saved = localStorage.getItem('veena_vlock_manual_offset_ms');
        if (saved !== null) {
          const val = Number(saved);
          if (!isNaN(val) && val >= -300 && val <= 300) {
            this.manualOffsetMs = val;
          }
        }
      }
    } catch (_) {}
  }

  /**
   * Sets the detected or reported audio route.
   */
  public setRoute(route: AudioRouteType): void {
    this.activeRoute = route;
  }

  /**
   * Updates user's manual micro-offset in milliseconds (-200ms to +200ms).
   */
  public setManualOffset(ms: number): void {
    this.manualOffsetMs = Math.max(-300, Math.min(300, Math.round(ms)));
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('veena_vlock_manual_offset_ms', String(this.manualOffsetMs));
      }
    } catch (_) {}
  }

  public get manualOffset(): number {
    return this.manualOffsetMs;
  }

  public get currentRoute(): VLockRouteProfile {
    return ROUTE_PROFILES[this.activeRoute] || ROUTE_PROFILES.unknown;
  }

  /**
   * Total compensation offset in seconds.
   * If Bluetooth latency is +135ms, the client must anticipate audio by 135ms so acoustic output is simultaneous.
   */
  public get totalCompensationSeconds(): number {
    const routeMs = this.currentRoute.defaultLatencyMs;
    const totalMs = routeMs + this.manualOffsetMs;
    return totalMs / 1000;
  }

  public get totalCompensationMs(): number {
    return this.currentRoute.defaultLatencyMs + this.manualOffsetMs;
  }

  /**
   * Adjusts the target playhead position by the hardware route latency.
   * (Advances the target so physical waves emerge in phase).
   */
  public applyCompensation(rawTargetSeconds: number): number {
    return rawTargetSeconds + this.totalCompensationSeconds;
  }
}

// Global singleton instance for Flare Acoustic Engine
export const vLock = new VLock();
