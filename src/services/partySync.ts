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
  | { type: 'prepare_track'; barrierId: string; track: Track; queueIndex?: number; position: number; timeoutMs: number }
  | { type: 'play_scheduled'; scheduledAt: number; position: number; track: Track; barrierId?: string; generation?: number }
  | { type: 'pause'; serverTime: number; position?: number; generation?: number }
  | { type: 'seek'; position: number; scheduledAt?: number; generation?: number }
  | { type: 'track_changed'; track: Track; queueIndex: number; position: number; scheduledAt: number; generation?: number }
  | { type: 'queue_synced'; queue: Track[]; currentTrackIndex: number; currentTrack: Track }
  | { type: 'queue_update'; track: Track; requestedBy?: string }
  | { type: 'host_phase_beacon'; track: Track | null; currentTrackIndex: number; isPlaying: boolean; position: number; anchorServerTime: number; generation?: number }
  | { type: 'request_acoustic_chirp' }
  | { type: 'acoustic_ping'; triggerAtServerMs: number }
  | { type: 'peer_joined'; peer: PartyPeer }
  | { type: 'peer_left'; peerId: string }
  | { type: 'peer_updated'; peer: PartyPeer }
  | { type: 'ntp_response'; t0: number; t1: number; t2: number }
  | { type: 'dj_democracy_changed'; enabled: boolean }
  | { type: 'connection_state'; state: PartyConnectionState }
  | { type: 'error'; code?: string; message: string };

type PartyEventCallback = (event: PartyEvent) => void;

const WS_PORT = 8765;
const MAX_RECONNECT_ATTEMPTS = 15;
const RECONNECT_BASE_MS = 800;

export class PartySyncClient {
  private ws: WebSocket | null = null;
  private role: PartyRole = 'none';

  private calibrationInterval: ReturnType<typeof setInterval> | null = null;
  private rapidPingTimer: ReturnType<typeof setTimeout> | null = null;
  private recalBurstTimer: ReturnType<typeof setTimeout> | null = null;
  private scheduleTimer: ReturnType<typeof setTimeout> | null = null;
  private hostLockDebounce: ReturnType<typeof setTimeout> | null = null;
  private onEvent?: PartyEventCallback;

  // Connection management
  private hostIp = '';
  private hostPort = WS_PORT;
  private roomCode_ = '';
  private reconnectAttempts = 0;
  private reconnectTimer: ReturnType<typeof setTimeout> | null = null;
  private shouldReconnect = false;
  private connectionState: PartyConnectionState = 'idle';
  private _socketEpoch = 0;
  private _fallbackAudioEl: HTMLAudioElement | null = null;
  private djDemocracyListeners = new Set<(enabled: boolean) => void>();

  // Anti-Hunting Drift correction & Host Continuous Phase Beacon
  private driftCorrectionTimer: ReturnType<typeof setInterval> | null = null;
  private hostBeaconTimer: ReturnType<typeof setInterval> | null = null;
  private vLockUnsub: (() => void) | null = null;
  private hostOffsetUnsub: (() => void) | null = null;
  private calibrationWaitTimer: ReturnType<typeof setTimeout> | null = null;
  private calibrationWaitResolve: (() => void) | null = null;
  private activeDriftCtx: {
    engine: {
      currentTime: number;
      setPlaybackRate: (r: number) => void;
      seekToTime: (t: number) => void;
      isPlaying: boolean;
      currentTrack?: { id: string } | null;
      getHardwareOutputDelayMs?: () => number;
      getEffectiveAudioTargetOffsetSeconds?: () => number;
      isDelayNodeHandlingCompensation?: () => boolean;
      getActiveDelayNodeMs?: () => number;
      getActiveDspTrimMs?: () => number;
    };
    startedAt: number;
    startPos: number;
    trackId?: string;
  } | null = null;

  public lastHostSnapshot: {
    track: Track | null;
    queueIndex: number;
    isPlaying: boolean;
    position: number;
    anchorServerTime: number;
  } | null = null;

  public lastRoomGeneration = 0;
  private _lastDriftErrMs = 0;
  private _lastDacDelayMs = 0;
  private _lastReportedLagMs = -1;

  // Arbitration: Host toggle for whether guests can control playback
  public djDemocracy = false;

  public get roomCode() { return this.roomCode_; }
  public get currentHostIp() { return this.hostIp; }
  public peers: PartyPeer[] = [];

  // ---- Public API ----------------------------------------------------------------

