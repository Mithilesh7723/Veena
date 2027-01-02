import { sleepTimerService } from './sleepTimer';
import { files } from './offlineFiles';
import { getOfflineAudioUrl } from './offlineStorage';
import { type NativeItem, NativeDeck, canPlayNative } from './nativeDeck';
import { keepForNewSong } from './queueContext';
import { isLiveRadioTrack } from '@/types/music';
// =========================================================
// VEENA — Bulletproof Audiophile Engine
// Web Audio API + 10-Band EQ + MediaSession + Guaranteed Sound
// =========================================================

import { Capacitor } from '@capacitor/core';
import { mediaNotificationService, NativeMediaNotification } from '@/services/mediaNotification';
import type {
  Track,
  AudioQuality,
  RepeatMode,
  EqPreset,
  LosslessSpec,
} from '@/types/music';
import {
  LIVE_RADIO_STATIONS,
  resolveNativeInnerTubeStream,
  resolveFullTrackStream,
  resolveFallbackStreamForTrack,
  resolveTrackQualityVariant,
  upgradeArtworkUrl,
  warmInnerTubeStream,
} from '@/services/musicApi';
import { isSaavnPlaceholderImage, VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { vLock } from '@/services/vLock';
import { createVinylScratch, prepareGroove } from './vinylScratch';
import { createStereoEffects } from '@/services/stereoEffects';
import { evictOfflineBlobUrl, registerActiveBlobUrlsProvider, releaseUnusedBlobUrl } from '@/services/offlineStorage';

const EQ_FREQUENCIES = [32, 64, 250, 1000, 4000, 16000];

export const EQ_PRESETS: Record<EqPreset, number[]> = {
  flat:         [0, 0, 0, 0, 0, 0],
  bass_boost:   [7, 5, 2, 0, -1, -2],
  acoustic:     [3, 2, 1, 2, 3, 2],
  vocal:        [-2, 0, 3, 5, 3, 1],
  electronic:   [6, 4, 0, 2, 5, 6],
  rock:         [5, 3, -1, 1, 4, 5],
  jazz:         [4, 2, -1, 2, 3, 3],
  custom:       [0, 0, 0, 0, 0, 0],
};

export class AudioEngine {
  private ctx: AudioContext | null = null;
  private source: MediaElementAudioSourceNode | null = null;
  private audioEl: HTMLAudioElement | null = null;
  private corsAudio: HTMLAudioElement | null = null;
  private directAudio: HTMLAudioElement | null = null;
  private _retriedDirect = false;
  private _retriedLiveResolve = false;
  private _failedUrls: Set<string> = new Set();
  private _fallbackAttempts = 0;
  private recoveryPosition = 0;
  public static readonly PARTY_HEADROOM_SEC = 0.50;
  private _pendingBarrierReqId: number | null = null;
  private gainNode: GainNode | null = null;
  private scratchContext?: AudioContext;
  private groove?: AudioBuffer[];
  private scratchDuck?: GainNode;
  private scratchOutput?: GainNode;
  private scratchMirror = 0;
  private musicFade: GainNode | null = null;
  private cueOutput: GainNode | null = null;
  private delayNode: DelayNode | null = null;
  private _partySyncMode = false;
  private _vLockDelayUnsub: (() => void) | null = null;
  private analyser: AnalyserNode | null = null;
  private eqBands: BiquadFilterNode[] = [];
  private stereoEffects: ReturnType<typeof createStereoEffects> | null = null;
  private _karaokeTrackId: string | null = null;
  private _karaokeSticky = false;
  private karaokePreparation: AbortController | null = null;
  private _webAudioHandoff: Promise<void> | null = null;
  private _preparingWebAudio: { element: HTMLAudioElement } | null = null;
  private _cachedEqGains: number[] = [0, 0, 0, 0, 0, 0];
  private webAudioConnected = false;

  private _volume = 0.85;
  private _muted = false;
  private _quality: AudioQuality = 'lossless';
  private _losslessHz: 48000 | 96000 | 192000 = 96000;
  private _currentTrack: Track | null = null;
  private _isPlaying = false;
  private _lastEmittedPlaying: boolean | null = null;
  private _nextPlayOrigin: 'local' | 'remote' = 'local';
  private _nextPlayOriginSetAt = 0;
  private _syncPrepareKey: string | null = null;
  private _syncPreparePromise: Promise<boolean> | null = null;
  private _repeat: RepeatMode = 'none';
  private _shuffle = false;
  private _positionUpdateTimer = 0;
  private _wakeLock: any = null;
  private _bassBoost = 0;
  private _spatialAudio = 0;
  private _eqEnabled = true;
  private _eqPreset = 'flat';
  private _switchingTracks = false;
  private _expectedStreamSrc = '';
  private _syncPlayId = 0;
  private _shuffleHistory: number[] = [];
  private _selectionRevision = 0;
  get selectionRevision(){return this._selectionRevision;}
  private _loadRequestId = 0;
  private _lastStreamErrorTime = 0;
  private _lastHandledErrorKey = '';
  private _lastHandledErrorAt = 0;
  private _lastTrackLoadedTime = 0;
  private _syncTimeoutId: number | null = null;
  private _syncPlayResolve: (() => void) | null = null;
  private _supportedRatesCache: { actualRate: number; supported: Record<48000 | 96000 | 192000, boolean> } | null = null;
  private limiter: DynamicsCompressorNode | null = null;
  private _eqEntryNode: GainNode | null = null;
  private _deckWebAudioNodes = new WeakMap<HTMLAudioElement, { source: MediaElementAudioSourceNode; gain: GainNode }>();
  private _boundAudioEls = new WeakSet<HTMLAudioElement>();
  private _voiceFactor = 1;
  private _duckFactor = 1.0;
  private _sleepFadeFactor = 1.0;
  private _hwEqParams: {
    bands: Array<{ index: number; centerFreqHz: number }>;
    minLevelDb: number;
    maxLevelDb: number;
    bassBoostSupported: boolean;
  } | null = null;
  private _hwEqProbeStarted = false;
  private _nextShuffleIndex: number | null = null;
  private _crossfadeSec = (() => {
    try { return Math.max(0, Math.min(12, Number(localStorage.getItem('veena_crossfade_sec') || '0') || 0)); } catch { return 0; }
  })();
  private _gaplessEnabled = (() => {
    try { return localStorage.getItem('veena_gapless_playback') !== 'false'; } catch { return true; }
  })();
  private _preloadAudio: HTMLAudioElement | null = null;
  private _preloadedTrackId: string | null = null;
  private _preloadedUrl: string | null = null;
  private _preloadingTrackId: string | null = null;
  private _crossfadeActive = false;
  private _crossfadeOutEl: HTMLAudioElement | null = null;
  private _crossfadeInEl: HTMLAudioElement | null = null;
  private _crossfadeTimer: number | null = null;
  private _rampTimer: number | null = null;
  private _rampRaf: number | null = null;
  private _playPauseFadeId = 0;
  private _fadeInPending = false;
  private _activeFadeFrac = 1.0;
  private _visibilityRestoreBound = false;
  private static readonly PAUSE_FADE_OUT_MS = 100;
  private static readonly PLAY_RESUME_FADE_IN_MS = 300;
  private static readonly TRACK_START_FADE_IN_MS = 220;
  private _resolvingFallbackReqId = 0;
  private _streamLoadWatchdog: number | null = null;
  private _playInFlight = false;
  private _playInFlightSince = 0;

  public isPartyGuest = false;
  public queue: Track[] = [];
  public queueIndex = 0;

  // Callbacks
  public onTrackChange?: (track: Track, origin: 'local' | 'remote') => void;
  public onTrackMetaUpdate?: (track: Track) => void;
  public onQueueChange?: (queue: Track[], queueIndex: number) => void;
  public onRecordingStarted?: (track: Track) => void;
  public onPlayStateChange?: (playing: boolean, origin: 'local' | 'remote') => void;
  public onProgressUpdate?: (progress: number, currentTime: number, duration: number) => void;
  public onTrackEnd?: () => boolean | void;
  public onBuffering?: (buffering: boolean) => void;
  public onError?: (error: string) => void;
  public onAutoplayBlocked?: () => void;
  public onRemoteAction?: (action: 'play' | 'pause' | 'next' | 'prev' | 'seek', value?: number) => void;
  public onAnalyserChange?: (analyser: AnalyserNode | null) => void;

  constructor() {
    this.restoreState();
    let previous = sleepTimerService.getOption();
    sleepTimerService.subscribe((_, option) => {
      if (previous === option) return;
      previous = option;
      this.syncNativeQueue();
    });
  }

  private nativeSettings() {
    return {
      karaoke: this._karaokeSticky,
      width: this._eqEnabled ? this._spatialAudio : 0,
      gains: this._cachedEqGains.map((db,i) => this._eqEnabled
        ? db + this._bassBoost * (i===0 ? 1.2 : i===1 ? .8 : 0) : 0),
    };
  }

  private updateNativeEffects() {
    for (const el of [this.audioEl, this._preloadAudio]) {
      if (el instanceof NativeDeck) el.effects();
    }
  }

  private nativeEligible(url: string) {
    return !this._partySyncMode && !this.isPartyGuest
      && canPlayNative(url);
  }

  private queueRevision = 0;

  private itemInfo(track: Track, index: number, url: string): NativeItem {
    return { key: index + ':' + track.id, index, url, trackId: track.id,
      title: track.title, artist: track.artist, album: track.album || '' };
  }

  private async privateRoute(track: Track) {
    const url = 'veena-offline:' + encodeURIComponent(track.id);
    if (!this.nativeEligible(url) || isLiveRadioTrack(track)) return '';
    try {
      const stat = await files.file({ key: 'song:' + track.id, op: 'stat' });
      return stat.size ? url : '';
    } catch { return ''; }
  }

  private async syncNativeQueue() {
    const revision = ++this.queueRevision;
    const deck = this.audioEl;
    if (!(deck instanceof NativeDeck) || !this._currentTrack) return;
    deck.nominal(this.getEffectiveVolume());
    const enabled = !this._partySyncMode && !this.isPartyGuest && !this._crossfadeSec &&
      sleepTimerService.getOption() !== 'end_of_track' && !isLiveRadioTrack(this._currentTrack);
    const repeat = enabled && this._repeat === 'one';
    let index = enabled && !repeat ? this.peekNextTrackIndex() : null;
    const items: NativeItem[] = [];
    // Stop at the first unresolved item. The regular loader must get a chance to retry it.
    while (index !== null && items.length < Math.min(10, this.queue.length)) {
      const track: Track = this.queue[index];
      if (!track || isLiveRadioTrack(track)) break;
      let url = await this.privateRoute(track);
      if (!url && track.streamUrl?.includes('saavncdn.com') && /_(96|160|320)\.mp4/.test(track.streamUrl)) {
        const variant = await resolveTrackQualityVariant(track, this._quality).catch(() => null);
        if (variant?.offlineBlob) break;
        url = variant?.streamUrl || '';
      }
      if (!url && track.ytVideoId) {
        const port = await mediaNotificationService.getLocalMediaPort().catch(() => 0);
        if (port) url = 'http://127.0.0.1:' + port + '/innertube-stream?id=' +
          encodeURIComponent(track.ytVideoId) + '&play=1&quality=' + encodeURIComponent(this._quality);
      }
      if (!url && !track.offlineBlob) url = track.streamUrl || '';
      if (revision !== this.queueRevision || deck !== this.audioEl) return;
      if (!canPlayNative(url) || url.includes('audio-ssl.itunes.apple.com')) break;
      items.push(this.itemInfo(track, index, url));
      if (this._shuffle) break;
      index = index + 1 < this.queue.length ? index + 1 : this._repeat === 'all' ? 0 : null;
    }
    if (revision === this.queueRevision && deck === this.audioEl) deck.queue(items, repeat);
  }

  private newDeck(preload?: Track, index?: number) {
    const native: NativeDeck = new NativeDeck(() => this.nativeSettings(), async deck => {
      const el = deck.asElement();
      if (this.audioEl !== el) {
        if (this._preloadAudio === el) {
          this._preloadedTrackId = null;
          this._preloadAudio = null;
        }
        return;
      }
      // Retry the exact recording through the original decoder before provider fallback.
      let url = deck.src;
      const position = deck.currentTime, resume = !deck.paused;
      const req = this._loadRequestId;
      this.clearStreamLoadWatchdog();
      if (url.startsWith('veena-offline:')) {
        url = await getOfflineAudioUrl(decodeURIComponent(url.slice(14))).catch(() => null) || '';
        if (this._loadRequestId !== req || this.audioEl !== el) return;
        if (!url) { this.handleStreamError(); return; }
      }
      this.directAudio = new Audio();
      this.bindAudioListeners(this.directAudio);
      const target = this.shouldUseWebAudio(url) && this.corsAudio ? this.corsAudio : this.directAudio;
      this.audioEl = target;
      target.muted = this._muted;
      target.volume = target === this.corsAudio ? 1 : this.getEffectiveVolume();
      target.src = url;
      this._expectedStreamSrc = target.src;
      target.load();
      this.syncNativeHardwareEq();
      if (position > 0) target.currentTime = position;
      if (resume) void this.play('local',true,true);
      else if (this._loadRequestId === req) this.onBuffering?.(false);
    });
    native.describe = () => this.itemInfo(preload || this._currentTrack!, index ?? this.queueIndex, native.src);
    native.onTransition = item => {
      if (this.audioEl !== native.asElement()) return;
      const idx = this.queue[item.index]?.id === item.trackId ? item.index :
        this.queue.findIndex(t => t.id === item.trackId);
      if (idx < 0) { native.pause(); return; }
      if (this.onTrackEnd?.() === true) { native.pause(); return; }
      const track = this.queue[idx];
      if (this._shuffle) {
        this._shuffleHistory.push(this.queueIndex);
        if (this._shuffleHistory.length > 50) this._shuffleHistory.shift();
      }
      this.cancelYoutubeDeadline();
      native.resetClock();
      this.queueIndex = idx;
      this._currentTrack = track;
      this._expectedStreamSrc = item.url;
      this._nextShuffleIndex = null;
      this._failedUrls.clear();
      this._fallbackAttempts = 0;
      this.handleKaraokeTrackChange(track);
      this.updateMediaSession(track);
      this.onTrackChange?.({ ...track }, 'local');
      this.onRecordingStarted?.(track);
      this.notifyQueueChange();
      this.armStreamLoadWatchdog(this._loadRequestId, native.asElement(), 9000);
    };
    return native.asElement();
  }

  private selectDeck(url: string): HTMLAudioElement {
    const native = this.nativeEligible(url);
    if ((this.directAudio instanceof NativeDeck) !== native) {
      this.clearAudioElement(this.directAudio);
      this.directAudio = native ? this.newDeck() : new Audio();
      this.bindAudioListeners(this.directAudio);
    }
    return !native && this.shouldUseWebAudio(url) ? this.corsAudio! : this.directAudio!;
  }

  private unwrapDirectRoute(url: string): string {
    if (!url || !/^http:\/\/127\.0\.0\.1:\d+\/karaoke-audio\?/.test(url)) return url;
    try {
      const inner = new URL(url).searchParams.get('src');
      return inner || url;
    } catch {
      return url;
    }
  }

  private async playbackRoute(url: string): Promise<string> {
    if (Capacitor.getPlatform() !== 'android' ||
        !/^https:\/\/[a-z0-9.-]+\.saavncdn\.com\/[^?]+\.mp4(?:\?|$)/i.test(url)) return url;
    const port = await mediaNotificationService.getLocalMediaPort();
    return port ? `http://127.0.0.1:${port}/karaoke-audio?src=${encodeURIComponent(url)}` : url;
  }

  private requiresWebAudio(track: Track | null = this._currentTrack): boolean {
    if (!Capacitor.isNativePlatform()) return true;
    if (track && (this._karaokeTrackId === track.id || (this._karaokeSticky && !isLiveRadioTrack(track) && !this._partySyncMode && !this.isPartyGuest))) {
      return true;
    }
    return this._partySyncMode || (this._eqEnabled && this._spatialAudio > 0);
  }

  private shouldUseWebAudio(url: string): boolean {
    if (isLiveRadioTrack(this._currentTrack) || !this.isCorsFriendlyUrl(url)) return false;
    if (/^http:\/\/127\.0\.0\.1:\d+\/karaoke-audio\?/.test(url)) return true;
    return this.requiresWebAudio();
  }

  private isCorsFriendlyUrl(url: string): boolean {
    if (!url) return true;
    if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('/')) return true;
    if (url.includes('googlevideo.com')) return false;
    if (url.startsWith('http://') && !/^http:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)) {
      return false;
    }
    return (
      url.includes('saavncdn.com') ||
      url.includes('mzstatic.com') ||
      url.includes('somafm.com') ||
      /^http:\/\/(localhost|127\.0\.0\.1|192\.168\.|10\.|172\.(1[6-9]|2\d|3[01])\.)/.test(url)
    );
  }

  public getActiveAudioUrls(): string[] {
    const urls: string[] = [];
    for (const el of [this.audioEl, this.corsAudio, this.directAudio, this._preloadAudio, this._crossfadeOutEl, this._crossfadeInEl]) {
      const s = el?.src;
      if (s && s !== window.location.href) urls.push(s);
    }
    if (this._preloadedUrl) urls.push(this._preloadedUrl);
    return urls;
  }

  // One budget across decoder handoffs, repeated waiting events and network retries.
  private youtubeDeadline?: number;
  private cancelYoutubeDeadline() {
    window.clearTimeout(this.youtubeDeadline);
    this.youtubeDeadline = undefined;
  }

  private limitYoutubeWait(reqId: number) {
    if (this.youtubeDeadline !== undefined || this._partySyncMode || this.isPartyGuest) return;
    const track = this._currentTrack;
    const timer = window.setTimeout(() => {
      if (this.youtubeDeadline !== timer) return;
      this.youtubeDeadline = undefined;
      if (this._loadRequestId !== reqId || this._currentTrack?.id !== track?.id) return;
      const el = this.audioEl;
      if (!el || (!el.src && !this._resolvingFallbackReqId)) return;
      // Invalidate pending resolutions before aborting the decoder. A late result
      // must never start audio after the user sees the retry message.
      ++this._loadRequestId;
      this._resolvingFallbackReqId = 0;
      this.clearStreamLoadWatchdog();
      this._playInFlight = false;
      this._fadeInPending = false;
      this.clearAudioElement(el);
      this.onBuffering?.(false);
      this.emitPlayState(false);
      this.syncMediaSessionState(false);
      this.onError?.('YouTube Audio took too long. Tap Play to retry.');
    }, 20000);
    this.youtubeDeadline = timer;
  }

  private clearStreamLoadWatchdog() {
    if (this._streamLoadWatchdog !== null) {
      clearTimeout(this._streamLoadWatchdog);
      this._streamLoadWatchdog = null;
    }
  }

  private armStreamLoadWatchdog(reqId: number, el: HTMLAudioElement | null, timeoutMs = 8500) {
    this.clearStreamLoadWatchdog();
    if (!el || this._currentTrack?.source === 'local') return;
    const isProxy = !!el.src?.includes('/innertube-stream');
    if (isProxy) this.limitYoutubeWait(reqId);
    const liveRadio = isLiveRadioTrack(this._currentTrack);
    const effectiveTimeout = liveRadio ? Math.max(timeoutMs, 12_000) : el.src?.includes('googlevideo.com')
      ? Math.min(timeoutMs, 5500)
      : isProxy
        ? Math.min(timeoutMs, 8500)
        : timeoutMs;
    this._streamLoadWatchdog = window.setTimeout(() => {
      this._streamLoadWatchdog = null;
      if (this._loadRequestId !== reqId || this.audioEl !== el) return;
      // Do not kill slow mobile streams while bytes are actively arriving in buffer
      if (!isProxy && el.readyState < 2 && el.buffered.length > 0 && el.networkState === HTMLMediaElement.NETWORK_LOADING) {
        this.armStreamLoadWatchdog(reqId, el, 6000);
        return;
      }
      if (el.readyState < 2 && (liveRadio || !el.paused)) {
        console.warn('[VEENA Engine] Stream load watchdog triggered recovery for:', this._currentTrack?.title);
        if (el instanceof NativeDeck) el.recover();
        else this.handleStreamError(true);
      } else if (el.readyState < 2 && el.paused) {
        this.onBuffering?.(false);
      }
    }, effectiveTimeout);
  }

  private bindAudioListeners(el: HTMLAudioElement) {
    if (this._boundAudioEls.has(el)) return;
    this._boundAudioEls.add(el);
    el.addEventListener('loadedmetadata', () => {
      if (el !== this.audioEl || !this._currentTrack || isLiveRadioTrack(this._currentTrack)) return;
      const d = el.duration;
      if (d && Number.isFinite(d) && d > 0 && Math.abs((this._currentTrack.duration || 0) - d) >= 1) {
        this._currentTrack.duration = Math.round(d);
        this.onTrackMetaUpdate?.({ ...this._currentTrack });
        this.syncMediaSessionPosition();
      }
    });
    el.addEventListener('ended', () => {
      if (el !== this.audioEl) return;
      this.cancelYoutubeDeadline();
      this.clearStreamLoadWatchdog();
      this.handleEnded();
    });
    el.addEventListener('waiting', () => {
      if (el !== this.audioEl || el.paused) return;
      this.onBuffering?.(true);
      this.armStreamLoadWatchdog(this._loadRequestId, el, 9000);
    });
    el.addEventListener('canplay', () => {
      if (el !== this.audioEl) return;
      this.clearStreamLoadWatchdog();
      this.onBuffering?.(false);
    });
    el.addEventListener('playing', () => {
      if (el !== this.audioEl) return;
      this.cancelYoutubeDeadline();
      this.syncNativeQueue();
      this.onAnalyserChange?.(this.getAnalyser());
      this.clearStreamLoadWatchdog();
      this.onBuffering?.(false);
      if(this._currentTrack)this.onRecordingStarted?.(this._currentTrack);
      this.emitPlayState(true);
      this.syncMediaSessionState(true);
      if (!this._rampRaf && !this._rampTimer && !this._fadeInPending && this._activeFadeFrac < 0.05) {
        this.setActiveOutputLevel(1, el);
      }
    });
    el.addEventListener('pause', () => {
      if (el !== this.audioEl) return;
      if (this._switchingTracks || this._playInFlight || el.error) return;
      if (!el.paused || !el.src || el.src === window.location.href) return;
      if (this._expectedStreamSrc && el.src !== this._expectedStreamSrc) return;
      this.cancelYoutubeDeadline();
      this.clearStreamLoadWatchdog();
      this.onBuffering?.(false);
      this.emitPlayState(false);
      this.syncMediaSessionState(false);
    });
    el.addEventListener('error', (e) => {
      if (el !== this.audioEl) return;
      if (!el.error || el.error.code === 1) return;
      this.clearStreamLoadWatchdog();
      console.warn('[VEENA Engine] Audio element error:', e);
      this.handleStreamError();
    });
    el.addEventListener('timeupdate', () => {
      if (el !== this.audioEl) return;
      const cur = el.currentTime || 0;
      const dur = el.duration || 0;
      const p = dur > 0 ? cur / dur : 0;
      this.onProgressUpdate?.(p, cur, dur);
      if (dur > 10 && Number.isFinite(dur)) {
        const remaining = dur - cur;
        const preloadWindow = Math.max(12, this._crossfadeSec + 4);
        if (!(el instanceof NativeDeck && el.hasQueue) && (this._gaplessEnabled || this._crossfadeSec > 0) && remaining <= preloadWindow && remaining > 0.3) {
          this.maybePreloadNextTrack();
        }
        if (
          this._crossfadeSec > 0 &&
          !this._crossfadeActive &&
          !this.isPartyGuest &&
          this._repeat !== 'one' &&
          remaining <= this._crossfadeSec &&
          remaining > 0.35
        ) {
          this.triggerCrossfadeTransition(remaining);
        }
      }
      if (this._positionUpdateTimer === 0) {
        this._positionUpdateTimer = window.setTimeout(() => {
          this.syncMediaSessionPosition();
          this._positionUpdateTimer = 0;
        }, 1000);
      }
    });
  }

  async init() {
    if (this.audioEl) return;

    this.corsAudio = new Audio();
    this.corsAudio.crossOrigin = 'anonymous';
    this.corsAudio.preload = 'auto';
    this.corsAudio.volume = 1.0;

    this.directAudio = new Audio();
    this.directAudio.preload = 'auto';
    this.directAudio.volume = this._muted ? 0 : this._volume;

    this.bindAudioListeners(this.corsAudio);
    this.bindAudioListeners(this.directAudio);
    this.audioEl = Capacitor.isNativePlatform() ? this.directAudio : this.corsAudio;
    registerActiveBlobUrlsProvider(() => this.getActiveAudioUrls());
    if (!this._visibilityRestoreBound && typeof document !== 'undefined') {
      this._visibilityRestoreBound = true;
      document.addEventListener('visibilitychange', () => {
        if (document.visibilityState === 'visible' && Capacitor.isNativePlatform()) {
          if (this.audioEl === this.directAudio && this.requiresWebAudio() && !this._retriedDirect) {
            void this.ensureActiveAudioReady().catch(() => {});
          }
        }
      });
    }
    if (!this._vLockDelayUnsub) {
      this._vLockDelayUnsub = vLock.subscribe(() => {
        if (this.isDelayNodeHandlingCompensation()) {
          this.updatePartyDelayNode(true);
        }
      });
    }

    this.setupMediaSession();
    this.restoreState();
  }

  private markPendingPlayOrigin(origin: 'local' | 'remote'): void {
    this._nextPlayOrigin = origin;
    this._nextPlayOriginSetAt = origin === 'remote' ? Date.now() : 0;
  }

  private emitPlayState(playing: boolean, originOverride?: 'local' | 'remote'): void {
    const activeOrigin: 'local' | 'remote' =
      originOverride ??
      (this._nextPlayOrigin === 'remote' && Date.now() - this._nextPlayOriginSetAt < 1200
        ? 'remote'
        : 'local');
    if (originOverride !== undefined || this._nextPlayOrigin === 'remote') {
      this._nextPlayOrigin = 'local';
      this._nextPlayOriginSetAt = 0;
    }
    this._isPlaying = playing;
    if (this._lastEmittedPlaying === playing) return;
    this._lastEmittedPlaying = playing;
    this.onPlayStateChange?.(playing, activeOrigin);
  }

  public setPartySyncMode(enabled: boolean): void {
    if (this._partySyncMode === enabled) return;
    this._partySyncMode = enabled;
    this.syncNativeQueue();
    if (enabled) {
      this.cancelWebAudioPreparation();
      void this.setKaraokeEnabled(false);
    }
    this.updatePartyDelayNode(true);
  }

  public isDelayNodeHandlingCompensation(): boolean {
    return this._partySyncMode && this.webAudioConnected && this.audioEl === this.corsAudio && !!this.delayNode;
  }

  public getTargetDelaySeconds(): number {
    if (!this.isDelayNodeHandlingCompensation()) return 0;
    const comp = vLock.totalCompensationSeconds;
    return Math.max(0, Math.min(1.4, AudioEngine.PARTY_HEADROOM_SEC - comp));
  }

  public getActiveDelayNodeMs(): number {
    return Math.round(this.getTargetDelaySeconds() * 1000);
  }

  public getActiveDspTrimMs(): number {
    return this.isDelayNodeHandlingCompensation() ? vLock.manualOffset : 0;
  }

  /**
   * Effective offset of <audio>.currentTime relative to shared logical Room Air timeline (T_room).
   * When DelayNode is active, currentTime = T_room + totalComp + delaySec (constant 0.50s headroom across -500..+500ms).
   */
  public getEffectiveAudioTargetOffsetSeconds(): number {
    if (this.isDelayNodeHandlingCompensation()) {
      return vLock.totalCompensationSeconds + this.getTargetDelaySeconds();
    }
    return vLock.totalCompensationSeconds;
  }

  public updatePartyDelayNode(smooth = true): void {
    if (!this.delayNode || !this.ctx) return;
    const target = this.getTargetDelaySeconds();
    try {
      const now = this.ctx.currentTime;
      this.delayNode.delayTime.cancelScheduledValues(now);
      if (smooth) {
        this.delayNode.delayTime.setTargetAtTime(target, now, 0.015);
      } else {
        this.delayNode.delayTime.setValueAtTime(target, now);
      }
    } catch (_) {}
  }

  /**
   * Computes current playback position in the shared Room timeline (excluding THIS device's V-Lock & DelayNode headroom).
   */
  public getRoomAirPosition(): number {
    return Math.max(0, this.currentTime - this.getEffectiveAudioTargetOffsetSeconds());
  }

  public pauseForBarrier(): void {
    this._pendingBarrierReqId = this._loadRequestId;
    this.pause('remote');
  }

  public getWebAudioContext(): AudioContext | null {
    return this.ctx;
  }

  /**
   * Unlocks Web Audio synchronously inside a user tap/click before async network sync
   * so newly joining Party Sync guests never pipe audio into a suspended AudioContext.
   */
  public unlockFromUserGesture(): void {
    try {
      void this.init();
      this.connectWebAudio();
      if (this.ctx && this.ctx.state === 'suspended') {
        void this.ctx.resume().catch(() => {});
      }
    } catch (_) {}
  }

  private connectWebAudio() {
    if (this.webAudioConnected || !this.corsAudio) return;

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      // Always use native device hardware sample rate (do not force upsampling in software)
      this.ctx = new AudioCtx({ latencyHint: 'playback' });

      // Connect MediaElementAudioSourceNode on CORS-capable element only
      this.source = this.ctx.createMediaElementSource(this.corsAudio);
      this.corsAudio.volume = 1.0; // Avoid double-attenuation; gainNode owns volume

      this._eqEntryNode = this.ctx.createGain();
      this._eqEntryNode.gain.value = 1.0;
      this.source.connect(this._eqEntryNode);



      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = (this._muted ? 0 : this._volume) * this._voiceFactor * this._duckFactor * this._sleepFadeFactor * this._activeFadeFrac;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.85;

      // 6-band EQ (honors _eqEnabled state even if restored before audio starts)
      let last: AudioNode = this._eqEntryNode;
      this.eqBands = [];
      for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
        const freq = EQ_FREQUENCIES[i];
        const f = this.ctx.createBiquadFilter();
        f.type = freq <= 32 ? 'lowshelf' : freq >= 16000 ? 'highshelf' : 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        let initialGain = this._eqEnabled ? (this._cachedEqGains[i] ?? 0) : 0;
        if (this._eqEnabled && i === 0) initialGain += (this._bassBoost / 10) * 12;
        if (this._eqEnabled && i === 1) initialGain += (this._bassBoost / 10) * 8;
        f.gain.value = initialGain;
        last.connect(f);
        last = f;
        this.eqBands.push(f);
      }

      try {
        this.stereoEffects = createStereoEffects(this.ctx, last);
        this.stereoEffects.setWidth(this._eqEnabled ? this._spatialAudio : 0, false);
        this.stereoEffects.setKaraoke(this._karaokeTrackId != null && this._karaokeTrackId === this._currentTrack?.id, false);
        last = this.stereoEffects.output;
      } catch (spatialErr) {
        console.warn('[VEENA Engine] Stereo effects unavailable:', spatialErr);
      }

      // Gentle transparent limiter prevents digital clipping without vocal pumping/chatter
      const limiter = this.ctx.createDynamicsCompressor();
      limiter.threshold.value = -2.0;
      limiter.knee.value = 6.0;
      limiter.ratio.value = 4.0;
      limiter.attack.value = 0.005;
      limiter.release.value = 0.22;
      this.limiter = limiter;

      last.connect(limiter);
      const delay = this.ctx.createDelay(1.5);
      this.delayNode = delay;
      delay.delayTime.value = this.getTargetDelaySeconds();
      limiter.connect(delay);
      delay.connect(this.analyser);
      this.scratchDuck = this.ctx.createGain();
      this.analyser.connect(this.scratchDuck).connect(this.gainNode);
      this.musicFade = this.ctx.createGain();
      this.gainNode.connect(this.musicFade).connect(this.ctx.destination);
      this.webAudioConnected = true;
      this.updatePartyDelayNode(false);
      this.onAnalyserChange?.(this.analyser);
      this.syncNativeHardwareEq();
      if (!Capacitor.isNativePlatform()) {
        const outLat = typeof (this.ctx as any).outputLatency === 'number' ? (this.ctx as any).outputLatency : 0;
        const baseLat = typeof this.ctx.baseLatency === 'number' ? this.ctx.baseLatency : 0;
        const totalMs = Math.round((outLat + baseLat) * 1000);
        if (totalMs > 0 && Number.isFinite(totalMs)) {
          vLock.setWebPipelineLatencyMs(totalMs);
        }
      }
    } catch (err) {
      console.warn('[VEENA Engine] Web Audio routing failed (will use direct audio):', err);
      // In direct audio mode, audioEl plays directly to speakers without Web Audio routing
      this.webAudioConnected = false;
    }
  }

  private async resumeCtx(timeoutMs = 180) {
    try {
      if (this.ctx && this.ctx.state === 'suspended') {
        await Promise.race([
          this.ctx.resume().catch(() => {}),
          new Promise<void>((resolve) => setTimeout(resolve, timeoutMs)),
        ]);
      }
    } catch (_) {}
  }

  // ---- Playback ----------------------------------------------------------------

  private getEffectiveVolume(): number {
    return (this._muted ? 0 : this._volume) * this._voiceFactor * this._duckFactor * this._sleepFadeFactor;
  }

  private applyActiveOutputVolume() {
    const eff = this.getEffectiveVolume();
    if (this.audioEl instanceof NativeDeck) this.audioEl.nominal(eff);
    if (this.cueOutput) this.cueOutput.gain.value = eff;
    if (this.scratchOutput) this.scratchOutput.gain.value = eff;
    if (this.corsAudio) {
      this.corsAudio.muted = this._muted || this.corsAudio === this._preparingWebAudio?.element;
      this.corsAudio.volume = this.webAudioConnected ? 1.0 : eff;
    }
    if (this.directAudio) {
      this.directAudio.muted = this._muted;
      this.directAudio.volume = eff;
    }
    if (this.audioEl && this.audioEl !== this.corsAudio && this.audioEl !== this.directAudio) {
      this.audioEl.muted = this._muted;
      this.audioEl.volume = this._deckWebAudioNodes.has(this.audioEl) ? 1.0 : eff;
    }
    this.setGainImmediate(eff);
  }

  public setVoiceListening(active: boolean) {
    this._voiceFactor = active ? .025 : 1;
    this.applyActiveOutputVolume();
  }

  public setAudioFocusDucking(ducking: boolean) {
    this._duckFactor = ducking ? 0.3 : 1.0;
    this.applyActiveOutputVolume();
  }

  public setSleepFadeFactor(factor: number) {
    const clamped = Math.max(0, Math.min(1, Number(factor) || 0));
    this._sleepFadeFactor = clamped;
    this.applyActiveOutputVolume();
  }

  private peekNextTrackIndex(): number | null {
    if (!this.queue.length) return null;
    if (this._repeat === 'one') return this.queueIndex;
    if (this._shuffle && this.queue.length > 1) {
      if (
        this._nextShuffleIndex !== null &&
        this._nextShuffleIndex !== this.queueIndex &&
        this._nextShuffleIndex >= 0 &&
        this._nextShuffleIndex < this.queue.length
      ) {
        return this._nextShuffleIndex;
      }
      let pick = this.queueIndex;
      while (pick === this.queueIndex) {
        pick = Math.floor(Math.random() * this.queue.length);
      }
      this._nextShuffleIndex = pick;
      return pick;
    }
    if (this._repeat === 'all') return (this.queueIndex + 1) % this.queue.length;
    if (this.queueIndex < this.queue.length - 1) return this.queueIndex + 1;
    return null;
  }

  private getOrAttachDeckNode(el: HTMLAudioElement): { source: MediaElementAudioSourceNode; gain: GainNode } | null {
    if (el instanceof NativeDeck || !this.ctx || !this._eqEntryNode || !this.webAudioConnected) return null;
    const existing = this._deckWebAudioNodes.get(el);
    if (existing) return existing;
    try {
      const source = this.ctx.createMediaElementSource(el);
      const gain = this.ctx.createGain();
      gain.gain.value = 1.0;
      source.connect(gain);
      gain.connect(this._eqEntryNode);
      const entry = { source, gain };
      this._deckWebAudioNodes.set(el, entry);
      return entry;
    } catch {
      return null;
    }
  }

  private async maybePreloadNextTrack() {
    const nextIdx = this.peekNextTrackIndex();
    if (nextIdx === null) return;
    const nextTrack = this.queue[nextIdx];
    if (!nextTrack || this._preloadedTrackId === nextTrack.id || this._preloadingTrackId === nextTrack.id) return;

    this._preloadingTrackId = nextTrack.id;
    try {
      if (nextTrack.ytVideoId) {
        void warmInnerTubeStream(nextTrack.ytVideoId, this._quality);
      }
      const variant = await resolveTrackQualityVariant(nextTrack, this._quality);
      if (this.peekNextTrackIndex() !== nextIdx || this.queue[nextIdx] !== nextTrack) return;
      const url = variant.offlineBlob || variant.streamUrl || nextTrack.streamUrl || '';
      if (!url) return;
      nextTrack.streamUrl = variant.streamUrl || nextTrack.streamUrl;
      if (this.audioEl instanceof NativeDeck && !this._crossfadeSec && canPlayNative(url) &&
          !isLiveRadioTrack(nextTrack) && sleepTimerService.getOption() !== 'end_of_track') {
        this.syncNativeQueue();
        return;
      }
      this._preloadedTrackId = nextTrack.id;
      this._preloadedUrl = url;

      const native = this.nativeEligible(url) && !isLiveRadioTrack(nextTrack);
      if (!this._preloadAudio || native || this._preloadAudio instanceof NativeDeck) {
        this.clearAudioElement(this._preloadAudio);
        this._preloadAudio = native ? this.newDeck(nextTrack, nextIdx) : new Audio();
        this._preloadAudio.preload = 'auto';
      }
      if (this.isCorsFriendlyUrl(url)) {
        this._preloadAudio.crossOrigin = 'anonymous';
      } else {
        this._preloadAudio.removeAttribute('crossorigin');
      }
      this._preloadAudio.src = url;
      this._preloadAudio.load();
    } catch (_) {
    } finally {
      if (this._preloadingTrackId === nextTrack.id) {
        this._preloadingTrackId = null;
      }
    }
  }

  private promotePreloadedDeck(el: HTMLAudioElement, nextTrack: Track, nextIdx: number, isWebAudioDeck: boolean) {
    this.cancelWebAudioPreparation();
    const oldEl = this.audioEl;
    if (oldEl && oldEl !== el) {
      const oldDeck = this._deckWebAudioNodes.get(oldEl);
      if (oldDeck) {
        try { oldDeck.gain.gain.value = 1.0; } catch (_) {}
      }
      this.clearAudioElement(oldEl);
    }

    this.bindAudioListeners(el);

    if (isWebAudioDeck) {
      if (this.corsAudio && this.corsAudio !== el) {
        this.clearAudioElement(this.corsAudio);
      }
      this.corsAudio = el;
      el.volume = 1.0;
      const deckNode = this._deckWebAudioNodes.get(el);
      if (deckNode) {
        try { deckNode.gain.gain.value = 1.0; } catch (_) {}
      }
      this.setGainImmediate(this.getEffectiveVolume());
    } else {
      if (this.directAudio && this.directAudio !== el) {
        this.clearAudioElement(this.directAudio);
      }
      this.directAudio = el;
      el.volume = this.getEffectiveVolume();
    }

    // Allocate a clean preload element for the upcoming track so this promoted deck stays untouched
    if (el === this._preloadAudio) {
      this._preloadAudio = new Audio();
      this._preloadAudio.preload = 'auto';
    }

    this.audioEl = el;
    this.syncNativeHardwareEq();
    this._expectedStreamSrc = el.src || '';
    this._currentTrack = nextTrack;
    this.handleKaraokeTrackChange(nextTrack);
    if (this._karaokeSticky && this._karaokeTrackId === nextTrack.id && el === this.corsAudio) {
      this.activateStickyKaraokeForCurrentTrack(nextTrack.id);
    }
    this.queueIndex = nextIdx;
    this.syncNativeQueue();
    this._loadRequestId++;
    this._preloadedTrackId = null;
    this._preloadedUrl = null;
    this._preloadingTrackId = null;
    this._nextShuffleIndex = null;
    this._failedUrls.clear();
    this._fallbackAttempts = 0;

    if (el.duration && Number.isFinite(el.duration) && el.duration > 0) {
      nextTrack.duration = Math.round(el.duration);
    }

    this.updateMediaSession(nextTrack);
    this.onTrackChange?.({ ...nextTrack }, 'local');
    this.onQueueChange?.([...this.queue], this.queueIndex);
    this.onRecordingStarted?.(nextTrack);
    this.emitPlayState(true, 'local');
    this.syncMediaSessionState(true);
    this.onBuffering?.(false);
    this.saveState();
  }

  private async triggerCrossfadeTransition(fadeDurationSec: number) {
    const nextIdx = this.peekNextTrackIndex();
    if (nextIdx === null) return;
    const nextTrack = this.queue[nextIdx];
    if (!nextTrack) return;

    const url = (this._preloadedTrackId === nextTrack.id ? this._preloadedUrl : null) || nextTrack.streamUrl || '';
    if (!url || !this.audioEl) return;

    // Respect Sleep Timer ("End of current track") cleanly before overlapping into the next track
    const haltedBySleep = this.onTrackEnd?.() === true;
    if (haltedBySleep) {
      return;
    }

    this._crossfadeActive = true;
    const oldEl = this.audioEl;
    const isOldWebAudio = oldEl === this.corsAudio && this.webAudioConnected && this.gainNode;
    const effVol = this.getEffectiveVolume();
    const fadeMs = Math.max(400, Math.min(fadeDurationSec * 1000, this._crossfadeSec * 1000));

    const incomingEl = this._preloadAudio || new Audio();
    this._crossfadeInEl = incomingEl;
    const canRouteIncomingWebAudio = this.isCorsFriendlyUrl(url) && this.webAudioConnected && !!this.ctx;
    if (incomingEl.src !== url) {
      if (this.isCorsFriendlyUrl(url)) incomingEl.crossOrigin = 'anonymous';
      else incomingEl.removeAttribute('crossorigin');
      incomingEl.src = url;
      incomingEl.load();
    }

    const incomingDeck = canRouteIncomingWebAudio ? this.getOrAttachDeckNode(incomingEl) : null;
    if (incomingDeck) {
      incomingEl.volume = 1.0;
      incomingDeck.gain.gain.value = 0;
    } else {
      incomingEl.volume = 0;
    }

    try {
      await incomingEl.play();
    } catch (_) {
      this._crossfadeActive = false;
      this._crossfadeInEl = null;
      return;
    }

    if (!this._crossfadeActive || this._crossfadeInEl !== incomingEl) {
      try { incomingEl.pause(); } catch (_) {}
      return;
    }

    this._crossfadeOutEl = oldEl;
    const steps = Math.max(8, Math.round(fadeMs / 50));
    let step = 0;
    if (this._crossfadeTimer) clearInterval(this._crossfadeTimer);
    this._crossfadeTimer = window.setInterval(() => {
      step++;
      const frac = Math.min(1, step / steps);
      const curEffVol = this.getEffectiveVolume();
      try {
        if (isOldWebAudio && incomingDeck && this.gainNode) {
          this.setGainImmediate(curEffVol);
          oldEl.volume = Math.max(0, 1 - frac);
          incomingDeck.gain.gain.value = frac;
        } else if (isOldWebAudio && this.gainNode) {
          this.setGainImmediate(curEffVol * (1 - frac));
          incomingEl.volume = curEffVol * frac;
        } else {
          oldEl.volume = curEffVol * (1 - frac);
          if (incomingDeck) {
            incomingDeck.gain.gain.value = frac;
          } else {
            incomingEl.volume = curEffVol * frac;
          }
        }
      } catch (_) {}

      if (frac >= 1) {
        if (this._crossfadeTimer) {
          clearInterval(this._crossfadeTimer);
          this._crossfadeTimer = null;
        }
        this._crossfadeOutEl = null;
        this._crossfadeInEl = null;
        this._crossfadeActive = false;

        // Directly promote the already-playing incoming deck — zero pause, reload, or seek hiccup!
        this.promotePreloadedDeck(incomingEl, nextTrack, nextIdx, !!incomingDeck);
      }
    }, Math.round(fadeMs / steps));
  }

  setCrossfadeSeconds(seconds: number) {
    this._crossfadeSec = Math.max(0, Math.min(12, Number(seconds) || 0));
    this.syncNativeQueue();
    try { localStorage.setItem('veena_crossfade_sec', String(this._crossfadeSec)); } catch (_) {}
  }

  getCrossfadeSeconds(): number {
    return this._crossfadeSec;
  }

  setGaplessEnabled(enabled: boolean) {
    this._gaplessEnabled = !!enabled;
    try { localStorage.setItem('veena_gapless_playback', String(this._gaplessEnabled)); } catch (_) {}
  }

  getGaplessEnabled(): boolean {
    return this._gaplessEnabled;
  }

  private cancelActiveCrossfade() {
    if (this._crossfadeTimer) {
      clearInterval(this._crossfadeTimer);
      this._crossfadeTimer = null;
    }
    this._crossfadeActive = false;
    if (this._crossfadeOutEl) {
      const usesWebAudio = this._crossfadeOutEl === this.corsAudio && this.webAudioConnected;
      try { this._crossfadeOutEl.volume = usesWebAudio ? 1 : this.getEffectiveVolume(); } catch (_) {}
    }
    this._crossfadeOutEl = null;
    if (this._crossfadeInEl) {
      try { this._crossfadeInEl.pause(); } catch (_) {}
      const deckNode = this._deckWebAudioNodes.get(this._crossfadeInEl);
      if (deckNode) {
        try { deckNode.gain.gain.value = 1.0; } catch (_) {}
      }
      if (this._crossfadeInEl !== this._preloadAudio) {
        this.clearAudioElement(this._crossfadeInEl);
      }
      this._crossfadeInEl = null;
    }
    if (this._preloadAudio) {
      try { this._preloadAudio.pause(); } catch (_) {}
    }
    if (this.gainNode && this.webAudioConnected) {
      this.setGainImmediate(this.getEffectiveVolume());
    }
  }

  private clearAudioElement(el: HTMLAudioElement | null) {
    if (!el) return;
    const prevSrc = el.src;
    try { el.pause(); } catch (_) {}
    try { el.playbackRate = 1.0; } catch (_) {}
    try {
      el.removeAttribute('src');
      el.load();
    } catch (_) {}
    if (prevSrc && prevSrc.startsWith('blob:')) {
      releaseUnusedBlobUrl(prevSrc);
    }
  }

  private cancelRampTimer() {
    if (this._rampTimer !== null) {
      clearTimeout(this._rampTimer);
      this._rampTimer = null;
    }
    if (this._rampRaf !== null) {
      cancelAnimationFrame(this._rampRaf);
      this._rampRaf = null;
    }
  }

  private setActiveOutputLevel(frac: number, el: HTMLAudioElement | null = this.audioEl, smoothRamp = false) {
    const clampedFrac = Math.max(0, Math.min(1, frac));
    this._activeFadeFrac = clampedFrac;
    const target = this.getEffectiveVolume() * clampedFrac;
    if (!el) {
      this.setGainImmediate(target);
      return;
    }
    const isWebAudio = (el === this.corsAudio && this.webAudioConnected && this.gainNode) || this._deckWebAudioNodes.has(el);
    try {
      if (isWebAudio && this.gainNode) {
        if (el === this.corsAudio) this.corsAudio.volume = 1.0;
        const deck = this._deckWebAudioNodes.get(el);
        if (deck && el !== this.corsAudio) deck.gain.gain.value = 1.0;
        if (smoothRamp && this.ctx && this.ctx.state === 'running') {
          this.gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
          this.gainNode.gain.setTargetAtTime(target, this.ctx.currentTime, 0.005);
        } else {
          this.setGainImmediate(target);
        }
      } else {
        el.volume = target;
      }
    } catch (_) {}
  }

  private runVolumeRamp(
    el: HTMLAudioElement,
    fromFrac: number,
    toFrac: number,
    durationMs: number,
    shouldContinue: () => boolean,
    onDone?: () => void
  ) {
    this.cancelRampTimer();
    const safeDuration = Math.max(40, durationMs);
    const isFadeIn = toFrac >= fromFrac;
    const startTime = performance.now();
    this.setActiveOutputLevel(fromFrac, el, false);

    const scheduleNext = () => {
      if (typeof document !== 'undefined' && !document.hidden && typeof requestAnimationFrame === 'function') {
        this._rampRaf = requestAnimationFrame(tick);
      } else {
        this._rampTimer = window.setTimeout(tick, 16);
      }
    };

    const tick = () => {
      this._rampTimer = null;
      this._rampRaf = null;
      if (!shouldContinue()) {
        return;
      }
      const elapsed = performance.now() - startTime;
      const t = Math.max(0, Math.min(1, elapsed / safeDuration));
      // Perceptual power curves matched to human loudness:
      // Fade-in glides 0 -> 1 -> 2 -> 3 evenly; fade-out drops crisply 2 -> 1 -> 0.
      const eased = isFadeIn
        ? Math.pow(t, 1.55)
        : 1 - Math.pow(1 - t, 1.85);
      const frac = fromFrac + (toFrac - fromFrac) * eased;
      const finished = t >= 1 || (!isFadeIn && toFrac === 0 && frac <= 0.01);
      this.setActiveOutputLevel(finished ? toFrac : frac, el, !finished);
      if (!finished) {
        scheduleNext();
      } else {
        onDone?.();
      }
    };
    scheduleNext();
  }

  private waitForNextUiPaint(maxWaitMs = 45): Promise<void> {
    if (typeof document !== 'undefined' && !document.hidden && typeof requestAnimationFrame === 'function') {
      return new Promise((resolve) => {
        let done = false;
        const finish = () => {
          if (done) return;
          done = true;
          resolve();
        };
        const tId = window.setTimeout(finish, maxWaitMs);
        requestAnimationFrame(() => {
          clearTimeout(tId);
          finish();
        });
      });
    }
    return new Promise((resolve) => setTimeout(resolve, 16));
  }

  private async waitForAudioOutputFlow(
    el: HTMLAudioElement,
    reqId: number,
    fadeId: number,
    baseTime: number
  ): Promise<boolean> {
    const stillValid = () =>
      this._loadRequestId === reqId &&
      this._playPauseFadeId === fadeId &&
      this.audioEl === el &&
      !el.paused &&
      !this._partySyncMode &&
      this._isPlaying;

    if (!stillValid()) return false;

    // If stream is still buffering before first playable frame, hold volume at 0 until playback starts.
    if (el.readyState < 2) {
      await new Promise<void>((resolve) => {
        let resolved = false;
        const finish = () => {
          if (resolved) return;
          resolved = true;
          el.removeEventListener('playing', onReady);
          el.removeEventListener('canplay', onReady);
          clearInterval(pollId);
          clearTimeout(maxWaitId);
          resolve();
        };
        const onReady = () => finish();
        el.addEventListener('playing', onReady);
        el.addEventListener('canplay', onReady);
        const pollId = window.setInterval(() => {
          if (!stillValid() || el.readyState >= 2) finish();
        }, 25);
        const maxWaitId = window.setTimeout(finish, 4000);
      });
      if (!stillValid()) return false;
    }

    // Let one frame commit UI updates & detect when Android AudioTrack/decoder actually advances samples
    // so fade-in starts on real audible output rather than burning during decoder wake-up (0 0 3).
    const waitStart = performance.now();
    await this.waitForNextUiPaint(40);
    while (stillValid()) {
      const advanced = Math.abs((el.currentTime || 0) - baseTime) >= 0.012;
      const elapsed = performance.now() - waitStart;
      if (advanced || elapsed >= 95) {
        return true;
      }
      await this.waitForNextUiPaint(24);
    }
    return false;
  }

  private async startFadeInWhenReady(
    el: HTMLAudioElement,
    reqId: number,
    fadeId: number,
    startFrac: number,
    durationMs: number,
    baseTime: number
  ) {
    if (startFrac < 0.05) {
      const ready = await this.waitForAudioOutputFlow(el, reqId, fadeId, baseTime);
      if (!ready) {
        if (this._playPauseFadeId === fadeId) this._fadeInPending = false;
        return;
      }
    }
    if (
      this._playPauseFadeId !== fadeId ||
      this._loadRequestId !== reqId ||
      this.audioEl !== el ||
      el.paused ||
      this._partySyncMode ||
      !this._isPlaying
    ) {
      if (this._playPauseFadeId === fadeId) this._fadeInPending = false;
      return;
    }
    this._fadeInPending = false;
    const effectiveMs = startFrac > 0.05
      ? Math.max(80, Math.round(durationMs * (1 - startFrac)))
      : durationMs;
    this.runVolumeRamp(
      el,
      startFrac,
      1,
      effectiveMs,
      () => this._playPauseFadeId === fadeId && this._loadRequestId === reqId && this.audioEl === el && !this._partySyncMode && this._isPlaying,
      () => { this._activeFadeFrac = 1.0; }
    );
  }

  private setGainImmediate(val: number) {
    if (!this.gainNode) return;
    try {
      if (this.ctx) {
        this.gainNode.gain.cancelScheduledValues(this.ctx.currentTime);
      }
      this.gainNode.gain.value = val;
    } catch (_) {}
  }

  private async fadeOutAndClearAll(reqId: number, durationMs = 180) {
    ++this._playPauseFadeId;
    this._activeFadeFrac = 1.0;
    this.cancelRampTimer();
    this._switchingTracks = true;
    try {
      const active = this.audioEl;
      if (active && !active.paused && durationMs > 0) {
        const isWebAudio = active === this.corsAudio && this.gainNode && this.webAudioConnected;
        const startVol = isWebAudio ? this.getEffectiveVolume() * this._activeFadeFrac : active.volume;
        const steps = 9;
        const stepMs = Math.max(14, Math.floor(durationMs / steps));
        for (let i = steps - 1; i >= 0; i--) {
          if (this._loadRequestId !== reqId) return;
          const t = (steps - i) / steps;
          const frac = 0.5 + 0.5 * Math.cos(Math.PI * t);
          try {
            if (isWebAudio) {
              this.setGainImmediate(startVol * frac);
            } else {
              active.volume = startVol * frac;
            }
          } catch (_) {}
          await new Promise((r) => setTimeout(r, stepMs));
        }
      }
      if (this._loadRequestId !== reqId) return;
      this.clearAudioElement(this.corsAudio);
      this.clearAudioElement(this.directAudio);
      this._activeFadeFrac = 0;
      if (this.gainNode && this.webAudioConnected) {
        this.setGainImmediate(0);
      }
      this._isPlaying = false;
      this._lastEmittedPlaying = false;
    } finally {
      if (this._loadRequestId === reqId) {
        this._switchingTracks = false;
      }
    }
  }

  private rampInActiveVolume(el: HTMLAudioElement, reqId: number, durationMs = 220) {
    const fadeId = ++this._playPauseFadeId;
    this.runVolumeRamp(
      el,
      0,
      1,
      durationMs,
      () => this._loadRequestId === reqId && this._playPauseFadeId === fadeId && this.audioEl === el && !this._partySyncMode,
      () => { this._activeFadeFrac = 1.0; }
    );
  }

  private resolvePendingSyncPlay() {
    this.cancelRampTimer();
    if (this._syncTimeoutId) {
      clearTimeout(this._syncTimeoutId);
      this._syncTimeoutId = null;
    }
    if (this.corsAudio) {
      this.corsAudio.muted = this._muted || this.corsAudio === this._preparingWebAudio?.element;
      if (this.webAudioConnected) this.corsAudio.volume = 1.0;
    }
    if (this.directAudio) this.directAudio.muted = this._muted;
    if (this.gainNode && this.webAudioConnected && this.ctx) {
      this.setGainImmediate(this.getEffectiveVolume());
    }
    const r = this._syncPlayResolve;
    if (r) {
      this._syncPlayResolve = null;
      r();
    }
  }

  async loadTrack(track: Track, autoplay = true, origin: 'local' | 'remote' = 'local', immediate = false, automatic = false) {
    this.cancelYoutubeDeadline();
    if(!automatic)this._selectionRevision++;
    this.cancelWebAudioPreparation();
    this.cancelActiveCrossfade();
    if (this._preloadAudio instanceof NativeDeck) this.clearAudioElement(this._preloadAudio);
    this.clearStreamLoadWatchdog();
    this._preloadedTrackId = null;
    this._preloadedUrl = null;
    const reqId = ++this._loadRequestId;
    this._resolvingFallbackReqId = 0;

    // Only reuse loaded element if exact same track AND valid non-errored stream is already loaded
    const hasSameSrc =
      this._currentTrack?.id === track.id &&
      this.audioEl &&
      this.audioEl.src &&
      this.audioEl.src !== window.location.href &&
      !this.audioEl.error &&
      (!track.streamUrl || this.audioEl.src === track.streamUrl ||
        (this.audioEl.src.includes('/karaoke-audio?') && new URL(this.audioEl.src).searchParams.get('src') === track.streamUrl));

    if (hasSameSrc && !(this._partySyncMode && this.audioEl instanceof NativeDeck)) {
      if (autoplay && this.audioEl && this.audioEl.readyState < 2) this.armStreamLoadWatchdog(reqId, this.audioEl);
      if (autoplay && !this._isPlaying) {
        await this.play(origin, true, immediate);
      }
      return;
    }

    this.recoveryPosition = 0;
    // A new play gets a fresh retry budget, including after a failed same-song load.
    this._failedUrls.clear();
    this._fallbackAttempts = 0;
    // If reloading the same track after a stream error, clear dead URL so fresh/fallback recovery runs
    if (this._currentTrack?.id === track.id && this.audioEl?.error) {
      const deadSrc = this.audioEl.src;
      if (deadSrc && deadSrc !== window.location.href) {
        this._failedUrls.add(deadSrc);
        if (track.streamUrl === deadSrc) {
          track.streamUrl = undefined;
        }
      }
    } else if (track.streamUrl && track.streamUrl.includes('googlevideo.com') && !this._currentTrack) {
      // Initial cold boot: never reuse a persisted googlevideo URL across app sessions
      track.streamUrl = undefined;
    }

    await this.init();
    if (!this.corsAudio || !this.directAudio || this._loadRequestId !== reqId) return;

    this.resolvePendingSyncPlay();
    this._pendingBarrierReqId = null;
    this._lastTrackLoadedTime = Date.now();
    this._retriedDirect = false;
    this._retriedLiveResolve = false;
    this._lastHandledErrorKey = '';
    this._lastHandledErrorAt = 0;
    this._nextShuffleIndex = null;

    // Immediately fade out & unload previous audio BEFORE resolving the next track
    // so an old song can never keep playing behind the new title/artwork.
    const switchingTracks = !!this._currentTrack && this._currentTrack.id !== track.id;
    if (switchingTracks || this.audioEl?.error) {
      await this.fadeOutAndClearAll(reqId, this._isPlaying ? 105 : 0);
      if (this._loadRequestId !== reqId) return;
    }

    if (track.artworkUrl) {
      track.artworkUrl = upgradeArtworkUrl(track.artworkUrl);
    }

    let streamUrl = (track.offlineBlob && track.offlineBlob.startsWith('blob:'))
      ? track.offlineBlob
      : (track.streamUrl || '');
    if (streamUrl.includes('audio-ssl.itunes.apple.com')) {
      streamUrl = '';
      track.streamUrl = undefined;
    }

    this._currentTrack = track;
    this.handleKaraokeTrackChange(track);
    this.updateMediaSession(track);
    this.onBuffering?.(true);

    const isLiveStream = isLiveRadioTrack(track);
    if (isLiveStream) this._failedUrls.clear();
    const privateSrc = await this.privateRoute(track);
    if (this._loadRequestId !== reqId) return;
    if (privateSrc) streamUrl = privateSrc;
    else if (track.ytVideoId && !this._partySyncMode && !this.isPartyGuest &&
        /^http:\/\/127\.0\.0\.1:\d+\/innertube-stream\?/.test(streamUrl)) {
      // Saved search/history entries can point to a previous process's loopback port.
      const port = await mediaNotificationService.getLocalMediaPort(true).catch(() => 0);
      if (this._loadRequestId !== reqId) return;
      if (port) {
        const route = new URL(streamUrl);
        route.port = String(port);
        streamUrl = track.streamUrl = route.href;
      } else streamUrl = '';
    }

    // Emit onTrackChange IMMEDIATELY only if streamUrl is already present so UI updates instantaneously
    // AND wait until network streamUrl resolves when missing so Party barriers never fire twice or without a URL.
    const alreadyHasStream = !!streamUrl && !streamUrl.startsWith('/api/');
    if (alreadyHasStream) {
      this.onTrackChange?.(track, origin);
    }

    // Resolve exact quality variant (or missing streamUrl) cleanly without double-firing onTrackChange barriers
    // Never overwrite 24/7 live radio broadcasts with Saavn/YouTube quality variants
    if (
      !isLiveStream && !privateSrc &&
      track.source !== 'local' &&
      (!streamUrl ||
        streamUrl.startsWith('blob:') ||
        streamUrl.startsWith('/api/') ||
        (streamUrl.includes('saavncdn.com') && /_(96|160|320)\.mp4/.test(streamUrl)) ||
        (track.quality && track.quality !== this._quality))
    ) {
      const needsNetwork = !streamUrl || streamUrl.startsWith('/api/');
      if (needsNetwork) this.onBuffering?.(true);
      const variant = await resolveTrackQualityVariant(track, this._quality);
      if (this._loadRequestId !== reqId) return;
      if (variant.streamUrl || variant.offlineBlob) {
        streamUrl = variant.offlineBlob || variant.streamUrl;
        if (variant.offlineBlob) track.offlineBlob = variant.offlineBlob;
        if (variant.streamUrl) track.streamUrl = variant.streamUrl;
        if (variant.source) track.source = variant.source;
        track.isLossless = variant.isTrueLossless;
        track.quality = this._quality;
        track.formatBadge = variant.formatBadge;
        if (alreadyHasStream) {
          this.onTrackMetaUpdate?.({ ...track });
        }
      }
      if (needsNetwork) this.onBuffering?.(false);
    } else {
      track.quality = track.quality || this._quality;
      track.formatBadge =
        track.formatBadge ||
        (isLiveStream ? 'LIVE' : track.isLossless ? 'LOSSLESS' : this._quality === 'low' ? '96k AAC' : this._quality === 'medium' ? '160k AAC' : '320k AAC');
    }

    // Cross-provider fallback cascade right during loadTrack if primary resolver yielded empty URL
    if (!isLiveStream && !streamUrl && track.source !== 'local') {
      this.onBuffering?.(true);
      const playId = this._syncPlayId;
      let fallback = await resolveFallbackStreamForTrack(track, this._quality, this._failedUrls).catch(() => null);
      if (this._loadRequestId !== reqId || this._syncPlayId !== playId) return;
      if (!fallback?.streamUrl && navigator.onLine !== false) {
        await new Promise(resolve => window.setTimeout(resolve, 800));
        if (this._loadRequestId !== reqId || this._syncPlayId !== playId) return;
        fallback = await resolveTrackQualityVariant(track, this._quality).catch(() => null);
        if (this._loadRequestId !== reqId || this._syncPlayId !== playId) return;
      }
      this.onBuffering?.(false);
      if (fallback?.streamUrl) {
        streamUrl = fallback.streamUrl;
        track.streamUrl = fallback.streamUrl;
        if (fallback.source) track.source = fallback.source;
        track.formatBadge = fallback.formatBadge;
      }
    }

    if (!alreadyHasStream && this._loadRequestId === reqId) {
      this.onTrackChange?.({ ...track }, origin);
    }

    if (!streamUrl) {
      this.onBuffering?.(false);
      this.clearAudioElement(this.corsAudio);
      this.clearAudioElement(this.directAudio);
      this.emitPlayState(false);
      console.warn('[VEENA Engine] Stream unavailable for track:', track.title);
      this.onError?.(`Unable to play "${track.title}" right now.`);
      return;
    }

    if (!isLiveStream && !this.nativeEligible(streamUrl) && this.requiresWebAudio(track)) streamUrl = await this.playbackRoute(streamUrl);
    if (this._loadRequestId !== reqId) return;

    this._switchingTracks = true;
    try {
      this.clearAudioElement(this.corsAudio);
      this.clearAudioElement(this.directAudio);
    } finally {
      this._switchingTracks = false;
    }

    const targetEl = isLiveStream && !this.nativeEligible(streamUrl) ? this.activateLiveRadioStream(streamUrl)
      : this.selectDeck(streamUrl);
    this.audioEl = targetEl;
    this.syncNativeHardwareEq();
    if (this._partySyncMode) {
      this.updatePartyDelayNode(false);
    }
    if (autoplay && !immediate && !this._partySyncMode) {
      this.setActiveOutputLevel(0, targetEl);
    } else if (targetEl === this.directAudio || !this.webAudioConnected) {
      targetEl.volume = this._muted ? 0 : this._volume;
    } else {
      targetEl.volume = 1.0;
    }

    if (!isLiveStream || targetEl instanceof NativeDeck) {
      targetEl.src = streamUrl;
      this._expectedStreamSrc = targetEl.src;
      targetEl.load();
      this.syncNativeQueue();
      if (targetEl === this.corsAudio && this._karaokeSticky && this._karaokeTrackId === track.id) {
        this.activateStickyKaraokeForCurrentTrack(track.id);
      }
    }

    // Never auto-play if a Party sync barrier paused this load request to synchronize all peers!
    if (autoplay && this._loadRequestId === reqId && this._pendingBarrierReqId !== reqId) {
      this.armStreamLoadWatchdog(reqId, targetEl, 8500);
      await this.play(origin, true, immediate);
    } else if (!autoplay && this._loadRequestId === reqId) {
      this.onBuffering?.(false);
    }

    if (this._loadRequestId === reqId) {
      this.saveState();
    }
  }

  private async moveDirectPlaybackToWebAudio() {
    const direct = this.directAudio;
    const target = this.corsAudio;
    const src = direct?.src;
    // An explicit Karaoke request may retry a failed handoff or probe an unfamiliar HTTPS host.
    const karaoke = this.karaokePreparation;
    const canPrepare = () => !karaoke?.signal.aborted && (this.shouldUseWebAudio(src || '') ||
      (!!karaoke && !!src && (this.isCorsFriendlyUrl(src) || src.startsWith('https://'))));
    if (!direct || !target || this.audioEl !== direct || (this._retriedDirect && !karaoke) || this._partySyncMode ||
        this._crossfadeActive || !src || src === window.location.href || !canPrepare()) return;

    const reqId = this._loadRequestId;
    const stillCurrent = () => this._loadRequestId === reqId && this.audioEl === direct &&
      this.corsAudio === target && direct.src === src && !this._crossfadeActive &&
      !this._partySyncMode && canPrepare();

    this.connectWebAudio();
    await this.resumeCtx(karaoke ? 900 : 180);
    if (!stillCurrent() || !this.webAudioConnected || this.ctx?.state !== 'running') return;

    let playTimeout: number | undefined;
    const preparation = { element: target };
    this._preparingWebAudio = preparation;
    try {
      let playbackSrc = (karaoke || this.requiresWebAudio()) ? await this.playbackRoute(src) : src;
      if (karaoke && src.includes('/innertube-stream?')) {
        // Reuse the working stream for subsequent range reads, not its one-shot refresh flag.
        const cached = new URL(src);
        cached.searchParams.delete('nocache');
        cached.searchParams.delete('retry');
        playbackSrc = cached.href;
      }
      if (!stillCurrent()) return;
      target.muted = true;
      target.src = playbackSrc;
      target.load();
      await this.waitForSeekable(target, karaoke ? 5000 : 3500);
      if (karaoke && stillCurrent() && (target.error || target.readyState < 1) &&
          playbackSrc.includes('/innertube-stream?')) {
        const fresh = new URL(playbackSrc);
        fresh.searchParams.set('nocache', '1');
        fresh.searchParams.set('retry', String(Date.now()));
        target.src = fresh.href;
        target.load();
        await this.waitForSeekable(target, 4500);
      }
      if (!stillCurrent()) return;
      if (target.error || target.readyState < 1) {
        this._retriedDirect = true;
        return;
      }

      target.currentTime = direct.currentTime || 0;
      if (this._isPlaying && !direct.paused) {
        // Keep the original decoder audible until the new route can actually play.
        const playing = await Promise.race([
          target.play().then(() => true, () => false),
          new Promise<boolean>(resolve => { playTimeout = window.setTimeout(() => resolve(false), 3500); }),
        ]);
        if (!stillCurrent()) return;
        if (!playing || target.error || this.ctx?.state !== 'running') {
          this._retriedDirect = true;
          return;
        }
      }

      // Startup buffering leaves the muted decoder behind the audible one.
      // Catch up before switching, without seeking the playing stream or
      // applying any ongoing rate correction to the active player.
      const until = performance.now() + 1800;
      const rate = direct.playbackRate;
      try {
        if (Math.abs(target.currentTime - direct.currentTime) > .55) {
          target.currentTime = direct.currentTime;
        }
        while (stillCurrent() && !direct.paused && this._isPlaying) {
          if (target.error || target.paused || this.ctx?.state !== 'running') return;
          const lag = direct.currentTime - target.currentTime;
          if (!target.seeking && target.readyState >= 2 && Math.abs(lag) <= .035) break;
          if (performance.now() >= until) return;
          if (!target.seeking && target.readyState >= 2) {
            const speed = rate * (lag > 0 ? 1.5 : .6);
            if (target.playbackRate !== speed) target.playbackRate = speed;
          }
          await new Promise(resolve => window.setTimeout(resolve, 16));
        }
      } finally {
        if (this._preparingWebAudio === preparation && target.playbackRate !== rate) target.playbackRate = rate;
      }
      if (!stillCurrent()) return;
      if (!this._isPlaying || direct.paused) {
        target.pause();
        target.currentTime = direct.currentTime;
      }
      this.audioEl = target;
      this._expectedStreamSrc = target.src;
      this._preparingWebAudio = null;
      this.clearAudioElement(direct);
      this.clearStreamLoadWatchdog();
      target.muted = this._muted;
      target.volume = 1;
      this.setActiveOutputLevel(1, target);
      this.syncNativeHardwareEq();
      this.updatePartyDelayNode(false);
      this.syncMediaSessionPosition();
      this.onBuffering?.(false);
    } catch {
      if (stillCurrent()) this._retriedDirect = true;
    } finally {
      window.clearTimeout(playTimeout);
      if (this._preparingWebAudio === preparation) {
        this._preparingWebAudio = null;
        if (this._loadRequestId === reqId && this.audioEl === direct && this.corsAudio === target) {
          this.clearAudioElement(target);
        }
        target.muted = this._muted;
      }
    }
  }

  private cancelWebAudioPreparation() {
    this.karaokePreparation?.abort();
    this.karaokePreparation = null;
    const target = this._preparingWebAudio?.element;
    this._preparingWebAudio = null;
    this._webAudioHandoff = null;
    if (target && target !== this.audioEl) {
      this.clearAudioElement(target);
      target.muted = this._muted;
    }
  }

  private async ensureActiveAudioReady() {
    if (!this.corsAudio || !this.directAudio) return;
    const isBgHidden = typeof document !== 'undefined' && document.hidden;
    if (this.audioEl instanceof NativeDeck && !this._partySyncMode) return;
    if (this.audioEl === this.directAudio) {
      // Android WebView stops pumping WebAudio AAudio sinks when backgrounded.
      // Never migrate an audible directAudio stream onto WebAudio while hidden.
      if (Capacitor.isNativePlatform() && isBgHidden && !this._karaokeTrackId && !this._partySyncMode) return;
      if (this._webAudioHandoff) return this._webAudioHandoff;
      const handoff = this.moveDirectPlaybackToWebAudio();
      this._webAudioHandoff = handoff;
      try {
        await handoff;
      } finally {
        if (this._webAudioHandoff === handoff) this._webAudioHandoff = null;
      }
      return;
    }
    if (this.audioEl === this.corsAudio) {
      if (Capacitor.isNativePlatform() && isBgHidden && !this._partySyncMode) {
        await this.fallbackCorsToDirect(this._loadRequestId);
        return;
      }
      this.connectWebAudio();
      await this.resumeCtx();
      if (!this.webAudioConnected || (this.ctx && this.ctx.state !== 'running')) {
        await this.fallbackCorsToDirect(this._loadRequestId);
      }
    }
  }

  private handleKaraokeTrackChange(track: Track) {
    if (!this._karaokeSticky || isLiveRadioTrack(track) || this._partySyncMode || this.isPartyGuest) {
      if (!this._karaokeTrackId) return;
      this._karaokeTrackId = null;
      this._karaokeSticky = false;
      this.stereoEffects?.setKaraoke(false, false);
      return;
    }
    if (this._karaokeTrackId === track.id) return;
    this._karaokeTrackId = track.id;
    this.stereoEffects?.setKaraoke(true, false);
  }

  private activateStickyKaraokeForCurrentTrack(trackId: string) {
    if (!this._karaokeSticky || this._karaokeTrackId !== trackId || this.audioEl !== this.corsAudio) return;
    this.connectWebAudio();
    this.stereoEffects?.setKaraoke(true, false);
  }

  public primeVinylScratch() {
    try {
      if (!this.scratchContext) {
        const ctx = new AudioContext({ latencyHint: 'interactive' });
        this.scratchContext = ctx;
        this.scratchOutput = ctx.createGain();
        this.scratchOutput.connect(ctx.destination);
        this.groove = prepareGroove(ctx);
      }
      if (this.scratchContext.state === 'suspended') void this.scratchContext.resume().catch(() => {});
    } catch { /* Disc seeking remains available without Web Audio. */ }
  }

  public startVinylScratch() {
    this.primeVinylScratch();
    if (!this.scratchContext || !this.groove) return;
    if (!this.ctx || !this.scratchOutput || !this.scratchDuck || this._muted) return;
    if (this.ctx.state === 'suspended') void this.ctx.resume().catch(() => {});
    this.scratchOutput.gain.value = this.getEffectiveVolume();
    const el = this.audioEl;
    const routed = el && (el === this.corsAudio || this._deckWebAudioNodes.has(el));
    const duck = this.scratchDuck.gain;
    const scratch = createVinylScratch(this.scratchContext, this.scratchOutput, this.groove, duck, this.ctx);
    // Direct streams bypass the Web Audio graph. Follow the same gain envelope.
    cancelAnimationFrame(this.scratchMirror);
    if (!el || routed) return scratch;
    let released = false;
    const mirror = () => {
      if (this.audioEl !== el || this._deckWebAudioNodes.has(el)) return;
      const done = released && (duck.value > 0.995 || this.ctx?.state !== 'running');
      el.volume = this.getEffectiveVolume() * this._activeFadeFrac * (done ? 1 : duck.value);
      if (!done) this.scratchMirror = requestAnimationFrame(mirror);
    };
    mirror();
    return { move: scratch.move, stop: () => { released = true; scratch.stop(); } };
  }

  public playKaraokeChime(closing: boolean) {
    if (this._muted || !this._volume) return;
    const native = this.audioEl instanceof NativeDeck ? this.audioEl : null;
    // Media3 has no Web Audio graph. Unlock the interaction channel on this tap.
    if (native || !this.ctx) this.primeVinylScratch();
    const context = native ? this.scratchContext : this.ctx ?? this.scratchContext;
    if (!context || context.state === 'closed') return;
    if (context.state !== 'running') void context.resume().catch(() => {});
    native?.karaokeFade(closing ? 'exit' : 'enter');
    // Keep playback fades independent from the transition melody.
    const output = context.createGain();
    this.cueOutput = output;
    output.gain.value = this.getEffectiveVolume();
    output.connect(context.destination);
    // Only the music passes through this gain. Pause, mute and user volume
    // continue to control the upstream master independently of the cue.
    const fade = native ? undefined : this.musicFade?.gain;
    const now = context.currentTime;
    const release = closing ? .87 : 1.48;
    const end = closing ? 1.48 : 2.35;
    fade?.cancelScheduledValues(now);
    fade?.setValueAtTime(fade.value, now);
    fade?.linearRampToValueAtTime(.24, now + .18);
    fade?.setValueAtTime(.24, now + release);
    fade?.linearRampToValueAtTime(1, now + end);

    // The original decoder can keep playing briefly while Web Audio prepares.
    const direct = this.directAudio;
    const followFade = () => {
      if (!direct || this.audioEl !== direct || this.cueOutput !== output || !fade) return;
      direct.volume = this.getEffectiveVolume() * this._activeFadeFrac * fade.value;
      if (context.state === 'running' && context.currentTime < end + now) window.setTimeout(followFade, 16);
    };
    followFade();
    let remaining = 0;
    const notes = [392, 493.88, 587.33, 880, 783.99];
    if (closing) notes.reverse();
    const spacing = closing ? .145 : .245;
    const decay = closing ? .78 : 1.15;
    const voices = notes.flatMap((frequency, index) => [1, 2].map(harmonic => {
      const tone = context.createOscillator();
      const envelope = context.createGain();
      const start = now + .115 + index * spacing;
      tone.frequency.value = frequency * harmonic;
      const peak = harmonic === 1 ? .18 : .028;
      envelope.gain.setValueAtTime(0, start);
      envelope.gain.linearRampToValueAtTime(peak, start + .035);
      envelope.gain.exponentialRampToValueAtTime(peak * .32, start + .26);
      envelope.gain.exponentialRampToValueAtTime(.0001, start + decay);
      tone.connect(envelope).connect(output);
      remaining++;
      tone.onended = () => {
        if (--remaining === 0) {
          output.disconnect();
          if (this.cueOutput === output) {
            this.cueOutput = null;
            if (direct && this.audioEl === direct) direct.volume = this.getEffectiveVolume() * this._activeFadeFrac;
          }
        }
        tone.disconnect();
        envelope.disconnect();
      };
      tone.start(start);
      tone.stop(start + decay + .01);
      return envelope;
    }));
    return () => {
      if (this.cueOutput !== output) return;
      native?.karaokeFade('cancel');
      const stop = context.currentTime;
      if (fade) {
        const level = fade.value;
        fade.cancelScheduledValues(stop);
        fade.setValueAtTime(level, stop);
        fade.linearRampToValueAtTime(1, stop + .18);
      }
      for (const voice of voices) {
        voice.gain.cancelScheduledValues(context.currentTime);
        voice.gain.setTargetAtTime(0, context.currentTime, .012);
      }
    };
  }

  public get karaokeEnabled(): boolean {
    return this._karaokeTrackId != null && this._karaokeTrackId === this._currentTrack?.id &&
      (this.audioEl instanceof NativeDeck || (this.audioEl === this.corsAudio && !!this.stereoEffects));
  }

  public async setKaraokeEnabled(enabled: boolean): Promise<boolean> {
    if (!enabled) {
      if (this.karaokePreparation) this.cancelWebAudioPreparation();
      this._karaokeSticky = false;
      this._karaokeTrackId = null;
      this.updateNativeEffects();
      // Bypass in place. Reloading a second decoder here loses buffered audio
      // and seeks against a moving clock. The next load selects direct playback.
      this.stereoEffects?.setKaraoke(false);
      return true;
    }
    const track = this._currentTrack;
    const src = this.audioEl?.src;
    if (!track || !src || src === window.location.href || isLiveRadioTrack(track) ||
        (!(this.audioEl instanceof NativeDeck) && !this.isCorsFriendlyUrl(src) && !src.startsWith('https://')) || this._partySyncMode || this.isPartyGuest) return false;

    if (this.karaokePreparation || this._crossfadeActive) return false;
    if (this.audioEl instanceof NativeDeck) {
      this._karaokeSticky = true;
      this._karaokeTrackId = track.id;
      this.updateNativeEffects();
      return true;
    }
    const request = new AbortController();
    this.karaokePreparation = request;
    const deadline = window.setTimeout(() => {
      if (this.karaokePreparation === request) this.cancelWebAudioPreparation();
    }, src.includes('/innertube-stream?') ? 13500 : 8500);
    const prepare = async () => {
      if (this.audioEl === this.directAudio) {
        await this.ensureActiveAudioReady();
      } else {
        this.connectWebAudio();
        await this.resumeCtx(900);
      }
    };
    try {
      await Promise.race([
        prepare(),
        new Promise<void>(resolve => request.signal.addEventListener('abort', () => resolve(), { once: true })),
      ]);
      if (request.signal.aborted || this._currentTrack?.id !== track.id || this.audioEl !== this.corsAudio ||
          this.audioEl?.error || !this.stereoEffects || this.ctx?.state !== 'running') return false;
      this.stereoEffects.setKaraoke(true);
      this._karaokeSticky = true;
      this._karaokeTrackId = track.id;
      return true;
    } finally {
      window.clearTimeout(deadline);
      if (this.karaokePreparation === request) this.karaokePreparation = null;
    }
  }

  private activateLiveRadioStream(url: string): HTMLAudioElement {
    const previous = this.directAudio;
    const audio = new Audio(url);
    audio.preload = 'auto';
    audio.volume = this._muted ? 0 : this._volume;
    audio.muted = this._muted;
    this.audioEl = this.directAudio = audio;
    this.bindAudioListeners(audio);
    this._expectedStreamSrc = audio.src;
    this.clearAudioElement(previous);
    return audio;
  }

  /** Swaps active element cleanly from corsAudio to directAudio when Web Audio stays suspended or unavailable. */
  private async fallbackCorsToDirect(reqId: number): Promise<void> {
    if (!this.corsAudio || !this.directAudio || this.audioEl !== this.corsAudio) return;
    const src = this.unwrapDirectRoute(this.corsAudio.src);
    const pos = this.corsAudio.currentTime || 0;
    this._switchingTracks = true;
    try {
      this.clearAudioElement(this.corsAudio);
      this.audioEl = this.directAudio;
      this.directAudio.muted = this._muted;
      this.setActiveOutputLevel(1, this.directAudio);
      if (src && src !== window.location.href) {
        this.directAudio.src = src;
        this._expectedStreamSrc = this.directAudio.src;
        this.directAudio.load();
      }
    } finally {
      this._switchingTracks = false;
    }
    this.syncNativeHardwareEq();
    this.updatePartyDelayNode(false);
    if (pos > 0.2 && this.directAudio.src) {
      await this.waitForSeekable(this.directAudio, 1500);
      if (this._loadRequestId === reqId && this.audioEl === this.directAudio) {
        try { this.directAudio.currentTime = pos; } catch (_) {}
      }
    }
  }

  async play(origin: 'local' | 'remote' = 'local', fromLoadTrack = false, immediate = false) {
    if (this._playInFlight && !fromLoadTrack) {
      if (Date.now() - this._playInFlightSince < 5000) {
        return;
      }
    }
    this._playInFlight = true;
    this._playInFlightSince = Date.now();
    try {
      await this.init();
      if (!this.audioEl || !this.corsAudio || !this.directAudio) return;

      if ((!this.audioEl.src || this.audioEl.src === window.location.href || this.audioEl.error) && (this._currentTrack || this.queue.length > 0)) {
        if (fromLoadTrack) {
          this.onBuffering?.(false);
          this.emitPlayState(false, origin);
          return;
        }
        const track = this._currentTrack || this.queue[0];
        if (this.audioEl.error && this.audioEl.src && this.audioEl.src !== window.location.href) {
          this._failedUrls.add(this.audioEl.src);
          if (track.streamUrl === this.audioEl.src && !isLiveRadioTrack(track)) {
            track.streamUrl = undefined;
          }
          this._fallbackAttempts = 0;
          this._retriedLiveResolve = false;
        }
        await this.loadTrack(track, true, origin, immediate);
        return;
      }

      if (this.audioEl.ended) {
        try { this.audioEl.currentTime = 0; } catch (_) {}
      }

      await this.ensureActiveAudioReady();
      const isBgHidden = typeof document !== 'undefined' && document.hidden;
      if (this.audioEl === this.corsAudio && this.ctx && this.ctx.state === 'suspended') {
        await this.resumeCtx(180);
      }
      if (
        Capacitor.isNativePlatform() &&
        isBgHidden &&
        this.audioEl === this.corsAudio &&
        !this._partySyncMode
      ) {
        await this.fallbackCorsToDirect(this._loadRequestId);
      }

      if (this.audioEl.readyState < 2) {
        this.onBuffering?.(true);
        this.armStreamLoadWatchdog(this._loadRequestId, this.audioEl, 8500);
      }

      const activeEl = this.audioEl;
      const attemptSrc = activeEl.src;
      this._expectedStreamSrc = attemptSrc;
      const wasPaused = activeEl.paused;
      const baseTime = activeEl.currentTime || 0;
      console.info('[VEENA_BG] play start', {
        el: activeEl === this.directAudio ? 'direct' : 'cors',
        paused: wasPaused,
        readyState: activeEl.readyState,
        hidden: isBgHidden,
        immediate,
        effVol: this.getEffectiveVolume(),
        muted: this._muted,
      });
      // Android's shade can cover the WebView while document.hidden is still false.
      // System Play must restore audible output without waiting for a WebView frame.
      const shouldFadeIn = !immediate && !isBgHidden && origin === 'local' &&
        !this._partySyncMode && !this._muted && this.getEffectiveVolume() > 0;
      const playFadeId = ++this._playPauseFadeId;
      this._fadeInPending = shouldFadeIn;
      const reqId = this._loadRequestId;
      const startFrac = wasPaused ? 0 : Math.min(1, Math.max(0, this._activeFadeFrac));
      const fadeInMs = fromLoadTrack ? AudioEngine.TRACK_START_FADE_IN_MS : AudioEngine.PLAY_RESUME_FADE_IN_MS;
      this.cancelRampTimer();
      this.setActiveOutputLevel(shouldFadeIn ? startFrac : 1, activeEl);

      this.markPendingPlayOrigin(origin);
      try {
        await activeEl.play();
        if (this._loadRequestId !== reqId || this.audioEl !== activeEl || activeEl.src !== attemptSrc) return;
        this.emitPlayState(true, origin);
        if (shouldFadeIn && this._playPauseFadeId === playFadeId && this._loadRequestId === reqId && this.audioEl === activeEl) {
          void this.startFadeInWhenReady(activeEl, reqId, playFadeId, startFrac, fadeInMs, baseTime);
        }
      } catch (err: any) {
        this._fadeInPending = false;
        const sameAttempt = this._loadRequestId === reqId && this.audioEl === activeEl && activeEl.src === attemptSrc;
        if (shouldFadeIn && this._playPauseFadeId === playFadeId && sameAttempt) {
          this.setActiveOutputLevel(1, activeEl);
        }
        this.markPendingPlayOrigin('local');
        if (err?.name === 'AbortError' || !sameAttempt) {
          return;
        }
        if (err?.name === 'NotAllowedError') {
          this.cancelYoutubeDeadline();
          this.clearStreamLoadWatchdog();
          this.onBuffering?.(false);
          this.emitPlayState(false, origin);
          this.onAutoplayBlocked?.();
          return;
        }
        console.warn('[VEENA Engine] Play failed:', err);
        if (err?.name === 'NotSupportedError' && !this.audioEl.error && sameAttempt) {
          this.handleStreamError();
        } else {
          this.clearStreamLoadWatchdog();
          this.onBuffering?.(false);
          this.emitPlayState(false, origin);
        }
      }
    } finally {
      this._playInFlight = false;
    }
  }

  pause(origin: 'local' | 'remote' = 'local', immediate = false) {
    this.cancelYoutubeDeadline();
    this.cancelActiveCrossfade();
    this._resolvingFallbackReqId = 0;
    this.clearStreamLoadWatchdog();
    this.onBuffering?.(false);
    ++this._syncPlayId;
    this.resolvePendingSyncPlay();
    const activeEl = this.audioEl;
    if (!activeEl) return;

    const pauseFadeId = ++this._playPauseFadeId;
    this._fadeInPending = false;
    const reqId = this._loadRequestId;
    const isBgHidden = typeof document !== 'undefined' && document.hidden;
    const shouldFadeOut =
      !immediate &&
      !isBgHidden &&
      origin === 'local' &&
      !this._partySyncMode &&
      !activeEl.paused &&
      !this._muted &&
      this.getEffectiveVolume() > 0;

    this.markPendingPlayOrigin(origin);
    this.emitPlayState(false, origin);
    this.syncMediaSessionState(false);

    if (!shouldFadeOut) {
      this.cancelRampTimer();
      this.setActiveOutputLevel(0, activeEl);
      activeEl.pause();
      return;
    }

    const startFrac = Math.max(0.05, Math.min(1, this._activeFadeFrac || 1));
    const fadeOutMs = startFrac < 0.95
      ? Math.max(45, Math.round(AudioEngine.PAUSE_FADE_OUT_MS * startFrac))
      : AudioEngine.PAUSE_FADE_OUT_MS;
    const forcePauseFallback = window.setTimeout(() => {
      if (this._playPauseFadeId !== pauseFadeId || this._loadRequestId !== reqId || this.audioEl !== activeEl) return;
      this.cancelRampTimer();
      this.setActiveOutputLevel(0, activeEl);
      try { activeEl.pause(); } catch (_) {}
    }, fadeOutMs + 90);
    this.runVolumeRamp(
      activeEl,
      startFrac,
      0,
      fadeOutMs,
      () => this._playPauseFadeId === pauseFadeId && this._loadRequestId === reqId && this.audioEl === activeEl && !this._partySyncMode,
      () => {
        clearTimeout(forcePauseFallback);
        if (this._playPauseFadeId !== pauseFadeId || this._loadRequestId !== reqId || this.audioEl !== activeEl) return;
        this.setActiveOutputLevel(0, activeEl);
        try { activeEl.pause(); } catch (_) {}
      }
    );
  }

  togglePlay() {
    this._isPlaying ? this.pause() : this.play();
  }

  seek(ratio: number) {
    if (!this.audioEl) return;
    const dur = this.duration;
    if (!dur || !Number.isFinite(dur) || dur <= 0) return;
    const maxDur = Math.max(0, dur - 0.5);
    const target = Math.max(0, Math.min(maxDur, ratio * dur));
    try {
      this.audioEl.currentTime = target;
    } catch (_) {}
    this.onProgressUpdate?.(dur > 0 ? target / dur : 0, target, dur);
    this.syncMediaSessionPosition();
  }

  seekToTime(seconds: number) {
    if (!this.audioEl) return;
    const dur = this.duration;
    let target = Math.max(0, seconds);
    if (dur > 0 && Number.isFinite(dur)) {
      target = Math.min(target, Math.max(0, dur - 0.5));
    }
    try {
      this.audioEl.currentTime = target;
    } catch (_) {}
    this.onProgressUpdate?.(dur > 0 ? target / dur : 0, target, dur);
    this.syncMediaSessionPosition();
  }

  async restoreTrackPosition(trackId: string, seconds: number) {
    const audio = this.audioEl;
    const loadId = this._loadRequestId;
    if (!audio || this._currentTrack?.id !== trackId || isLiveRadioTrack(this._currentTrack)) return;
    await this.waitForSeekable(audio);
    if (this.audioEl === audio && this._loadRequestId === loadId && !this._isPlaying) {
      this.seekToTime(seconds);
    }
  }

  setPlaybackRate(rate: number) {
    if (this.audioEl) {
      this.audioEl.playbackRate = Math.max(0.5, Math.min(2.0, rate));
    }
  }

  get rawAudioElement(): HTMLAudioElement | null {
    return this.audioEl;
  }

  get readyState(): number {
    return this.audioEl?.readyState ?? 0;
  }

  get seeking(): boolean {
    return this.audioEl?.seeking ?? false;
  }

  getHardwareOutputDelayMs(): number {
    if (!this.webAudioConnected || !this.ctx) return 0;
    let delaySec = Number((this.ctx as any).outputLatency) || Number((this.ctx as any).baseLatency) || 0;
    if (typeof this.ctx.getOutputTimestamp === 'function') {
      try {
        const ts = this.ctx.getOutputTimestamp();
        if (ts && typeof ts.contextTime === 'number' && typeof ts.performanceTime === 'number' && ts.performanceTime > 0) {
          const hwDelta = Math.max(0, this.ctx.currentTime - ts.contextTime);
          if (Number.isFinite(hwDelta) && hwDelta > 0 && hwDelta < 0.5) {
            delaySec = Math.max(delaySec, hwDelta);
          }
        }
      } catch (_) {}
    }
    return Math.max(0, Math.min(250, Math.round(delaySec * 1000)));
  }

  private waitForSeekable(el: HTMLAudioElement, timeoutMs = 1800): Promise<void> {
    if (el.readyState >= 1) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        el.removeEventListener('loadedmetadata', finish);
        el.removeEventListener('canplay', finish);
        el.removeEventListener('error', finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      el.addEventListener('loadedmetadata', finish, { once: true });
      el.addEventListener('canplay', finish, { once: true });
      el.addEventListener('error', finish, { once: true });
    });
  }

  /**
   * Atomic playback scheduler with pre-seek readiness & post-buffer alignment.
   * Coordinates trackPosition (acoustic air timeline) + hardware V-Lock offset.
   */
  private waitForCanPlay(el: HTMLAudioElement, timeoutMs = 2400): Promise<void> {
    if (el.readyState >= 3) return Promise.resolve();
    return new Promise((resolve) => {
      let done = false;
      const finish = () => {
        if (done) return;
        done = true;
        el.removeEventListener('canplay', finish);
        el.removeEventListener('canplaythrough', finish);
        el.removeEventListener('error', finish);
        clearTimeout(timer);
        resolve();
      };
      const timer = window.setTimeout(finish, timeoutMs);
      el.addEventListener('canplay', finish, { once: true });
      el.addEventListener('canplaythrough', finish, { once: true });
      el.addEventListener('error', finish, { once: true });
    });
  }

  public isPreparingTrack(trackId?: string): boolean {
    if (!this._syncPreparePromise) return false;
    return !trackId || this._syncPrepareKey === trackId;
  }

  /**
   * Two-phase sync Phase 1: pre-resolve stream, load metadata, seek & pre-buffer
   * to readyState >= 3 (HAVE_FUTURE_DATA) so GO_AT starts without decoder stalls.
   * Coalesces concurrent prepares for the same trackId so beacons never abort active loads.
   */
  async prepareTrackForSync(track: Track, targetPosition = 0): Promise<boolean> {
    if (this._syncPreparePromise && this._syncPrepareKey === track.id) {
      return this._syncPreparePromise;
    }

    const job = (async (): Promise<boolean> => {
      await this.init();
      if (this._partySyncMode && this.audioEl === this.corsAudio) {
        this.connectWebAudio();
        this.updatePartyDelayNode(false);
      }
      const needsLoad =
        this.audioEl instanceof NativeDeck ||
        this._currentTrack?.id !== track.id ||
        !this.audioEl?.src ||
        this.audioEl.src === window.location.href ||
        this.audioEl.error != null;

      if (needsLoad) {
        await this.loadTrack(track, false, 'remote');
      } else if (this.audioEl && !this.audioEl.paused) {
        this._switchingTracks = true;
        try {
          this.audioEl.pause();
        } finally {
          this._switchingTracks = false;
        }
      }

      if (!this.audioEl) return false;
      const reqId = this._loadRequestId;
      await this.waitForSeekable(this.audioEl, 3200);
      if (!this.audioEl || this._loadRequestId !== reqId) return false;

      const dur = this.duration;
      const delaySec = this.getTargetDelaySeconds();
      const effOffset = targetPosition < delaySec ? vLock.totalCompensationSeconds : this.getEffectiveAudioTargetOffsetSeconds();
      let safePos = Math.max(0, targetPosition + effOffset);
      if (dur > 0 && Number.isFinite(dur)) {
        safePos = Math.min(safePos, Math.max(0, dur - 0.5));
      }
      if (Math.abs((this.audioEl.currentTime || 0) - safePos) > 0.05) {
        try {
          this.audioEl.currentTime = safePos;
        } catch (_) {}
      }

      // Wait until audio frames at safePos are actually decoded/buffered
      if (this.audioEl.readyState < 3) {
        await this.waitForCanPlay(this.audioEl, 2400);
        if (!this.audioEl || this._loadRequestId !== reqId) return false;
      }
      return this.audioEl.readyState >= 1;
    })();

    this._syncPrepareKey = track.id;
    this._syncPreparePromise = job.finally(() => {
      if (this._syncPreparePromise === wrapped) {
        this._syncPreparePromise = null;
        this._syncPrepareKey = null;
      }
    });
    const wrapped = this._syncPreparePromise;
    return wrapped;
  }

  async syncPlay(
    scheduledServerTime: number,
    trackPosition: number,
    serverNow: () => number,
    getCompensationSeconds: () => number = () => this.getEffectiveAudioTargetOffsetSeconds()
  ) {
    const reqId = this._loadRequestId;
    const syncId = ++this._syncPlayId;
    await this.init();
    if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    if (this.audioEl === this.corsAudio) {
      this.connectWebAudio();
      this.updatePartyDelayNode(false);
      await this.resumeCtx(180);
    }
    if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    if (this.audioEl === this.corsAudio && (!this.webAudioConnected || (this.ctx && this.ctx.state !== 'running'))) {
      await this.fallbackCorsToDirect(reqId);
      if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    }

    this.resolvePendingSyncPlay();
    if (this.audioEl === this.corsAudio && this.webAudioConnected) {
      this.audioEl.volume = 1.0;
      this.setGainImmediate(this.getEffectiveVolume());
    } else {
      this.audioEl.volume = this.getEffectiveVolume();
    }

    if (this.audioEl.readyState < 1) {
      await this.waitForSeekable(this.audioEl, 2400);
      if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    }

    const now = serverNow();
    const delaySec = this.getTargetDelaySeconds();
    const delayMs = Math.round(delaySec * 1000);
    const effOffsetSec = getCompensationSeconds();
    const dur = this.duration;

    const clampTarget = (sec: number) => {
      let s = Math.max(0, sec);
      if (dur > 0 && Number.isFinite(dur)) {
        s = Math.min(s, Math.max(0, dur - 0.5));
      }
      return s;
    };

    // Start decoding audio `delayMs` BEFORE `scheduledServerTime` so audio fills the DelayNode silently
    // and exits the speaker cleanly at exact `scheduledServerTime` without clipping track intros!
    const wakeAtServerMs = scheduledServerTime - delayMs;
    const msUntilWake = wakeAtServerMs - now;

    if (msUntilWake > 18) {
      const startDecodePos = clampTarget(trackPosition + (effOffsetSec - delaySec));
      if (Math.abs((this.audioEl.currentTime || 0) - startDecodePos) > 0.04) {
        try {
          this.audioEl.currentTime = startDecodePos;
        } catch (_) {}
      }

      await new Promise<void>((resolve) => {
        const done = () => {
          if (this._syncPlayResolve === done) {
            this._syncPlayResolve = null;
          }
          resolve();
        };
        this._syncPlayResolve = done;
        this._syncTimeoutId = window.setTimeout(async () => {
          this._syncTimeoutId = null;
          if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) {
            done();
            return;
          }
          try {
            this.markPendingPlayOrigin('remote');
            await this.audioEl.play();
            if (this._syncPlayId !== syncId) {
              try { this.audioEl.pause(); } catch (_) {}
              done();
              return;
            }
            this.emitPlayState(true, 'remote');
            this.syncMediaSessionState(true);
            const driftAfterStart =
              trackPosition + (serverNow() - scheduledServerTime) / 1000 + getCompensationSeconds();
            if (driftAfterStart >= 0 && Math.abs(this.audioEl.currentTime - driftAfterStart) > 0.045) {
              this.audioEl.currentTime = clampTarget(driftAfterStart);
            }
          } catch (playErr: any) {
            if (playErr?.name === 'AbortError') {
              done();
              return;
            }
            if (playErr?.name === 'NotAllowedError') {
              this.onAutoplayBlocked?.();
            } else if ((playErr?.name === 'NotSupportedError' || this.audioEl === this.corsAudio) && !this.audioEl?.error) {
              this.handleStreamError();
            }
          }
          done();
        }, Math.max(0, msUntilWake - 10));
      });
    } else {
      // Immediate / late-join: elapsedSec may be [-delaySec .. +infinity), placing decoder exactly at T_room(now) + effOffsetSec
      const elapsedSec = (now - scheduledServerTime) / 1000;
      const targetTime = trackPosition + elapsedSec + effOffsetSec;
      if (dur > 0 && Number.isFinite(dur) && targetTime >= dur - 0.5) {
        try {
          this.audioEl.currentTime = Math.max(0, dur - 0.5);
          this.audioEl.pause();
          this.emitPlayState(false);
        } catch (_) {}
        return;
      }
      try {
        if (Math.abs((this.audioEl.currentTime || 0) - clampTarget(targetTime)) > 0.04) {
          this.audioEl.currentTime = clampTarget(targetTime);
        }
        this.markPendingPlayOrigin('remote');
        await this.audioEl.play();
        if (this._syncPlayId !== syncId) {
          try { this.audioEl.pause(); } catch (_) {}
          return;
        }
        this.emitPlayState(true, 'remote');
        this.syncMediaSessionState(true);
        const postTarget =
          trackPosition + (serverNow() - scheduledServerTime) / 1000 + getCompensationSeconds();
        if (postTarget >= 0 && Math.abs(this.audioEl.currentTime - postTarget) > 0.045) {
          this.audioEl.currentTime = clampTarget(postTarget);
        }
      } catch (playErr: any) {
        if (playErr?.name === 'AbortError') return;
        if (playErr?.name === 'NotAllowedError') {
          this.onAutoplayBlocked?.();
        } else if ((playErr?.name === 'NotSupportedError' || this.audioEl === this.corsAudio) && !this.audioEl?.error) {
          this.handleStreamError();
        }
      }
    }
  }

  next(automatic=false) {
    if (!this.queue.length) return;
    if (this._shuffle && this.queue.length > 1) {
      this._shuffleHistory.push(this.queueIndex);
      if (this._shuffleHistory.length > 50) this._shuffleHistory.shift();
      let nextIdx =
        this._nextShuffleIndex !== null &&
        this._nextShuffleIndex !== this.queueIndex &&
        this._nextShuffleIndex >= 0 &&
        this._nextShuffleIndex < this.queue.length
          ? this._nextShuffleIndex
          : this.queueIndex;
      while (nextIdx === this.queueIndex) {
        nextIdx = Math.floor(Math.random() * this.queue.length);
      }
      this._nextShuffleIndex = null;
      this.queueIndex = nextIdx;
    } else if (this._repeat === 'all') {
      this.queueIndex = (this.queueIndex + 1) % this.queue.length;
    } else if (this.queueIndex < this.queue.length - 1) {
      this.queueIndex = this.queueIndex + 1;
    } else {
      this.pause();
      this.seekToTime(0);
      return;
    }
    this.loadTrack(this.queue[this.queueIndex], true, 'local', false, automatic);
  }

  prev() {
    if (!this.audioEl) return;
    if ((this.audioEl.currentTime || 0) > 3) {
      this.seekToTime(0);
      return;
    }
    if (!this.queue.length) return;
    if (this._shuffle && this.queue.length > 1) {
      const prevFromHistory = this._shuffleHistory.pop();
      if (prevFromHistory !== undefined && prevFromHistory >= 0 && prevFromHistory < this.queue.length) {
        this.queueIndex = prevFromHistory;
      } else {
        this.queueIndex = Math.max(this.queueIndex - 1, 0);
      }
    } else if (this._repeat === 'all') {
      this.queueIndex = (this.queueIndex - 1 + this.queue.length) % this.queue.length;
    } else {
      this.queueIndex = Math.max(this.queueIndex - 1, 0);
    }
    this.loadTrack(this.queue[this.queueIndex], true);
  }

  private handleEnded() {
    const haltedBySleep = this.onTrackEnd?.() === true;
    if (haltedBySleep) {
      this.pause();
      return;
    }
    if (this._repeat === 'one') {
      this.seekToTime(0);
      this.play();
    } else {
      // In Party Mode, guests must NEVER advance their local queue on track end!
      if (this.isPartyGuest) {
        this.emitPlayState(false);
        return;
      }
      // True gapless deck swap when preloaded deck is buffered and ready
      if (this._gaplessEnabled && this._crossfadeSec === 0) {
        const nextIdx = this.peekNextTrackIndex();
        const nextTrack = nextIdx !== null ? this.queue[nextIdx] : null;
        if (
          nextTrack &&
          this._preloadedTrackId === nextTrack.id &&
          this._preloadAudio &&
          this._preloadAudio.src &&
          this._preloadAudio.readyState >= 2
        ) {
          const preloaded = this._preloadAudio;
          const canWebAudio = this.isCorsFriendlyUrl(preloaded.src) && this.webAudioConnected && !!this.ctx;
          const deck = canWebAudio ? this.getOrAttachDeckNode(preloaded) : null;
          if (deck) {
            preloaded.volume = 1.0;
            deck.gain.gain.value = 1.0;
          } else {
            preloaded.volume = this.getEffectiveVolume();
          }
          const request = this._loadRequestId;
          preloaded.play().then(() => {
            if (this._loadRequestId !== request || this.peekNextTrackIndex() !== nextIdx || this.queue[nextIdx!] !== nextTrack ||
                this._preloadedTrackId !== nextTrack.id) {
              if (preloaded !== this.audioEl) preloaded.pause();
              if (this._loadRequestId === request && this._isPlaying) this.next(true);
              return;
            }
            this.promotePreloadedDeck(preloaded, nextTrack, nextIdx!, !!deck);
          }).catch(() => {
            if (this._loadRequestId === request && this._isPlaying) this.next(true);
          });
          return;
        }
      }
      this.next(true);
    }
  }

  private handleStreamError(fromWatchdog = false) {
    if (!this._currentTrack) return;
    this.clearStreamLoadWatchdog();
    if (this._currentTrack.source === 'local' && (!this._currentTrack.streamUrl?.startsWith('http://') || this._retriedDirect)) {
      console.warn('[VEENA Engine] Local track decode/stream issue:', this._currentTrack.title);
      this.onBuffering?.(false);
      this.emitPlayState(false);
      this.onError?.('Unable to play local file');
      return;
    }
    const now = Date.now();
    const reqId = this._loadRequestId;
    const curSrc = this.audioEl?.src || this._currentTrack.streamUrl || '';
    const errKey = `${reqId}:${curSrc}`;
    if (!fromWatchdog && errKey === this._lastHandledErrorKey && now - this._lastHandledErrorAt < 350) {
      return;
    }
    if (this._resolvingFallbackReqId === reqId) {
      return;
    }
    this._lastHandledErrorKey = errKey;
    this._lastHandledErrorAt = now;
    // A failed replacement decoder reports zero until metadata arrives.
    const savedPos = this.audioEl?.currentTime || this.recoveryPosition;
    this.recoveryPosition = savedPos;
    if (this.karaokePreparation) this.cancelWebAudioPreparation();
    if (this._karaokeTrackId) void this.setKaraokeEnabled(false);

    if (isLiveRadioTrack(this._currentTrack)) {
      if (curSrc) this._failedUrls.add(curSrc);
      const backup = this._currentTrack.backupStreamUrls?.find(url =>
        url.startsWith('https://') && !this._failedUrls.has(url));
      if (backup && this.directAudio) {
        this.activateLiveRadioStream(backup);
        this.onBuffering?.(true);
        void this.play('local', true);
      } else {
        this.clearAudioElement(this.audioEl);
        this.onBuffering?.(false);
        this.emitPlayState(false);
        this.onError?.(`Couldn’t connect to ${this._currentTrack.title}. Tap the station to retry.`);
      }
      return;
    }

    // 1. If cross-origin CORS element failed, retry directly without CORS (skip same-origin /api/ proxies and stalled googlevideo watchdogs)
    if (
      this.audioEl === this.corsAudio &&
      !this._retriedDirect &&
      this.directAudio &&
      this._currentTrack.streamUrl &&
      !curSrc.includes('/innertube-stream') &&
      !curSrc.includes('/api/innertube/stream') &&
      !(fromWatchdog && curSrc.includes('googlevideo.com'))
    ) {
      this._retriedDirect = true;
      this._lastStreamErrorTime = now;
      try { this.corsAudio?.pause(); } catch (_) {}
      this.audioEl = this.directAudio;
      this.directAudio.muted = this._muted;
      this.directAudio.volume = this._muted ? 0 : this._volume;
      this.directAudio.src = this._currentTrack.streamUrl;
      this._expectedStreamSrc = this.directAudio.src;
      this.directAudio.load();
      this.armStreamLoadWatchdog(reqId, this.directAudio, 8500);
      this.syncNativeHardwareEq();
      this.updatePartyDelayNode(false);
      if (savedPos > 0.8) {
        this.directAudio.addEventListener('loadedmetadata', () => {
          try { if (this.directAudio && this._loadRequestId === reqId) this.directAudio.currentTime = savedPos; } catch (_) {}
        }, { once: true });
      }
      this.directAudio.play().catch(() => {});
      return;
    }

    if (curSrc && curSrc !== window.location.href) {
      if (curSrc.includes('/innertube-stream') && !curSrc.includes('nocache=1')) {
        // First failure on cached loopback proxy: retry once with fresh InnerTube player resolution
        const retryUrl = `${curSrc}${curSrc.includes('?') ? '&' : '?'}nocache=1&retry=${Date.now()}`;
        this._failedUrls.add(curSrc);
        const targetEl = this.audioEl;
        if (targetEl) {
          targetEl.src = retryUrl;
          this._expectedStreamSrc = targetEl.src;
          targetEl.load();
          this.armStreamLoadWatchdog(reqId, targetEl, 7000);
          if (savedPos > 0.8) {
            targetEl.addEventListener('loadedmetadata', () => {
              try { if (this._loadRequestId === reqId) targetEl.currentTime = savedPos; } catch (_) {}
            }, { once: true });
          }
          targetEl.play().catch(() => {});
          return;
        }
      }
      this._failedUrls.add(curSrc);
    }

    this._lastStreamErrorTime = now;

    // 2. Multi-tier cascade: _320 -> _160 -> _96 -> fresh Saavn decrypt -> mirror search -> YouTube IOS/Proxy
    if (this._fallbackAttempts < 3 && this.audioEl) {
      this._retriedLiveResolve = true;
      this._resolvingFallbackReqId = reqId;
      this._fallbackAttempts += 1;
      const failedTrack = this._currentTrack;
      if (this.audioEl.src?.startsWith('blob:')) {
        evictOfflineBlobUrl(failedTrack.id, this.audioEl.src);
        failedTrack.offlineBlob = undefined;
      }
      this.onBuffering?.(true);
      const recover = async () => {
        // Give a mobile handover time to finish before changing recordings.
        if (curSrc.includes('/innertube-stream?') && this._fallbackAttempts <= 2) {
          await new Promise(resolve => window.setTimeout(resolve, this._fallbackAttempts === 1 ? 1100 : 2800));
          if (this._resolvingFallbackReqId !== reqId || this._loadRequestId !== reqId) return null;
          const retry = new URL(curSrc);
          const port = await mediaNotificationService.getLocalMediaPort(true).catch(() => 0);
          if (port && retry.hostname === '127.0.0.1') retry.port = String(port);
          retry.searchParams.set('nocache', '1');
          retry.searchParams.set('retry', String(Date.now()));
          return { streamUrl: retry.href, source: failedTrack.source, formatBadge: failedTrack.formatBadge };
        }
        const fallback = await resolveFallbackStreamForTrack(failedTrack, this._quality, this._failedUrls).catch(() => null);
        if (fallback?.streamUrl || this._fallbackAttempts !== 1) return fallback;
        // A transient network failure can exhaust every provider in the same pass.
        // Retry the original recording once after a short backoff.
        await new Promise(resolve => window.setTimeout(resolve, 800));
        if (this._resolvingFallbackReqId !== reqId || this._loadRequestId !== reqId) return null;
        const retry = new URL(curSrc, window.location.href);
        if (retry.pathname === '/innertube-stream') {
          retry.searchParams.set('nocache', '1');
          retry.searchParams.set('retry', String(reqId));
          return { streamUrl: retry.href, source: failedTrack.source, formatBadge: failedTrack.formatBadge };
        }
        return resolveFallbackStreamForTrack(failedTrack, this._quality, new Set()).catch(() => null);
      };
      recover()
        .then(async (fallback) => {
          const route = fallback?.streamUrl && (this.requiresWebAudio(failedTrack)
            ? await this.playbackRoute(fallback.streamUrl)
            : fallback.streamUrl);
          if (this._resolvingFallbackReqId !== reqId) return;
          this._resolvingFallbackReqId = 0;
          if (this._loadRequestId !== reqId || this._currentTrack?.id !== failedTrack.id || !this.audioEl) return;
          if (!this.audioEl.paused && this.audioEl.readyState >= 2) return;
          if (fallback?.streamUrl && route) {
            // Keep one-shot proxy cache bypasses out of the persisted track.
            if (fallback.streamUrl.includes('/innertube-stream?')) {
              const canonical = new URL(fallback.streamUrl, window.location.href);
              canonical.searchParams.delete('nocache');
              canonical.searchParams.delete('retry');
              failedTrack.streamUrl = canonical.href;
            } else {
              failedTrack.streamUrl = fallback.streamUrl;
            }
            if (fallback.source) failedTrack.source = fallback.source;
            failedTrack.formatBadge = fallback.formatBadge;
            this.onTrackMetaUpdate?.({ ...failedTrack });

            const targetEl = this.selectDeck(route);
            if (targetEl) {
              this._switchingTracks = true;
              try { this.corsAudio?.pause(); } catch (_) {}
              try { this.directAudio?.pause(); } catch (_) {}
              this._switchingTracks = false;
              this.audioEl = targetEl;
              this._retriedDirect = targetEl === this.directAudio;
              targetEl.muted = this._muted;
              targetEl.volume = targetEl === this.directAudio || !this.webAudioConnected
                ? (this._muted ? 0 : this._volume)
                : 1.0;
              if (targetEl === this.corsAudio && this.gainNode && this.webAudioConnected) {
                this.setGainImmediate(this.getEffectiveVolume());
              }
              this.syncNativeHardwareEq();
              this.updatePartyDelayNode(false);
              targetEl.src = route;
              this._expectedStreamSrc = targetEl.src;
              targetEl.load();
              this.armStreamLoadWatchdog(reqId, targetEl, 8500);
              if (savedPos > 0.8) {
                targetEl.addEventListener('loadedmetadata', () => {
                  try { if (this._loadRequestId === reqId) targetEl.currentTime = savedPos; } catch (_) {}
                }, { once: true });
              }
              targetEl.play().catch((err) => {
                if (err?.name === 'NotAllowedError') {
                  this.clearStreamLoadWatchdog();
                  this.onBuffering?.(false);
                  this.emitPlayState(false);
                }
              });
              return;
            }
          }
          this.clearAudioElement(this.corsAudio);
          this.clearAudioElement(this.directAudio);
          this.onBuffering?.(false);
          if (this.gainNode && this.webAudioConnected) {
            this.gainNode.gain.value = this.getEffectiveVolume();
          }
          this.emitPlayState(false);
          this.onError?.(`Couldn’t load "${failedTrack.title}". Tap Play to retry.`);
        })
        .catch(() => {
          if (this._resolvingFallbackReqId !== reqId) return;
          this._resolvingFallbackReqId = 0;
          if (this._loadRequestId !== reqId || this._currentTrack?.id !== failedTrack.id) return;
          if (this.audioEl && !this.audioEl.paused && this.audioEl.readyState >= 2) return;
          this.clearAudioElement(this.corsAudio);
          this.clearAudioElement(this.directAudio);
          this.onBuffering?.(false);
          if (this.gainNode && this.webAudioConnected) {
            this.gainNode.gain.value = this.getEffectiveVolume();
          }
          this.emitPlayState(false);
        });
      return;
    }

    this.clearAudioElement(this.corsAudio);
    this.clearAudioElement(this.directAudio);
    this.onBuffering?.(false);
    if (this.gainNode && this.webAudioConnected) {
      this.gainNode.gain.value = this.getEffectiveVolume();
    }
    this.emitPlayState(false);
    this.onError?.(`Unable to play "${this._currentTrack.title}" right now`);
  }

  // ---- Volume & Mute -----------------------------------------------------------

  setVolume(v: number) {
    this.cancelRampTimer();
    this._activeFadeFrac = 1.0;
    this._volume = Math.max(0, Math.min(1, v));
    this.applyActiveOutputVolume();
    this.saveState();
  }

  toggleMute() {
    this.cancelRampTimer();
    this._activeFadeFrac = 1.0;
    this._muted = !this._muted;
    this.applyActiveOutputVolume();
    this.saveState();
  }

  hasValidLoadedStream(): boolean {
    return !!(
      this.audioEl &&
      this.audioEl.src &&
      this.audioEl.src !== window.location.href &&
      !this.audioEl.error
    );
  }

  get quality() { return this._quality; }
  get volume() { return this._volume; }
  get muted() { return this._muted; }
  get isPlaying() { return this._isPlaying; }
  get currentTrack() { return this._currentTrack; }
  get currentTime() { return this.audioEl?.currentTime ?? 0; }
  get duration() {
    if (isLiveRadioTrack(this._currentTrack)) return 0;
    const d = this.audioEl?.duration;
    if (d && Number.isFinite(d) && d > 0) return d;
    return this._currentTrack?.duration || 0;
  }

  // ---- EQ -----------------------------------------------------------------------

  private isUsingNativeHardwareEq(): boolean {
    return !(this.audioEl instanceof NativeDeck) && Capacitor.isNativePlatform() && (!this.webAudioConnected || this.audioEl === this.directAudio);
  }

  private async ensureHwEqParams() {
    if (!Capacitor.isNativePlatform() || this._hwEqProbeStarted) return;
    this._hwEqProbeStarted = true;
    try {
      const info = await NativeMediaNotification.getEqualizerParameters();
      if (info && Array.isArray(info.bands) && info.bands.length > 0) {
        this._hwEqParams = {
          bands: info.bands.map((b) => ({
            index: b.index,
            centerFreqHz: Math.max(20, b.centerFreqHz || 1000),
          })),
          minLevelDb: Number.isFinite(info.minLevelDb) ? info.minLevelDb : -15,
          maxLevelDb: Number.isFinite(info.maxLevelDb) ? info.maxLevelDb : 15,
          bassBoostSupported: info.bassBoostSupported !== false,
        };
      }
    } catch (_) {}
  }

  private mapSixBandToHardwareGains(gains6: number[]): number[] {
    if (!this._hwEqParams || !this._hwEqParams.bands.length) {
      return [...gains6];
    }
    const { bands, minLevelDb, maxLevelDb, bassBoostSupported } = this._hwEqParams;
    const effective6 = gains6.map((g, i) => {
      let val = g;
      if (!bassBoostSupported && this._bassBoost > 0) {
        if (i === 0) val += (this._bassBoost / 10) * 10;
        if (i === 1) val += (this._bassBoost / 10) * 6;
      }
      return val;
    });
    const logSrc = EQ_FREQUENCIES.map((f) => Math.log10(f));
    return bands.map((hw) => {
      const targetLog = Math.log10(Math.max(20, hw.centerFreqHz));
      let db = effective6[effective6.length - 1];
      if (targetLog <= logSrc[0]) {
        db = effective6[0];
      } else {
        for (let i = 0; i < logSrc.length - 1; i++) {
          if (targetLog >= logSrc[i] && targetLog <= logSrc[i + 1]) {
            const t = (targetLog - logSrc[i]) / Math.max(0.001, logSrc[i + 1] - logSrc[i]);
            db = effective6[i] + (effective6[i + 1] - effective6[i]) * t;
            break;
          }
        }
      }
      return Math.max(minLevelDb, Math.min(maxLevelDb, Number(db.toFixed(2))));
    });
  }

  public getHardwareEqSummary(): { bands: number; bassBoostSupported: boolean } | null {
    if (!this._hwEqParams) return null;
    return {
      bands: this._hwEqParams.bands.length,
      bassBoostSupported: this._hwEqParams.bassBoostSupported,
    };
  }

  private syncNativeHardwareEq() {
    if (!Capacitor.isNativePlatform()) return;
    const active = this._eqEnabled && this.isUsingNativeHardwareEq();
    NativeMediaNotification.setEqualizerEnabled({ enabled: active }).catch(() => {});
    if (active) {
      this.ensureHwEqParams().then(() => {
        const mapped = this.mapSixBandToHardwareGains(this._cachedEqGains);
        NativeMediaNotification.setEqualizerBands({ gains: mapped }).catch(() => {});
        NativeMediaNotification.setBassBoost({ strength: this._bassBoost / 10 }).catch(() => {});
      });
    }
  }

  private persistEqState() {
    this.updateNativeEffects();
    try {
      localStorage.setItem('veena_eq_state', JSON.stringify({
        eqEnabled: this._eqEnabled,
        eqPreset: this._eqPreset,
        eqGains: this._cachedEqGains,
        bassBoost: this._bassBoost,
        spatialAudio: this._spatialAudio,
      }));
    } catch (_) {}
  }

  setEqBand(band: number, gainDb: number) {
    if (band < 0 || band >= EQ_FREQUENCIES.length) return;
    const clamped = Math.max(-12, Math.min(12, gainDb));
    this._cachedEqGains[band] = clamped;
    this._eqPreset = 'custom';
    let actualGain = this._eqEnabled ? clamped : 0;
    if (this._eqEnabled && band === 0) actualGain += (this._bassBoost / 10) * 12;
    if (this._eqEnabled && band === 1) actualGain += (this._bassBoost / 10) * 8;

    if (this.eqBands[band]) {
      this.eqBands[band].gain.value = actualGain;
    }
    if (this.isUsingNativeHardwareEq()) {
      this.ensureHwEqParams().then(() => {
        const mapped = this.mapSixBandToHardwareGains(this._cachedEqGains);
        NativeMediaNotification.setEqualizerBands({ gains: mapped }).catch(() => {});
      });
    }
    this.persistEqState();
    this.saveState();
  }

  getEqGains(): number[] {
    return [...this._cachedEqGains];
  }

  getEqEnabled(): boolean {
    return this._eqEnabled;
  }

  getEqPreset(): string {
    return this._eqPreset;
  }

  getEqBandGain(band: number): number {
    return this._cachedEqGains[band] ?? 0;
  }

  applyEqPreset(preset: EqPreset, custom?: number[]) {
    this._eqPreset = preset;
    const raw = (preset === 'custom' || Array.isArray(custom)) && Array.isArray(custom)
      ? custom
      : (EQ_PRESETS[preset] || EQ_PRESETS.flat);
    const normalized = EQ_FREQUENCIES.map((_, i) => {
      const val = Number(raw[i] ?? 0);
      return Number.isFinite(val) ? Math.max(-12, Math.min(12, val)) : 0;
    });
    normalized.forEach((g, i) => {
      this._cachedEqGains[i] = g;
      let actualGain = this._eqEnabled ? g : 0;
      if (this._eqEnabled && i === 0) actualGain += (this._bassBoost / 10) * 12;
      if (this._eqEnabled && i === 1) actualGain += (this._bassBoost / 10) * 8;
      if (this.eqBands[i]) this.eqBands[i].gain.value = actualGain;
    });
    if (this.isUsingNativeHardwareEq()) {
      this.ensureHwEqParams().then(() => {
        const mapped = this.mapSixBandToHardwareGains(normalized);
        NativeMediaNotification.setEqualizerBands({ gains: mapped }).catch(() => {});
      });
    }
    this.persistEqState();
    this.saveState();
  }

  setEqualizerEnabled(enabled: boolean) {
    this._eqEnabled = enabled;
    this.eqBands.forEach((band, i) => {
      if (enabled) {
        let gain = this._cachedEqGains[i] ?? 0;
        if (i === 0) gain += (this._bassBoost / 10) * 12;
        if (i === 1) gain += (this._bassBoost / 10) * 8;
        band.gain.value = gain;
      } else {
        band.gain.value = 0;
      }
    });
    this.stereoEffects?.setWidth(enabled ? this._spatialAudio : 0);
    if (Capacitor.isNativePlatform()) {
      const nativeActive = enabled && this.isUsingNativeHardwareEq();
      NativeMediaNotification.setEqualizerEnabled({ enabled: nativeActive }).catch(() => {});
      if (nativeActive) {
        this.syncNativeHardwareEq();
      }
      if (enabled && this._spatialAudio > 0 && this.audioEl === this.directAudio) {
        this.ensureActiveAudioReady().catch(() => {});
      }
    }
    this.persistEqState();
    this.saveState();
  }

  setBassBoost(level: number) {
    this._bassBoost = Math.max(0, Math.min(10, Math.round(level)));
    const boostDb = this._eqEnabled ? (this._bassBoost / 10) * 12 : 0;
    if (this.eqBands[0]) {
      this.eqBands[0].gain.value = (this._eqEnabled ? (this._cachedEqGains[0] ?? 0) : 0) + boostDb;
    }
    if (this.eqBands[1]) {
      this.eqBands[1].gain.value = (this._eqEnabled ? (this._cachedEqGains[1] ?? 0) : 0) + (boostDb * 0.67);
    }
    if (this.isUsingNativeHardwareEq()) {
      this.ensureHwEqParams().then(() => {
        NativeMediaNotification.setBassBoost({ strength: this._eqEnabled ? this._bassBoost / 10 : 0 }).catch(() => {});
        if (this._hwEqParams && !this._hwEqParams.bassBoostSupported && this._eqEnabled) {
          const mapped = this.mapSixBandToHardwareGains(this._cachedEqGains);
          NativeMediaNotification.setEqualizerBands({ gains: mapped }).catch(() => {});
        }
      });
    }
    try {
      localStorage.setItem('veena_bass_boost', String(this._bassBoost));
    } catch (_) {}
    this.persistEqState();
    this.saveState();
  }

  get bassBoost() {
    return this._bassBoost;
  }

  setSpatialExpansion(level: number) {
    this._spatialAudio = Math.max(0, Math.min(10, Math.round(level)));
    this.stereoEffects?.setWidth(this._eqEnabled ? this._spatialAudio : 0);
    if (this._spatialAudio > 0 && this._eqEnabled && this.audioEl === this.directAudio) {
      this.ensureActiveAudioReady().catch(() => {});
    }
    try {
      localStorage.setItem('veena_spatial_audio', String(this._spatialAudio));
    } catch (_) {}
    this.persistEqState();
    this.saveState();
  }

  get spatialAudio() {
    return this._spatialAudio;
  }

  // ---- Quality & Lossless -------------------------------------------------------

  setQuality(q: AudioQuality) {
    this._quality = q;
    this.syncNativeQueue();
  }

  setLosslessHz(hz: 48000 | 96000 | 192000) {
    this._losslessHz = hz;
  }

  getSampleRateSupport(): { actualRate: number; supported: Record<48000 | 96000 | 192000, boolean> } {
    if (this._supportedRatesCache) return this._supportedRatesCache;
    const supported: Record<48000 | 96000 | 192000, boolean> = { 48000: true, 96000: false, 192000: false };
    let actualRate = this.ctx?.sampleRate || 48000;
    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        for (const rate of [48000, 96000, 192000] as const) {
          try {
            const probe = new AudioCtx({ sampleRate: rate });
            supported[rate] = Math.abs(probe.sampleRate - rate) < 500;
            if (rate === 48000 && !this.ctx) actualRate = probe.sampleRate;
            probe.close().catch(() => {});
          } catch {
            supported[rate] = false;
          }
        }
      }
    } catch {}
    this._supportedRatesCache = { actualRate: this.ctx?.sampleRate || actualRate, supported };
    return this._supportedRatesCache;
  }

  getActiveAudioTelemetry(): {
    quality: AudioQuality;
    bitrateText: string;
    isTrueLossless: boolean;
    hardwareRateHz: number;
  } {
    const tr = this._currentTrack;
    const hardwareRateHz = this.ctx?.sampleRate || this.getSampleRateSupport().actualRate || 48000;
    const isTrueLossless = !!(
      tr?.source === 'local' &&
      /flac|wav|alac|aiff/i.test(tr.formatBadge || tr.streamUrl || '')
    );
    let bitrateText = '320 kbps AAC';
    if (isTrueLossless) {
      bitrateText = `${tr?.formatBadge || 'Lossless'} · Direct PCM`;
    } else if (tr?.source === 'local') {
      bitrateText = tr?.formatBadge || 'Local Audio';
    } else if (tr?.formatBadge) {
      bitrateText = tr.formatBadge;
    } else if (this._quality === 'low') {
      bitrateText = '96 kbps AAC';
    } else if (this._quality === 'medium') {
      bitrateText = '160 kbps AAC';
    } else if (this._quality === 'lossless') {
      bitrateText = '320 kbps Master · Flare DSP';
    }
    return {
      quality: this._quality,
      bitrateText,
      isTrueLossless,
      hardwareRateHz,
    };
  }

  private async rebuildWebAudioContext() {
    if (!this.webAudioConnected) return;
    this.cancelWebAudioPreparation();
    const prevEl = this.audioEl;
    const wasCors = prevEl === this.corsAudio;
    const wasPlaying = this._isPlaying;
    const src = prevEl?.src || '';
    const pos = prevEl?.currentTime || 0;
    const reqId = this._loadRequestId;

    this.cancelActiveCrossfade();
    this._retriedDirect = false;

    try { this.source?.disconnect(); } catch (_) {}
    try { this.ctx?.close(); } catch (_) {}
    this.ctx = null;
    this.source = null;
    this._eqEntryNode = null;
    this.limiter = null;
    this.delayNode = null;
    this.gainNode = null;
    this.musicFade = null;
    this.analyser = null;
    this.eqBands = [];
    this.stereoEffects = null;
    this.webAudioConnected = false;
    this._supportedRatesCache = null;

    const freshCors = new Audio();
    freshCors.crossOrigin = 'anonymous';
    freshCors.preload = 'auto';
    freshCors.muted = this._muted;
    freshCors.volume = 1.0;
    this.bindAudioListeners(freshCors);
    this.clearAudioElement(this.corsAudio);
    this.corsAudio = freshCors;

    if (wasCors) {
      this.audioEl = freshCors;
      this.connectWebAudio();
      this.onAnalyserChange?.(this.analyser);
      if (src && src !== window.location.href) {
        freshCors.src = src;
        freshCors.load();
        if (pos > 0.2) {
          await this.waitForSeekable(freshCors, 1800);
          if (this._loadRequestId !== reqId || this.corsAudio !== freshCors) return;
          try { freshCors.currentTime = pos; } catch (_) {}
        }
        if (wasPlaying && this._loadRequestId === reqId) {
          freshCors.play().catch(() => {});
        }
      }
    } else {
      this.connectWebAudio();
      this.onAnalyserChange?.(this.analyser);
    }
  }

  /**
   * Immediately switches audio quality/sample rate and hot-swaps the active track
   * at the exact same timestamp cleanly.
   */
  async reloadCurrentTrackAtQuality(q: AudioQuality, hz?: 48000 | 96000 | 192000): Promise<void> {
    const prevHz = this._losslessHz;
    this._quality = q;
    this._retriedDirect = false;
    this._retriedLiveResolve = false;
    this._fallbackAttempts = 0;
    this._failedUrls.clear();
    if (hz) this._losslessHz = hz;
    if (hz && q === 'lossless' && this.ctx && Math.abs(this.ctx.sampleRate - hz) >= 500 && hz !== prevHz) {
      await this.rebuildWebAudioContext();
    } else if (hz && hz !== prevHz) {
      this._supportedRatesCache = null;
    }

    // Update upcoming queue URLs in place for instant bitrate switching on Next/Prev
    this.queue = this.queue.map((item) => {
      const effectiveQ = (q === 'high' || q === 'lossless') && item.has320kbps === false ? 'medium' : q;
      const suffix = effectiveQ === 'low' ? '_96.mp4' : effectiveQ === 'medium' ? '_160.mp4' : '_320.mp4';
      return {
        ...item,
        quality: q,
        isLossless: q === 'lossless',
        streamUrl:
          item.streamUrl && item.streamUrl.includes('saavncdn.com')
            ? item.streamUrl.replace(/_(96|160|320)\.mp4/, suffix)
            : item.source === 'youtube'
              ? undefined // Re-resolve YouTube stream at requested bitrate when played
              : item.streamUrl,
      };
    });

    const cur = this._currentTrack;
    if (!cur || !this.audioEl) {
      this.saveState();
      return;
    }

    const wasPlaying = this._isPlaying;
    const savedPos = this.currentTime || 0;
    this.cancelWebAudioPreparation();
    const reqId = ++this._loadRequestId;

    this.onBuffering?.(true);
    const variant = await resolveTrackQualityVariant(
      { ...cur, streamUrl: cur.source === 'youtube' ? undefined : cur.streamUrl },
      q
    );
    if (this._loadRequestId !== reqId) return;
    this.onBuffering?.(false);

    const nextUrl = variant.offlineBlob || variant.streamUrl || cur.streamUrl || '';
    const updatedTrack: Track = {
      ...cur,
      streamUrl: variant.streamUrl || cur.streamUrl,
      offlineBlob: variant.offlineBlob || cur.offlineBlob,
      source: variant.source || cur.source,
      quality: q,
      isLossless: variant.isTrueLossless,
      formatBadge: variant.formatBadge,
    };
    this._currentTrack = updatedTrack;
    this.handleKaraokeTrackChange(updatedTrack);
    if (this.queue[this.queueIndex]?.id === updatedTrack.id) {
      this.queue[this.queueIndex] = updatedTrack;
    }
    this.onTrackChange?.(updatedTrack, 'remote');
    this.updateMediaSession(updatedTrack);

    if (nextUrl && nextUrl !== this.audioEl.src) {
      this._switchingTracks = true;
      try {
        this.clearAudioElement(this.corsAudio);
        this.clearAudioElement(this.directAudio);
      } finally {
        this._switchingTracks = false;
      }

      const targetEl = this.selectDeck(nextUrl);
      this.audioEl = targetEl;
      this.syncNativeHardwareEq();
      targetEl.volume = targetEl === this.directAudio || !this.webAudioConnected
        ? (this._muted ? 0 : this._volume)
        : 1.0;
      targetEl.src = nextUrl;
      targetEl.load();
      this.syncNativeQueue();
      if (targetEl === this.corsAudio && this._karaokeSticky && this._karaokeTrackId === updatedTrack.id) {
        this.activateStickyKaraokeForCurrentTrack(updatedTrack.id);
      }
      await this.waitForSeekable(targetEl, 1800);
      if (this._loadRequestId !== reqId) return;
      if (savedPos > 0.5) {
        try { targetEl.currentTime = savedPos; } catch (_) {}
      }
      if (wasPlaying) {
        await this.play();
        if (this._loadRequestId !== reqId) return;
      }
    }
    this.saveState();
  }

  getLosslessSpec(): LosslessSpec {
    const labels: Record<number, '48 kHz' | '96 kHz' | '192 kHz'> = {
      48000: '48 kHz',
      96000: '96 kHz',
      192000: '192 kHz',
    };
    return {
      sampleRate: this._losslessHz,
      label: labels[this._losslessHz],
      bitDepth: 24,
    };
  }

  // ---- Shuffle / Repeat ---------------------------------------------------------

  toggleShuffle() {
    this._shuffle = !this._shuffle;
    this._nextShuffleIndex = null;
    this.syncNativeQueue();
  }
  setRepeat(mode: RepeatMode) {
    this._repeat = mode;
    this.syncNativeQueue();
  }
  cycleRepeat() {
    const order: RepeatMode[] = ['none', 'all', 'one'];
    const idx = order.indexOf(this._repeat);
    this._repeat = order[(idx + 1) % order.length];
    this.syncNativeQueue();
  }

  get shuffle() { return this._shuffle; }
  get repeat() { return this._repeat; }

  // ---- Queue management (YouTube Music / Unified Priority + History + Up Next) ----

  private notifyQueueChange() {
    this.syncNativeQueue();
    this.saveState();
    this.onQueueChange?.([...this.queue], this.queueIndex);
  }

  setQueue(tracks: Track[], startIndex = 0) {
    this._shuffleHistory = [];
    this._nextShuffleIndex = null;
    this.queue = tracks.map((t) => ({ ...t, queueOrigin: t.queueOrigin || 'context' }));
    this.queueIndex = Math.max(0, Math.min(startIndex, this.queue.length - 1));
    this.notifyQueueChange();
    if (this.queue.length > 0) {
      this.loadTrack(this.queue[this.queueIndex], true);
    }
  }

  /**
   * Insert a track directly below the currently playing track and start playing it,
   * preserving earlier History above and remaining Up Next tracks below.
   */
  playNowInQueue(track: Track) {
    const clean: Track = { ...track, queueOrigin: 'play_next' };
    if (!this.queue.length) {
      this.setQueue([clean], 0);
      return;
    }
    // Remove duplicate upcoming copy after current position if already queued ahead
    const dupAheadIdx = this.queue.findIndex((t, i) => i > this.queueIndex && t.id === clean.id);
    if (dupAheadIdx !== -1) {
      this.queue.splice(dupAheadIdx, 1);
    }
    const insertAt = Math.min(this.queue.length, this.queueIndex + 1);
    this.queue.splice(insertAt, 0, clean);
    this.queueIndex = insertAt;
    this.notifyQueueChange();
    this.loadTrack(clean, true);
  }

  /** Insert track right after the active track to play next without interrupting playback. */
  playNext(track: Track) {
    const clean: Track = { ...track, queueOrigin: 'play_next' };
    if (!this.queue.length) {
      this.setQueue([clean], 0);
      return;
    }
    const dupAheadIdx = this.queue.findIndex((t, i) => i > this.queueIndex && t.id === clean.id);
    if (dupAheadIdx !== -1) {
      this.queue.splice(dupAheadIdx, 1);
    }
    const insertAt = Math.min(this.queue.length, this.queueIndex + 1);
    this.queue.splice(insertAt, 0, clean);
    this.notifyQueueChange();
  }

  /** Append track after user/context queue (before auto-queued radio tracks at tail). */
  addToQueue(track: Track, origin: Track['queueOrigin'] = 'added') {
    const clean: Track = { ...track, queueOrigin: origin };
    if (!this.queue.length) {
      this.setQueue([clean], 0);
      return;
    }
    if (origin === 'added') {
      const dupIdx = this.queue.findIndex((t, i) => i > this.queueIndex && t.id === clean.id);
      if (dupIdx !== -1) {
        this.queue.splice(dupIdx, 1);
      }
      // Place before trailing autoplay tracks if any exist
      let insertIdx = this.queue.length;
      while (insertIdx > this.queueIndex + 1 && this.queue[insertIdx - 1]?.queueOrigin === 'autoplay') {
        insertIdx--;
      }
      this.queue.splice(insertIdx, 0, clean);
    } else {
      this.queue.push(clean);
    }
    this.notifyQueueChange();
  }

  appendToQueue(track: Track, origin: Track['queueOrigin'] = 'autoplay') {
    this.addToQueue(track, origin);
  }

  moveQueueTrack(fromIndex: number, toIndex: number) {
    if (
      fromIndex === toIndex ||
      fromIndex < 0 ||
      toIndex < 0 ||
      fromIndex >= this.queue.length ||
      toIndex >= this.queue.length
    ) {
      return;
    }
    const requeueFromHistory = fromIndex < this.queueIndex && toIndex >= this.queueIndex;
    if (this._crossfadeActive && Math.max(fromIndex, toIndex) >= this.queueIndex) {
      this.cancelActiveCrossfade();
    }
    const [moved] = this.queue.splice(fromIndex, 1);
    this.queue.splice(toIndex, 0, requeueFromHistory ? { ...moved, queueOrigin: 'added' } : moved);
    this._shuffleHistory = [];
    this._nextShuffleIndex = null;
    if (fromIndex === this.queueIndex) {
      this.queueIndex = toIndex;
    } else if (fromIndex < this.queueIndex && toIndex >= this.queueIndex) {
      this.queueIndex--;
    } else if (fromIndex > this.queueIndex && toIndex <= this.queueIndex) {
      this.queueIndex++;
    }
    this.notifyQueueChange();
  }

  removeFromQueue(index: number) {
    if (index < 0 || index >= this.queue.length) return;
    this._shuffleHistory = [];
    this._nextShuffleIndex = null;
    const wasCurrent = index === this.queueIndex;
    this.queue.splice(index, 1);
    if (this.queue.length === 0) {
      this.queueIndex = 0;
      this.pause();
      this.notifyQueueChange();
      return;
    }
    if (index < this.queueIndex) {
      this.queueIndex--;
    } else if (wasCurrent) {
      this.queueIndex = Math.min(this.queueIndex, this.queue.length - 1);
      this.loadTrack(this.queue[this.queueIndex], this._isPlaying);
    }
    this.notifyQueueChange();
  }

  /** Clear all upcoming tracks below the active song while keeping History & Now Playing intact. */
  clearUpcomingAutoplay(newSong?: Track) {
    const kept = newSong ? keepForNewSong(this.queue, this.queueIndex, newSong) : this.queue.filter((track, index) => index <= this.queueIndex || track.queueOrigin !== 'autoplay');
    if (kept.length === this.queue.length) return;
    const next = this.peekNextTrackIndex();
    if (this._crossfadeActive && next !== null && next > this.queueIndex && (newSong || this.queue[next]?.queueOrigin === 'autoplay')) {
      this.cancelActiveCrossfade();
    }
    if (!kept.some(track => track.id === this._preloadedTrackId)) {
      this._preloadedTrackId = null;
      this._preloadedUrl = null;
      if (this._preloadAudio !== this.audioEl && this._preloadAudio !== this._crossfadeInEl) this.clearAudioElement(this._preloadAudio);
    }
    this.queue = kept;
    this._shuffleHistory = [];
    this._nextShuffleIndex = null;
    this.notifyQueueChange();
  }

  clearUpNext() {
    if (this.queue.length <= this.queueIndex + 1) return;
    this.queue = this.queue.slice(0, this.queueIndex + 1);
    this.notifyQueueChange();
  }

  // ---- Analyser (for visualizer) ------------------------------------------------

  getAnalyser(): AnalyserNode | null {
    if (this.audioEl instanceof NativeDeck) return this.audioEl.meter;
    return this.analyser;
  }

  getFrequencyData(): Uint8Array {
    if (this.analyser) {
      const data = new Uint8Array(this.analyser.frequencyBinCount);
      this.analyser.getByteFrequencyData(data);
      return data;
    }
    // Responsive synthetic frequency data when in direct hardware audio mode
    const count = 64;
    const data = new Uint8Array(count);
    if (!this._isPlaying) return data;
    const now = Date.now() / 200;
    for (let i = 0; i < count; i++) {
      const v = Math.sin(now + i * 0.3) * 0.5 + 0.5;
      data[i] = Math.floor(v * 180 + Math.random() * 40);
    }
    return data;
  }

  // ---- MediaSession (Android Lock Screen / Desktop / iOS Lock Screen) -----------

  private setupMediaSession() {
    if (!('mediaSession' in navigator)) return;

    // All standard media notification actions (route via App when registered so Party & Radio arbitration works!)
    navigator.mediaSession.setActionHandler('play', () =>
      this.onRemoteAction ? this.onRemoteAction('play') : this.play('local', false, true)
    );
    navigator.mediaSession.setActionHandler('pause', () =>
      this.onRemoteAction ? this.onRemoteAction('pause') : this.pause('local', true)
    );
    navigator.mediaSession.setActionHandler('nexttrack', () =>
      this.onRemoteAction ? this.onRemoteAction('next') : this.next()
    );
    navigator.mediaSession.setActionHandler('previoustrack', () =>
      this.onRemoteAction ? this.onRemoteAction('prev') : this.prev()
    );
    navigator.mediaSession.setActionHandler('stop', () => {
      if (this.onRemoteAction) this.onRemoteAction('pause');
      else this.pause();
      this.seekToTime(0);
    });
    navigator.mediaSession.setActionHandler('seekto', (details) => {
      if (details.seekTime !== undefined) {
        if (this.onRemoteAction) this.onRemoteAction('seek', details.seekTime);
        else this.seekToTime(details.seekTime);
      }
    });
    navigator.mediaSession.setActionHandler('seekforward', (details) => {
      const skip = details.seekOffset ?? 10;
      const dur = this.duration;
      const target = dur > 0 ? Math.min(this.currentTime + skip, dur) : this.currentTime + skip;
      if (this.onRemoteAction) this.onRemoteAction('seek', target);
      else this.seekToTime(target);
    });
    navigator.mediaSession.setActionHandler('seekbackward', (details) => {
      const skip = details.seekOffset ?? 10;
      const target = Math.max(this.currentTime - skip, 0);
      if (this.onRemoteAction) this.onRemoteAction('seek', target);
      else this.seekToTime(target);
    });
  }

  /** Sync playback state to notification shade (play / pause / buffering) */
  private syncMediaSessionState(playing: boolean) {
    if (!('mediaSession' in navigator)) return;
    navigator.mediaSession.playbackState = playing ? 'playing' : 'paused';
    this.syncMediaSessionPosition();
    // Normal/background audio relies on MediaPlaybackService PARTIAL_WAKE_LOCK rather than keeping the screen awake;
    // Screen WakeLock / FLAG_KEEP_SCREEN_ON is managed exclusively by StandByDock while charging.
    this.releaseWakeLock();
  }

  /** Push current position to MediaSession so the notification scrubber is accurate */
  private syncMediaSessionPosition() {
    if (!('mediaSession' in navigator) || !this.audioEl) return;
    const dur = this.duration;
    if (!isFinite(dur) || dur <= 0) return;
    const pos = Math.max(0, Math.min(this.audioEl.currentTime || 0, dur));
    try {
      navigator.mediaSession.setPositionState({
        duration: dur,
        position: pos,
        playbackRate: this._isPlaying ? (this.audioEl.playbackRate || 1) : 0,
      });
    } catch (_) {}
  }

  private updateMediaSession(track: Track) {
    if (!('mediaSession' in navigator)) return;

    // Build multi-resolution artwork for notification — fall back to Veena luxury default artwork
    const upgraded = upgradeArtworkUrl(track.artworkUrl || '');
    const artworkUrl = upgraded && !isSaavnPlaceholderImage(upgraded) ? upgraded : '';
    const defaultArtAbs =
      typeof window !== 'undefined' && window.location?.origin
        ? `${window.location.origin}${VEENA_DEFAULT_ARTWORK}`
        : VEENA_DEFAULT_ARTWORK;
    const artworkSizes: MediaImage[] = artworkUrl
      ? [
          { src: artworkUrl, sizes: '500x500', type: 'image/jpeg' },
          { src: artworkUrl, sizes: '1000x1000', type: 'image/jpeg' },
        ]
      : [
          { src: defaultArtAbs, sizes: '1024x1024', type: 'image/jpeg' },
        ];

    navigator.mediaSession.metadata = new MediaMetadata({
      title: track.title,
      artist: track.artist,
      album: track.album,
      artwork: artworkSizes,
    });

    // Reset position state for new track
    navigator.mediaSession.playbackState = this._isPlaying ? 'playing' : 'paused';
    this.syncMediaSessionPosition();
  }

  /** Screen wake lock — keeps screen on while music is playing (shows lock screen controls) */
  private async acquireWakeLock() {
    if (!('wakeLock' in navigator)) return;
    try {
      const lock = await (navigator as any).wakeLock.request('screen');
      this._wakeLock = lock;
      lock?.addEventListener('release', () => {
        this._wakeLock = null;
      });
    } catch (_) {
      // Silently ignore — WakeLock can fail if page is hidden
    }
  }

  private async releaseWakeLock() {
    try {
      if (this._wakeLock && !this._wakeLock.released) {
        await this._wakeLock.release();
      }
      this._wakeLock = null;
    } catch (_) {}
  }

  // ---- Persist / Restore state --------------------------------------------------

  public saveState() {
    if (!this._currentTrack) return;
    try {
      const sanitizeTrack = (t: Track): Track => ({
        id: t.id,
        isrc: t.isrc,
        title: t.title,
        artist: t.artist,
        artists: t.artists,
        album: t.album,
        language: t.language,
        duration: t.duration,
        artworkUrl: t.artworkUrl,
        streamUrl:
          t.streamUrl &&
          !t.streamUrl.includes('itunes.apple.com') &&
          !t.streamUrl.includes('googlevideo.com') &&
          !t.streamUrl.startsWith('blob:')
            ? t.streamUrl
            : undefined,
        ytVideoId: t.ytVideoId,
        backupStreamUrls: t.backupStreamUrls,
        source: t.source,
        quality: t.quality,
        isLossless: t.isLossless,
        formatBadge: t.formatBadge,
        queueOrigin: t.queueOrigin,
        assistantSource: t.assistantSource,
      });
      const sliceStart = Math.max(0, Math.min(this.queueIndex - 10, Math.max(0, this.queue.length - 25)));
      const slicedQueue = this.queue.slice(sliceStart, sliceStart + 25).map(sanitizeTrack);
      localStorage.setItem('veena_state', JSON.stringify({
        trackId: this._currentTrack.id,
        lastTrack: sanitizeTrack(this._currentTrack),
        lastQueue: slicedQueue,
        queueIndex: Math.max(0, this.queueIndex - sliceStart),
        volume: this._volume,
        muted: this._muted,
        quality: this._quality,
        losslessHz: this._losslessHz,
        shuffle: this._shuffle,
        repeat: this._repeat,
        bassBoost: this._bassBoost,
        spatialAudio: this._spatialAudio,
        eqEnabled: this._eqEnabled,
        eqPreset: this._eqPreset,
        eqGains: this._cachedEqGains,
      }));
      this.persistEqState();
    } catch (_) {}
  }

  getRestoredSession(): { track: Track | null; queue: Track[]; queueIndex: number } {
    try {
      const raw = localStorage.getItem('veena_state');
      if (!raw) return { track: null, queue: [], queueIndex: 0 };
      const s = JSON.parse(raw);
      const t = s?.lastTrack as Track | undefined;
      if (!t || !t.id || t.id === 'am_1' || (t.streamUrl && t.streamUrl.includes('itunes.apple.com'))) {
        return { track: null, queue: [], queueIndex: 0 };
      }
      const restoreTrack = (track: Track): Track => {
        const station = LIVE_RADIO_STATIONS.find(item => item.id === track.id);
        return {
          ...track,
          artworkUrl: station?.artworkUrl || track.artworkUrl,
          // Loopback ports and direct YouTube links expire across sessions.
          streamUrl: track.streamUrl?.includes('googlevideo.com') ||
            (track.ytVideoId && track.streamUrl?.includes('/innertube-stream'))
            ? undefined : track.streamUrl,
        };
      };
      const restoredTrack = restoreTrack(t);
      const q: Track[] = Array.isArray(s.lastQueue)
        ? s.lastQueue
            .filter((x: Track) => x && x.id && x.id !== 'am_1')
            .map(restoreTrack)
        : [restoredTrack];
      const finalQ = q.length > 0 ? q : [restoredTrack];
      const matchIdx = finalQ.findIndex((x) => x.id === t.id);
      const safeIdx =
        matchIdx >= 0
          ? matchIdx
          : typeof s.queueIndex === 'number'
            ? Math.max(0, Math.min(s.queueIndex, Math.max(0, finalQ.length - 1)))
            : 0;
      return {
        track: restoredTrack,
        queue: finalQ,
        queueIndex: safeIdx,
      };
    } catch {
      return { track: null, queue: [], queueIndex: 0 };
    }
  }

  private restoreState() {
    try {
      const eqRaw = localStorage.getItem('veena_eq_state');
      if (eqRaw) {
        const eq = JSON.parse(eqRaw);
        if (typeof eq.eqEnabled === 'boolean') this._eqEnabled = eq.eqEnabled;
        if (typeof eq.eqPreset === 'string') this._eqPreset = eq.eqPreset;
        if (Array.isArray(eq.eqGains)) {
          this._cachedEqGains = EQ_FREQUENCIES.map((_, i) => {
            const v = Number(eq.eqGains[i] ?? 0);
            return Number.isFinite(v) ? Math.max(-12, Math.min(12, v)) : 0;
          });
        }
        if (typeof eq.bassBoost === 'number') this._bassBoost = Math.max(0, Math.min(10, Math.round(eq.bassBoost)));
        if (typeof eq.spatialAudio === 'number') this._spatialAudio = Math.max(0, Math.min(10, Math.round(eq.spatialAudio)));
      } else {
        const bb = Number(localStorage.getItem('veena_bass_boost'));
        if (Number.isFinite(bb)) this._bassBoost = Math.max(0, Math.min(10, Math.round(bb)));
        const sa = Number(localStorage.getItem('veena_spatial_audio'));
        if (Number.isFinite(sa)) this._spatialAudio = Math.max(0, Math.min(10, Math.round(sa)));
      }
    } catch (_) {}
    try {
      const raw = localStorage.getItem('veena_state');
      if (!raw) return;
      const s = JSON.parse(raw);
      if (s.volume !== undefined) this.setVolume(s.volume);
      if (s.muted) {
        this._muted = true;
        if (this.corsAudio) this.corsAudio.muted = true;
        if (this.directAudio) this.directAudio.muted = true;
        this.setGainImmediate(0);
      }
      if (s.quality) this._quality = s.quality;
      if (s.losslessHz) this._losslessHz = s.losslessHz;
      if (s.shuffle !== undefined) this._shuffle = s.shuffle;
      if (s.repeat) this._repeat = s.repeat;
      if (typeof s.eqEnabled === 'boolean') this._eqEnabled = s.eqEnabled;
      if (typeof s.eqPreset === 'string') this._eqPreset = s.eqPreset;
      if (Array.isArray(s.eqGains)) {
        this._cachedEqGains = EQ_FREQUENCIES.map((_, i) => {
          const v = Number(s.eqGains[i] ?? 0);
          return Number.isFinite(v) ? Math.max(-12, Math.min(12, v)) : 0;
        });
      }
      if (s.bassBoost !== undefined) this.setBassBoost(s.bassBoost);
      if (s.spatialAudio !== undefined) this.setSpatialExpansion(s.spatialAudio);
      if (this.eqBands.length > 0) {
        this.setEqualizerEnabled(this._eqEnabled);
      }
    } catch (_) {}
  }

  destroy() {
    void this.scratchContext?.close().catch(() => {});
    this.scratchContext = this.scratchOutput = this.groove = undefined;
    this.cancelWebAudioPreparation();
    this._karaokeSticky = false;
    this._karaokeTrackId = null;
    this.pause();
    this.clearStreamLoadWatchdog();
    this.cancelRampTimer();
    this.resolvePendingSyncPlay();
    this.cancelActiveCrossfade();
    if (this._positionUpdateTimer) {
      clearTimeout(this._positionUpdateTimer);
      this._positionUpdateTimer = 0;
    }
    this.releaseWakeLock();
    if (this._vLockDelayUnsub) {
      this._vLockDelayUnsub();
      this._vLockDelayUnsub = null;
    }
    this.clearAudioElement(this.corsAudio);
    this.clearAudioElement(this.directAudio);
    this.clearAudioElement(this._preloadAudio);
    try { this.ctx?.close(); } catch (_) {}
    this.corsAudio = null;
    this.directAudio = null;
    this._preloadAudio = null;
    this.audioEl = null;
    this.ctx = null;
    this._eqEntryNode = null;
    this.limiter = null;
    this.delayNode = null;
    this.gainNode = null;
    this.musicFade = null;
    this.analyser = null;
    this.eqBands = [];
    this.stereoEffects = null;
    this.webAudioConnected = false;
    this.onAnalyserChange?.(null);
  }
}

