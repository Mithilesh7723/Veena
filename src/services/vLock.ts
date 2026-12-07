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

export interface NativeAudioTelemetry {
  route: AudioRouteType;
  deviceName: string;
  defaultLatencyMs: number;
  nativeHalLatencyMs: number;
  sampleRateHz: number;
  framesPerBuffer: number;
  bufferFrameMs: number;
}

const DEVICE_OFFSETS_KEY = 'veena_vlock_device_offsets_v2';

export class VLock {
  private activeRoute: AudioRouteType = 'speaker';
  private activeDeviceName = 'Built-in Speaker';
  private manualOffsetMs = 0; // User manual nudge from -500ms (Late) to +500ms (Ahead)
  private webPipelineLatencyMs = 0;
  private nativeHalLatencyMs = -1;
  private nativeDefaultLatencyMs: number | null = null;
  private sampleRateHz = 48000;
  private bufferFrameMs = 0;
  private perDeviceOffsets: Record<string, number> = {};
  private listeners = new Set<(deltaMs: number) => void>();

  constructor() {
    this._loadSavedSettings();
  }

  public subscribe(listener: (deltaMs: number) => void): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private _emitDelta(deltaMs: number) {
    if (deltaMs === 0) return;
    this.listeners.forEach((cb) => {
      try { cb(deltaMs); } catch (_) {}
    });
  }

  private getDeviceKey(route = this.activeRoute, name = this.activeDeviceName): string {
    const cleanName = (name || route).toLowerCase().replace(/[^a-z0-9]+/g, '_').replace(/^_|_$/g, '');
    return `${route}:${cleanName || 'default'}`;
  }

  private _loadSavedSettings(): void {
    try {
      if (typeof localStorage !== 'undefined') {
        const rawMap = localStorage.getItem(DEVICE_OFFSETS_KEY);
        if (rawMap) {
          const parsed = JSON.parse(rawMap);
          if (parsed && typeof parsed === 'object') {
            for (const [k, v] of Object.entries(parsed)) {
              const num = Number(v);
              if (!isNaN(num)) {
                this.perDeviceOffsets[k] = Math.max(-500, Math.min(500, Math.round(num)));
              }
            }
          }
        }
        const curKey = this.getDeviceKey();
        if (typeof this.perDeviceOffsets[curKey] === 'number') {
          this.manualOffsetMs = this.perDeviceOffsets[curKey];
          return;
        }
        const saved = localStorage.getItem('veena_vlock_manual_offset_ms');
        if (saved !== null) {
          const val = Number(saved);
          if (!isNaN(val)) {
            this.manualOffsetMs = Math.max(-500, Math.min(500, Math.round(val)));
          }
        }
      }
    } catch (_) {}
  }

  /**
   * Ingests real Android HAL / AudioDeviceInfo telemetry and auto-restores per-device user offset memory.
   */
  public setNativeAudioTelemetry(info: NativeAudioTelemetry): void {
    const prevComp = this.totalCompensationMs;
    const prevKey = this.getDeviceKey();
    const nextRoute = info.route || 'speaker';
    const nextName = (info.deviceName || '').trim() || (ROUTE_PROFILES[nextRoute]?.label ?? 'Speaker');
    const nextKey = this.getDeviceKey(nextRoute, nextName);

    this.activeRoute = nextRoute;
    this.activeDeviceName = nextName;
    this.nativeDefaultLatencyMs = typeof info.defaultLatencyMs === 'number' ? Math.max(0, info.defaultLatencyMs) : null;
    this.nativeHalLatencyMs = typeof info.nativeHalLatencyMs === 'number' ? info.nativeHalLatencyMs : -1;
    this.sampleRateHz = info.sampleRateHz || 48000;
    this.bufferFrameMs = info.bufferFrameMs || 0;

    if (nextKey !== prevKey) {
      this.manualOffsetMs = typeof this.perDeviceOffsets[nextKey] === 'number' ? this.perDeviceOffsets[nextKey] : 0;
    }

    const delta = this.totalCompensationMs - prevComp;
    this._emitDelta(delta);
  }

  /**
   * Sets detected Web Audio pipeline latency (Chrome/Edge on Windows/macOS)
   * with hysteresis to ignore natural getOutputTimestamp() frame jitter.
   */
  public setWebPipelineLatencyMs(ms: number): void {
    const clean = Math.max(0, Math.min(250, Math.round(ms)));
    if (this.webPipelineLatencyMs > 0 && Math.abs(clean - this.webPipelineLatencyMs) < 8) {
      return;
    }
    const prev = this.totalCompensationMs;
    this.webPipelineLatencyMs = clean;
    this._emitDelta(this.totalCompensationMs - prev);
  }

  /**
   * Sets the detected or reported audio route.
   */
  public setRoute(route: AudioRouteType): void {
    if (route === this.activeRoute) return;
    const prev = this.totalCompensationMs;
    this.activeRoute = route;
    this._emitDelta(this.totalCompensationMs - prev);
  }

  /**
   * Updates user's manual micro-offset in milliseconds (-500ms Late to +500ms Ahead)
   * and persists it per audio device (e.g. specific Bluetooth earbuds vs Speaker).
   */
  public setManualOffset(ms: number): void {
    const next = Math.max(-500, Math.min(500, Math.round(ms)));
    if (next === this.manualOffsetMs) return;
    const delta = next - this.manualOffsetMs;
    this.manualOffsetMs = next;
    const devKey = this.getDeviceKey();
    this.perDeviceOffsets[devKey] = next;
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem('veena_vlock_manual_offset_ms', String(this.manualOffsetMs));
        localStorage.setItem(DEVICE_OFFSETS_KEY, JSON.stringify(this.perDeviceOffsets));
      }
    } catch (_) {}
    this._emitDelta(delta);
  }

  public reset(): void {
    this.setManualOffset(0);
  }

  public get manualOffset(): number {
    return this.manualOffsetMs;
  }

  public get deviceName(): string {
    return this.activeDeviceName;
  }

  public get halTelemetry() {
    return {
      nativeHalLatencyMs: this.nativeHalLatencyMs,
      webPipelineLatencyMs: this.webPipelineLatencyMs,
      sampleRateHz: this.sampleRateHz,
      bufferFrameMs: this.bufferFrameMs,
    };
  }

  public get currentRoute(): VLockRouteProfile {
    return ROUTE_PROFILES[this.activeRoute] || ROUTE_PROFILES.unknown;
  }

  public get routeLatencyMs(): number {
    if (this.nativeDefaultLatencyMs !== null) {
      return this.nativeDefaultLatencyMs;
    }
    const profileBase = this.currentRoute.defaultLatencyMs;
    return profileBase > 0 ? profileBase : this.webPipelineLatencyMs;
  }

  /**
   * Total compensation offset in seconds.
   * Positive (+ms) plays THIS device AHEAD in source timeline; negative (-ms) plays LATER.
   */
  public get totalCompensationSeconds(): number {
    return this.totalCompensationMs / 1000;
  }

  public get totalCompensationMs(): number {
    return this.routeLatencyMs + this.manualOffsetMs;
  }

  /**
   * Adjusts the target playhead position by hardware route latency + manual offset.
   */
  public applyCompensation(rawTargetSeconds: number): number {
    return rawTargetSeconds + this.totalCompensationSeconds;
  }
}

// Global singleton instance for Flare Acoustic Engine
export const vLock = new VLock();
