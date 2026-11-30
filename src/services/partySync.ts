// ============================================================================
// VEENA SYNC — VSP (Veena Sync Protocol) Master Client
// Part of Flare Acoustic Engine: V-Clock, V-Phase, and V-Lock Matrix
// Sub-millisecond synchronized audio playback across Wi-Fi / Hotspot / LAN
// ============================================================================

import type { PartyRoom, PartyPeer, Track } from '@/types/music';
import { vClock, type VClockStats } from './vClock';
import { vPhase } from './vPhase';
import { vLock } from './vLock';
import { mediaNotificationService } from './mediaNotification';

export type PartyRole = 'host' | 'guest' | 'none';
export type PartyConnectionState = 'idle' | 'connecting' | 'connected' | 'reconnecting' | 'error';

export type PartyEvent =
  | { type: 'room_state'; room: PartyRoom }
  | { type: 'play_scheduled'; scheduledAt: number; position: number; track: Track }
  | { type: 'pause'; serverTime: number; position?: number }
  | { type: 'seek'; position: number; scheduledAt?: number }
  | { type: 'track_changed'; track: Track; queueIndex: number; position: number; scheduledAt: number }
  | { type: 'queue_synced'; queue: Track[]; currentTrackIndex: number; currentTrack: Track }
  | { type: 'queue_update'; track: Track }
  | { type: 'peer_joined'; peer: PartyPeer }
  | { type: 'peer_left'; peerId: string }
  | { type: 'peer_updated'; peer: PartyPeer }
  | { type: 'ntp_response'; t0: number; t1: number; t2: number }
  | { type: 'dj_democracy_changed'; enabled: boolean }
  | { type: 'connection_state'; state: PartyConnectionState }
  | { type: 'error'; message: string };

type PartyEventCallback = (event: PartyEvent) => void;

const WS_PORT = 8765;
const MAX_RECONNECT_ATTEMPTS = 6;
const RECONNECT_BASE_MS = 1500;

export class PartySyncClient {
  private ws: WebSocket | null = null;
  private role: PartyRole = 'none';

  private calibrationInterval: ReturnType<typeof setInterval> | null = null;
  private onEvent?: PartyEventCallback;

  // Connection management
  private hostIp = '';
  private roomCode_ = '';
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = false;
  private connectionState: PartyConnectionState = 'idle';

  // Anti-Hunting Drift correction
  private driftCorrectionTimer: ReturnType<typeof setInterval> | null = null;

  // Arbitration: Host toggle for whether guests can control playback
  public djDemocracy = false;
  public suppressNextBroadcast = false;

  public get roomCode() { return this.roomCode_; }
  public get currentHostIp() { return this.hostIp; }
  public peers: PartyPeer[] = [];

  // ---- Public API ----------------------------------------------------------------

  connect(hostIp: string, role: PartyRole, roomCode: string, cb: PartyEventCallback) {
    // Clean up any existing connection first
    this._cleanup(false);
    vClock.reset();
    vPhase.reset();

    this.role = role;
    this.hostIp = hostIp;
    this.roomCode_ = roomCode;
    this.onEvent = cb;
    this.shouldReconnect = true;
    this.reconnectAttempts = 0;

    this._openSocket();
  }

  disconnect() {
    this.shouldReconnect = false;
    this.role = 'none';
    this.hostIp = '';
    this.roomCode_ = '';
    this.peers = [];
    vClock.reset();
    vPhase.reset();
    this._cleanup(true);
    this._setConnectionState('idle');
  }

  async checkHostRoom(hostIp: string, roomCode: string): Promise<{ found: boolean; hostName?: string }> {
    try {
      const res = await fetch(`http://${hostIp}:${WS_PORT}/api/party/room?code=${roomCode}`, {
        signal: AbortSignal.timeout(800),
      });
      if (res.ok) {
        const data = await res.json();
        return { found: !!data.found, hostName: data.hostName };
      }
    } catch (_) {}
    return { found: false };
  }

  toggleDjDemocracy(enabled: boolean) {
    this.djDemocracy = enabled;
    this.send({ type: 'set_dj_democracy', enabled });
  }

  // ---- Broadcast Actions ---------------------------------------------------

  broadcastPlay(track: Track, positionSeconds: number): number {
    // Schedule 250ms in the future so all devices buffer and start at the exact same epoch millisecond
    const scheduledAt = this.serverNow() + 250;
    this.send({ type: 'broadcast_play', track, position: positionSeconds, scheduledAt });
    return scheduledAt;
  }

  broadcastPause() {
    this.send({ type: 'broadcast_pause', serverTime: this.serverNow() });
  }

