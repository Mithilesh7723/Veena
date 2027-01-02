// ============================================================
// VEENA — Media Notification Service
// Handles Service Worker registration, native Android Media Notification
// plugin bridge, background audio keep-alive, and lock screen Now Playing sync.
// ============================================================

import { registerPlugin, Capacitor } from '@capacitor/core';
import { engine } from './audioEngine';
import { VEENA_DEFAULT_ARTWORK } from './saavnApi';
import { normalizeVoiceSearchPayload, type VoicePlayRequest } from './voicePlayResolver';
import type { Track } from '@/types/music';

type NativeMediaAction =
  | 'play'
  | 'pause'
  | 'next'
  | 'prev'
  | 'seek'
  | 'duck'
  | 'unduck'
  | 'queueItem'
  | 'playFromSearch'
  | 'prepareFromSearch'
  | 'searchOnly';

interface MediaNotificationPluginType {
  updateCarQueue(options: { tracks: { id: string; title: string; artist: string; artworkUrl?: string }[] }): Promise<void>;
  show(options: {
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    isPlaying: boolean;
    positionMs?: number;
    durationMs?: number;
    queueIndex?: number;
    queueSize?: number;
  }): Promise<void>;
  updatePlaybackState(options: {
    isPlaying: boolean;
    positionMs: number;
    durationMs?: number;
    queueIndex?: number;
    queueSize?: number;
  }): Promise<void>;
  setKeepScreenOn(options: { enable: boolean }): Promise<{ enabled: boolean }>;
  setScreenBrightness(options: { level: number }): Promise<{ level: number }>;
  getMediaVolume(): Promise<{ level: number }>;
  setMediaVolume(options: { level: number; voice?: boolean; lower?: boolean; amount?: number; relative?: boolean }): Promise<{ level: number }>;
  getChargingStatus(): Promise<{ charging: boolean }>;
  openWifiSettings(): Promise<void>;
  openHotspotSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
  hasNotificationPermission(): Promise<{ granted: boolean; systemEnabled?: boolean; runtimeGranted?: boolean; sdkInt?: number }>;
  requestNotificationPermission(): Promise<{ granted: boolean; systemEnabled?: boolean; runtimeGranted?: boolean; sdkInt?: number }>;
  openNotificationSettings(): Promise<void>;
  getDeviceIp(): Promise<{ ip: string; wifiIp?: string; hotspotIp?: string; networkType?: string; isWifiOrHotspotActive?: boolean }>;
  findPartyHost(options: { code: string }): Promise<{ found: boolean; hostIp: string; hostName: string }>;
  startPartyServer(options?: { port?: number }): Promise<{ started: boolean; port: number }>;
  stopPartyServer(): Promise<{ stopped: boolean }>;
  isPartyServerRunning(): Promise<{ running: boolean }>;
  getLocalMediaPort(): Promise<{ port: number }>;
  setLoadingState(options: { loading: boolean; title?: string; artist?: string }): Promise<void>;
  isBatteryOptimizationIgnored(): Promise<{ supported: boolean; ignored: boolean; restricted?: boolean }>;
  requestIgnoreBatteryOptimization(): Promise<void>;
  requestCameraPermission(): Promise<{ granted: boolean }>;
  hasCameraPermission(): Promise<{ granted: boolean }>;
  setScreenOrientation(options: { orientation: 'landscape' | 'portrait' | 'unspecified' }): Promise<void>;
  setImmersiveMode(options: { enable: boolean }): Promise<void>;
  getLocalAudioTracks(options?: { includeAllAudio?: boolean }): Promise<{ permissionDenied: boolean; tracks: any[]; count: number }>;
  requestStoragePermissions(): Promise<{ granted: boolean; requested?: boolean }>;
  getAudioOutputRoute(): Promise<{
    route: string;
    defaultLatencyMs: number;
    deviceName?: string;
    nativeHalLatencyMs?: number;
    sampleRateHz?: number;
    framesPerBuffer?: number;
    bufferFrameMs?: number;
  }>;
  getMonotonicTime(): Promise<{ monoMs: number }>;
  getDeviceName(): Promise<{ deviceName: string }>;
  requestPinWidget(options?: { type?: '4x2' | '2x2' }): Promise<{ supported: boolean; requested: boolean; alreadyExists?: boolean; count?: number; message?: string }>;
  getWidgetStatus(): Promise<{ has4x2: boolean; count4x2: number; has2x2: boolean; count2x2: number; canPin: boolean }>;
  performTick(options?: { type?: number }): Promise<void>;
  setEqualizerEnabled(options: { enabled: boolean }): Promise<{ enabled: boolean }>;
  setEqualizerBandGain(options: { band: number; gainDb?: number; gainMilliBels?: number }): Promise<{ band: number; levelMilliBels: number; gainDb: number }>;
  setEqualizerBands(options: { gains: number[] }): Promise<{ appliedBands: number }>;
  setEqualizerPreset(options: { preset?: number; presetName?: string }): Promise<{ preset: number; presetName: string }>;
  setBassBoost(options: { strength: number }): Promise<{ strength: number }>;
  getEqualizerParameters(): Promise<{
    enabled: boolean;
    numberOfBands: number;
    minLevelDb: number;
    maxLevelDb: number;
    bands: Array<{ index: number; centerFreqHz: number; currentGainDb: number }>;
    presets: Array<{ index: number; name: string }>;
    bassBoostSupported?: boolean;
    bassBoostStrength?: number;
  }>;
  hide(): Promise<void>;
  consumePendingVoiceSearch(): Promise<Partial<VoicePlayRequest> & { pending?: boolean }>;
  downloadAppUpdate(options: {
    url: string;
    expectedSha256?: string;
    fileName?: string;
  }): Promise<{
    downloaded: boolean;
    fileName: string;
    sha256: string;
    needsInstallPermission: boolean;
    launchedInstaller: boolean;
  }>;
  installDownloadedUpdate(options: { fileName: string }): Promise<{
    exists: boolean;
    needsInstallPermission: boolean;
    launchedInstaller: boolean;
  }>;
  addListener(
    eventName: 'onMediaAction',
    listenerFunc: (data: {
      action: NativeMediaAction;
      positionMs?: number;
      mediaId?: string;
      actionSeq?: number;
      query?: string;
      focus?: string;
      artist?: string;
      album?: string;
      title?: string;
      autoplay?: boolean;
      openFullscreen?: boolean;
    }) => void
  ): Promise<any>;
  addListener(
    eventName: 'onChargingChanged',
    listenerFunc: (data: { charging: boolean }) => void
  ): Promise<any>;
  addListener(
    eventName: 'onUpdateDownloadProgress',
    listenerFunc: (data: { percent: number; downloadedBytes: number; totalBytes: number }) => void
  ): Promise<any>;
}

