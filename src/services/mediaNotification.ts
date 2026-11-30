// ============================================================
// VEENA — Media Notification Service
// Handles Service Worker registration, native Android Media Notification
// plugin bridge, background audio keep-alive, and lock screen Now Playing sync.
// ============================================================

import { registerPlugin, Capacitor } from '@capacitor/core';
import { engine } from './audioEngine';

interface MediaNotificationPluginType {
  show(options: {
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    isPlaying: boolean;
    positionMs?: number;
    durationMs?: number;
  }): Promise<void>;
  updatePlaybackState(options: {
    isPlaying: boolean;
    positionMs: number;
  }): Promise<void>;
  openWifiSettings(): Promise<void>;
  openHotspotSettings(): Promise<void>;
  openAppSettings(): Promise<void>;
  getDeviceIp(): Promise<{ ip: string; networkType?: string; isWifiOrHotspotActive?: boolean }>;
  findPartyHost(options: { code: string }): Promise<{ found: boolean; hostIp: string; hostName: string }>;
  startPartyServer(options?: { port?: number }): Promise<{ started: boolean; port: number }>;
  stopPartyServer(): Promise<{ stopped: boolean }>;
  isPartyServerRunning(): Promise<{ running: boolean }>;
  requestCameraPermission(): Promise<{ granted: boolean }>;
  hasCameraPermission(): Promise<{ granted: boolean }>;
  setScreenOrientation(options: { orientation: 'landscape' | 'portrait' | 'unspecified' }): Promise<void>;
  setImmersiveMode(options: { enable: boolean }): Promise<void>;
  getLocalAudioTracks(): Promise<{ permissionDenied: boolean; tracks: any[]; count: number }>;
  requestStoragePermissions(): Promise<{ granted: boolean; requested?: boolean }>;
  getAudioOutputRoute(): Promise<{ route: string; defaultLatencyMs: number }>;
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
  addListener(
    eventName: 'onMediaAction',
    listenerFunc: (data: { action: 'play' | 'pause' | 'next' | 'prev' | 'seek'; positionMs?: number }) => void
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
    await this.registerServiceWorker();
    await this.requestNotificationPermission();
    this.setupVisibilityHandlers();
    this.setupNativeListeners();
    console.log('[VEENA Notifications] Media notification service ready');
  }

  // ---- Native Android Action Listeners --------------------------------------

  private setupNativeListeners() {
    if (!Capacitor.isNativePlatform()) return;
    try {
      NativeMediaNotification.addListener('onMediaAction', (data) => {
        console.log('[VEENA Notifications] Received native action:', data.action);
        switch (data.action) {
          case 'play':
            engine.play();
            break;
          case 'pause':
            engine.pause();
            break;
          case 'next':
            engine.next();
            break;
          case 'prev':
            engine.prev();
            break;
          case 'seek':
            if (data.positionMs !== undefined) {
              engine.seekToTime(data.positionMs / 1000);
            }
            break;
        }
      });
    } catch (err) {
      console.warn('[VEENA Notifications] Failed to setup native listener:', err);
    }
  }

  // ---- Service Worker -------------------------------------------------------

  private async registerServiceWorker() {
    if (!('serviceWorker' in navigator)) return;
    try {
      this.swRegistration = await navigator.serviceWorker.register('/sw.js', {
        scope: '/',
      });
      console.log('[VEENA Notifications] Service Worker registered:', this.swRegistration.scope);

      // Listen for SW messages
      navigator.serviceWorker.addEventListener('message', (event) => {
        const { type } = event.data || {};
        if (type === 'PONG') {
          console.log('[VEENA Notifications] SW heartbeat OK');
        }
      });
    } catch (err) {
      console.warn('[VEENA Notifications] SW registration failed:', err);
    }
  }

  // ---- Notification Permission ----------------------------------------------