  broadcastSeek(positionSeconds: number) {
    this.send({ type: 'broadcast_seek', position: positionSeconds });
  }

  broadcastQueue(track: Track) {
    this.send({ type: 'broadcast_queue', track });
  }

  requestNext() {
    this.send({ type: 'request_next' });
  }

  requestPrev() {
    this.send({ type: 'request_prev' });
  }

  syncQueue(queue: Track[], currentTrackIndex = 0) {
    this.send({ type: 'sync_queue', queue, currentTrackIndex });
  }

  updateName(name: string) {
    try {
      localStorage.setItem('veena_party_user_name', name);
    } catch (_) {}
    this.send({ type: 'update_name', name });
  }

  // ---- Atomic V-Clock Diagnostics -------------------------------------------

  /** Current estimated server time in ms with sub-millisecond precision */
  serverNow(): number {
    if (this.role === 'host') {
      return Date.now();
    }
    return vClock.isCalibrated ? vClock.now() : Date.now() + this.clockOffset;
  }

  /** Kalman-filtered clock offset: server_time - client_time (ms) */
  get clockOffset(): number {
    return Math.round(vClock.offsetMs * 10) / 10;
  }

  /** Network round-trip latency in ms */
  get lagMs(): number {
    return Math.round(vClock.rttMs * 10) / 10;
  }

  /** Residual drift metric in ms */
  get driftMs(): number {
    return Math.round(Math.abs(vClock.offsetMs));
  }

  /** Real-time statistics from V-Clock filter matrix */
  get vClockStats(): VClockStats {
    return vClock.getStats();
  }

  get isConnected(): boolean {
    return this.connectionState === 'connected';
  }

  // ---- Scheduled Playback & Anti-Hunting PLL ---------------------------------

  schedulePlayback(audioEl: HTMLAudioElement, positionSeconds: number, scheduledAt: number) {
    const msUntilPlay = scheduledAt - this.serverNow();
    if (msUntilPlay < 0) {
      audioEl.currentTime = positionSeconds + Math.abs(msUntilPlay) / 1000;
      audioEl.play().catch(() => {});
      return;
    }
    audioEl.currentTime = positionSeconds;
    setTimeout(() => {
      audioEl.play().catch(() => {});
      this._startDriftCorrection(audioEl, scheduledAt, positionSeconds);
    }, Math.max(0, msUntilPlay - 20));
  }

  // ---- Internal Connection ---------------------------------------------------

  private _openSocket() {
    let resolvedHost = this.hostIp;
    if (!resolvedHost || resolvedHost === 'localhost' || resolvedHost === '127.0.0.1') {
      if (typeof window !== 'undefined' &&
          window.location.hostname &&
          window.location.hostname !== 'localhost' &&
          window.location.hostname !== '127.0.0.1') {
        resolvedHost = window.location.hostname;
      }
    }
    if (!resolvedHost) resolvedHost = '127.0.0.1';

    const url = `ws://${resolvedHost}:${WS_PORT}`;
    this._setConnectionState('connecting');

    try {
      this.ws = new WebSocket(url);
    } catch (e) {
      this._handleDisconnect('Failed to open WebSocket');
      return;
    }

    this.ws.onopen = async () => {
      this.reconnectAttempts = 0;
      this._setConnectionState('connected');
      let userName = '';
      try {
        const saved = localStorage.getItem('veena_party_user_name');
        if (saved && saved.trim()) userName = saved.trim();
      } catch (_) {}

      if (!userName) {
        try {
          userName = await mediaNotificationService.getDeviceName();
        } catch (_) {}
      }
      if (!userName) userName = this._getDeviceName();

      this.send({ type: 'join', role: this.role, code: this.roomCode_, name: userName });
      this._startCalibration();
    };

    this.ws.onmessage = (e) => {
      try {
        const msg = JSON.parse(String(e.data));
        this._handleMessage(msg);
      } catch {}
    };

    this.ws.onclose = () => {
      this._handleDisconnect('Disconnected from party');
    };

    this.ws.onerror = () => {
      // onerror handled in onclose
    };
  }

  private _handleDisconnect(reason: string) {
    this._cleanup(false);

    if (!this.shouldReconnect || this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this._setConnectionState('error');
      this.onEvent?.({ type: 'error', message: reason });
      return;
    }

    this.reconnectAttempts++;
    const delay = Math.min(RECONNECT_BASE_MS * Math.pow(1.5, this.reconnectAttempts - 1), 15000);
    this._setConnectionState('reconnecting');

    this.reconnectTimer = setTimeout(() => {
      if (this.shouldReconnect) {
        this._openSocket();
      }
    }, delay);
  }