export const NativeMediaNotification = registerPlugin<MediaNotificationPluginType>('MediaNotification');

class MediaNotificationService {
  private swRegistration: ServiceWorkerRegistration | null = null;
  private keepAliveInterval: number = 0;
  private notificationPermission: NotificationPermission = 'default';
  private currentTrackInfo: {
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    isPlaying: boolean;
    durationMs: number;
  } | null = null;

  private isInitialized = false;
  private initEpoch = 0;
  private lastPosSyncTs = 0;
  private lastNativeAction = { action: '', ts: 0 };
  private nativeListenerHandle: { remove?: () => Promise<void> } | null = null;
  private mediaActionWindowHandler: ((ev: any) => void) | null = null;
  private visibilityChangeHandler: (() => void) | null = null;
  private pageHideHandler: (() => void) | null = null;
  private swMessageHandler: ((event: MessageEvent) => void) | null = null;
  private webNotifTimer = 0;
  private activeWebNotif: Notification | null = null;
  private actionHandlers: {
    play?: () => void;
    pause?: () => void;
    next?: () => void;
    prev?: () => void;
    seek?: (seconds: number) => void;
    queueItem?: (mediaId: string) => void;
    playFromSearch?: (request: VoicePlayRequest) => void;
  } = {};

  private chargingListenerHandle: { remove?: () => Promise<void> } | null = null;
  private chargingListeners = new Set<(charging: boolean) => void>();
  private lastDurationSyncMs = 0;
  private notifPromptInFlight = false;
  private handledActionSeqs = new Set<number>();
  private pendingVoiceSearch: VoicePlayRequest | null = null;

  private trackHandledSeq(actionSeq?: number): boolean {
    if (typeof actionSeq !== 'number' || !Number.isFinite(actionSeq)) return false;
    if (this.handledActionSeqs.has(actionSeq)) return true;
    this.handledActionSeqs.add(actionSeq);
    if (this.handledActionSeqs.size > 48) {
      const oldest = this.handledActionSeqs.values().next().value;
      if (oldest !== undefined) this.handledActionSeqs.delete(oldest);
    }
    return false;
  }

  private dispatchNativeAction(
    action: NativeMediaAction,
    positionMs?: number,
    mediaId?: string,
    actionSeq?: number,
    rawPayload?: any,
  ) {
    if (this.trackHandledSeq(actionSeq)) return;
    if (action === 'playFromSearch' || action === 'prepareFromSearch' || action === 'searchOnly') {
      const request = normalizeVoiceSearchPayload(rawPayload || { action, actionSeq });
      if (!request) return;
      if (this.actionHandlers.playFromSearch) {
        this.actionHandlers.playFromSearch(request);
      } else {
        this.pendingVoiceSearch = request;
      }
      return;
    }
    if (action === 'queueItem') {
      if (mediaId) this.actionHandlers.queueItem?.(mediaId);
      return;
    }
    if (action === 'duck') {
      engine.setAudioFocusDucking(true);
      return;
    }
    if (action === 'unduck') {
      engine.setAudioFocusDucking(false);
      return;
    }
    const now = Date.now();
    if (typeof actionSeq !== 'number' && action !== 'seek' && this.lastNativeAction.action === action && now - this.lastNativeAction.ts < 140) {
      return;
    }
    this.lastNativeAction = { action, ts: now };
    console.log('[VEENA Notifications] Executing native action:', action);
    switch (action) {
      case 'play':
        this.actionHandlers.play ? this.actionHandlers.play() : engine.play('local', false, true);
        break;
      case 'pause':
        this.actionHandlers.pause ? this.actionHandlers.pause() : engine.pause('local', true);
        break;
      case 'next':
        this.actionHandlers.next ? this.actionHandlers.next() : engine.next();
        break;
      case 'prev':
        this.actionHandlers.prev ? this.actionHandlers.prev() : engine.prev();
        break;
      case 'seek':
        if (positionMs !== undefined) {
          const sec = positionMs / 1000;
          this.actionHandlers.seek ? this.actionHandlers.seek(sec) : engine.seekToTime(sec);
        }
        break;
    }
  }

