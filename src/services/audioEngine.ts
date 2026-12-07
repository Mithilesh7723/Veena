// =========================================================
// VEENA — Bulletproof Audiophile Engine
// Web Audio API + 10-Band EQ + MediaSession + Guaranteed Sound
// =========================================================

import { Capacitor, registerPlugin } from '@capacitor/core';
const NativeMediaNotification = registerPlugin<any>('MediaNotification');
import type {
  Track,
  AudioQuality,
  RepeatMode,
  EqPreset,
  LosslessSpec,
} from '@/types/music';
import {
  resolveNativeInnerTubeStream,
  resolveFullTrackStream,
  resolveFallbackStreamForTrack,
  resolveTrackQualityVariant,
  upgradeArtworkUrl,
} from '@/services/musicApi';
import { isSaavnPlaceholderImage, VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { vLock } from '@/services/vLock';
import { evictOfflineBlobUrl } from '@/services/offlineStorage';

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
  private _pendingBarrierReqId: number | null = null;
  private gainNode: GainNode | null = null;
  private _partySyncMode = false;
  private analyser: AnalyserNode | null = null;
  private eqBands: BiquadFilterNode[] = [];
  private spatialSideGain: GainNode | null = null;
  private _cachedEqGains: number[] = [0, 0, 0, 0, 0, 0];
  private webAudioConnected = false;

  private _volume = 0.85;
  private _muted = false;
  private _quality: AudioQuality = 'lossless';
  private _losslessHz: 48000 | 96000 | 192000 = 96000;
  private _currentTrack: Track | null = null;
  private _isPlaying = false;
  private _repeat: RepeatMode = 'none';
  private _shuffle = false;
  private _positionUpdateTimer = 0;
  private _wakeLock: any = null;
  private _bassBoost = 0;
  private _spatialAudio = 0;
  private _eqEnabled = true;
  private _eqPreset = 'flat';
  private _switchingTracks = false;
  private _syncPlayId = 0;
  private _shuffleHistory: number[] = [];
  private _loadRequestId = 0;
  private _lastStreamErrorTime = 0;
  private _lastTrackLoadedTime = 0;
  private _syncTimeoutId: number | null = null;
  private _syncPlayResolve: (() => void) | null = null;
  private _supportedRatesCache: { actualRate: number; supported: Record<48000 | 96000 | 192000, boolean> } | null = null;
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

  public isPartyGuest = false;
  public queue: Track[] = [];
  public queueIndex = 0;

  // Callbacks
  public onTrackChange?: (track: Track) => void;
  public onTrackMetaUpdate?: (track: Track) => void;
  public onQueueChange?: (queue: Track[], queueIndex: number) => void;
  public onPlayStateChange?: (playing: boolean) => void;
  public onProgressUpdate?: (progress: number, currentTime: number, duration: number) => void;
  public onTrackEnd?: () => boolean | void;
  public onBuffering?: (buffering: boolean) => void;
  public onError?: (error: string) => void;
  public onAutoplayBlocked?: () => void;
  public onRemoteAction?: (action: 'play' | 'pause' | 'next' | 'prev' | 'seek', value?: number) => void;
  public onAnalyserChange?: (analyser: AnalyserNode | null) => void;

  private isCorsFriendlyUrl(url: string): boolean {
    if (!url) return true;
    if (url.startsWith('blob:') || url.startsWith('data:') || url.startsWith('/')) return true;
    if (url.includes('googlevideo.com')) return false;
    if (url.startsWith('http://') && !url.includes('localhost') && !url.includes('127.0.0.1') && !url.includes('192.168.')) {
      return false;
    }
    return (
      url.includes('saavncdn.com') ||
      url.includes('mzstatic.com') ||
      url.includes('somafm.com') ||
      url.includes('localhost')
    );
  }

  private bindAudioListeners(el: HTMLAudioElement) {
    el.addEventListener('ended', () => {
      if (el !== this.audioEl) return;
      this.handleEnded();
    });
    el.addEventListener('waiting', () => {
      if (el !== this.audioEl) return;
      this.onBuffering?.(true);
    });
    el.addEventListener('canplay', () => {
      if (el !== this.audioEl) return;
      this.onBuffering?.(false);
    });
    el.addEventListener('playing', () => {
      if (el !== this.audioEl) return;
      this.onBuffering?.(false);
      this._isPlaying = true;
      this.onPlayStateChange?.(true);
      this.syncMediaSessionState(true);
    });
    el.addEventListener('pause', () => {
      if (el !== this.audioEl) return;
      if (this._switchingTracks) return;
      this.onBuffering?.(false);
      this._isPlaying = false;
      this.onPlayStateChange?.(false);
      this.syncMediaSessionState(false);
    });
    el.addEventListener('error', (e) => {
      if (el !== this.audioEl) return;
      if (el.error?.code === 1) return;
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
        if ((this._gaplessEnabled || this._crossfadeSec > 0) && remaining <= preloadWindow && remaining > 0.3) {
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
    this.audioEl = this.corsAudio;

    this.setupMediaSession();
    this.restoreState();
  }

  public setPartySyncMode(enabled: boolean): void {
    this._partySyncMode = enabled;
  }

  /**
   * Computes current playback position in the shared Room timeline (excluding THIS device's V-Lock compensation).
   */
  public getRoomAirPosition(): number {
    return Math.max(0, this.currentTime - vLock.totalCompensationSeconds);
  }

  public pauseForBarrier(): void {
    this._pendingBarrierReqId = this._loadRequestId;
    this.pause();
  }

  public getWebAudioContext(): AudioContext | null {
    return this.ctx;
  }

  private connectWebAudio() {
    if (this.webAudioConnected || !this.corsAudio) return;

    try {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (!AudioCtx) return;

      if (this._quality === 'lossless' && this._losslessHz > 48000) {
        try {
          this.ctx = new AudioCtx({ latencyHint: 'playback', sampleRate: this._losslessHz });
        } catch {
          this.ctx = new AudioCtx({ latencyHint: 'playback' });
        }
      } else {
        this.ctx = new AudioCtx({ latencyHint: 'playback' });
      }

      // Connect MediaElementAudioSourceNode on CORS-capable element only
      this.source = this.ctx.createMediaElementSource(this.corsAudio);
      this.corsAudio.volume = 1.0; // Avoid double-attenuation; gainNode owns volume

      this.gainNode = this.ctx.createGain();
      this.gainNode.gain.value = this._muted ? 0 : this._volume;

      this.analyser = this.ctx.createAnalyser();
      this.analyser.fftSize = 1024;
      this.analyser.smoothingTimeConstant = 0.85;

      // 6-band EQ
      let last: AudioNode = this.source;
      this.eqBands = [];
      for (let i = 0; i < EQ_FREQUENCIES.length; i++) {
        const freq = EQ_FREQUENCIES[i];
        const f = this.ctx.createBiquadFilter();
        f.type = freq <= 32 ? 'lowshelf' : freq >= 16000 ? 'highshelf' : 'peaking';
        f.frequency.value = freq;
        f.Q.value = 1.4;
        let initialGain = this._cachedEqGains[i] ?? 0;
        if (i === 0) initialGain += (this._bassBoost / 10) * 12;
        if (i === 1) initialGain += (this._bassBoost / 10) * 8;
        f.gain.value = initialGain;
        last.connect(f);
        last = f;
        this.eqBands.push(f);
      }

      // Mid-Side Spatial Audio Processor (stereo-safe upmix on mono sources)
      try {
        const splitter = this.ctx.createChannelSplitter(2);
        splitter.channelCount = 2;
        splitter.channelCountMode = 'explicit';
        splitter.channelInterpretation = 'speakers';
        const merger = this.ctx.createChannelMerger(2);

        const midGain = this.ctx.createGain();
        midGain.gain.value = 0.5;

        const sideGain = this.ctx.createGain();
        sideGain.gain.value = 0.5 * (1.0 + (this._spatialAudio / 10) * 1.6);
        this.spatialSideGain = sideGain;

        const invL = this.ctx.createGain();
        invL.gain.value = -0.5;

        // Split stereo into L and R
        last.connect(splitter);

        // Mid = 0.5 * L + 0.5 * R
        splitter.connect(midGain, 0);
        splitter.connect(midGain, 1);

        // Side = 0.5 * L - 0.5 * R
        splitter.connect(sideGain, 0);
        splitter.connect(invL, 1);
        invL.connect(sideGain);

        // Recombine to L' = Mid + Side, R' = Mid - Side
        midGain.connect(merger, 0, 0);
        midGain.connect(merger, 0, 1);

        sideGain.connect(merger, 0, 0);
        const invSide = this.ctx.createGain();
        invSide.gain.value = -1.0;
        sideGain.connect(invSide);
        invSide.connect(merger, 0, 1);

        last = merger;
      } catch (spatialErr) {
        console.warn('[VEENA Engine] Spatial audio graph initialization warning:', spatialErr);
      }

      last.connect(this.analyser);
      this.analyser.connect(this.gainNode);
      this.gainNode.connect(this.ctx.destination);
      this.webAudioConnected = true;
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

  private async resumeCtx() {
    try {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
    } catch (_) {}
  }

  // ---- Playback ----------------------------------------------------------------

  private getEffectiveVolume(): number {
    return this._muted ? 0 : this._volume;
  }

  private peekNextTrackIndex(): number | null {
    if (!this.queue.length) return null;
    if (this._repeat === 'one') return this.queueIndex;
    if (this._shuffle && this.queue.length > 1) return null;
    if (this._repeat === 'all') return (this.queueIndex + 1) % this.queue.length;
    if (this.queueIndex < this.queue.length - 1) return this.queueIndex + 1;
    return null;
  }

  private async maybePreloadNextTrack() {
    const nextIdx = this.peekNextTrackIndex();
    if (nextIdx === null) return;
    const nextTrack = this.queue[nextIdx];
    if (!nextTrack || this._preloadedTrackId === nextTrack.id || this._preloadingTrackId === nextTrack.id) return;

    this._preloadingTrackId = nextTrack.id;
    try {
      const variant = await resolveTrackQualityVariant(nextTrack, this._quality);
      const url = variant.offlineBlob || variant.streamUrl || nextTrack.streamUrl || '';
      if (!url) return;
      nextTrack.streamUrl = variant.streamUrl || nextTrack.streamUrl;
      this._preloadedTrackId = nextTrack.id;
      this._preloadedUrl = url;

      if (!this._preloadAudio) {
        this._preloadAudio = new Audio();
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

  private async triggerCrossfadeTransition(fadeDurationSec: number) {
    const nextIdx = this.peekNextTrackIndex();
    if (nextIdx === null) return;
    const nextTrack = this.queue[nextIdx];
    if (!nextTrack) return;

    const url = (this._preloadedTrackId === nextTrack.id ? this._preloadedUrl : null) || nextTrack.streamUrl || '';
    if (!url || !this.audioEl) return;

    this._crossfadeActive = true;
    const oldEl = this.audioEl;
    const isOldWebAudio = oldEl === this.corsAudio && this.webAudioConnected && this.gainNode;
    const effVol = this.getEffectiveVolume();
    const fadeMs = Math.max(400, Math.min(fadeDurationSec * 1000, this._crossfadeSec * 1000));

    // Create transient crossfade-out audio clone OR hand off incoming onto preloadAudio & fade old element out
    const incomingEl = this._preloadAudio || new Audio();
    this._crossfadeInEl = incomingEl;
    if (incomingEl.src !== url) {
      if (this.isCorsFriendlyUrl(url)) incomingEl.crossOrigin = 'anonymous';
      else incomingEl.removeAttribute('crossorigin');
      incomingEl.src = url;
      incomingEl.load();
    }
    incomingEl.volume = 0;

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
      try {
        if (isOldWebAudio && this.gainNode) {
          this.gainNode.gain.value = effVol * (1 - frac);
        } else {
          oldEl.volume = effVol * (1 - frac);
        }
        incomingEl.volume = effVol * frac;
      } catch (_) {}

      if (frac >= 1) {
        if (this._crossfadeTimer) {
          clearInterval(this._crossfadeTimer);
          this._crossfadeTimer = null;
        }
        const handoffTime = incomingEl.currentTime || 0;
        try { incomingEl.pause(); } catch (_) {}
        if (incomingEl !== this._preloadAudio) {
          this.clearAudioElement(incomingEl);
        }
        this._crossfadeOutEl = null;
        this._crossfadeInEl = null;
        this._crossfadeActive = false;

        this.queueIndex = nextIdx;
        this.notifyQueueChange();
        this.loadTrack(nextTrack, true).then(() => {
          if (this.audioEl && handoffTime > 0.1) {
            try { this.audioEl.currentTime = handoffTime; } catch (_) {}
          }
          if (this.gainNode && this.webAudioConnected) {
            this.gainNode.gain.value = this.getEffectiveVolume();
          }
        });
      }
    }, Math.round(fadeMs / steps));
  }

  setCrossfadeSeconds(seconds: number) {
    this._crossfadeSec = Math.max(0, Math.min(12, Number(seconds) || 0));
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
    this._crossfadeOutEl = null;
    if (this._crossfadeInEl) {
      try { this._crossfadeInEl.pause(); } catch (_) {}
      if (this._crossfadeInEl !== this._preloadAudio) {
        this.clearAudioElement(this._crossfadeInEl);
      }
      this._crossfadeInEl = null;
    }
    if (this._preloadAudio) {
      try { this._preloadAudio.pause(); } catch (_) {}
    }
  }

  private clearAudioElement(el: HTMLAudioElement | null) {
    if (!el) return;
    try { el.pause(); } catch (_) {}
    try { el.playbackRate = 1.0; } catch (_) {}
    try {
      el.removeAttribute('src');
      el.load();
    } catch (_) {}
  }

  private cancelRampTimer() {
    if (this._rampTimer !== null) {
      clearTimeout(this._rampTimer);
      this._rampTimer = null;
    }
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

  private async fadeOutAndClearAll(reqId: number, durationMs = 100) {
    this.cancelRampTimer();
    this._switchingTracks = true;
    try {
      const active = this.audioEl;
      if (active && !active.paused && durationMs > 0) {
        const startVol = active.volume;
        const steps = 5;
        const stepMs = Math.max(12, Math.floor(durationMs / steps));
        for (let i = steps - 1; i >= 0; i--) {
          if (this._loadRequestId !== reqId) return;
          const frac = i / steps;
          try {
            if (active === this.corsAudio && this.gainNode && this.webAudioConnected) {
              this.setGainImmediate(this.getEffectiveVolume() * frac);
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
      if (this.gainNode && this.webAudioConnected) {
        this.setGainImmediate(this.getEffectiveVolume());
      }
      this._isPlaying = false;
    } finally {
      if (this._loadRequestId === reqId) {
        this._switchingTracks = false;
      }
    }
  }

  private rampInActiveVolume(el: HTMLAudioElement, reqId: number, durationMs = 120) {
    this.cancelRampTimer();
    const target = this.getEffectiveVolume();
    const isWebAudio = el === this.corsAudio && this.webAudioConnected && this.gainNode;
    try {
      if (isWebAudio && this.gainNode) {
        this.setGainImmediate(0);
      } else {
        el.volume = 0;
      }
    } catch (_) {}

    const steps = 6;
    const stepMs = Math.max(15, Math.floor(durationMs / steps));
    let cur = 0;
    const tick = () => {
      if (this._loadRequestId !== reqId || this.audioEl !== el || this._partySyncMode) {
        this._rampTimer = null;
        return;
      }
      cur++;
      const v = target * (cur / steps);
      try {
        if (el === this.corsAudio && this.webAudioConnected && this.gainNode) {
          this.corsAudio.volume = 1.0;
          this.setGainImmediate(v);
        } else {
          el.volume = v;
        }
      } catch (_) {}
      if (cur < steps) {
        this._rampTimer = window.setTimeout(tick, stepMs);
      } else {
        this._rampTimer = null;
      }
    };
    this._rampTimer = window.setTimeout(tick, stepMs);
  }

  private resolvePendingSyncPlay() {
    this.cancelRampTimer();
    if (this._syncTimeoutId) {
      clearTimeout(this._syncTimeoutId);
      this._syncTimeoutId = null;
    }
    if (this.corsAudio) {
      this.corsAudio.muted = this._muted;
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

  async loadTrack(track: Track, autoplay = true) {
    this.cancelActiveCrossfade();
    this._preloadedTrackId = null;
    this._preloadedUrl = null;
    const reqId = ++this._loadRequestId;

    // Only reuse loaded element if exact same track AND valid non-expired stream is already loaded
    const hasSameSrc =
      this._currentTrack?.id === track.id &&
      this.audioEl &&
      this.audioEl.src &&
      this.audioEl.src !== window.location.href &&
      (!this.audioEl.src.startsWith('blob:') || !this.audioEl.error) &&
      (!track.streamUrl || this.audioEl.src === track.streamUrl);

    if (hasSameSrc) {
      if (autoplay && !this._isPlaying) {
        await this.play();
      }
      return;
    }

    await this.init();
    if (!this.corsAudio || !this.directAudio || this._loadRequestId !== reqId) return;

    this.resolvePendingSyncPlay();
    this._pendingBarrierReqId = null;
    this._lastTrackLoadedTime = Date.now();
    this._retriedDirect = false;
    this._retriedLiveResolve = false;
    this._failedUrls.clear();
    this._fallbackAttempts = 0;

    // Immediately fade out & unload previous audio BEFORE resolving the next track
    // so an old song can never keep playing behind the new title/artwork.
    const switchingTracks = !!this._currentTrack && this._currentTrack.id !== track.id;
    if (switchingTracks) {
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
    this.updateMediaSession(track);
    this.onBuffering?.(true);

    // Emit onTrackChange IMMEDIATELY only if streamUrl is already present so UI updates instantaneously
    // AND wait until network streamUrl resolves when missing so Party barriers never fire twice or without a URL.
    const alreadyHasStream = !!streamUrl && !streamUrl.startsWith('/api/');
    if (alreadyHasStream) {
      this.onTrackChange?.(track);
    }

    // Resolve exact quality variant (or missing streamUrl) cleanly without double-firing onTrackChange barriers
    if (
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
        track.isLossless = variant.isTrueLossless || this._quality === 'lossless';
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
        (track.isLossless ? 'LOSSLESS' : this._quality === 'low' ? '96k AAC' : this._quality === 'medium' ? '160k AAC' : '320k AAC');
    }

    // Cross-provider fallback cascade right during loadTrack if primary resolver yielded empty URL
    if (!streamUrl && track.source !== 'local') {
      this.onBuffering?.(true);
      const fallback = await resolveFallbackStreamForTrack(track, this._quality, this._failedUrls).catch(() => null);
      if (this._loadRequestId !== reqId) return;
      this.onBuffering?.(false);
      if (fallback?.streamUrl) {
        streamUrl = fallback.streamUrl;
        track.streamUrl = fallback.streamUrl;
        if (fallback.source) track.source = fallback.source;
        track.formatBadge = fallback.formatBadge;
      }
    }

    if (!alreadyHasStream && this._loadRequestId === reqId) {
      this.onTrackChange?.({ ...track });
    }

    if (!streamUrl) {
      this.onBuffering?.(false);
      this.clearAudioElement(this.corsAudio);
      this.clearAudioElement(this.directAudio);
      this._isPlaying = false;
      this.onPlayStateChange?.(false);
      console.warn('[VEENA Engine] Stream unavailable for track:', track.title);
      this.onError?.(`Unable to play "${track.title}" right now.`);
      return;
    }

    if (this._loadRequestId !== reqId) return;

    this.clearAudioElement(this.corsAudio);
    this.clearAudioElement(this.directAudio);

    const targetEl = this.isCorsFriendlyUrl(streamUrl) ? this.corsAudio : this.directAudio;
    this.audioEl = targetEl;
    if (targetEl === this.directAudio) {
      targetEl.volume = this._muted ? 0 : this._volume;
    } else if (!this.webAudioConnected) {
      targetEl.volume = this._muted ? 0 : this._volume;
    } else {
      targetEl.volume = 1.0;
    }

    targetEl.src = streamUrl;
    targetEl.load();

    // Never auto-play if a Party sync barrier paused this load request to synchronize all peers!
    if (autoplay && this._loadRequestId === reqId && this._pendingBarrierReqId !== reqId) {
      if (switchingTracks && !this._partySyncMode) {
        this.rampInActiveVolume(targetEl, reqId, 120);
      }
      await this.play();
    }

    if (this._loadRequestId === reqId) {
      this.saveState();
    }
  }

  private async ensureActiveAudioReady() {
    if (this.audioEl === this.corsAudio && this.corsAudio && this.directAudio) {
      this.connectWebAudio();
      await this.resumeCtx();
      if (this.ctx && this.ctx.state !== 'running') {
        const src = this.corsAudio.src;
        const pos = this.corsAudio.currentTime || 0;
        this.clearAudioElement(this.corsAudio);
        this.audioEl = this.directAudio;
        this.directAudio.muted = this._muted;
        this.directAudio.volume = this._muted ? 0 : this._volume;
        this.directAudio.src = src;
        this.directAudio.load();
        this.syncNativeHardwareEq();
        if (pos > 0) {
          const restorePos = () => {
            try { this.directAudio!.currentTime = pos; } catch (_) {}
          };
          if (this.directAudio.readyState >= 1) {
            restorePos();
          } else {
            this.directAudio.addEventListener('loadedmetadata', restorePos, { once: true });
          }
        }
      }
    }
  }

  async play() {
    await this.init();
    if (!this.audioEl || !this.corsAudio || !this.directAudio) return;

    if ((!this.audioEl.src || this.audioEl.src === window.location.href || this.audioEl.error) && (this._currentTrack || this.queue.length > 0)) {
      const track = this._currentTrack || this.queue[0];
      await this.loadTrack(track, true);
      return;
    }

    if (this.audioEl.ended) {
      try { this.audioEl.currentTime = 0; } catch (_) {}
    }

    await this.ensureActiveAudioReady();
    if (this.ctx && this.ctx.state === 'suspended') {
      try {
        await this.ctx.resume();
      } catch (_) {}
    }

    try {
      await this.audioEl.play();
      this._isPlaying = true;
      this.onPlayStateChange?.(true);
    } catch (err: any) {
      if (err?.name === 'AbortError') {
        return;
      }
      if (err?.name === 'NotAllowedError') {
        this._isPlaying = false;
        this.onPlayStateChange?.(false);
        this.onAutoplayBlocked?.();
        return;
      }
      console.warn('[VEENA Engine] Play failed:', err);
      if (err?.name === 'NotSupportedError' || this.audioEl === this.corsAudio || this.audioEl.readyState === 0) {
        this.handleStreamError();
      }
    }
  }

  pause() {
    ++this._syncPlayId;
    this.resolvePendingSyncPlay();
    if (!this.audioEl) return;
    this.audioEl.pause();
    this._isPlaying = false;
    this.onPlayStateChange?.(false);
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
  /**
   * Two-phase sync Phase 1: pre-resolve stream, load metadata, and park paused at targetPosition
   * so all room peers fire play() simultaneously on GO_AT with zero decode/keyframe lag.
   */
  async prepareTrackForSync(track: Track, targetPosition = 0): Promise<boolean> {
    await this.init();
    const needsLoad =
      this._currentTrack?.id !== track.id ||
      !this.audioEl?.src ||
      this.audioEl.src === window.location.href ||
      this.audioEl.error != null;

    if (needsLoad) {
      await this.loadTrack(track, false);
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
    let safePos = Math.max(0, targetPosition);
    if (dur > 0 && Number.isFinite(dur)) {
      safePos = Math.min(safePos, Math.max(0, dur - 0.5));
    }
    if (Math.abs((this.audioEl.currentTime || 0) - safePos) > 0.05) {
      try {
        this.audioEl.currentTime = safePos;
      } catch (_) {}
    }
    return this.audioEl.readyState >= 1;
  }

  async syncPlay(
    scheduledServerTime: number,
    trackPosition: number,
    serverNow: () => number,
    getCompensationSeconds: () => number = () => vLock.totalCompensationSeconds
  ) {
    const reqId = this._loadRequestId;
    const syncId = ++this._syncPlayId;
    await this.init();
    if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    if (this.audioEl === this.corsAudio) {
      await this.resumeCtx();
    }
    if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;

    this.resolvePendingSyncPlay();
    if (this.audioEl === this.corsAudio && this.webAudioConnected) {
      this.audioEl.volume = 1.0;
      this.setGainImmediate(this.getEffectiveVolume());
    } else {
      this.audioEl.volume = this.getEffectiveVolume();
    }

    // Wait until browser has metadata so assigning currentTime is NEVER silently discarded
    if (this.audioEl.readyState < 1) {
      await this.waitForSeekable(this.audioEl, 2400);
      if (!this.audioEl || this._loadRequestId !== reqId || this._syncPlayId !== syncId) return;
    }

    const now = serverNow();
    const msUntilStart = scheduledServerTime - now;
    const compSec = getCompensationSeconds();
    const dur = this.duration;

    const clampTarget = (sec: number) => {
      let s = Math.max(0, sec);
      if (dur > 0 && Number.isFinite(dur)) {
        s = Math.min(s, Math.max(0, dur - 0.5));
      }
      return s;
    };

    if (msUntilStart > 18) {
      const safePosition = clampTarget(trackPosition + compSec);
      if (Math.abs((this.audioEl.currentTime || 0) - safePosition) > 0.04) {
        try {
          this.audioEl.currentTime = safePosition;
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
            await this.audioEl.play();
            if (this._syncPlayId !== syncId) {
              try { this.audioEl.pause(); } catch (_) {}
              done();
              return;
            }
            this._isPlaying = true;
            this.onPlayStateChange?.(true);
            this.syncMediaSessionState(true);
            const driftAfterStart =
              trackPosition + Math.max(0, (serverNow() - scheduledServerTime) / 1000) + getCompensationSeconds();
            if (Math.abs(this.audioEl.currentTime - driftAfterStart) > 0.045) {
              this.audioEl.currentTime = clampTarget(driftAfterStart);
            }
          } catch (playErr: any) {
            if (playErr?.name === 'AbortError') {
              done();
              return;
            }
            if (playErr?.name === 'NotAllowedError') {
              this.onAutoplayBlocked?.();
            } else if (playErr?.name === 'NotSupportedError' || this.audioEl === this.corsAudio) {
              this.handleStreamError();
            }
          }
          done();
        }, Math.max(0, msUntilStart - 12));
      });
    } else {
      const elapsedSec = Math.max(0, (now - scheduledServerTime) / 1000);
      const targetTime = trackPosition + elapsedSec + compSec;
      if (dur > 0 && Number.isFinite(dur) && targetTime >= dur - 0.5) {
        try {
          this.audioEl.currentTime = Math.max(0, dur - 0.5);
          this.audioEl.pause();
          this._isPlaying = false;
          this.onPlayStateChange?.(false);
        } catch (_) {}
        return;
      }
      try {
        this.audioEl.currentTime = clampTarget(targetTime);
        await this.audioEl.play();
        if (this._syncPlayId !== syncId) {
          try { this.audioEl.pause(); } catch (_) {}
          return;
        }
        this._isPlaying = true;
        this.onPlayStateChange?.(true);
        const postTarget =
          trackPosition + Math.max(0, (serverNow() - scheduledServerTime) / 1000) + getCompensationSeconds();
        if (Math.abs(this.audioEl.currentTime - postTarget) > 0.045) {
          this.audioEl.currentTime = clampTarget(postTarget);
        }
      } catch (playErr: any) {
        if (playErr?.name === 'AbortError') return;
        if (playErr?.name === 'NotAllowedError') {
          this.onAutoplayBlocked?.();
        } else if (playErr?.name === 'NotSupportedError' || this.audioEl === this.corsAudio) {
          this.handleStreamError();
        }
      }
    }
  }

  next() {
    if (!this.queue.length) return;
    if (this._shuffle && this.queue.length > 1) {
      this._shuffleHistory.push(this.queueIndex);
      if (this._shuffleHistory.length > 50) this._shuffleHistory.shift();
      let nextIdx = this.queueIndex;
      while (nextIdx === this.queueIndex) {
        nextIdx = Math.floor(Math.random() * this.queue.length);
      }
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
    this.loadTrack(this.queue[this.queueIndex], true);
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
        this._isPlaying = false;
        this.onPlayStateChange?.(false);
        return;
      }
      this.next();
    }
  }

  private handleStreamError() {
    if (!this._currentTrack) return;
    if (this._currentTrack.source === 'local' && (!this._currentTrack.streamUrl?.startsWith('http://') || this._retriedDirect)) {
      console.warn('[VEENA Engine] Local track decode/stream issue:', this._currentTrack.title);
      this.onError?.('Unable to play local file');
      return;
    }
    const now = Date.now();
    const reqId = this._loadRequestId;
    const curSrc = this.audioEl?.src || this._currentTrack.streamUrl || '';
    const savedPos = this.audioEl?.currentTime || 0;

    // 1. If CORS element failed on a valid stream URL, retry exact URL directly without CORS before falling back
    if (
      this.audioEl === this.corsAudio &&
      !this._retriedDirect &&
      this.directAudio &&
      this._currentTrack.streamUrl
    ) {
      this._retriedDirect = true;
      this._lastStreamErrorTime = now;
      try { this.corsAudio?.pause(); } catch (_) {}
      this.audioEl = this.directAudio;
      this.directAudio.muted = this._muted;
      this.directAudio.volume = this._muted ? 0 : this._volume;
      this.directAudio.src = this._currentTrack.streamUrl;
      this.directAudio.load();
      this.syncNativeHardwareEq();
      if (savedPos > 0.8) {
        this.directAudio.addEventListener('loadedmetadata', () => {
          try { if (this.directAudio && this._loadRequestId === reqId) this.directAudio.currentTime = savedPos; } catch (_) {}
        }, { once: true });
      }
      this.directAudio.play().catch(() => {});
      return;
    }

    if (curSrc && curSrc !== window.location.href) {
      this._failedUrls.add(curSrc);
    }

    // Anti-flutter debounce between cascading fallback attempts
    if (this._retriedLiveResolve && now - this._lastStreamErrorTime < 900) return;
    this._lastStreamErrorTime = now;

    // 2. Multi-tier cascade: _320 -> _160 -> _96 -> fresh Saavn decrypt -> mirror search -> YouTube IOS/Proxy
    if (this._fallbackAttempts < 3 && this.audioEl) {
      this._retriedLiveResolve = true;
      this._fallbackAttempts += 1;
      const failedTrack = this._currentTrack;
      if (this.audioEl.src?.startsWith('blob:')) {
        evictOfflineBlobUrl(failedTrack.id, this.audioEl.src);
        failedTrack.offlineBlob = undefined;
      }
      this.onBuffering?.(true);
      resolveFallbackStreamForTrack(failedTrack, this._quality, this._failedUrls)
        .then((fallback) => {
          if (this._loadRequestId !== reqId || this._currentTrack?.id !== failedTrack.id || !this.audioEl) return;
          this.onBuffering?.(false);
          if (fallback?.streamUrl) {
            failedTrack.streamUrl = fallback.streamUrl;
            if (fallback.source) failedTrack.source = fallback.source;
            failedTrack.formatBadge = fallback.formatBadge;
            this.onTrackMetaUpdate?.({ ...failedTrack });

            const targetEl = this.isCorsFriendlyUrl(fallback.streamUrl) ? this.corsAudio : this.directAudio;
            if (targetEl) {
              try { this.corsAudio?.pause(); } catch (_) {}
              try { this.directAudio?.pause(); } catch (_) {}
              this.audioEl = targetEl;
              targetEl.muted = this._muted;
              targetEl.volume = targetEl === this.directAudio || !this.webAudioConnected
                ? (this._muted ? 0 : this._volume)
                : 1.0;
              if (targetEl === this.corsAudio && this.gainNode && this.webAudioConnected) {
                this.setGainImmediate(this.getEffectiveVolume());
              }
              this.syncNativeHardwareEq();
              targetEl.src = fallback.streamUrl;
              targetEl.load();
              if (savedPos > 0.8) {
                targetEl.addEventListener('loadedmetadata', () => {
                  try { if (this._loadRequestId === reqId) targetEl.currentTime = savedPos; } catch (_) {}
                }, { once: true });
              }
              targetEl.play().catch(() => {});
              return;
            }
          }
          if (this.gainNode && this.webAudioConnected) {
            this.gainNode.gain.value = this.getEffectiveVolume();
          }
          this._isPlaying = false;
          this.onPlayStateChange?.(false);
          this.onError?.(`Unable to play "${failedTrack.title}" — no healthy stream found`);
        })
        .catch(() => {
          if (this._loadRequestId !== reqId || this._currentTrack?.id !== failedTrack.id) return;
          this.onBuffering?.(false);
          if (this.gainNode && this.webAudioConnected) {
            this.gainNode.gain.value = this.getEffectiveVolume();
          }
          this._isPlaying = false;
          this.onPlayStateChange?.(false);
        });
      return;
    }

    if (this.gainNode && this.webAudioConnected) {
      this.gainNode.gain.value = this.getEffectiveVolume();
    }
    this._isPlaying = false;
    this.onPlayStateChange?.(false);
    this.onError?.(`Unable to play "${this._currentTrack.title}" right now`);
  }

  // ---- Volume & Mute -----------------------------------------------------------

  setVolume(v: number) {
    this.cancelRampTimer();
    this._volume = Math.max(0, Math.min(1, v));
    const eff = this._muted ? 0 : this._volume;
    if (this.corsAudio) {
      this.corsAudio.muted = this._muted;
      this.corsAudio.volume = this.webAudioConnected ? 1.0 : eff;
    }
    if (this.directAudio) {
      this.directAudio.muted = this._muted;
      this.directAudio.volume = eff;
    }
    this.setGainImmediate(eff);
    this.saveState();
  }

  toggleMute() {
    this.cancelRampTimer();
    this._muted = !this._muted;
    const eff = this._muted ? 0 : this._volume;
    if (this.corsAudio) {
      this.corsAudio.muted = this._muted;
      this.corsAudio.volume = this.webAudioConnected ? 1.0 : eff;
    }
    if (this.directAudio) {
      this.directAudio.muted = this._muted;
      this.directAudio.volume = eff;
    }
    this.setGainImmediate(eff);
    this.saveState();
  }

  get quality() { return this._quality; }
  get volume() { return this._volume; }
  get muted() { return this._muted; }
  get isPlaying() { return this._isPlaying; }
  get currentTrack() { return this._currentTrack; }
  get currentTime() { return this.audioEl?.currentTime ?? 0; }
  get duration() {
    const d = this.audioEl?.duration;
    if (d && Number.isFinite(d) && d > 0) return d;
    return this._currentTrack?.duration || 0;
  }

  // ---- EQ -----------------------------------------------------------------------

  private isUsingNativeHardwareEq(): boolean {
    return Capacitor.isNativePlatform() && (!this.webAudioConnected || this.audioEl === this.directAudio);
  }

  private syncNativeHardwareEq() {
    if (!Capacitor.isNativePlatform()) return;
    const active = this._eqEnabled && this.isUsingNativeHardwareEq();
    NativeMediaNotification.setEqualizerEnabled({ enabled: active }).catch(() => {});
    if (active) {
      NativeMediaNotification.setEqualizerBands({ gains: [...this._cachedEqGains] }).catch(() => {});
      NativeMediaNotification.setBassBoost({ strength: this._bassBoost / 10 }).catch(() => {});
    }
  }

  setEqBand(band: number, gainDb: number) {
    this._cachedEqGains[band] = gainDb;
    let actualGain = this._eqEnabled ? gainDb : 0;
    if (this._eqEnabled && band === 0) actualGain += (this._bassBoost / 10) * 12;
    if (this._eqEnabled && band === 1) actualGain += (this._bassBoost / 10) * 8;

    if (this.eqBands[band]) {
      this.eqBands[band].gain.value = actualGain;
    }
    if (this.isUsingNativeHardwareEq()) {
      NativeMediaNotification.setEqualizerBandGain({ band, gainDb }).catch(() => {});
    }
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
    const gains = preset === 'custom' && custom ? custom : EQ_PRESETS[preset];
    gains.forEach((g, i) => {
      this._cachedEqGains[i] = g;
      let actualGain = this._eqEnabled ? g : 0;
      if (this._eqEnabled && i === 0) actualGain += (this._bassBoost / 10) * 12;
      if (this._eqEnabled && i === 1) actualGain += (this._bassBoost / 10) * 8;
      if (this.eqBands[i]) this.eqBands[i].gain.value = actualGain;
    });
    if (this.isUsingNativeHardwareEq()) {
      NativeMediaNotification.setEqualizerBands({ gains }).catch(() => {});
    }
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
    if (Capacitor.isNativePlatform()) {
      NativeMediaNotification.setEqualizerEnabled({ enabled: enabled && this.isUsingNativeHardwareEq() }).catch(() => {});
    }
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
      NativeMediaNotification.setBassBoost({ strength: this._eqEnabled ? this._bassBoost / 10 : 0 }).catch(() => {});
    }
    try {
      localStorage.setItem('veena_bass_boost', String(this._bassBoost));
    } catch (_) {}
  }

  get bassBoost() {
    return this._bassBoost;
  }

  setSpatialExpansion(level: number) {
    this._spatialAudio = Math.max(0, Math.min(10, Math.round(level)));
    if (this.spatialSideGain) {
      this.spatialSideGain.gain.value = 0.5 * (1.0 + (this._spatialAudio / 10) * 1.6);
    }
    try {
      localStorage.setItem('veena_spatial_audio', String(this._spatialAudio));
    } catch (_) {}
  }

  get spatialAudio() {
    return this._spatialAudio;
  }

  // ---- Quality & Lossless -------------------------------------------------------

  setQuality(q: AudioQuality) {
    this._quality = q;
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

  private rebuildWebAudioContext() {
    if (!this.webAudioConnected) return;
    const prevEl = this.audioEl;
    const wasCors = prevEl === this.corsAudio;
    const wasPlaying = this._isPlaying;
    const src = prevEl?.src || '';
    const pos = prevEl?.currentTime || 0;

    try { this.source?.disconnect(); } catch (_) {}
    try { this.ctx?.close(); } catch (_) {}
    this.ctx = null;
    this.source = null;
    this.gainNode = null;
    this.analyser = null;
    this.eqBands = [];
    this.spatialSideGain = null;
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
      if (src && src !== window.location.href) {
        freshCors.src = src;
        freshCors.load();
        if (pos > 0.2) {
          try { freshCors.currentTime = pos; } catch (_) {}
        }
        if (wasPlaying) {
          freshCors.play().catch(() => {});
        }
      }
    }
    this.connectWebAudio();
    this.onAnalyserChange?.(this.analyser);
  }

  /**
   * Immediately switches audio quality/sample rate and hot-swaps the active track
   * at the exact same timestamp cleanly.
   */
  async reloadCurrentTrackAtQuality(q: AudioQuality, hz?: 48000 | 96000 | 192000): Promise<void> {
    const prevHz = this._losslessHz;
    this._quality = q;
    if (hz) this._losslessHz = hz;
    if (hz && q === 'lossless' && this.ctx && Math.abs(this.ctx.sampleRate - hz) >= 500 && hz !== prevHz) {
      this.rebuildWebAudioContext();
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
      isLossless: variant.isTrueLossless || q === 'lossless',
      formatBadge: variant.formatBadge,
    };
    this._currentTrack = updatedTrack;
    if (this.queue[this.queueIndex]?.id === updatedTrack.id) {
      this.queue[this.queueIndex] = updatedTrack;
    }
    this.onTrackChange?.(updatedTrack);
    this.updateMediaSession(updatedTrack);

    if (nextUrl && nextUrl !== this.audioEl.src) {
      this._switchingTracks = true;
      try {
        this.clearAudioElement(this.corsAudio);
        this.clearAudioElement(this.directAudio);
      } finally {
        this._switchingTracks = false;
      }

      const targetEl = this.isCorsFriendlyUrl(nextUrl) ? this.corsAudio! : this.directAudio!;
      this.audioEl = targetEl;
      targetEl.volume = targetEl === this.directAudio || !this.webAudioConnected
        ? (this._muted ? 0 : this._volume)
        : 1.0;
      targetEl.src = nextUrl;
      targetEl.load();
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

  toggleShuffle() { this._shuffle = !this._shuffle; }
  setRepeat(mode: RepeatMode) { this._repeat = mode; }
  cycleRepeat() {
    const order: RepeatMode[] = ['none', 'all', 'one'];
    const idx = order.indexOf(this._repeat);
    this._repeat = order[(idx + 1) % order.length];
  }

  get shuffle() { return this._shuffle; }
  get repeat() { return this._repeat; }

  // ---- Queue management (YouTube Music / Unified Priority + History + Up Next) ----

  private notifyQueueChange() {
    this.saveState();
    this.onQueueChange?.([...this.queue], this.queueIndex);
  }

  setQueue(tracks: Track[], startIndex = 0) {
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
    const [moved] = this.queue.splice(fromIndex, 1);
    this.queue.splice(toIndex, 0, moved);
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
  clearUpNext() {
    if (this.queue.length <= this.queueIndex + 1) return;
    this.queue = this.queue.slice(0, this.queueIndex + 1);
    this.notifyQueueChange();
  }

  // ---- Analyser (for visualizer) ------------------------------------------------

  getAnalyser(): AnalyserNode | null {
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
      this.onRemoteAction ? this.onRemoteAction('play') : this.play()
    );
    navigator.mediaSession.setActionHandler('pause', () =>
      this.onRemoteAction ? this.onRemoteAction('pause') : this.pause()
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

    // Request wake lock while playing (keep screen on for lock-screen controls)
    if (playing) {
      this.acquireWakeLock();
    } else {
      this.releaseWakeLock();
    }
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
        title: t.title,
        artist: t.artist,
        album: t.album,
        duration: t.duration,
        artworkUrl: t.artworkUrl,
        streamUrl: t.streamUrl && !t.streamUrl.includes('itunes.apple.com') && !t.streamUrl.startsWith('blob:') ? t.streamUrl : undefined,
        ytVideoId: t.ytVideoId,
        source: t.source,
        quality: t.quality,
        isLossless: t.isLossless,
        formatBadge: t.formatBadge,
        queueOrigin: t.queueOrigin,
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
      }));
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
      const q: Track[] = Array.isArray(s.lastQueue)
        ? s.lastQueue.filter((x: Track) => x && x.id && x.id !== 'am_1')
        : [t];
      const finalQ = q.length > 0 ? q : [t];
      const matchIdx = finalQ.findIndex((x) => x.id === t.id);
      const safeIdx =
        matchIdx >= 0
          ? matchIdx
          : typeof s.queueIndex === 'number'
            ? Math.max(0, Math.min(s.queueIndex, Math.max(0, finalQ.length - 1)))
            : 0;
      return {
        track: t,
        queue: finalQ,
        queueIndex: safeIdx,
      };
    } catch {
      return { track: null, queue: [], queueIndex: 0 };
    }
  }

  private restoreState() {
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
      if (s.bassBoost !== undefined) this.setBassBoost(s.bassBoost);
      if (s.spatialAudio !== undefined) this.setSpatialExpansion(s.spatialAudio);
    } catch (_) {}
  }

  destroy() {
    this.pause();
    this.cancelRampTimer();
    this.resolvePendingSyncPlay();
    this.cancelActiveCrossfade();
    if (this._positionUpdateTimer) {
      clearTimeout(this._positionUpdateTimer);
      this._positionUpdateTimer = 0;
    }
    this.releaseWakeLock();
    this.clearAudioElement(this.corsAudio);
    this.clearAudioElement(this.directAudio);
    this.clearAudioElement(this._preloadAudio);
    try { this.ctx?.close(); } catch (_) {}
    this.corsAudio = null;
    this.directAudio = null;
    this._preloadAudio = null;
    this.audioEl = null;
    this.ctx = null;
    this.gainNode = null;
    this.analyser = null;
    this.eqBands = [];
    this.spatialSideGain = null;
    this.webAudioConnected = false;
    this.onAnalyserChange?.(null);
  }
}

// Singleton instance
export const engine = new AudioEngine();