  private _setConnectionState(state: PartyConnectionState) {
    if (this.connectionState === state) return;
    this.connectionState = state;
    this.onEvent?.({ type: 'connection_state', state });
  }

  // ---- V-Clock Kalman Calibration Burst ---------------------------------------

  private _startCalibration() {
    if (this.calibrationInterval) clearInterval(this.calibrationInterval);

    // Initial 10-ping microburst at 100ms intervals to converge the Kalman state
    let count = 0;
    const rapidPing = () => {
      if (count++ < 10) {
        this._sendNtpPing();
        setTimeout(rapidPing, 100);
      } else {
        // Continuous maintenance every 4 seconds
        this.calibrationInterval = setInterval(() => this._sendNtpPing(), 4000);
      }
    };
    rapidPing();
  }

  private _sendNtpPing() {
    this.send({ type: 'ntp_ping', t0: Date.now() });
  }

  private _handleNtpResponse(t0: number, t1: number, t2: number) {
    const t3 = Date.now();
    vClock.ingestSample({ t0, t1, t2, t3 });
  }

  // ---- Message Handling & Stream URL Resolution ------------------------------

  private _handleMessage(msg: any) {
    if (msg.type === 'error') {
      if (msg.code !== 'DJ_DEMOCRACY_DISABLED') {
        this.shouldReconnect = false;
        this._setConnectionState('error');
      }
      this.onEvent?.({ type: 'error', message: msg.message || 'Error from party server' });
      return;
    }

    if (msg.type === 'ntp_response') {
      this._handleNtpResponse(Number(msg.t0) || 0, Number(msg.t1) || 0, Number(msg.t2) || 0);
      return;
    }

    if (msg.type === 'dj_democracy_changed') {
      this.djDemocracy = !!msg.enabled;
      this.onEvent?.({ type: 'dj_democracy_changed', enabled: this.djDemocracy });
      return;
    }

    // Resolve offline stream & artwork URLs for guests: if track streams from host loopback,
    // rewrite it to host's reachable Wi-Fi IP so the guest can fetch audio and artwork directly
    if (this.role === 'guest' && this.hostIp) {
      if (msg.track) this._rewriteLocalUrls(msg.track);
      if (msg.room?.currentTrack) this._rewriteLocalUrls(msg.room.currentTrack);
      if (Array.isArray(msg.queue)) msg.queue.forEach((t: any) => this._rewriteLocalUrls(t));
      if (Array.isArray(msg.room?.queue)) msg.room.queue.forEach((t: any) => this._rewriteLocalUrls(t));
    }

    if (msg.type === 'room_state' && msg.room) {
      if (typeof msg.room.djDemocracy === 'boolean') {
        this.djDemocracy = msg.room.djDemocracy;
      }
      this.peers = (msg.room.peers || []).filter((p: PartyPeer) => !p.isHost);
    } else if (msg.type === 'peer_joined' && msg.peer) {
      const p = msg.peer as PartyPeer;
      if (!p.isHost && !this.peers.some((x) => x.id === p.id)) {
        this.peers = [...this.peers, p];
      }
    } else if (msg.type === 'peer_left' && msg.peerId) {
      this.peers = this.peers.filter((p) => p.id !== msg.peerId);
    } else if (msg.type === 'peer_updated' && msg.peer) {
      const p = msg.peer as PartyPeer;
      this.peers = this.peers.map((x) => (x.id === p.id ? { ...x, ...p } : x));
    } else if (msg.type === 'broadcast_play') {
      this.onEvent?.({
        type: 'play_scheduled',
        scheduledAt: msg.scheduledAt || (this.serverNow() + 300),
        position: msg.position || 0,
        track: msg.track,
      });
      return;
    } else if (msg.type === 'broadcast_pause') {
      this.onEvent?.({
        type: 'pause',
        serverTime: msg.serverTime || this.serverNow(),
      });
      return;
    } else if (msg.type === 'broadcast_seek') {
      this.onEvent?.({
        type: 'seek',
        position: msg.position || 0,
      });
      return;
    } else if (msg.type === 'broadcast_queue') {
      this.onEvent?.({
        type: 'queue_update',
        track: msg.track,
      });
      return;
    } else if (msg.type === 'track_changed') {
      this.onEvent?.({
        type: 'track_changed',
        track: msg.track,
        queueIndex: msg.queueIndex ?? 0,
        position: msg.position || 0,
        scheduledAt: msg.scheduledAt || (this.serverNow() + 350),
      });
      return;
    } else if (msg.type === 'queue_synced') {
      this.onEvent?.({
        type: 'queue_synced',
        queue: msg.queue || [],
        currentTrackIndex: msg.currentTrackIndex ?? 0,
        currentTrack: msg.currentTrack,
      });
      return;
    }
    this.onEvent?.(msg);
  }