  public parseHostAndPort(raw: string): { host: string; port: number } {
    let cleaned = (raw || '').trim();
    cleaned = cleaned.replace(/^(https?|wss?):\/\//i, '');
    const slashIdx = cleaned.search(/[/?#]/);
    if (slashIdx !== -1) cleaned = cleaned.slice(0, slashIdx);
    let port = WS_PORT;
    const colonMatch = cleaned.match(/^([^:]+):(\d{1,5})$/);
    if (colonMatch) {
      const parsedPort = Number(colonMatch[2]);
      if (parsedPort >= 1 && parsedPort <= 65535) {
        cleaned = colonMatch[1];
        port = parsedPort;
      }
    }
    return { host: cleaned, port };
  }

  connect(hostIp: string, role: PartyRole, roomCode: string, cb: PartyEventCallback) {
    // Clean up any existing connection first
    this._cleanup(true);
    vClock.reset();
    vPhase.reset();

    const parsed = this.parseHostAndPort(hostIp);
    this.role = role;
    this.hostIp = parsed.host || hostIp.trim();
    this.hostPort = parsed.port;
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
    this.hostPort = WS_PORT;
    this.roomCode_ = '';
    this._setDjDemocracyLocal(false);
    this.peers = [];
    this.lastHostSnapshot = null;
    vClock.reset();
    vPhase.reset();
    this._cleanup(true);
    this._setConnectionState('idle');
  }

  private _setDjDemocracyLocal(enabled: boolean) {
    this.djDemocracy = enabled;
    this.djDemocracyListeners.forEach((cb) => {
      try { cb(enabled); } catch {}
    });
  }

  public subscribeDjDemocracy(cb: (enabled: boolean) => void): () => void {
    this.djDemocracyListeners.add(cb);
    return () => {
      this.djDemocracyListeners.delete(cb);
    };
  }

  async checkHostRoom(hostIp: string, roomCode: string): Promise<{ found: boolean; hostName?: string }> {
    const parsed = this.parseHostAndPort(hostIp);
    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    const tid = ac ? setTimeout(() => ac.abort(), 800) : null;
    try {
      const res = await fetch(`http://${parsed.host}:${parsed.port}/api/party/room?code=${encodeURIComponent(roomCode)}`, {
        signal: ac?.signal,
      });
      if (res.ok) {
        const data = await res.json();
        return { found: !!data.found, hostName: data.hostName };
      }
    } catch (_) {}
    finally { if (tid) clearTimeout(tid); }
    return { found: false };
  }

  toggleDjDemocracy(enabled: boolean) {
    this._setDjDemocracyLocal(enabled);
    this.send({ type: 'set_dj_democracy', enabled });
  }

  // ---- Broadcast Actions ---------------------------------------------------

  private _sanitizeTrackForRoom(track: Track): Track {
    const clean: Track = { ...track };
    if (clean.offlineBlob) delete clean.offlineBlob;
    // Direct googlevideo.com URLs are IP- and UA-locked to the resolving device; let peers resolve for themselves
    if (clean.ytVideoId && clean.streamUrl && clean.streamUrl.includes('googlevideo.com')) {
      delete clean.streamUrl;
    }
    return clean;
  }

  prepareTrack(track: Track, positionSeconds = 0, queueIndex?: number): string {
    const barrierId = `b_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`;
    this.send({
      type: 'prepare_track',
      code: this.roomCode_,
      barrierId,
      track: this._sanitizeTrackForRoom(track),
      position: Math.max(0, positionSeconds),
      ...(typeof queueIndex === 'number' ? { queueIndex } : {}),
    });
    return barrierId;
  }

  sendReadyAck(barrierId: string, minLeadMs = 140) {
    this.send({
      type: 'ready_ack',
      code: this.roomCode_,
      barrierId,
      minLeadMs: Math.round(minLeadMs),
    });
  }

  syncHostState(
    track: Track | null,
    queue: Track[],
    currentTrackIndex: number,
    isPlaying: boolean,
    positionSeconds: number
  ) {
    this.send({
      type: 'host_sync_state',
      code: this.roomCode_,
      track: track ? this._sanitizeTrackForRoom(track) : null,
      queue: queue.map((t) => this._sanitizeTrackForRoom(t)),
      currentTrackIndex,
      isPlaying,
      position: Math.max(0, positionSeconds),
      anchorServerTime: this.serverNow(),
    });
  }

  broadcastPlay(track: Track, positionSeconds: number, scheduledAtOverride?: number): number {
    // Schedule 550ms in the future so devices pre-fill the 500ms DSP delay line and align on the exact beat
    const scheduledAt = scheduledAtOverride ?? (this.serverNow() + 550);
    this.send({ type: 'broadcast_play', track: this._sanitizeTrackForRoom(track), position: Math.max(0, positionSeconds), scheduledAt });
    return scheduledAt;
  }

  broadcastPause(positionSeconds?: number) {
    this.send({
      type: 'broadcast_pause',
      serverTime: this.serverNow(),
      ...(positionSeconds !== undefined ? { position: Math.max(0, positionSeconds) } : {}),
    });
  }

  broadcastSeek(positionSeconds: number) {
    this.send({
      type: 'broadcast_seek',
      position: Math.max(0, positionSeconds),
      serverTime: this.serverNow(),
    });
  }

  broadcastQueue(track: Track) {
    this.send({ type: 'broadcast_queue', track: this._sanitizeTrackForRoom(track) });
  }

  requestAddQueue(track: Track, requestedBy?: string) {
    let name = requestedBy;
    if (!name) {
      try { name = localStorage.getItem('veena_party_user_name') || undefined; } catch (_) {}
    }
    this.send({ type: 'request_add_queue', track: this._sanitizeTrackForRoom(track), requestedBy: name || this._getDeviceName() });
  }

  requestSyncState() {
    this.send({ type: 'request_sync_state' });
  }

  requestAcousticChirp() {
    this.send({ type: 'request_acoustic_chirp' });
  }

  sendAcousticPing(triggerAtServerMs: number) {
    this.send({ type: 'acoustic_ping', triggerAtServerMs });
  }

  getLiveSnapshotTarget(): {
    track: Track | null;
    queueIndex: number;
    isPlaying: boolean;
    position: number;
    scheduledAt: number;
  } | null {
    const snap = this.lastHostSnapshot;
    if (!snap) return null;
    if (!snap.isPlaying) {
      return {
        track: snap.track,
        queueIndex: snap.queueIndex,
        isPlaying: false,
        position: Math.max(0, snap.position),
        scheduledAt: this.serverNow(),
      };
    }
    const scheduledAt = this.serverNow() + 65;
    const elapsedSec = Math.max(0, (scheduledAt - snap.anchorServerTime) / 1000);
    return {
      track: snap.track,
      queueIndex: snap.queueIndex,
      isPlaying: true,
      position: Math.max(0, snap.position + elapsedSec),
      scheduledAt,
    };
  }

  startHostBeacon(getState: () => {
    track: Track | null;
    queueIndex: number;
    isPlaying: boolean;
    roomAirPos: number;
  }) {
    this.stopHostBeacon();
    if (this.role !== 'host') return;
    this.hostBeaconTimer = setInterval(() => {
      if (this.role !== 'host' || this.ws?.readyState !== WebSocket.OPEN) return;
      const st = getState();
      if (!st.track || (!st.isPlaying && this.peers.length === 0)) return;
      this.send({
        type: 'host_sync_state',
        beacon: true,
        code: this.roomCode_,
        track: st.track,
        currentTrackIndex: st.queueIndex,
        isPlaying: st.isPlaying,
        position: Math.max(0, st.roomAirPos),
        anchorServerTime: this.serverNow(),
      });
    }, 2000);
  }

  stopHostBeacon() {
    if (this.hostBeaconTimer) {
      clearInterval(this.hostBeaconTimer);
      this.hostBeaconTimer = null;
    }
  }

  requestNext() {
    this.send({ type: 'request_next' });
  }

  requestPrev() {
    this.send({ type: 'request_prev' });
  }

  syncQueue(queue: Track[], currentTrackIndex = 0) {
    this.send({
      type: 'sync_queue',
      queue: queue.map((t) => this._sanitizeTrackForRoom(t)),
      currentTrackIndex,
    });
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
    if (vClock.isCalibrated || vClock.getStats().sampleCount >= 1) return vClock.now();
    return Date.now();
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
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    const msUntilPlay = scheduledAt - this.serverNow();
    if (msUntilPlay < 0) {
      if (audioEl.readyState >= 1) {
        audioEl.currentTime = positionSeconds + Math.abs(msUntilPlay) / 1000;
      }
      audioEl.play().catch(() => {});
      return;
    }
    if (audioEl.readyState >= 1) {
      audioEl.currentTime = positionSeconds;
    }
    this.scheduleTimer = setTimeout(() => {
      this.scheduleTimer = null;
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

    const url = `ws://${resolvedHost}:${this.hostPort || WS_PORT}`;
    this._setConnectionState('connecting');
    const epoch = ++this._socketEpoch;
    let socket: WebSocket;

    try {
      socket = new WebSocket(url);
      this.ws = socket;
    } catch (e) {
      this._handleDisconnect('Failed to open WebSocket');
      return;
    }

    socket.onopen = async () => {
      if (epoch !== this._socketEpoch || this.ws !== socket) {
        try { socket.close(); } catch {}
        return;
      }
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
      if (epoch !== this._socketEpoch || this.ws !== socket) return;
      if (!userName) userName = this._getDeviceName();

      // Wait for fast pre-join NTP clock convergence (~45ms on LAN, capped at 350ms)
      this._startCalibration();
      await this._waitForInitialCalibration(350);

      if (epoch === this._socketEpoch && this.ws === socket && socket.readyState === WebSocket.OPEN) {
        this.send({ type: 'join', role: this.role, code: this.roomCode_, name: userName });
      }
    };

    socket.onmessage = (e) => {
      if (epoch !== this._socketEpoch || this.ws !== socket) return;
      try {
        const msg = JSON.parse(String(e.data));
        this._handleMessage(msg);
      } catch {}
    };

    socket.onclose = () => {
      if (epoch !== this._socketEpoch || this.ws !== socket) return;
      this._handleDisconnect('Disconnected from party');
    };

    socket.onerror = () => {
      // onerror handled in onclose
    };
  }

  private _handleDisconnect(reason: string) {
    this._cleanup(true);

    if (!this.shouldReconnect || this.reconnectAttempts >= MAX_RECONNECT_ATTEMPTS) {
      this._setConnectionState('error');
      this.onEvent?.({ type: 'error', message: reason });
      return;
    }

    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }

    this.reconnectAttempts++;
    const baseDelay = Math.min(RECONNECT_BASE_MS * Math.pow(1.4, this.reconnectAttempts - 1), 10000);
    const delay = Math.round(baseDelay * (0.8 + Math.random() * 0.4));
    this._setConnectionState('reconnecting');

    this.reconnectTimer = setTimeout(() => {
      this.reconnectTimer = null;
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

  private _waitForInitialCalibration(timeoutMs: number): Promise<void> {
    if (vClock.isCalibrated) return Promise.resolve();
    return new Promise((resolve) => {
      this.calibrationWaitResolve = resolve;
      this.calibrationWaitTimer = setTimeout(() => {
        this.calibrationWaitTimer = null;
        const cb = this.calibrationWaitResolve;
        this.calibrationWaitResolve = null;
        cb?.();
      }, timeoutMs);
    });
  }

  private _startCalibration() {
    if (this.calibrationInterval) {
      clearInterval(this.calibrationInterval);
      this.calibrationInterval = null;
    }
    if (this.rapidPingTimer) {
      clearTimeout(this.rapidPingTimer);
      this.rapidPingTimer = null;
    }

    // Initial 8-ping microburst at 25ms intervals for rapid convergence before/during join
    let count = 0;
    const rapidPing = () => {
      this.rapidPingTimer = null;
      if (this.ws?.readyState !== WebSocket.OPEN) return;
      if (count++ < 8) {
        this._sendNtpPing();
        this.rapidPingTimer = setTimeout(rapidPing, count < 4 ? 25 : 80);
      } else {
        // Continuous maintenance every 3.5 seconds
        this.calibrationInterval = setInterval(() => this._sendNtpPing(), 3500);
      }
    };
    rapidPing();
  }

  private _sendNtpPing() {
    this.send({ type: 'ntp_ping', t0: vClock.monotonicNow() });
  }

  private _handleNtpResponse(t0: number, t1: number, t2: number) {
    const t3 = vClock.monotonicNow();
    vClock.ingestSample({ t0, t1, t2, t3 });
    if (vClock.isCalibrated && this.ws?.readyState === WebSocket.OPEN) {
      const lagMs = Math.max(0, Math.round(vClock.rttMs));
      if (this._lastReportedLagMs < 0 || Math.abs(lagMs - this._lastReportedLagMs) >= 3) {
        this._lastReportedLagMs = lagMs;
        this.send({ type: 'latency_report', lagMs });
      }
    }
    if (vClock.consumeRecalibrationNeeded() && !this.rapidPingTimer && this.ws?.readyState === WebSocket.OPEN) {
      // Fast 4-ping burst after OS sleep jump
      if (this.recalBurstTimer) {
        clearTimeout(this.recalBurstTimer);
        this.recalBurstTimer = null;
      }
      let burst = 0;
      const fire = () => {
        this.recalBurstTimer = null;
        if (this.ws?.readyState !== WebSocket.OPEN || burst >= 4) return;
        burst++;
        this._sendNtpPing();
        if (burst < 4) this.recalBurstTimer = setTimeout(fire, 30);
      };
      fire();
    }
    if (vClock.isCalibrated && this.calibrationWaitResolve) {
      if (this.calibrationWaitTimer) {
        clearTimeout(this.calibrationWaitTimer);
        this.calibrationWaitTimer = null;
      }
      const cb = this.calibrationWaitResolve;
      this.calibrationWaitResolve = null;
      cb();
    }
  }

  // ---- Message Handling & Stream URL Resolution ------------------------------

  private _handleMessage(msg: any) {
    if (msg.type === 'error') {
      const recoverableCodes = new Set(['DJ_DEMOCRACY_DISABLED', 'HOST_DISCONNECTED']);
      if (!recoverableCodes.has(msg.code)) {
        this.shouldReconnect = false;
        this._setConnectionState('error');
      }
      this.onEvent?.({
        type: 'error',
        code: typeof msg.code === 'string' ? msg.code : undefined,
        message: msg.message || 'Error from party server',
      });
      return;
    }

    if (msg.type === 'ntp_response') {
      this._handleNtpResponse(Number(msg.t0) || 0, Number(msg.t1) || 0, Number(msg.t2) || 0);
      return;
    }

    if (msg.type === 'dj_democracy_changed') {
      this._setDjDemocracyLocal(!!msg.enabled);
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
      this.reconnectAttempts = 0;
      if (typeof msg.room.djDemocracy === 'boolean') {
        this._setDjDemocracyLocal(msg.room.djDemocracy);
      }
      this.peers = (msg.room.peers || []).filter((p: PartyPeer) => !p.isHost);
      const roomGen = Number(msg.room.playback?.generation) || 0;
      if (roomGen > 0) this.lastRoomGeneration = roomGen;
      this.lastHostSnapshot = {
        track: msg.room.currentTrack || null,
        queueIndex: msg.room.currentTrackIndex ?? 0,
        isPlaying: !!msg.room.playback?.isPlaying,
        position: Number(msg.room.playback?.position) || 0,
        anchorServerTime: Number(msg.room.playback?.anchorServerTime) || this.serverNow(),
      };
    } else if (msg.type === 'host_phase_beacon') {
      const beaconGen = Number(msg.generation) || 0;
      if (beaconGen > 0 && this.lastRoomGeneration > 0 && beaconGen < this.lastRoomGeneration) {
        return;
      }
      if (beaconGen > this.lastRoomGeneration) {
        this.lastRoomGeneration = beaconGen;
      }
      const anchor = Number(msg.anchorServerTime) || this.serverNow();
      const pos = Number(msg.position) || 0;
      const isPlay = !!msg.isPlaying;
      this.lastHostSnapshot = {
        track: msg.track || this.lastHostSnapshot?.track || null,
        queueIndex: msg.currentTrackIndex ?? this.lastHostSnapshot?.queueIndex ?? 0,
        isPlaying: isPlay,
        position: pos,
        anchorServerTime: anchor,
      };
      // Smoothly pull active synced drift anchor toward authoritative room recovery beacon only if outside 250ms
      if (
        isPlay &&
        this.activeDriftCtx &&
        this.activeDriftCtx.engine.isPlaying &&
        (!msg.track?.id || !this.activeDriftCtx.trackId || msg.track.id === this.activeDriftCtx.trackId)
      ) {
        const expectedAtAnchor =
          this.activeDriftCtx.startPos + (anchor - this.activeDriftCtx.startedAt) / 1000;
        if (Math.abs(pos - expectedAtAnchor) > 0.250) {
          this.activeDriftCtx.startPos = pos;
          this.activeDriftCtx.startedAt = anchor;
        }
      }
      this.onEvent?.({
        type: 'host_phase_beacon',
        track: msg.track || null,
        currentTrackIndex: msg.currentTrackIndex ?? 0,
        isPlaying: isPlay,
        position: pos,
        anchorServerTime: anchor,
        ...(beaconGen > 0 ? { generation: beaconGen } : {}),
      });
      return;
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
    } else if (msg.type === 'prepare_track') {
      this.lastHostSnapshot = {
        track: msg.track || this.lastHostSnapshot?.track || null,
        queueIndex: msg.queueIndex ?? this.lastHostSnapshot?.queueIndex ?? 0,
        isPlaying: false,
        position: Number(msg.position) || 0,
        anchorServerTime: this.serverNow(),
      };
      this.onEvent?.({
        type: 'prepare_track',
        barrierId: String(msg.barrierId || ''),
        track: msg.track,
        queueIndex: msg.queueIndex,
        position: Number(msg.position) || 0,
        timeoutMs: Number(msg.timeoutMs) || 1600,
      });
      return;
    } else if (msg.type === 'broadcast_play' || msg.type === 'sync_play' || msg.type === 'play_scheduled') {
      const scheduledAt = msg.scheduledAt || (this.serverNow() + 550);
      const position = Number(msg.position) || 0;
      const generation = Number(msg.generation) || 0;
      if (generation > this.lastRoomGeneration) this.lastRoomGeneration = generation;
      this.lastHostSnapshot = {
        track: msg.track || this.lastHostSnapshot?.track || null,
        queueIndex: this.lastHostSnapshot?.queueIndex ?? 0,
        isPlaying: true,
        position,
        anchorServerTime: scheduledAt,
      };
      this.onEvent?.({
        type: 'play_scheduled',
        scheduledAt,
        position,
        track: msg.track,
        barrierId: typeof msg.barrierId === 'string' ? msg.barrierId : undefined,
        ...(generation > 0 ? { generation } : {}),
      });
      return;
    } else if (msg.type === 'broadcast_pause' || msg.type === 'pause') {
      const srvTime = msg.serverTime || this.serverNow();
      const pos = typeof msg.position === 'number' ? msg.position : undefined;
      const generation = Number(msg.generation) || 0;
      if (generation > this.lastRoomGeneration) this.lastRoomGeneration = generation;
      this.lastHostSnapshot = {
        track: this.lastHostSnapshot?.track || null,
        queueIndex: this.lastHostSnapshot?.queueIndex ?? 0,
        isPlaying: false,
        position: pos ?? this.lastHostSnapshot?.position ?? 0,
        anchorServerTime: srvTime,
      };
      this.onEvent?.({
        type: 'pause',
        serverTime: srvTime,
        ...(pos !== undefined ? { position: pos } : {}),
        ...(generation > 0 ? { generation } : {}),
      });
      return;
    } else if (msg.type === 'broadcast_seek' || msg.type === 'seek') {
      const srvTime = msg.scheduledAt || msg.serverTime || this.serverNow();
      const pos = Number(msg.position) || 0;
      const generation = Number(msg.generation) || 0;
      if (generation > this.lastRoomGeneration) this.lastRoomGeneration = generation;
      this.lastHostSnapshot = {
        track: this.lastHostSnapshot?.track || null,
        queueIndex: this.lastHostSnapshot?.queueIndex ?? 0,
        isPlaying: this.lastHostSnapshot?.isPlaying ?? true,
        position: pos,
        anchorServerTime: srvTime,
      };
      this.onEvent?.({
        type: 'seek',
        position: pos,
        scheduledAt: srvTime,
        ...(generation > 0 ? { generation } : {}),
      });
      return;
    } else if (msg.type === 'broadcast_queue' || msg.type === 'queue_update') {
      this.onEvent?.({
        type: 'queue_update',
        track: msg.track,
        ...(msg.requestedBy ? { requestedBy: String(msg.requestedBy) } : {}),
      });
      return;
    } else if (msg.type === 'track_changed') {
      const scheduledAt = msg.scheduledAt || (this.serverNow() + 550);
      const pos = Number(msg.position) || 0;
      const generation = Number(msg.generation) || 0;
      if (generation > this.lastRoomGeneration) this.lastRoomGeneration = generation;
      this.lastHostSnapshot = {
        track: msg.track || null,
        queueIndex: msg.queueIndex ?? 0,
        isPlaying: true,
        position: pos,
        anchorServerTime: scheduledAt,
      };
      this.onEvent?.({
        type: 'track_changed',
        track: msg.track,
        queueIndex: msg.queueIndex ?? 0,
        position: pos,
        scheduledAt,
        ...(generation > 0 ? { generation } : {}),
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
    this._socketEpoch++;
    this.stopHostBeacon();
    if (this.calibrationInterval) {
      clearInterval(this.calibrationInterval);
      this.calibrationInterval = null;
    }
    if (this.driftCorrectionTimer) {
      clearInterval(this.driftCorrectionTimer);
      this.driftCorrectionTimer = null;
    }
    if (this.rapidPingTimer) {
      clearTimeout(this.rapidPingTimer);
      this.rapidPingTimer = null;
    }
    if (this.recalBurstTimer) {
      clearTimeout(this.recalBurstTimer);
      this.recalBurstTimer = null;
    }
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    if (this.hostLockDebounce) {
      clearTimeout(this.hostLockDebounce);
      this.hostLockDebounce = null;
    }
    if (this.vLockUnsub) {
      this.vLockUnsub();
      this.vLockUnsub = null;
    }
    if (this.hostOffsetUnsub) {
      this.hostOffsetUnsub();
      this.hostOffsetUnsub = null;
    }
    this._lastReportedLagMs = -1;
    this.lastRoomGeneration = 0;
    this.activeDriftCtx = null;
    if (this._fallbackAudioEl) {
      try { this._fallbackAudioEl.playbackRate = 1.0; } catch (_) {}
      this._fallbackAudioEl = null;
    }
    if (this.calibrationWaitTimer) {
      clearTimeout(this.calibrationWaitTimer);
      this.calibrationWaitTimer = null;
    }
    if (this.calibrationWaitResolve) {
      const cb = this.calibrationWaitResolve;
      this.calibrationWaitResolve = null;
      cb();
    }
    if (this.reconnectTimer) {
      clearTimeout(this.reconnectTimer);
      this.reconnectTimer = null;
    }
    if (this.ws) {
      const oldWs = this.ws;
      this.ws = null;
      oldWs.onopen = null;
      oldWs.onmessage = null;
      oldWs.onclose = null;
      oldWs.onerror = null;
      if (closeWs || oldWs.readyState === WebSocket.CONNECTING || oldWs.readyState === WebSocket.OPEN) {
        try { oldWs.close(); } catch (_) {}
      }
    }
  }

  // ---- V-Phase Anti-Hunting Adaptive Drift Engine ----------------------------

  private _evaluateEngineDrift() {
    const ctx = this.activeDriftCtx;
    if (!ctx || !ctx.engine.isPlaying) return;
    // Skip drift adjustments if engine isn't ready yet or is mid-seek
    if (typeof (ctx.engine as any).readyState === 'number' && (ctx.engine as any).readyState < 2) return;
    if ((ctx.engine as any).seeking) return;

    const engDur = (ctx.engine as { duration?: number }).duration;
    // Do not run drift seek/slew loops within final 1s of a track (prevents backward repeat loops)
    if (engDur && engDur > 2 && ctx.engine.currentTime >= engDur - 1.0) {
      ctx.engine.setPlaybackRate(1.0);
      return;
    }

    // Feed hardware DAC pipeline latency from AudioContext.getOutputTimestamp() with EMA smoothing
    let hwOutMs = this._lastDacDelayMs;
    if (typeof (ctx.engine as any).getHardwareOutputDelayMs === 'function') {
      const dacMs = Number((ctx.engine as any).getHardwareOutputDelayMs());
      if (Number.isFinite(dacMs) && dacMs >= 0) {
        hwOutMs = this._lastDacDelayMs > 0 ? this._lastDacDelayMs * 0.85 + dacMs * 0.15 : dacMs;
        if (Math.abs(hwOutMs - vLock.halTelemetry.webPipelineLatencyMs) >= 10 || vLock.halTelemetry.webPipelineLatencyMs === 0) {
          vLock.setWebPipelineLatencyMs(Math.round(hwOutMs));
        }
      }
    }
    this._lastDacDelayMs = hwOutMs;

    const rawExpectedPos = ctx.startPos + (this.serverNow() - ctx.startedAt) / 1000;
    const targetOffsetSec =
      typeof ctx.engine.getEffectiveAudioTargetOffsetSeconds === 'function'
        ? ctx.engine.getEffectiveAudioTargetOffsetSeconds()
        : vLock.totalCompensationSeconds;
    const compensatedTarget = Math.max(0, rawExpectedPos + targetOffsetSec);

    const adj = vPhase.computeAdjustment(ctx.engine.currentTime, compensatedTarget, performance.now());

    this._lastDriftErrMs = Math.round(adj.errorMs * 10) / 10;

    if (adj.action === 'hard_seek' && adj.seekTargetSeconds !== undefined) {
      ctx.engine.seekToTime(adj.seekTargetSeconds);
      ctx.engine.setPlaybackRate(1.0);
    } else {
      ctx.engine.setPlaybackRate(adj.playbackRate);
    }
  }

  public getSyncDiagnostics(engine?: {
    getHardwareOutputDelayMs?: () => number;
    getActiveDelayNodeMs?: () => number;
    getActiveDspTrimMs?: () => number;
    isDelayNodeHandlingCompensation?: () => boolean;
  }) {
    const clock = vClock.getStats();
    const dacMs = engine?.getHardwareOutputDelayMs?.() ?? this._lastDacDelayMs;
    const hal = vLock.halTelemetry;
    const dspActive = Boolean(engine?.isDelayNodeHandlingCompensation?.());
    return {
      clock,
      route: vLock.currentRoute.label,
      deviceName: vLock.deviceName,
      manualOffsetMs: vLock.manualOffset,
      routeLatencyMs: vLock.routeLatencyMs,
      totalCompMs: vLock.totalCompensationMs,
      halLatencyMs: hal.nativeHalLatencyMs,
      dacLatencyMs: Math.round(dacMs),
      sampleRateHz: hal.sampleRateHz,
      bufferFrameMs: hal.bufferFrameMs,
      delayNodeMs: Math.round(engine?.getActiveDelayNodeMs?.() ?? 0),
      dspTrimMs: Math.round(engine?.getActiveDspTrimMs?.() ?? 0),
      driftErrMs: this._lastDriftErrMs,
      activeRate: vPhase.activeRate,
      syncMode: dspActive ? 'V-Clock Kalman + DelayNode DSP' : 'V-Clock Kalman + V-Phase Direct',
    };
  }

  /**
   * Dual-Side Lock: Continuously aligns BOTH Host and Guest playback to the authoritative room timeline
   * via smooth micro-slew and deadband-protected coarse snapping.
   * When DelayNode handles local V-Lock compensation, changing +/- never snaps or seeks <audio>.
   */
  startEngineDriftCorrection(
    engine: {
      currentTime: number;
      setPlaybackRate: (r: number) => void;
      seekToTime: (t: number) => void;
      isPlaying: boolean;
      currentTrack?: { id: string } | null;
      getHardwareOutputDelayMs?: () => number;
      getEffectiveAudioTargetOffsetSeconds?: () => number;
      isDelayNodeHandlingCompensation?: () => boolean;
      getActiveDelayNodeMs?: () => number;
      getActiveDspTrimMs?: () => number;
    },
    startedAt: number,
    startPos: number
  ) {
    this.stopDriftCorrection();
    vPhase.reset();
    this.activeDriftCtx = {
      engine,
      startedAt,
      startPos,
      trackId: engine.currentTrack?.id,
    };

    let lastCompMs = vLock.totalCompensationMs;
    this.vLockUnsub = vLock.subscribe(() => {
      // Sample-accurate DelayNode handles V-Lock shifts without touching <audio> cursor or VPhase
      if (engine.isDelayNodeHandlingCompensation?.()) return;
      const nextCompMs = vLock.totalCompensationMs;
      if (Math.abs(nextCompMs - lastCompMs) >= 15) {
        lastCompMs = nextCompMs;
        vPhase.requestImmediateSnap();
        if (this.hostLockDebounce) clearTimeout(this.hostLockDebounce);
        this.hostLockDebounce = setTimeout(() => {
          this.hostLockDebounce = null;
          this._evaluateEngineDrift();
        }, 45);
      }
    });

    this.driftCorrectionTimer = setInterval(() => this._evaluateEngineDrift(), 100);
  }

  /**
   * Legacy Host fallback listener when Web Audio DelayNode is unavailable (e.g. directAudio CORS fallback).
   * Separated on hostOffsetUnsub so it never clobbers Dual-Side Lock drift tracking.
   */
  attachHostOffsetListener(
    engine: {
      currentTime: number;
      seekToTime: (t: number) => void;
      isPlaying: boolean;
      isDelayNodeHandlingCompensation?: () => boolean;
    }
  ) {
    if (this.hostOffsetUnsub) {
      this.hostOffsetUnsub();
      this.hostOffsetUnsub = null;
    }
    let lastCompSec = vLock.totalCompensationSeconds;
    this.hostOffsetUnsub = vLock.subscribe(() => {
      const nextCompSec = vLock.totalCompensationSeconds;
      const shiftSec = nextCompSec - lastCompSec;
      if (engine.isDelayNodeHandlingCompensation?.() || this.activeDriftCtx) {
        lastCompSec = nextCompSec;
        return;
      }
      if (Math.abs(shiftSec) < 0.002) return;
      if (this.hostLockDebounce) clearTimeout(this.hostLockDebounce);
      this.hostLockDebounce = setTimeout(() => {
        const appliedShift = nextCompSec - lastCompSec;
        lastCompSec = nextCompSec;
        this.hostLockDebounce = null;
        if (!engine.isDelayNodeHandlingCompensation?.() && !this.activeDriftCtx && engine.isPlaying && Math.abs(appliedShift) >= 0.002) {
          engine.seekToTime(Math.max(0, engine.currentTime + appliedShift));
        }
      }, 50);
    });
  }

  private _startDriftCorrection(audioEl: HTMLAudioElement, startedAt: number, startPos: number) {
    if (this.driftCorrectionTimer) clearInterval(this.driftCorrectionTimer);
    vPhase.reset();
    this._fallbackAudioEl = audioEl;

    this.driftCorrectionTimer = setInterval(() => {
      if (audioEl.paused) return;
      const rawExpectedPos = startPos + (this.serverNow() - startedAt) / 1000;
      const compensatedTarget = Math.max(0, vLock.applyCompensation(rawExpectedPos));
      const adj = vPhase.computeAdjustment(audioEl.currentTime, compensatedTarget, performance.now());

      if (adj.action === 'hard_seek' && adj.seekTargetSeconds !== undefined) {
        audioEl.currentTime = adj.seekTargetSeconds;
        audioEl.playbackRate = 1.0;
      } else if (adj.action === 'slew') {
        audioEl.playbackRate = adj.playbackRate;
      } else {
        audioEl.playbackRate = 1.0;
      }
    }, 200);
  }

  stopDriftCorrection() {
    if (this.driftCorrectionTimer) {
      clearInterval(this.driftCorrectionTimer);
      this.driftCorrectionTimer = null;
    }
    if (this.scheduleTimer) {
      clearTimeout(this.scheduleTimer);
      this.scheduleTimer = null;
    }
    if (this.hostLockDebounce) {
      clearTimeout(this.hostLockDebounce);
      this.hostLockDebounce = null;
    }
    if (this.vLockUnsub) {
      this.vLockUnsub();
      this.vLockUnsub = null;
    }
    try {
      this.activeDriftCtx?.engine.setPlaybackRate(1.0);
    } catch (_) {}
    if (this._fallbackAudioEl) {
      try { this._fallbackAudioEl.playbackRate = 1.0; } catch (_) {}
      this._fallbackAudioEl = null;
    }
    this._lastDriftErrMs = 0;
    this.activeDriftCtx = null;
  }

  private _rewriteLocalUrls(track: any) {
    if (!track || !this.hostIp || this.role !== 'guest') return;
    const host = this.hostIp;
    const port = this.hostPort || WS_PORT;
    const rewrite = (u: string) =>
      u
        .replace(/https?:\/\/(127\.0\.0\.1|localhost)(:\d+)?/g, `http://${host}:${port}`)
        .replace(/(127\.0\.0\.1|localhost)/g, host);
    if (track.streamUrl && (track.streamUrl.includes('127.0.0.1') || track.streamUrl.includes('localhost'))) {
      track.streamUrl = rewrite(track.streamUrl);
    }
    if (track.artworkUrl && (track.artworkUrl.includes('127.0.0.1') || track.artworkUrl.includes('localhost'))) {
      track.artworkUrl = rewrite(track.artworkUrl);
    }
    if (track.artwork && (track.artwork.includes('127.0.0.1') || track.artwork.includes('localhost'))) {
      track.artwork = rewrite(track.artwork);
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