  private async requestNotificationPermission() {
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
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') {
        // App returned to foreground — stop keep-alive pings
        this.stopAudioKeepAlive();
      } else {
        // App went to background — start audio keep-alive if music is playing
        if (engine.isPlaying) {
          this.startAudioKeepAlive();
        }
      }
    });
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

  notifyTrackChange(track: {
    id: string;
    title: string;
    artist: string;
    album: string;
    artworkUrl: string;
    duration: number;
  }, isPlaying = true, positionSec = 0, durationSec = 0) {
    const dur = Math.round((durationSec || track.duration || 180) * 1000);
    const pos = Math.round(positionSec * 1000);

    this.currentTrackInfo = {
      title: track.title,
      artist: track.artist,
      album: track.album,
      artworkUrl: track.artworkUrl,
      isPlaying,
      durationMs: dur,
    };

    // 1. Post to native Android media notification (MediaStyle in notification shade & lockscreen)
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.show({
        title: track.title,
        artist: track.artist,
        album: track.album || 'VEENA Music',
        artworkUrl: track.artworkUrl,
        isPlaying,
        positionMs: pos,
        durationMs: dur,
      }).catch((err) => console.warn('[VEENA Notifications] Native show error:', err));
    }

    // 2. Post to Service Worker (only if available in secure context)
    if (typeof navigator !== 'undefined' && 'serviceWorker' in navigator && navigator.serviceWorker?.controller) {
      navigator.serviceWorker.controller.postMessage({
        type: 'TRACK_UPDATE',
        track,
      });
    }
  }

  /** Update playback state (play/pause toggle or live position) on the active notification */
  syncPlayState(isPlaying: boolean, positionSec = 0) {
    if (!this.currentTrackInfo) return;
    this.currentTrackInfo.isPlaying = isPlaying;

    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.updatePlaybackState({
        isPlaying,
        positionMs: Math.round(positionSec * 1000),
      }).catch(() => {});
    }
  }

  /** Periodic lightweight sync of current playback position to native lock screen */
  updatePlaybackPosition(positionSec: number, isPlaying: boolean) {
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.updatePlaybackState({
        isPlaying,
        positionMs: Math.round(positionSec * 1000),
      }).catch(() => {});
    }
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

  // ---- Show a system notification for new track (web only, as supplement) ---

  showTrackNotification(title: string, artist: string, artworkUrl: string) {
    if (Capacitor.isNativePlatform()) return; // Native already handled by MediaNotificationPlugin
    if (this.notificationPermission !== 'granted') return;
    if (!('Notification' in window)) return;

    // Don't show if page is visible — notification would be redundant
    if (document.visibilityState === 'visible') return;

    try {
      const notif = new Notification(`♪ ${title}`, {
        body: artist,
        icon: artworkUrl,
        badge: artworkUrl,
        silent: true,
        tag: 'veena-now-playing',
      });

      // Auto-dismiss after 5 seconds
      setTimeout(() => notif.close(), 5000);

      // Clicking the notification brings the app to foreground
      notif.addEventListener('click', () => {
        window.focus();
        notif.close();
      });
    } catch (_) {}
  }

  async getNetworkDetails(): Promise<{ ip: string; networkType: 'wifi' | 'hotspot' | 'cellular' | 'none'; isWifiOrHotspotActive: boolean }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getDeviceIp();
        const ip = res?.ip || '';
        const isWifiOrHotspotActive = res?.isWifiOrHotspotActive ?? (!!ip && ip !== '127.0.0.1');
        const networkType = (res?.networkType as any) || (isWifiOrHotspotActive ? 'wifi' : 'none');
        return { ip, networkType, isWifiOrHotspotActive };
      } catch (e) {
        console.warn('[VEENA] getNetworkDetails error:', e);
      }
    }
    const isOnline = typeof navigator !== 'undefined' ? navigator.onLine : true;
    return {
      ip: typeof window !== 'undefined' && window.location.hostname && window.location.hostname !== 'localhost' ? window.location.hostname : '',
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
            try {
              const res = await fetch(`http://${ip}:8765/api/party/room?code=${code}`, {
                signal: AbortSignal.timeout(450),
              });
              if (res.ok) {
                const data = await res.json();
                if (data.found) {
                  return { found: true, hostIp: ip, hostName: data.hostName };
                }
              }
            } catch (_) {}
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

  async getLocalAudioTracks(): Promise<{ permissionDenied: boolean; tracks: any[]; count: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        return await NativeMediaNotification.getLocalAudioTracks();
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

  async getAudioOutputRoute(): Promise<{ route: string; defaultLatencyMs: number }> {
    if (Capacitor.isNativePlatform()) {
      try {
        const res = await NativeMediaNotification.getAudioOutputRoute();
        return {
          route: res.route || 'speaker',
          defaultLatencyMs: res.defaultLatencyMs ?? 0,
        };
      } catch (e) {
        console.warn('[VEENA] getAudioOutputRoute native error:', e);
      }
    }
    return { route: 'speaker', defaultLatencyMs: 0 };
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
    this.stopAudioKeepAlive();
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.hide().catch(() => {});
    }
  }
}

export const mediaNotificationService = new MediaNotificationService();