  private send(payload: object) {
    if (this.ws?.readyState === WebSocket.OPEN) {
      this.ws.send(JSON.stringify(payload));
    }
  }

  private _cleanup(closeWs: boolean) {
    if (this.calibrationInterval) {
      clearInterval(this.calibrationInterval);
      this.calibrationInterval = null;
    }
    if (this.driftCorrectionTimer) {
      clearInterval(this.driftCorrectionTimer);
      this.driftCorrectionTimer = null;
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (closeWs && this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws.close();
      this.ws = null;
    } else if (this.ws) {
      this.ws.onclose = null;
      this.ws.onerror = null;
      this.ws = null;
    }
  }

  // ---- V-Phase Anti-Hunting Adaptive Drift Engine ----------------------------

  startEngineDriftCorrection(
    engine: { currentTime: number; setPlaybackRate: (r: number) => void; seekToTime: (t: number) => void; isPlaying: boolean },
    startedAt: number,
    startPos: number
  ) {
    if (this.driftCorrectionTimer) clearInterval(this.driftCorrectionTimer);
    vPhase.reset();

    this.driftCorrectionTimer = setInterval(() => {
      if (!engine.isPlaying) return;
      const rawExpectedPos = startPos + (this.serverNow() - startedAt) / 1000;
      // Advance target playhead by detected hardware route latency (Bluetooth A2DP, etc.)
      const compensatedTarget = vLock.applyCompensation(rawExpectedPos);

      // Compute deadband-filtered slew rate adjustment
      const adj = vPhase.computeAdjustment(engine.currentTime, compensatedTarget, performance.now());

      if (adj.action === 'hard_seek' && adj.seekTargetSeconds !== undefined) {
        engine.seekToTime(adj.seekTargetSeconds);
        engine.setPlaybackRate(1.0);
      } else if (adj.action === 'slew') {
        engine.setPlaybackRate(adj.playbackRate);
      } else {
        // 'none': within ±2ms atomic lock deadband
        engine.setPlaybackRate(1.0);
      }
    }, 250);
  }

  private _startDriftCorrection(audioEl: HTMLAudioElement, startedAt: number, startPos: number) {
    if (this.driftCorrectionTimer) clearInterval(this.driftCorrectionTimer);
    vPhase.reset();

    this.driftCorrectionTimer = setInterval(() => {
      if (audioEl.paused) return;
      const rawExpectedPos = startPos + (this.serverNow() - startedAt) / 1000;
      const compensatedTarget = vLock.applyCompensation(rawExpectedPos);
      const adj = vPhase.computeAdjustment(audioEl.currentTime, compensatedTarget, performance.now());

      if (adj.action === 'hard_seek' && adj.seekTargetSeconds !== undefined) {
        audioEl.currentTime = adj.seekTargetSeconds;
        audioEl.playbackRate = 1.0;
      } else if (adj.action === 'slew') {
        audioEl.playbackRate = adj.playbackRate;
      } else {
        audioEl.playbackRate = 1.0;
      }
    }, 250);
  }

  stopDriftCorrection() {
    if (this.driftCorrectionTimer) {
      clearInterval(this.driftCorrectionTimer);
      this.driftCorrectionTimer = null;
    }
  }

  private _rewriteLocalUrls(track: any) {
    if (!track || !this.hostIp || this.role !== 'guest') return;
    const host = this.hostIp;
    if (track.streamUrl && (track.streamUrl.includes('127.0.0.1') || track.streamUrl.includes('localhost'))) {
      track.streamUrl = track.streamUrl.replace(/127\.0\.0\.1|localhost/, host);
    }
    if (track.artworkUrl && (track.artworkUrl.includes('127.0.0.1') || track.artworkUrl.includes('localhost'))) {
      track.artworkUrl = track.artworkUrl.replace(/127\.0\.0\.1|localhost/, host);
    }
    if (track.artwork && (track.artwork.includes('127.0.0.1') || track.artwork.includes('localhost'))) {
      track.artwork = track.artwork.replace(/127\.0\.0\.1|localhost/, host);
    }
  }

  private _getDeviceName() {
    let base = 'Listener';
    const ua = typeof navigator !== 'undefined' ? navigator.userAgent : '';
    if (/android/i.test(ua)) base = 'Android';
    else if (/iPhone|iPad/.test(ua)) base = 'Apple';
    else if (/Mac/.test(ua)) base = 'Mac';
    else if (/Win/.test(ua)) base = 'Windows';
    const num = Math.floor(100 + Math.random() * 900);
    return `${base} #${num}`;
  }
}

export const partyClient = new PartySyncClient();