export interface SavedCustomEqPreset {
  id: string;
  name: string;
  gains: number[];
}

const CUSTOM_EQ_PRESETS_KEY = 'veena_eq_custom_presets';

export function getSavedCustomEqPresets(): SavedCustomEqPreset[] {
  try {
    const raw = localStorage.getItem(CUSTOM_EQ_PRESETS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (p) => p && typeof p.id === 'string' && typeof p.name === 'string' && Array.isArray(p.gains)
    );
  } catch {
    return [];
  }
}

export function saveCustomEqPreset(name: string, gains: number[]): SavedCustomEqPreset[] {
  const cleanName = name.trim().slice(0, 28) || 'Custom Preset';
  const existing = getSavedCustomEqPresets();
  const normalizedGains = EQ_FREQUENCIES.map((_, i) => Math.max(-12, Math.min(12, Number(gains[i] ?? 0) || 0)));
  const idx = existing.findIndex((p) => p.name.toLowerCase() === cleanName.toLowerCase());
  const nextItem: SavedCustomEqPreset = {
    id: idx >= 0 ? existing[idx].id : `custom_${Date.now()}`,
    name: cleanName,
    gains: normalizedGains,
  };
  const next = idx >= 0 ? existing.map((p, i) => (i === idx ? nextItem : p)) : [nextItem, ...existing].slice(0, 12);
  try { localStorage.setItem(CUSTOM_EQ_PRESETS_KEY, JSON.stringify(next)); } catch {}
  return next;
}

export function deleteCustomEqPreset(id: string): SavedCustomEqPreset[] {
  const next = getSavedCustomEqPresets().filter((p) => p.id !== id);
  try { localStorage.setItem(CUSTOM_EQ_PRESETS_KEY, JSON.stringify(next)); } catch {}
  return next;
}

// Singleton instance
export const engine = new AudioEngine();