  async consumePendingVoiceSearch(): Promise<VoicePlayRequest | null> {
    const winPending = typeof window !== 'undefined' ? (window as any).__veenaPendingVoicePlay : null;
    if (winPending && typeof window !== 'undefined') {
      delete (window as any).__veenaPendingVoicePlay;
    }
    const localPending = this.pendingVoiceSearch;
    this.pendingVoiceSearch = null;

    let nativePending: VoicePlayRequest | null = null;
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.consumePendingVoiceSearch();
        nativePending = normalizeVoiceSearchPayload(res);
      } catch {}
    }

    const candidates = [nativePending, localPending, normalizeVoiceSearchPayload(winPending)]
      .filter((item): item is VoicePlayRequest => !!item);
    if (!candidates.length) return null;

    const picked = candidates.sort((a, b) => (b.actionSeq ?? 0) - (a.actionSeq ?? 0))[0];
    if (this.trackHandledSeq(picked.actionSeq)) return null;
    return picked;
  }

  setActionHandlers(handlers: {
    play?: () => void;
    pause?: () => void;
    next?: () => void;
    prev?: () => void;
    seek?: (seconds: number) => void;
    queueItem?: (mediaId: string) => void;
    playFromSearch?: (request: VoicePlayRequest) => void;
  }) {
    this.actionHandlers = handlers;
    if (handlers.playFromSearch && this.pendingVoiceSearch) {
      const pending = this.pendingVoiceSearch;
      this.pendingVoiceSearch = null;
      handlers.playFromSearch(pending);
    }
  }

  updateCarQueue(queue: Track[], index: number) {
    if (Capacitor.getPlatform() !== 'android') return;
    const start = Math.max(0, index);
    const tracks = queue.slice(start, start + 60).map((track, offset) => ({
      id: `${start + offset}:${track.id}`,
      title: track.title,
      artist: track.artist,
      artworkUrl: track.artworkUrl,
    }));
    void NativeMediaNotification.updateCarQueue({ tracks }).catch((error) =>
      console.warn('[VEENA Notifications] Could not update Android Auto queue', error),
    );
  }

  /**
   * Initialize the notification service:
   * 1. Register Service Worker for background audio
   * 2. Request Notification permission
   * 3. Set up visibility change handler to re-acquire WakeLock
   * 4. Listen to native Android notification actions (play/pause/next/prev/seek)
   */
  async init(): Promise<void> {
    if (this.isInitialized) return;
    this.isInitialized = true;
    const epoch = ++this.initEpoch;
    await this.registerServiceWorker();
    if (!this.isInitialized || epoch !== this.initEpoch) return;
    await this.requestNotificationPermission();
    if (!this.isInitialized || epoch !== this.initEpoch) return;
    this.setupVisibilityHandlers();
    this.setupPageHideHandler();
    await this.setupNativeListeners(epoch);
    console.log('[VEENA Notifications] Media notification service ready');
  }

  // ---- Native Android Action Listeners --------------------------------------

  private async setupNativeListeners(epoch = this.initEpoch) {
    if (!Capacitor.isNativePlatform()) return;
    try {
      const handle = await NativeMediaNotification.addListener('onMediaAction', (data) => {
        this.dispatchNativeAction(data.action, data.positionMs, data.mediaId, data.actionSeq, data);
      });
      if (!this.isInitialized || epoch !== this.initEpoch) {
        try { handle?.remove?.(); } catch {}
        return;
      }
      try { this.nativeListenerHandle?.remove?.(); } catch {}
      this.nativeListenerHandle = handle;

      const chargingHandle = await NativeMediaNotification.addListener('onChargingChanged', (data) => {
        const charging = !!data?.charging;
        this.chargingListeners.forEach((cb) => {
          try { cb(charging); } catch {}
        });
      });
      if (!this.isInitialized || epoch !== this.initEpoch) {
        try { chargingHandle?.remove?.(); } catch {}
      } else {
        try { this.chargingListenerHandle?.remove?.(); } catch {}
        this.chargingListenerHandle = chargingHandle;
      }

      if (this.mediaActionWindowHandler) {
        window.removeEventListener('veena:media_action', this.mediaActionWindowHandler);
      }
      this.mediaActionWindowHandler = (ev: any) => {
        const action = ev?.detail?.action;
        if (action) {
          this.dispatchNativeAction(action, ev?.detail?.positionMs, ev?.detail?.mediaId, ev?.detail?.actionSeq, ev?.detail);
        }
      };
      window.addEventListener('veena:media_action', this.mediaActionWindowHandler);
    } catch (err) {
      console.warn('[VEENA Notifications] Failed to setup native listener:', err);
    }
  }

  // ---- Service Worker -------------------------------------------------------

  private async registerServiceWorker() {
    if (Capacitor.isNativePlatform()) return;
    if (!('serviceWorker' in navigator)) return;
    try {
      this.swRegistration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
      });
      console.log('[VEENA Notifications] Service Worker registered:', this.swRegistration.scope);

      this.swMessageHandler = (event: MessageEvent) => {
        const { type } = event.data || {};
        if (type === 'PONG') {
          console.log('[VEENA Notifications] SW heartbeat OK');
        }
      };
      navigator.serviceWorker.addEventListener('message', this.swMessageHandler);
    } catch (err) {
      console.warn('[VEENA Notifications] SW registration failed:', err);
    }
  }

  // ---- Notification Permission ----------------------------------------------

  private async requestNotificationPermission() {
    if (Capacitor.isNativePlatform()) return;
    if (!('Notification' in window)) return;
    try {
      if (Notification.permission === 'default') {
        this.notificationPermission = await Notification.requestPermission();
      } else {
        this.notificationPermission = Notification.permission;
      }
    } catch (_) {}
  }

  // ---- Visibility & WakeLock ------------------------------------------------

  private setupVisibilityHandlers() {
    if (Capacitor.isNativePlatform()) return;
    if (this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
    }
    this.visibilityChangeHandler = () => {
      if (document.visibilityState === 'visible') {
        this.stopAudioKeepAlive();
      } else if (engine.isPlaying) {
        this.startAudioKeepAlive();
      }
    };
    document.addEventListener('visibilitychange', this.visibilityChangeHandler);
  }

  private setupPageHideHandler() {
    if (this.pageHideHandler) {
      window.removeEventListener('pagehide', this.pageHideHandler);
    }
    this.pageHideHandler = () => {
      if (Capacitor.isNativePlatform()) {
        NativeMediaNotification.hide().catch(() => {});
      }
    };
    window.addEventListener('pagehide', this.pageHideHandler);
  }

  /**
   * Keep the audio context alive by periodically sending heartbeats
   * to the Service Worker. This prevents Chrome from killing the tab's
   * audio when the screen goes off.
   */
  private startAudioKeepAlive() {
    if (this.keepAliveInterval) return;
    this.keepAliveInterval = window.setInterval(() => {
      this.pingServiceWorker();
    }, 20_000); // Every 20 seconds
  }

  private stopAudioKeepAlive() {
    if (this.keepAliveInterval) {
      clearInterval(this.keepAliveInterval);
      this.keepAliveInterval = 0;
    }
  }

  private pingServiceWorker() {
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({ type: 'PING' });
    }
  }

  // ---- Notify track change to SW and Native Android Notification ------------

  isNotificationsEnabled(): boolean {
    try {
      return localStorage.getItem('veena_notifications_enabled') !== 'false';
    } catch {
      return true;
    }
  }

  setNotificationsEnabled(enabled: boolean): void {
    try {
      localStorage.setItem('veena_notifications_enabled', String(enabled));
    } catch {}
    if (!enabled) {
      if (Capacitor.isNativePlatform()) {
        NativeMediaNotification.hide().catch(() => {});
      }
    } else if (this.currentTrackInfo && Capacitor.isNativePlatform()) {
      NativeMediaNotification.show({
        title: this.currentTrackInfo.title,
        artist: this.currentTrackInfo.artist,
        album: this.currentTrackInfo.album || 'VEENA Music',
        artworkUrl: this.currentTrackInfo.artworkUrl,
        isPlaying: engine.isPlaying,
        positionMs: Math.round((engine.currentTime || 0) * 1000),
        durationMs: this.currentTrackInfo.durationMs,
      }).catch(() => {});
    }
  }

  notifyTrackChange(track: {
    id: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    duration: number;
  }, isPlaying = true, positionSec = 0, durationSec = 0, queueIndex = engine.queueIndex, queueSize = engine.queue.length) {
    const safeDurSec = Number.isFinite(durationSec) && durationSec > 0
      ? durationSec
      : (Number.isFinite(track.duration) && track.duration > 0 ? track.duration : 0);
    const safePosSec = Number.isFinite(positionSec) && positionSec > 0 ? positionSec : 0;
    const dur = Math.round(safeDurSec * 1000);
    const pos = Math.round(safePosSec * 1000);

    this.currentTrackInfo = {
      title: track.title,
      artist: track.artist,
      album: track.album,
      artworkUrl: track.artworkUrl,
      isPlaying,
      durationMs: dur,
    };
    this.lastPosSyncTs = Date.now();
    this.lastDurationSyncMs = dur;

    if (!this.isNotificationsEnabled()) return;

    // 1. Post to native Android media notification (MediaStyle in notification shade & lockscreen)
    if (Capacitor.isNativePlatform()) {
      void this.ensureNotificationPermissionOnFirstPlay();
      NativeMediaNotification.show({
        title: track.title,
        artist: track.artist,
        album: track.album || 'VEENA Music',
        artworkUrl: track.artworkUrl,
        isPlaying,
        positionMs: pos,
        durationMs: dur,
        queueIndex,
        queueSize,
      }).catch((err) => console.warn('[VEENA Notifications] Native show error:', err));
    }

    // 2. Post to Service Worker (only if available in secure context)
    if (!Capacitor.isNativePlatform() && typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'TRACK_UPDATE',
        track,
      });
    }
  }

  /** Update playback state (play/pause toggle, live position, or resolved duration) on the active notification */
  syncPlayState(isPlaying: boolean, positionSec = 0, durationSec = 0) {
    if (!Capacitor.isNativePlatform()) {
      if (!isPlaying || document.visibilityState === 'visible') {
        this.stopAudioKeepAlive();
      } else {
        this.startAudioKeepAlive();
      }
    }
    if (!this.currentTrackInfo || !this.isNotificationsEnabled()) return;
    this.currentTrackInfo.isPlaying = isPlaying;
    this.lastPosSyncTs = Date.now();
    const posMs = Number.isFinite(positionSec) && positionSec > 0 ? Math.round(positionSec * 1000) : 0;
    const durMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : this.currentTrackInfo.durationMs;
    if (durMs > 0) {
      this.currentTrackInfo.durationMs = durMs;
      this.lastDurationSyncMs = durMs;
    }

    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.updatePlaybackState({
        isPlaying,
        positionMs: posMs,
        durationMs: durMs > 0 ? durMs : undefined,
        queueIndex: engine.queueIndex,
        queueSize: engine.queue.length,
      }).catch(() => {});
    }
  }

  /** Throttled sync of current playback position and resolved duration to native lock screen */
  updatePlaybackPosition(positionSec: number, isPlaying: boolean, durationSec = 0) {
    if (!this.currentTrackInfo || !this.isNotificationsEnabled()) return;
    const flipped = this.currentTrackInfo.isPlaying !== isPlaying;
    const durMs = Number.isFinite(durationSec) && durationSec > 0 ? Math.round(durationSec * 1000) : 0;
    const durChanged = durMs > 0 && Math.abs(durMs - this.lastDurationSyncMs) >= 1000;
    if (!isPlaying && !flipped && !durChanged) return;
    const now = Date.now();
    if (!flipped && !durChanged && now - this.lastPosSyncTs < 3000) return;
    this.lastPosSyncTs = now;
    this.currentTrackInfo.isPlaying = isPlaying;
    if (durChanged) {
      this.lastDurationSyncMs = durMs;
      this.currentTrackInfo.durationMs = durMs;
    }
    const posMs = Number.isFinite(positionSec) && positionSec > 0 ? Math.round(positionSec * 1000) : 0;
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.updatePlaybackState({
        isPlaying,
        positionMs: posMs,
        durationMs: durChanged ? durMs : undefined,
        queueIndex: engine.queueIndex,
        queueSize: engine.queue.length,
      }).catch(() => {});
    }
  }

  async setKeepScreenOn(enable: boolean): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.setKeepScreenOn({ enable });
      } catch {}
    }
  }

  async setScreenBrightness(level: number): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.setScreenBrightness({ level });
      } catch {}
    }
  }

  async getChargingStatus(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getChargingStatus();
        return !!res?.charging;
      } catch {}
    }
    try {
      const nav: any = typeof navigator !== 'undefined' ? navigator : null;
      if (nav && typeof nav.getBattery === 'function') {
        const battery = await nav.getBattery();
        return !!battery?.charging;
      }
    } catch {}
    return false;
  }

  subscribeCharging(cb: (charging: boolean) => void): () => void {
    this.chargingListeners.add(cb);
    let batteryObj: any = null;
    const onWebCharging = () => {
      try { cb(!!batteryObj?.charging); } catch {}
    };
    if (Capacitor.isNativePlatform()) {
      this.getChargingStatus().then((c) => {
        if (this.chargingListeners.has(cb)) cb(c);
      }).catch(() => {});
    } else {
      try {
        const nav: any = typeof navigator !== 'undefined' ? navigator : null;
        if (nav && typeof nav.getBattery === 'function') {
          nav.getBattery().then((bat: any) => {
            batteryObj = bat;
            if (this.chargingListeners.has(cb)) cb(!!bat?.charging);
            bat?.addEventListener?.('chargingchange', onWebCharging);
          }).catch(() => {});
        }
      } catch {}
    }
    return () => {
      this.chargingListeners.delete(cb);
      try { batteryObj?.removeEventListener?.('chargingchange', onWebCharging); } catch {}
    };
  }

  /** Open device Wi-Fi settings */
  async openWifiSettings(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.openWifiSettings();
      } catch (e) {
        console.warn('[VEENA Notifications] Could not open wifi settings:', e);
      }
    }
  }

  /** Open device hotspot / tethering settings */
  async openHotspotSettings(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.openHotspotSettings();
      } catch (e) {
        console.warn('[VEENA Notifications] Could not open hotspot settings:', e);
      }
    }
  }

  /** Open application details settings (App Info) */
  async openAppSettings(): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.openAppSettings();
      } catch (e) {
        console.warn('[VEENA Notifications] Could not open app settings:', e);
      }
    }
  }

  async hasNotificationPermission(): Promise<{ granted: boolean; systemEnabled: boolean; runtimeGranted: boolean; sdkInt: number }> {
    if (!Capacitor.isNativePlatform()) {
      return { granted: true, systemEnabled: true, runtimeGranted: true, sdkInt: 0 };
    }
    try {
      const res = await NativeMediaNotification.hasNotificationPermission();
      return {
        granted: !!res?.granted,
        systemEnabled: res?.systemEnabled !== false,
        runtimeGranted: res?.runtimeGranted !== false,
        sdkInt: Number(res?.sdkInt) || 0,
      };
    } catch {
      return { granted: true, systemEnabled: true, runtimeGranted: true, sdkInt: 0 };
    }
  }

  async openNotificationSettings(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await NativeMediaNotification.openNotificationSettings();
    } catch {
      await this.openAppSettings();
    }
  }

  async ensureNotificationPermission(openSettingsIfBlocked = true): Promise<boolean> {
    if (!Capacitor.isNativePlatform()) return true;
    const current = await this.hasNotificationPermission();
    if (current.granted) return true;

    try {
      localStorage.setItem('veena_notif_perm_prompted', '1');
    } catch {}

    if (!current.runtimeGranted && current.sdkInt >= 33) {
      try {
        const requested = await NativeMediaNotification.requestNotificationPermission();
        if (requested?.granted) {
          if (this.currentTrackInfo) {
            this.setNotificationsEnabled(true);
          }
          return true;
        }
      } catch {}
    }

    if (openSettingsIfBlocked) {
      await this.openNotificationSettings();
    }
    return false;
  }

  private async ensureNotificationPermissionOnFirstPlay(): Promise<void> {
    if (!Capacitor.isNativePlatform() || this.notifPromptInFlight) return;
    try {
      if (localStorage.getItem('veena_notif_perm_prompted') === '1') return;
    } catch {}

    this.notifPromptInFlight = true;
    try {
      const status = await this.hasNotificationPermission();
      if (status.granted || status.sdkInt < 33 || status.runtimeGranted) return;
      try {
        localStorage.setItem('veena_notif_perm_prompted', '1');
      } catch {}
      const requested = await NativeMediaNotification.requestNotificationPermission();
      if (requested?.granted && this.currentTrackInfo) {
        NativeMediaNotification.show({
          title: this.currentTrackInfo.title,
          artist: this.currentTrackInfo.artist,
          album: this.currentTrackInfo.album || 'VEENA Music',
          artworkUrl: this.currentTrackInfo.artworkUrl,
          isPlaying: engine.isPlaying,
          positionMs: Math.round((engine.currentTime || 0) * 1000),
          durationMs: this.currentTrackInfo.durationMs,
        }).catch(() => {});
      }
    } catch {
    } finally {
      this.notifPromptInFlight = false;
    }
  }

  /** Keep foreground service & WakeLock/WifiLock alive while resolving or buffering audio */
  setLoadingState(loading: boolean, track?: { title?: string; artist?: string } | null): void {
    if (!Capacitor.isNativePlatform()) return;
    NativeMediaNotification.setLoadingState({
      loading,
      title: track?.title,
      artist: track?.artist,
    }).catch(() => {});
  }

  async isBatteryOptimizationIgnored(): Promise<{ supported: boolean; ignored: boolean; restricted?: boolean }> {
    if (!Capacitor.isNativePlatform()) {
      return { supported: false, ignored: true };
    }
    try {
      const res = await NativeMediaNotification.isBatteryOptimizationIgnored();
      return { supported: !!res?.supported, ignored: !!res?.ignored, restricted: res?.restricted };
    } catch {
      return { supported: false, ignored: true };
    }
  }

  async requestIgnoreBatteryOptimization(): Promise<void> {
    if (!Capacitor.isNativePlatform()) return;
    try {
      await NativeMediaNotification.requestIgnoreBatteryOptimization();
    } catch (e) {
      console.warn('[VEENA Notifications] Could not request battery exemption:', e);
    }
  }

  // ---- Show a system notification for new track (web only, as supplement) ---

  showTrackNotification(title: string, artist: string, artworkUrl: string) {
    if (Capacitor.isNativePlatform()) return; // Native already handled by MediaNotificationPlugin
    if (this.notificationPermission !== 'granted') return;
    if (!('Notification' in window)) return;

    // Don't show if page is visible — notification would be redundant
    if (document.visibilityState === 'visible') return;

    try {
      if (this.webNotifTimer) {
        clearTimeout(this.webNotifTimer);
        this.webNotifTimer = 0;
      }
      if (this.activeWebNotif) {
        try { this.activeWebNotif.close(); } catch {}
      }
      const resolvedIcon = artworkUrl || VEENA_DEFAULT_ARTWORK;
      const notif = new Notification(`♪ ${title}`, {
        body: artist,
        icon: resolvedIcon,
        badge: resolvedIcon,
        silent: true,
        tag: 'veena-now-playing',
      });
      this.activeWebNotif = notif;

      // Auto-dismiss after 5 seconds
      this.webNotifTimer = window.setTimeout(() => {
        this.webNotifTimer = 0;
        notif.close();
        if (this.activeWebNotif === notif) this.activeWebNotif = null;
      }, 5000);

      // Clicking the notification brings the app to foreground
      notif.addEventListener('click', () => {
        window.focus();
        notif.close();
      });
    } catch (_) {}
  }

  async getNetworkDetails(): Promise<{
    ip: string;
    wifiIp?: string;
    hotspotIp?: string;
    networkType: 'wifi' | 'hotspot' | 'cellular' | 'none';
    isWifiOrHotspotActive: boolean;
  }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getDeviceIp();
        const ip = res?.ip || '';
        const isWifiOrHotspotActive = res?.isWifiOrHotspotActive ?? (!!ip && ip !== '127.0.0.1');
        const networkType = (res?.networkType as any) || (isWifiOrHotspotActive ? 'wifi' : 'none');
        return {
          ip,
          wifiIp: res?.wifiIp || '',
          hotspotIp: res?.hotspotIp || '',
          networkType,
          isWifiOrHotspotActive,
        };
      } catch (e) {
        console.warn('[VEENA] getNetworkDetails error:', e);
      }
    }
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    const hostName = typeof window !== 'undefined' ? window.location.hostname : '';
    let resolvedIp =
      hostName && !['localhost', '127.0.0.1', '::1', '0.0.0.0'].includes(hostName) ? hostName : '';

    if (!resolvedIp && typeof window !== 'undefined' && typeof fetch !== 'undefined') {
      try {
        const ctrl = new AbortController();
        const tid = setTimeout(() => ctrl.abort(), 1200);
        const res = await fetch('/host', { signal: ctrl.signal });
        clearTimeout(tid);
        if (res.ok) {
          const data = await res.json();
          if (data?.ip && !['127.0.0.1', 'localhost', '::1', '0.0.0.0'].includes(data.ip)) {
            resolvedIp = String(data.ip);
          }
        }
      } catch (_) {}
    }

    return {
      ip: resolvedIp,
      wifiIp: resolvedIp,
      networkType: isOnline ? 'wifi' : 'none',
      isWifiOrHotspotActive: isOnline,
    };
  }

  async getDeviceIp(): Promise<string> {
    const details = await this.getNetworkDetails();
    return details.ip;
  }

  async findPartyHost(code: string): Promise<{ found: boolean; hostIp?: string; hostName?: string }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.findPartyHost({ code });
        if (res && res.found) {
          return { found: true, hostIp: res.hostIp, hostName: res.hostName };
        }
      } catch (e) {
        console.warn('[VEENA] findPartyHost native error:', e);
      }
    }

    // Web fallback: check common candidate IPs + subnet scan
    try {
      const candidates = new Set<string>();
      if (typeof window !== 'undefined' && window.location.hostname) {
        const host = window.location.hostname;
        if (host !== 'localhost' && host !== '127.0.0.1') {
          candidates.add(host);
          const parts = host.split('.');
          if (parts.length === 4) {
            const prefix = `${parts[0]}.${parts[1]}.${parts[2]}`;
            [1, 2, 3, 4, 5, 10, 15, 18, 20, 22, 25, 30, 43, 50, 100, 101, 150].forEach(n => {
              candidates.add(`${prefix}.${n}`);
            });
          }
        }
      }
      candidates.add('192.168.43.1'); // Default Android hotspot gateway
      candidates.add('192.168.50.1');
      candidates.add('192.168.1.1');

      // Probe in batches with fast 450ms timeout
      const candidateList = Array.from(candidates);
      for (let i = 0; i < candidateList.length; i += 6) {
        const batch = candidateList.slice(i, i + 6);
        const results = await Promise.all(
          batch.map(async (ip) => {
            const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
            const tid = ac ? window.setTimeout(() => ac.abort(), 450) : 0;
            try {
              const res = await fetch(`http://${ip}:8765/api/party/room?code=${encodeURIComponent(code)}`, {
                signal: ac?.signal,
              });
              if (res.ok) {
                const data = await res.json();
                if (data.found) {
                  return { found: true, hostIp: ip, hostName: data.hostName };
                }
              }
            } catch (_) {}
            finally { if (tid) clearTimeout(tid); }
            return null;
          })
        );
        const match = results.find(r => r !== null && r.found);
        if (match) return match;
      }
    } catch (_) {}

    return { found: false };
  }

  async startPartyServer(port = 8765): Promise<{ started: boolean; port: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        return await NativeMediaNotification.startPartyServer({ port });
      } catch (e) {
        console.warn('[VEENA] startPartyServer error:', e);
      }
    }
    return { started: false, port };
  }

  async stopPartyServer(): Promise<{ stopped: boolean }> {
    if (Capacitor.isNativePlatform()) {
      try {
        return await NativeMediaNotification.stopPartyServer();
      } catch (e) {
        console.warn('[VEENA] stopPartyServer error:', e);
      }
    }
    return { stopped: true };
  }

  async isPartyServerRunning(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.isPartyServerRunning();
        return !!res?.running;
      } catch (e) {
        return false;
      }
    }
    return false;
  }

  private cachedLocalMediaPort = 0;

  async getLocalMediaPort(refresh = false): Promise<number> {
    if (!Capacitor.isNativePlatform()) return 0;
    if (!refresh && this.cachedLocalMediaPort > 0) return this.cachedLocalMediaPort;
    try {
      const res = await NativeMediaNotification.getLocalMediaPort();
      if (res?.port > 0) {
        this.cachedLocalMediaPort = res.port;
        return res.port;
      }
    } catch {}
    return 0;
  }

  async requestCameraPermission(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.requestCameraPermission();
        return !!res?.granted;
      } catch (e) {
        console.warn('[VEENA] requestCameraPermission error:', e);
      }
    }
    return true;
  }

  async hasCameraPermission(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.hasCameraPermission();
        return !!res?.granted;
      } catch (e) {
        return false;
      }
    }
    return true;
  }

  async setScreenOrientation(orientation: 'landscape' | 'portrait' | 'unspecified'): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.setScreenOrientation({ orientation });
        return;
      } catch (e) {
        console.warn('[VEENA] setScreenOrientation native error:', e);
      }
    }
    try {
      if (orientation === 'landscape' && screen.orientation && 'lock' in screen.orientation) {
        await (screen.orientation as any).lock('landscape');
      } else if (orientation === 'portrait' && screen.orientation && 'lock' in screen.orientation) {
        await (screen.orientation as any).lock('portrait');
      } else if (screen.orientation && 'unlock' in screen.orientation) {
        (screen.orientation as any).unlock();
      }
    } catch (_) {}
  }

  async setImmersiveMode(enable: boolean): Promise<void> {
    if (Capacitor.isNativePlatform()) {
      try {
        await NativeMediaNotification.setImmersiveMode({ enable });
      } catch (e) {
        console.warn('[VEENA] setImmersiveMode native error:', e);
      }
    }
  }

  async getLocalAudioTracks(includeAllAudio = false): Promise<{ permissionDenied: boolean; tracks: any[]; count: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        return await NativeMediaNotification.getLocalAudioTracks({ includeAllAudio });
      } catch (e) {
        console.warn('[VEENA] getLocalAudioTracks native error:', e);
        return { permissionDenied: false, tracks: [], count: 0 };
      }
    }
    return { permissionDenied: false, tracks: [], count: 0 };
  }

  async requestStoragePermissions(): Promise<boolean> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.requestStoragePermissions();
        return !!res.granted;
      } catch (e) {
        console.warn('[VEENA] requestStoragePermissions native error:', e);
      }
    }
    return true;
  }

  async getAudioOutputRoute(): Promise<{
    route: string;
    defaultLatencyMs: number;
    deviceName: string;
    nativeHalLatencyMs: number;
    sampleRateHz: number;
    framesPerBuffer: number;
    bufferFrameMs: number;
  }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getAudioOutputRoute();
        return {
          route: res.route || 'speaker',
          defaultLatencyMs: res.defaultLatencyMs ?? 0,
          deviceName: res.deviceName || 'Phone Speaker',
          nativeHalLatencyMs: typeof res.nativeHalLatencyMs === 'number' ? res.nativeHalLatencyMs : -1,
          sampleRateHz: res.sampleRateHz ?? 48000,
          framesPerBuffer: res.framesPerBuffer ?? 0,
          bufferFrameMs: res.bufferFrameMs ?? 0,
        };
      } catch (e) {
        console.warn('[VEENA] getAudioOutputRoute native error:', e);
      }
    }
    return {
      route: 'speaker',
      defaultLatencyMs: 0,
      deviceName: 'System Audio',
      nativeHalLatencyMs: -1,
      sampleRateHz: 48000,
      framesPerBuffer: 0,
      bufferFrameMs: 0,
    };
  }

  async getMonotonicMs(): Promise<number | null> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getMonotonicTime();
        if (typeof res?.monoMs === 'number' && Number.isFinite(res.monoMs)) {
          return res.monoMs;
        }
      } catch (_) {}
    }
    return null;
  }

  async getDeviceName(): Promise<string> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getDeviceName();
        if (res?.deviceName && res.deviceName.trim()) {
          return res.deviceName.trim();
        }
      } catch (e) {
        console.warn('[VEENA] getDeviceName native error:', e);
      }
    }
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/iPhone|iPad/.test(ua)) return 'Apple iPhone';
    if (/Mac/.test(ua)) return 'Apple Mac';
    if (/Win/.test(ua)) return 'Windows PC';
    if (/Linux/.test(ua)) return 'Linux Device';
    return 'Veena Listener';
  }

  destroy() {
    this.isInitialized = false;
    this.initEpoch++;
    this.stopAudioKeepAlive();
    if (this.webNotifTimer) {
      clearTimeout(this.webNotifTimer);
      this.webNotifTimer = 0;
    }
    if (this.activeWebNotif) {
      try { this.activeWebNotif.close(); } catch {}
      this.activeWebNotif = null;
    }
    this.actionHandlers = {};
    this.currentTrackInfo = null;
    this.lastPosSyncTs = 0;
    this.lastNativeAction = { action: '', ts: 0 };
    try { this.nativeListenerHandle?.remove?.(); } catch {}
    this.nativeListenerHandle = null;
    try { this.chargingListenerHandle?.remove?.(); } catch {}
    this.chargingListenerHandle = null;
    this.chargingListeners.clear();
    if (this.mediaActionWindowHandler) {
      window.removeEventListener('veena:media_action', this.mediaActionWindowHandler);
      this.mediaActionWindowHandler = null;
    }
    if (this.visibilityChangeHandler) {
      document.removeEventListener('visibilitychange', this.visibilityChangeHandler);
      this.visibilityChangeHandler = null;
    }
    if (this.pageHideHandler) {
      window.removeEventListener('pagehide', this.pageHideHandler);
      this.pageHideHandler = null;
    }
    if (this.swMessageHandler && typeof navigator !== 'undefined' && 'serviceWorker' in navigator) {
      navigator.serviceWorker.removeEventListener('message', this.swMessageHandler);
      this.swMessageHandler = null;
    }
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.hide().catch(() => {});
    }
  }
}

export const mediaNotificationService = new MediaNotificationService();
