import LyricsPicker from './LyricsPicker';
import { readingLabel, scriptOf, type DisplayScript } from '@/services/lyricDisplay';
import './playerGlass.css';
import { useVinylSeek } from './useVinylSeek';
import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronDown, ChevronUp, Play, Pause, SkipBack, SkipForward,
  Shuffle, Repeat, Repeat1, Volume2, VolumeX, Heart,
  ListMusic, Quote, Radio, SlidersHorizontal, X,
  Disc3, Layers, Moon, FolderPlus,
  Clock, Loader2, Search, Mic2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getQualityPillLabel, isLiveRadioTrack, type PlayerState, type LyricLine, type Track } from '@/types/music';
import { hapticMedium, hapticLight, hapticSuccess, hapticSelection, hapticVolumeTick } from '@/services/haptics';
import KaraokeEntrance from './ui/KaraokeEntrance';
import KaraokeWave from './ui/KaraokeWave';
import PureVoiceEmblem from './ui/PureVoiceEmblem';
import { lyricsSearchTitle, searchLyricsCandidates, type LyricCandidate } from '@/services/lyricsApi';
import { sleepTimerService, type SleepTimerOption } from '@/services/sleepTimer';
import { usePlaybackProgress } from '@/services/playbackProgress';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';
import DownloadIndicator from '@/components/ui/DownloadIndicator';
import { engine } from '@/services/audioEngine';
import type { KaraokeEngineMode } from '@/services/karaokeAiSession';
import {
  downloadKaraokeAiPack,
  getKaraokeAiStatus,
  refreshKaraokeAiStatus,
  subscribeKaraokeAiStatus,
  type KaraokeAiPackStatus,
} from '@/services/karaokeAiPack';

interface FullscreenPlayerProps {
  state: PlayerState;
  analyser: AnalyserNode | null;
  lyrics: LyricLine[];
  isLoadingLyrics?: boolean;
  lyricOffsetSec?: number;
  onChangeLyricOffset?: (offsetSec: number) => void;
  onRequestLyrics?: (track: Track) => void;
  onApplyLyrics?: (lines: LyricLine[], trackId: string) => boolean | undefined;
  lyricDisplay: DisplayScript;
  manualLyrics: boolean;
  onDisplayChange: (view: DisplayScript) => void;
  onResetLyrics: () => void;
  canRestoreQueue?: boolean;
  onRestoreQueue?: () => void;
  isLiked?: boolean;
  occluded?: boolean;
  onClose: () => void;
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (ratio: number) => void;
  onVolumeChange: (v: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onToggleLike: () => void;
  onOpenQueue: () => void;
  onOpenArtist: (track: Track) => void;
  onOpenQuality: () => void;
  onOpenEqualizer?: () => void;
  onOpenParty?: () => void;
  isPartyActive?: boolean;
  onOpenSleepTimer?: () => void;
  onOpenAddToPlaylist?: () => void;
  onOpenStandBy?: () => void;
  onDownloadTrack?: () => void;
  isDownloaded?: boolean;
  downloadProgress?: { isDownloading: boolean; percent: number };
}

type TimelineStyle = 'pill' | 'waveform' | 'neon' | 'minimal';

function formatTime(s: number) {
  if (!isFinite(s) || s < 0) return '0:00';
  return `${Math.floor(s / 60)}:${Math.floor(s % 60).toString().padStart(2, '0')}`;
}

export default function FullscreenPlayer({
  state,
  lyrics,
  isLoadingLyrics = false,
  lyricOffsetSec = 0,
  onChangeLyricOffset,
  onRequestLyrics,
  onApplyLyrics, lyricDisplay, manualLyrics, onDisplayChange, onResetLyrics,
  canRestoreQueue = false,
  onRestoreQueue,
  isLiked = false,
  occluded = false,
  onClose,
  onPlay,
  onPause,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onToggleShuffle,
  onCycleRepeat,
  onToggleLike,
  onOpenQueue,
  onOpenArtist,
  onOpenQuality,
  onOpenEqualizer,
  onOpenParty,
  isPartyActive = false,
  onOpenSleepTimer,
  onOpenAddToPlaylist,
  onOpenStandBy,
  onDownloadTrack,
  isDownloaded = false,
  downloadProgress,
}: FullscreenPlayerProps) {
  const { currentTrack, isPlaying, isBuffering, progress: stateProgress, volume, isMuted, shuffle, repeat, quality, losslessHz } = state;
  const [paddedThumbnailSource, setPaddedThumbnailSource] = useState<string>();
  const coverSource = currentTrack?.artworkUrl || '';
  const cropThumbnailPadding = paddedThumbnailSource === coverSource;
  const liveProgress = usePlaybackProgress();
  const progress = liveProgress || stateProgress;
  const [showLyrics, setShowLyrics] = useState(() => engine.karaokeEnabled && lyrics.length > 0);
  const openedLyricsFor = useRef<string>();
  useEffect(() => {
    if (!showLyrics || !currentTrack) {
      openedLyricsFor.current = undefined;
      return;
    }
    if (isLoadingLyrics || openedLyricsFor.current === currentTrack.id) return;
    openedLyricsFor.current = currentTrack.id;
    if (!lyrics.length) onRequestLyrics?.(currentTrack);
  }, [showLyrics, currentTrack, isLoadingLyrics, lyrics.length, onRequestLyrics]);
  const [transition, setTransition] = useState<'enter' | 'exit' | null>(null);
  const followLyrics = useRef(false);
  const stopCue = useRef<(() => void) | undefined>();
  const [karaokePending, setKaraokePending] = useState(false);
  const [karaokeMessage, setKaraokeMessage] = useState('');
  const [karaokeMode, setKaraokeMode] = useState<KaraokeEngineMode>(() => engine.karaokeMode);
  const [aiPackStatus, setAiPackStatus] = useState<KaraokeAiPackStatus>(() => getKaraokeAiStatus());
  const [showAiPrompt, setShowAiPrompt] = useState(false);
  const karaokeRequest = useRef(0);
  const karaokeEnabled = engine.karaokeEnabled;

  useEffect(() => {
    const unsubMode = engine.subscribeKaraokeMode((mode, detail) => {
      setKaraokeMode(mode);
      if (detail && mode !== 'preparing-ai') setKaraokeMessage(detail);
    });
    const unsubPack = subscribeKaraokeAiStatus(setAiPackStatus);
    void refreshKaraokeAiStatus();
    return () => {
      unsubMode();
      unsubPack();
    };
  }, []);

  useEffect(() => {
    if (!karaokeEnabled) setShowAiPrompt(false);
  }, [karaokeEnabled]);
  useEffect(() => {
    if (karaokeEnabled && followLyrics.current && lyrics.length) {
      followLyrics.current = false;
      setShowLyrics(true);
    }
  }, [karaokeEnabled, lyrics]);
  const [showLyricSearch, setShowLyricSearch] = useState(false);
  const [customLyricQuery, setCustomLyricQuery] = useState('');
  const [lyricCandidates, setLyricCandidates] = useState<LyricCandidate[]>([]);
  const [searchingLyricsList, setSearchingLyricsList] = useState(false);
  const [hasSearchedLyricsList, setHasSearchedLyricsList] = useState(false);
  const submitLyrics = useRef<() => void>(() => {});
  useEffect(() => {
    const controller = new AbortController();
    const q = customLyricQuery.trim();
    setLyricCandidates([]);
    setHasSearchedLyricsList(false);
    setSearchingLyricsList(showLyricSearch && q.length >= 2);
    if (!showLyricSearch || q.length < 2) return;
    let started = false;
    const run = async () => {
      if (started) return;
      started = true;
      const hits = await searchLyricsCandidates(q, currentTrack, controller.signal, setLyricCandidates);
      if (controller.signal.aborted) return;
      setLyricCandidates(hits);
      setHasSearchedLyricsList(true);
      setSearchingLyricsList(false);
    };
    submitLyrics.current = run;
    const timer = setTimeout(run, 350);
    return () => { clearTimeout(timer); controller.abort(); submitLyrics.current = () => {}; };
  }, [customLyricQuery, showLyricSearch, currentTrack]);
  const [isFlipped, setIsFlipped] = useState(false);
  const [timelineStyle, setTimelineStyle] = useState<TimelineStyle>(() => {
    try {
      const saved = localStorage.getItem('veena_timeline_style_v3') as TimelineStyle | null;
      if (saved === 'minimal' || saved === 'neon' || saved === 'pill' || saved === 'waveform') {
        return saved;
      }
    } catch (_) {}
    return 'minimal';
  });
  const touchStartRef = useRef<{ x: number; y: number; t: number; onArtwork: boolean } | null>(null);
  const gestureModeRef = useRef<'none' | 'down' | 'queue'>('none');
  const fullscreenRootRef = useRef<HTMLDivElement>(null);
  const scrollBodyRef = useRef<HTMLDivElement>(null);
  const dismissTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>(null);
  const [showTotalDuration, setShowTotalDuration] = useState(false);

  useEffect(() => {
    return sleepTimerService.subscribe((rem, opt) => {
      setSleepRemaining(rem);
      setSleepOption(opt);
    });
  }, []);

  const sleepBadgeText = sleepOption === 'end_of_track'
    ? 'End'
    : (sleepRemaining !== null && sleepRemaining > 0)
      ? `${Math.ceil(sleepRemaining / 60)}m`
      : null;

  const lyricsRef = useRef<HTMLDivElement>(null);
  const lyricsUserScrollUntilRef = useRef<number>(0);
  const scrubberRef = useRef<HTMLDivElement>(null);

  // Interactive tap & slide scrubbing state (GPU-composited 120Hz + anti-snapback hold)
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isTapSeeking, setIsTapSeeking] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<number | null>(null);
  const scrubStartXRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const seekHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchOnInteractiveRef = useRef(false);

  useEffect(() => {
    if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
    setPreviewProgress(null);
    setIsTapSeeking(false);
    setIsScrubbing(false);
    setShowLyricSearch(false);
    setCustomLyricQuery('');
    setLyricCandidates([]);
    setHasSearchedLyricsList(false);
    setTransition(null);
    followLyrics.current = false;
    setKaraokePending(false);
    setKaraokeMessage('');
    if (engine.karaokeEnabled && currentTrack && !lyrics.length && !isLoadingLyrics) {
      followLyrics.current = true;
      onRequestLyrics?.(currentTrack);
    }
    return () => { karaokeRequest.current++; stopCue.current?.(); };
  }, [currentTrack?.id]);

  const handleToggleAiEnhance = async () => {
    hapticSelection();
    if (!aiPackStatus.downloaded) {
      setShowAiPrompt(true);
      return;
    }
    const wantAi = !(aiPackStatus.preferred && (karaokeMode === 'ai' || karaokeMode === 'preparing-ai'));
    setKaraokeMessage('');
    await engine.setKaraokeAiActive(wantAi);
  };

  const handleConfirmAiDownload = async () => {
    hapticSelection();
    const requestedId = currentTrack?.id;
    const ok = await downloadKaraokeAiPack();
    if (ok) {
      hapticSuccess();
      setShowAiPrompt(false);
      if (engine.karaokeEnabled && requestedId === engine.currentTrack?.id) {
        await engine.setKaraokeAiActive(true);
      }
    }
  };

  useEffect(() => {
    if (!karaokeMessage) return;
    const timer = setTimeout(() => setKaraokeMessage(''), 4500);
    return () => clearTimeout(timer);
  }, [karaokeMessage]);

  const toggleKaraoke = async () => {
    if (!currentTrack || karaokePending || transition) return;
    const request = ++karaokeRequest.current;
    const enabled = !karaokeEnabled;
    hapticSelection();
    setKaraokeMessage('');
    setKaraokePending(true);
    setTransition(enabled ? 'enter' : 'exit');
    if (enabled && !lyrics.length && !isLoadingLyrics) onRequestLyrics?.(currentTrack);
    const switching = engine.setKaraokeEnabled(enabled).catch(() => false);
    if (!isPartyActive) stopCue.current = engine.playKaraokeChime(!enabled);
    const switched = await switching;
    if (karaokeRequest.current !== request) return;
    setKaraokePending(false);
    if (!switched) {
      stopCue.current?.();
      setTransition(null);
      setKaraokeMessage(isPartyActive ? 'Karaoke is unavailable during Sync.' : 'Karaoke couldn’t connect. Tap to retry.');
    } else if (enabled) {
      followLyrics.current = !lyrics.length;
      setShowLyrics(lyrics.length > 0);
      setShowLyricSearch(false);
    } else {
      followLyrics.current = false;
      setShowLyrics(false);
      setShowLyricSearch(false);
    }
  };

  useEffect(() => {
    return () => {
      if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
      if (dismissTimerRef.current) clearTimeout(dismissTimerRef.current);
    };
  }, []);

  const duration = currentTrack?.duration ?? 0;
  const isLiveStream = !!currentTrack && (/live/i.test(currentTrack.formatBadge || '') || duration <= 0);
  const commitSeek = (ratio: number) => {
    setPreviewProgress(ratio);
    onSeek(ratio);
    if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
    seekHoldTimerRef.current = setTimeout(() => {
      setPreviewProgress(null);
      setIsTapSeeking(false);
      seekHoldTimerRef.current = null;
    }, 260);
  };
  const vinyl = useVinylSeek(isFlipped && !showLyrics && !occluded && !!currentTrack, isPlaying,
    currentTrack?.id, isLiveStream ? 0 : duration, previewProgress ?? progress, commitSeek, formatTime);
  const currentDisplayProgress = vinyl.preview ?? previewProgress ?? progress;
  const currentTime = currentDisplayProgress * duration;
  const remainingTime = Math.max(0, duration - currentTime);
  const lyricSyncTime = currentTime + lyricOffsetSec;
  const plainLyrics = lyrics[0]?.unsynced === true;

  // Active lyric index calculation
  let activeLyricIdx = -1;
  for (let i = lyrics.length - 1; i >= 0; i--) {
    if (!plainLyrics && lyrics[i].time <= lyricSyncTime) {
      activeLyricIdx = i;
      break;
    }
  }

  // Smooth auto-scroll for kinetic lyrics
  useEffect(() => {
    if (!showLyrics || activeLyricIdx < 0) return;
    if (Date.now() < lyricsUserScrollUntilRef.current) return;
    const container = lyricsRef.current;
    const activeEl = container?.children[activeLyricIdx] as HTMLElement | undefined;
    if (!container || !activeEl) return;
    const targetTop = Math.max(0, activeEl.offsetTop - container.clientHeight / 2 + activeEl.clientHeight / 2);
    container.scrollTo({ top: targetTop, behavior: 'smooth' });
  }, [activeLyricIdx, showLyrics]);

  const calcScrubRatio = (clientX: number): number => {
    const rect = scrubberRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDownScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (seekHoldTimerRef.current) {
      clearTimeout(seekHoldTimerRef.current);
      seekHoldTimerRef.current = null;
    }
    try {
      e.currentTarget.setPointerCapture(e.pointerId);
    } catch (_) {}
    scrubStartXRef.current = e.clientX;
    hasDraggedRef.current = false;
    setIsTapSeeking(true);
    setIsScrubbing(true);
    const ratio = calcScrubRatio(e.clientX);
    setPreviewProgress(ratio);
    hapticLight();
  };

  const handlePointerMoveScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    e.stopPropagation();
    if (!hasDraggedRef.current && Math.abs(e.clientX - scrubStartXRef.current) > 4) {
      hasDraggedRef.current = true;
      setIsTapSeeking(false);
    }
    const ratio = calcScrubRatio(e.clientX);
    setPreviewProgress(ratio);
  };

  const handlePointerUpScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (isScrubbing) {
      if (e.type === 'pointercancel') {
        setIsScrubbing(false);
        setPreviewProgress(null);
        setIsTapSeeking(false);
        return;
      }
      const ratio = calcScrubRatio(e.clientX);
      setIsScrubbing(false);
      commitSeek(ratio);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    const target = e.target as HTMLElement | null;
    touchOnInteractiveRef.current = !!target?.closest('[data-no-global-haptic="true"], input[type="range"], button');
    gestureModeRef.current = 'none';
    if (touchOnInteractiveRef.current || e.touches.length !== 1) {
      touchStartRef.current = null;
      return;
    }
    const touch = e.touches[0];
    touchStartRef.current = {
      x: touch.clientX,
      y: touch.clientY,
      t: performance.now(),
      onArtwork: !!target?.closest('[data-artwork-swipe="true"]'),
    };
  };

  const handleTouchMove = (e: React.TouchEvent) => {
    if (touchOnInteractiveRef.current || !touchStartRef.current || e.touches.length !== 1) return;
    const start = touchStartRef.current;
    const touch = e.touches[0];
    const dx = touch.clientX - start.x;
    const dyUp = start.y - touch.clientY; // positive = finger moving UP

    if (gestureModeRef.current === 'none') {
      if (Math.abs(dyUp) > 14 && Math.abs(dyUp) > Math.abs(dx) * 1.25) {
        const body = scrollBodyRef.current;
        const canPullUp = !body || body.scrollHeight <= body.clientHeight + 6 || body.scrollTop + body.clientHeight >= body.scrollHeight - 8;
        const canPullDown = !body || body.scrollTop <= 2;

        if (dyUp > 0 && canPullUp) {
          gestureModeRef.current = 'queue';
          (window as any).__veenaQueueGestureActive = { startUpPx: dyUp };
          onOpenQueue();
          window.dispatchEvent(new CustomEvent('veena:queue_gesture_move', { detail: { upPx: dyUp } }));
        } else if (dyUp < 0 && canPullDown) {
          gestureModeRef.current = 'down';
        }
      }
    }

    if (gestureModeRef.current === 'queue') {
      window.dispatchEvent(new CustomEvent('veena:queue_gesture_move', { detail: { upPx: Math.max(0, dyUp) } }));
    } else if (gestureModeRef.current === 'down') {
      const downPx = Math.max(0, -dyUp);
      const root = fullscreenRootRef.current;
      if (root) {
        root.style.transition = 'none';
        root.style.transform = `translate3d(0, ${downPx}px, 0)`;
        root.style.opacity = String(Math.max(0.55, 1 - downPx / 420));
      }
    }
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchOnInteractiveRef.current) {
      touchOnInteractiveRef.current = false;
      touchStartRef.current = null;
      gestureModeRef.current = 'none';
      return;
    }
    const start = touchStartRef.current;
    touchStartRef.current = null;
    const mode = gestureModeRef.current;
    gestureModeRef.current = 'none';
    if (!start) return;

    const endTouch = e.changedTouches[0];
    const deltaX = start.x - endTouch.clientX;
    const dyUp = start.y - endTouch.clientY;
    const dtMs = Math.max(16, performance.now() - start.t);
    const vyUp = dyUp / dtMs;

    if (mode === 'queue') {
      delete (window as any).__veenaQueueGestureActive;
      window.dispatchEvent(
        new CustomEvent('veena:queue_gesture_end', {
          detail: {
            upPx: Math.max(0, dyUp),
            velocityY: vyUp,
            cancelled: e.type === 'touchcancel',
          },
        })
      );
      return;
    }

    if (mode === 'down') {
      const downPx = Math.max(0, -dyUp);
      const root = fullscreenRootRef.current;
      if (e.type !== 'touchcancel' && (downPx > 90 || vyUp < -0.45)) {
        hapticLight();
        if (root) {
          root.style.transition = 'transform 0.18s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.18s ease-out';
          root.style.transform = 'translate3d(0, 100%, 0)';
          root.style.opacity = '0.2';
          dismissTimerRef.current = setTimeout(() => {
            dismissTimerRef.current = null;
            onClose();
          }, 160);
        } else {
          onClose();
        }
      } else if (root) {
        root.style.transition = 'transform 0.22s cubic-bezier(0.22, 1, 0.36, 1), opacity 0.2s ease-out';
        root.style.transform = '';
        root.style.opacity = '';
      }
      return;
    }

    // Horizontal swipe for next/prev track (scoped strictly to artwork/upper pane)
    if (start.onArtwork && Math.abs(deltaX) > 60 && Math.abs(dyUp) < 40) {
      if (deltaX > 0) {
        hapticLight();
        onNext();
      } else {
        hapticLight();
        onPrev();
      }
      return;
    }

    // Fallback quick upward/downward flick if touchMove didn't enter gesture mode
    if (dyUp > 60 && Math.abs(deltaX) < 50) {
      hapticLight();
      onOpenQueue();
    } else if (dyUp < -70 && Math.abs(deltaX) < 50) {
      hapticLight();
      onClose();
    }
  };

  const cycleTimelineStyle = () => {
    hapticSelection();
    const styles: TimelineStyle[] = ['minimal', 'neon', 'pill', 'waveform'];
    const idx = styles.indexOf(timelineStyle);
    const next = styles[(idx + 1) % styles.length];
    setTimelineStyle(next);
    try {
      localStorage.setItem('veena_timeline_style_v3', next);
    } catch (_) {}
  };

  if (!currentTrack) return null;

  return (
    <div
      ref={fullscreenRootRef}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onTouchCancel={handleTouchEnd}
      data-tv-player
      className={cn(
        'fixed inset-0 z-[100] flex flex-col bg-[#050507] overflow-hidden select-none veena-fade-in transform-gpu will-change-transform',
        occluded && 'veena-occluded'
      )}
    >
      {transition && (
        <KaraokeEntrance closing={transition === 'exit'} pending={karaokePending} onFinish={() => setTransition(null)} />
      )}
      {/* ========================================================= */}
      {/* 1. DYNAMIC AMBIENT ARTWORK GLOW (GPU-promoted light blur) */}
      {/* ========================================================= */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none transform-gpu">
        <CachedImage
          src={currentTrack.artworkUrl}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover scale-110 blur-xl opacity-25 transition-opacity duration-500 will-change-transform"
        />
        <div className="absolute -top-[20%] -left-[15%] w-[80vw] h-[80vw] rounded-full bg-[radial-gradient(circle,rgba(250,45,72,0.22)_0%,transparent_70%)] pointer-events-none" />
        <div className="absolute -bottom-[20%] -right-[15%] w-[85vw] h-[85vw] rounded-full bg-[radial-gradient(circle,rgba(212,175,55,0.14)_0%,transparent_70%)] pointer-events-none" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/65 via-black/35 to-black/92" />
      </div>

      {/* ========================================================= */}
      {/* 2. TOP LUXURY NAVIGATION BAR */}
      {/* ========================================================= */}
      <div
        className="relative z-20 grid grid-cols-[minmax(0,1fr)_auto_minmax(0,1fr)] items-start [--player-header-gutter:1.25rem] [@media(max-width:439px)]:[--player-header-gutter:0.75rem] pb-2 short-land:pb-1 flex-shrink-0"
        style={{
          paddingTop: 'max(1.25rem, env(safe-area-inset-top, 20px))',
          paddingLeft: 'max(var(--player-header-gutter), env(safe-area-inset-left, 0px))',
          paddingRight: 'max(var(--player-header-gutter), env(safe-area-inset-right, 0px))',
        }}
      >
        <button
          onClick={() => {
            hapticLight();
            onClose();
          }}
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition-all border border-white/10"
          aria-label="Dismiss player"
        >
          <ChevronDown size={20} />
        </button>

        {/* Center Drag Handle (Tactile Swipe Down Indicator) */}
        <button
          onClick={onClose}
          className="flex min-h-9 flex-col items-center justify-center cursor-pointer py-1 pointer-events-auto active:opacity-60 transition-opacity"
          aria-label="Swipe down to dismiss"
        >
          <span className="w-12 h-1.5 rounded-full bg-white/30 mb-1 shadow-sm" />
          <span className="relative flex items-center">
            <span className="whitespace-nowrap text-[9px] font-bold tracking-widest text-white/40 uppercase">
              NOW PLAYING
            </span>
            {isPlaying && (
              <span className="absolute left-full ml-1.5 [@media(max-width:399px)]:hidden">
                <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" barCount={3} />
              </span>
            )}
          </span>
        </button>

        {/* Top Right Quick Actions */}
        <div className={cn(
          'grid grid-flow-col place-items-center gap-2 justify-self-end [@media(max-width:439px)]:gap-1.5',
          onOpenParty && onOpenEqualizer && onOpenStandBy &&
            '[@media(max-width:359px)]:grid-flow-row [@media(max-width:359px)]:grid-cols-[repeat(2,2.25rem)] [@media(max-width:359px)]:[&>button:last-child]:col-start-2',
        )}>
          {onOpenParty && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenParty();
              }}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 active:scale-95 transition-all"
              title={isPartyActive ? 'Veena Sync Live' : 'Veena Sync'}
              aria-label={isPartyActive ? 'Veena Sync Live' : 'Veena Sync'}
            >
              <Radio size={14} className={isPartyActive ? 'veena-sync-text-glow' : 'text-[#FA2D48]/85'} />
            </button>
          )}

          {onOpenEqualizer && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenEqualizer();
              }}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 active:scale-95 transition-all"
              title="Graphic Equalizer"
            >
              <SlidersHorizontal size={14} />
            </button>
          )}

          {onOpenStandBy && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenStandBy();
              }}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 active:scale-95 transition-all shadow-sm"
              title="StandBy Clock Mode"
              aria-label="StandBy Clock Mode"
            >
              <Clock size={15} className="text-white/80" />
            </button>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* 3. MAIN PLAYER BODY: RESPONSIVE DUAL-PANE (PORTRAIT: STACKED, LANDSCAPE/FOLD: 2-COLUMN) */}
      {/* ========================================================= */}
      <div
        ref={scrollBodyRef}
        className="relative z-10 flex-1 min-h-0 flex flex-col landscape:flex-row items-center justify-center landscape:justify-between px-4 sm:px-6 md:px-10 max-w-5xl mx-auto w-full gap-2 sm:gap-4 landscape:gap-8 overflow-y-auto overflow-x-hidden overscroll-x-none touch-pan-y landscape:overflow-hidden"
      >
        {/* LEFT PANE: 3D Flippable Artwork / Vinyl OR Synced Kinetic Lyrics */}
        <div
          data-artwork-swipe="true"
          className="flex-1 short-land:flex-none short-land:w-[42%] short-land:h-full landscape:w-1/2 landscape:h-full flex flex-col items-center justify-center min-h-0 w-full max-w-md landscape:max-w-none"
        >
          {!showLyrics ? (
            <div className="flex-1 flex flex-col items-center justify-center py-2 short-land:py-0">
              {/* 3D Card Container with Flip Animation */}
              <div
                onClick={() => {
                  hapticSelection();
                  setIsFlipped((prev) => !prev);
                }}
                className="relative w-[min(65vw,240px)] h-[min(65vw,240px)] sm:w-64 sm:h-64 md:w-[min(46vh,300px)] md:h-[min(46vh,300px)] lg:w-80 lg:h-80 short-land:w-[min(56vh,210px)] short-land:h-[min(56vh,210px)] cursor-pointer select-none"
                style={{ perspective: 1200 }}
              >
                <div
                  className={cn(
                    'w-full h-full relative transition-transform duration-700 ease-out',
                    isFlipped && '[transform:rotateY(180deg)]'
                  )}
                  style={{ transformStyle: 'preserve-3d' }}
                >
                  {/* FRONT: Artwork fitted to its source */}
                  <div
                    className={cn(
                      'absolute inset-0 rounded-3xl overflow-hidden',
                      'shadow-[0_24px_60px_rgba(0,0,0,0.85)] ring-1 ring-white/15',
                      'backface-hidden',
                      isPlaying ? 'scale-100' : 'scale-98 opacity-90 transition-transform'
                    )}
                    style={{ backfaceVisibility: 'hidden' }}
                  >
                    <CachedImage
                      key={coverSource}
                      src={currentTrack.artworkUrl}
                      alt={currentTrack.title}
                      preferVideoThumbnail
                      onLoad={({ currentTarget: image }) => {
                        const ratio = image.naturalWidth / image.naturalHeight;
                        // The standard 4:3 YouTube thumbnails frame a widescreen image with black bars.
                        const paddedThumbnail = Math.abs(ratio - 4 / 3) < 0.02 &&
                          /^https:\/\/i\d*\.ytimg\.com\/vi(?:_webp)?\/[^/]+\/(?:sd|hq)default\./i.test(image.currentSrc);
                        setPaddedThumbnailSource(paddedThumbnail ? coverSource : undefined);
                      }}
                      className={cn('absolute w-full object-fill',
                        cropThumbnailPadding
                          ? 'inset-x-0 top-1/2 h-[133.333%] -translate-y-1/2'
                          : 'inset-0 h-full',
                      )}
                    />
                    {/* Subtle top-light gradient sheen */}
                    <div className="absolute inset-0 bg-gradient-to-tr from-transparent via-white/[0.05] to-white/[0.15] pointer-events-none" />
                  </div>

                  {/* BACK: 3D Rotating Analog Vinyl Record */}
                  <div
                    className={cn(
                      'absolute inset-0 rounded-full overflow-hidden p-2',
                      'bg-gradient-to-b from-[#222226] via-[#111113] to-[#08080a]',
                      'shadow-[0_24px_70px_rgba(0,0,0,0.95)] ring-2 ring-white/10',
                      '[transform:rotateY(180deg)]'
                    )}
                    {...vinyl.handlers}
                    data-no-global-haptic="true"
                    style={{ backfaceVisibility: 'hidden', touchAction: 'none', pointerEvents: isFlipped ? 'auto' : 'none' }}
                  >
                    {/* Outer Vinyl Grooves */}
                    <div
                      ref={vinyl.disc}
                      style={{ willChange: isFlipped ? 'transform' : 'auto', pointerEvents: 'none' }}
                      className={cn(
                        'w-full h-full rounded-full relative flex items-center justify-center',
                        'bg-[radial-gradient(circle,rgba(255,255,255,0.08)_1px,transparent_1px)] bg-[length:4px_4px]',
                        'border-4 border-[#1c1c1f]',

                      )}
                    >
                      {/* Concentric Groove Rings */}
                      <div className="absolute inset-4 rounded-full border border-white/[0.08]" />
                      <div className="absolute inset-8 rounded-full border border-white/[0.06]" />
                      <div className="absolute inset-12 rounded-full border border-white/[0.05]" />
                      <div className="absolute inset-16 rounded-full border border-white/[0.07]" />

                      {/* Specular Glint Reflection */}
                      <div className="absolute inset-0 rounded-full bg-gradient-to-tr from-white/[0.12] via-transparent to-white/[0.12] pointer-events-none" />

                      {/* Center Vinyl Label with Mini Artwork */}
                      <div className="w-20 h-20 sm:w-28 sm:h-28 rounded-full overflow-hidden relative shadow-inner ring-2 ring-[#D4AF37]/60 flex items-center justify-center bg-black">
                        <CachedImage
                          src={currentTrack.artworkUrl}
                          alt=""
                          className="w-full h-full object-cover opacity-80"
                        />
                        {/* Brass Center Spindle Bushing */}
                        <div className="absolute w-4 h-4 sm:w-5 sm:h-5 rounded-full bg-gradient-to-tr from-[#997A15] via-[#FFE082] to-[#B38F22] shadow-md border border-black/40 flex items-center justify-center">
                          <div className="w-1.5 h-1.5 rounded-full bg-black" />
                        </div>
                      </div>
                    </div>

                    <div ref={vinyl.label} hidden className="absolute bottom-[15%] left-1/2 -translate-x-1/2 z-30 rounded-full bg-black/85 px-3 py-1.5 text-xs font-medium tabular-nums text-white/95 whitespace-pre ring-1 ring-white/15 pointer-events-none" />
                    {/* Stylized Tonearm Over Disc */}
                    <div className="absolute top-2 right-2 w-14 h-24 sm:w-16 sm:h-28 pointer-events-none z-20">
                      <div className="w-3 h-3 sm:w-3.5 sm:h-3.5 rounded-full bg-gradient-to-br from-[#997A15] to-[#FFE082] shadow-md border border-white/40 absolute top-0 right-0" />
                      <div className="w-0.5 h-16 sm:h-20 bg-gradient-to-b from-[#FFE082] to-[#888888] shadow-sm transform rotate-[32deg] origin-top-right absolute top-2 right-1.5" />
                      <div className="w-2.5 h-2 sm:w-3 sm:h-2 rounded-sm bg-[#FA2D48] shadow-sm absolute bottom-4 left-4 transform rotate-[32deg]" />
                    </div>
                  </div>
                </div>
              </div>
            </div>
          ) : (
            /* Synced Kinetic Lyrics View with Offset + Manual Search + Word Highlights */
            <div className="relative flex flex-col flex-1 w-full max-h-[50vh] landscape:max-h-full min-h-0">
              <div className="flex items-center justify-between pb-2 border-b border-white/[0.06] shrink-0">
                {plainLyrics ? <span className="text-xs text-white/60">Unsynced lyrics</span> : (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    aria-label="Delay lyrics by 0.5s"
                    onClick={() => {
                      hapticLight();
                      onChangeLyricOffset?.(Math.round((lyricOffsetSec - 0.5) * 10) / 10);
                    }}
                    className="w-7 h-7 flex items-center justify-center text-xs font-medium text-white/55 hover:text-white active:scale-90 transition-colors"
                  >
                    −
                  </button>
                  <button
                    type="button"
                    aria-label="Reset lyrics sync"
                    onClick={() => {
                      hapticSelection();
                      onChangeLyricOffset?.(0);
                    }}
                    className="px-1.5 py-1 text-[11px] font-mono tabular-nums text-white/45 hover:text-white/80 transition-colors"
                    title="Reset lyrics timing offset"
                  >
                    {lyricOffsetSec === 0
                      ? '0.0s'
                      : lyricOffsetSec > 0
                        ? `+${lyricOffsetSec.toFixed(1)}s`
                        : `${lyricOffsetSec.toFixed(1)}s`}
                  </button>
                  <button
                    type="button"
                    aria-label="Advance lyrics by 0.5s"
                    onClick={() => {
                      hapticLight();
                      onChangeLyricOffset?.(Math.round((lyricOffsetSec + 0.5) * 10) / 10);
                    }}
                    className="w-7 h-7 flex items-center justify-center text-xs font-medium text-white/55 hover:text-white active:scale-90 transition-colors"
                  >
                    +
                  </button>
                </div>
                )}

                {onApplyLyrics && (
                  <button
                    type="button"
                    aria-label="Search lyrics"
                    onClick={() => {
                      hapticSelection();
                      const nextOpen = !showLyricSearch;
                      setShowLyricSearch(nextOpen);
                      if (nextOpen && currentTrack) {
                        if (!customLyricQuery) setCustomLyricQuery(lyricsSearchTitle(currentTrack.title));
                      }
                    }}
                    className={cn(
                      'inline-flex items-center gap-1.5 px-2 py-1 text-[11px] font-medium transition-colors active:scale-95',
                      showLyricSearch
                        ? 'text-[#FA2D48]'
                        : 'text-white/50 hover:text-white/85'
                    )}
                  >
                    <Search size={12} />
                    <span>Search lyrics</span>
                  </button>
                )}
              </div>

              {showLyricSearch && onApplyLyrics && (
                <div className="py-2.5 border-b border-white/[0.06] space-y-2 shrink-0 max-h-[72%] overflow-y-auto scrollbar-none">
                  <div className="flex items-center justify-between gap-2 text-[11px] text-white/60">
                    <LyricsPicker value={lyricDisplay} songOnly={manualLyrics} onChange={onDisplayChange} />
                    {manualLyrics && <button type="button" className="text-[#E6C76A] py-1.5"
                      onClick={() => { onResetLyrics(); setShowLyricSearch(false); }}>Reset to automatic</button>}
                  </div>
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      submitLyrics.current();
                    }}
                    className="flex items-center space-x-2"
                  >
                    <input
                      type="text"
                      aria-label="Search lyrics by title or artist"
                      value={customLyricQuery}
                      onChange={(e) => setCustomLyricQuery(e.target.value)}
                      placeholder="Search song title or artist..."
                      className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-black/50 border border-white/15 text-xs text-white placeholder-white/35 focus-visible:outline focus-visible:outline-1 focus-visible:outline-white/45"
                    />
                    <button
                      type="submit"
                      disabled={customLyricQuery.trim().length < 2}
                      className="px-3 py-1.5 rounded-xl bg-[#F5F2EB] text-[#0A0A0C] text-xs font-semibold disabled:opacity-45 active:scale-95 shrink-0"
                    >
                      Search
                    </button>
                  </form>

                  {searchingLyricsList && lyricCandidates.length === 0 ? (
                    <div className="flex items-center py-2 text-[11px] text-white/45">
                      <Loader2 size={12} className="animate-spin mr-2" />
                      <span>Finding available lyrics…</span>
                    </div>
                  ) : hasSearchedLyricsList && lyricCandidates.length === 0 ? (
                    <p className="text-[11px] text-white/45 py-1.5">
                      No matching lyrics found for &ldquo;{customLyricQuery.trim()}&rdquo;
                    </p>
                  ) : lyricCandidates.length > 0 ? (
                    <div className="max-h-40 overflow-y-auto space-y-1.5 pr-0.5">
                      {lyricCandidates.map((cand, index) => (
                        <button
                          key={cand.id + scriptOf(cand.lines)}
                          type="button"
                          onClick={() => {
                            hapticSuccess();
                            if (currentTrack && onApplyLyrics(cand.lines, currentTrack.id) === false) {
                              setKaraokeMessage('Lyrics applied · Device storage full');
                            }
                            setShowLyricSearch(false);
                          }}
                          className="w-full text-left px-3 py-2 rounded-xl bg-white/[0.04] hover:bg-white/[0.09] border border-white/[0.07] transition-colors flex items-center justify-between active:scale-[0.99]"
                        >
                          <div className="min-w-0 flex-1 pr-2">
                            <div className="flex items-center gap-2">
                              <p className="text-xs font-medium text-white truncate">{cand.trackName}</p>
                              {index === 0 && cand.bestMatch && <span className="shrink-0 text-[10px] text-white/50">Best match</span>}
                            </div>
                            <p className="text-[10.5px] text-white/45 truncate">
                              {cand.artistName}
                              {cand.albumName ? ` · ${cand.albumName}` : ''}
                              {cand.duration > 0 ? ` · ${formatTime(cand.duration)}` : ''}
                            </p>
                            <p className="truncate text-[11px] text-white/70 mt-1">
                              {cand.lines.find(line => /\p{L}/u.test(line.text))?.text}
                            </p>
                          </div>
                          <span className="inline-flex items-center gap-1.5 shrink-0 text-[11px] font-medium text-white/65">
                            {cand.isSynced && (
                              <svg role="img" aria-label="Timed lyrics" viewBox="0 0 16 16" width="14" height="14"
                                fill="none" stroke="currentColor" strokeWidth="1.55" strokeLinecap="round" className="text-[#E6C76A]">
                                <path d="M2 7v2m3-5v8m3-10v12m3-9v6m3-4v2" />
                              </svg>
                            )}
                            {readingLabel(scriptOf(cand.lines))}
                          </span>
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              )}

              <div
                ref={lyricsRef}
                data-lyrics-scroll="true"
                onScroll={() => { lyricsUserScrollUntilRef.current = Date.now() + 3500; }}
                onTouchStart={(e) => {
                  lyricsUserScrollUntilRef.current = Date.now() + 3500;
                  e.stopPropagation();
                }}
                onTouchEnd={(e) => e.stopPropagation()}
                className="relative flex-1 overflow-y-auto py-4 sm:py-6 space-y-4 sm:space-y-6 scroll-smooth scrollbar-none text-left w-full"
              >
                {isLoadingLyrics ? (
                  <div className="flex flex-col items-center justify-center h-full text-center space-y-2.5 py-8">
                    <Loader2 size={26} className="animate-spin text-[#FA2D48]" />
                    <p className="text-white/70 font-semibold text-xs sm:text-sm">Finding lyrics…</p>
                  </div>
                ) : lyrics.length > 0 ? (
                  lyrics.map((line, idx) => {
                    const isActive = idx === activeLyricIdx;
                    return (
                      <p
                        key={idx}
                        onClick={() => {
                          if (plainLyrics || !duration || duration <= 0) return;
                          hapticSelection();
                          const targetSec = Math.max(0, line.time - lyricOffsetSec);
                          onSeek(Math.min(1, targetSec / duration));
                        }}
                        className={cn(
                          'text-xl sm:text-2xl md:text-3xl font-extrabold leading-snug',
                          !plainLyrics && 'cursor-pointer transition-all duration-300',
                          plainLyrics ? 'text-white/85' : isActive
                            ? 'text-white scale-100 drop-shadow-[0_0_28px_rgba(255,255,255,0.75)]'
                            : 'text-white/25 hover:text-white/60 blur-[0.6px]'
                        )}
                      >
                        {isActive && line.words && line.words.length > 0 ? (
                          <span className="inline-flex flex-wrap gap-x-1.5">
                            {line.words.map((w, wi) => (
                              <span
                                key={wi}
                                className={cn(
                                  'transition-colors duration-150',
                                  w.time <= lyricSyncTime ? 'text-white' : 'text-white/40'
                                )}
                              >
                                {w.text}
                              </span>
                            ))}
                          </span>
                        ) : (
                          line.text
                        )}
                      </p>
                    );
                  })
                ) : (
                  <div className="flex flex-col items-center justify-center h-full text-center space-y-2 py-8">
                    <Quote size={28} className="text-white/20" />
                    <p className="text-white/60 font-semibold text-xs sm:text-sm">No matching lyrics found.</p>
                    <button type="button" className="min-h-11 px-3 text-sm text-white/80" onClick={() => {
                      setCustomLyricQuery(lyricsSearchTitle(currentTrack.title));
                      setShowLyricSearch(true);
                    }}>Search by song title</button>
                  </div>
                )}
              </div>
            </div>
          )}
        </div>

        {/* RIGHT PANE: Track details, scrubber timeline, controls, and volume */}
        <div className="landscape:w-1/2 short-land:w-[56%] landscape:h-full short-land:overflow-y-auto overflow-x-hidden flex flex-col justify-center short-land:justify-start px-1 sm:px-4 md:px-6 pb-safe pb-4 landscape:pb-safe short-land:py-2 space-y-1.5 sm:space-y-4 short-land:space-y-1.5 max-w-xl landscape:max-w-none w-full flex-shrink-0 landscape:flex-shrink">
        <div className="space-y-1 empty:hidden">
          <div className="flex items-center gap-2.5 min-w-0 w-full empty:hidden">
            {currentTrack && !isLiveRadioTrack(currentTrack) && (
              <button
                type="button"
                onClick={() => void toggleKaraoke()}
                disabled={karaokePending}
                aria-busy={karaokePending}
                aria-pressed={karaokeEnabled}
                aria-label={karaokeEnabled ? 'Exit karaoke' : 'Switch to karaoke'}
                title={karaokeEnabled ? 'Exit karaoke' : 'Switch to karaoke'}
                className={cn(
                  'shrink-0 whitespace-nowrap inline-flex min-h-11 items-center gap-2 rounded-md text-xs font-semibold leading-none transition-colors active:scale-95 focus-visible:outline focus-visible:outline-2',
                  karaokeEnabled ? 'text-[#ff637b]' : 'text-white/70 hover:text-white',
                )}
              >
                {karaokePending ? <Loader2 size={15} className="shrink-0 motion-safe:animate-spin" /> : <Mic2 size={15} className="shrink-0" />}
                <span className="inline-flex items-baseline gap-1.5 leading-none">
                  <span>{karaokePending ? 'Preparing…' : 'Karaoke'}</span>
                  {!karaokeEnabled && !karaokePending && (
                    <span className="text-[11px] font-normal leading-none text-white/40">· Sing this song</span>
                  )}
                </span>
              </button>
            )}
            {karaokeEnabled && !karaokePending && <KaraokeWave playing={isPlaying && !isBuffering} />}
            {aiPackStatus.supported && !isLiveStream && karaokeEnabled && !karaokePending && (() => {
              const safeProgress = Number.isFinite(aiPackStatus.progress) ? aiPackStatus.progress : 0;
              const pvSyncing = aiPackStatus.downloading || karaokeMode === 'preparing-ai';
              const pvActive = aiPackStatus.downloaded && karaokeMode === 'ai';
              const pvState = pvSyncing ? 'syncing' : pvActive ? 'active' : 'idle';
              const pvLabel = aiPackStatus.downloading
                ? `${safeProgress}%`
                : karaokeMode === 'preparing-ai'
                  ? 'Syncing'
                  : pvActive
                    ? 'PureVoice · ON'
                    : 'PureVoice';
              return (
                <button
                  type="button"
                  onClick={() => void handleToggleAiEnhance()}
                  aria-pressed={aiPackStatus.downloaded && (karaokeMode === 'ai' || karaokeMode === 'preparing-ai')}
                  aria-label="Toggle PureVoice isolation"
                  title={
                    !aiPackStatus.downloaded
                      ? 'Veena Voice Separation — Flare Acoustic Engine (~34 MB offline)'
                      : pvActive
                        ? 'PureVoice Active — tap for Studio DSP'
                        : karaokeMode === 'preparing-ai'
                          ? 'Syncing PureVoice…'
                          : 'Studio DSP Active — tap for PureVoice'
                  }
                  className={cn(
                    'ml-auto shrink-0 whitespace-nowrap inline-flex items-center gap-1.5 rounded-full px-3 py-1 text-[11px] font-medium tracking-tight border transition-all active:scale-95',
                    pvSyncing && 'pv-shimmer-track bg-white/[0.08] border-white/20 text-white/95',
                    !pvSyncing && pvActive && 'bg-[#FA2D48]/14 border-[#FA2D48]/40 text-[#fff0ea]',
                    !pvSyncing && !pvActive && 'bg-white/[0.05] border-white/12 text-white/70 hover:text-white hover:border-white/25'
                  )}
                >
                  <PureVoiceEmblem size={13} state={pvState} />
                  <span className="whitespace-nowrap">{pvLabel}</span>
                </button>
              );
            })()}
          </div>
          {karaokeMessage && <p role="status" className="text-[11px] text-white/70 truncate">{karaokeMessage}</p>}
        </div>
        {/* Track Title, Artist & Like */}
        <div className="flex items-center justify-between gap-2">
          <div className="min-w-0 flex-1 pr-2 space-y-1 short-land:space-y-0.5">
            <MarqueeText
              as="h2"
              text={currentTrack.title}
              active
              className="text-xl sm:text-2xl short-land:text-base font-extrabold text-white tracking-tight"
            />
            <div className="flex items-center gap-2 min-w-0">
              <div className="relative min-w-0 w-fit max-w-full flex-initial text-white/60 hover:text-white">
                <MarqueeText as="span" text={currentTrack.artist} active className="text-sm font-semibold" />
                <button
                  type="button"
                  onClick={() => {
                    hapticSelection();
                    onOpenArtist(currentTrack);
                  }}
                  className="absolute inset-0 w-full h-full rounded-sm focus-visible:outline focus-visible:outline-1"
                  aria-label={`Open artist profile: ${currentTrack.artist}`}
                />
              </div>
              <button
                onClick={() => {
                  hapticSelection();
                  onOpenQuality();
                }}
                className="inline-flex items-center text-[#FA2D48] hover:text-[#ff4f66] text-[10px] font-bold tracking-[0.14em] uppercase transition-colors active:opacity-70 flex-shrink-0"
              >
                <span className="mr-1.5">{getQualityPillLabel(quality, currentTrack.formatBadge)}</span>
                {isPlaying && (
                  <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" barCount={3} />
                )}
              </button>
            </div>
          </div>

          <button
            onClick={() => {
              hapticSuccess();
              onToggleLike();
            }}
            className="p-2.5 rounded-full bg-white/10 hover:bg-white/20 active:scale-90 transition-all text-white flex-shrink-0"
            aria-label="Favorite track"
          >
            <Heart
              size={20}
              fill={isLiked ? '#FA2D48' : 'none'}
              className={isLiked ? 'text-[#FA2D48]' : 'text-white/70'}
            />
          </button>
        </div>

        {/* ========================================================= */}
        {/* SWITCHABLE TIMELINE PROGRESS BAR OR MINIMAL LIVE RAIL     */}
        {/* ========================================================= */}
        {isLiveStream ? (
          <div className="space-y-1.5 py-1">
            <div className="relative w-full h-[2px] rounded-full bg-white/15 overflow-hidden">
              <div className="w-full h-full rounded-full bg-[#FA2D48]/85" />
            </div>
            <div className="flex items-center justify-between text-[11px] font-mono">
              <span className="inline-flex items-center gap-1.5 text-white/75 tracking-wider uppercase font-semibold">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FA2D48]" />
                LIVE
              </span>
              {canRestoreQueue && onRestoreQueue ? (
                <button
                  type="button"
                  onClick={() => {
                    hapticSelection();
                    onRestoreQueue();
                  }}
                  className="text-white/60 hover:text-white active:scale-95 transition-all font-sans font-semibold"
                >
                  Resume Queue
                </button>
              ) : (
                <span className="text-white/40">Radio</span>
              )}
            </div>
          </div>
        ) : (
        <div className="space-y-1.5">
          {/* Style 1: Classic Pill */}
          {timelineStyle === 'pill' && (
            <div
              ref={scrubberRef}
              data-no-global-haptic="true"
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2.5 flex items-center cursor-pointer group touch-none"
              title="Tap or slide to seek"
            >
              <div className="relative w-full h-2 group-hover:h-2.5 bg-white/15 rounded-full overflow-hidden">
                <div
                  className={cn(
                    'absolute inset-0 bg-white rounded-full origin-left will-change-transform',
                    isTapSeeking && !isScrubbing ? 'transition-transform duration-150 ease-out' : 'transition-none'
                  )}
                  style={{ transform: `scaleX(${currentDisplayProgress})` }}
                />
              </div>
            </div>
          )}

          {/* Style 2: Kinetic Waveform Bars */}
          {timelineStyle === 'waveform' && (
            <div
              ref={scrubberRef}
              data-no-global-haptic="true"
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative h-7 flex items-center justify-between gap-1 cursor-pointer group py-1 touch-none overflow-hidden"
              title="Tap or slide to seek"
            >
              {Array.from({ length: 36 }).map((_, i) => {
                const ratio = i / 36;
                const isPassed = ratio <= currentDisplayProgress;
                const heightPercent = 25 + Math.sin(i * 0.45) * 45 + ((i % 4) * 8);
                return (
                  <div
                    key={i}
                    className={cn(
                      'flex-1 rounded-full transition-colors duration-100',
                      isPassed
                        ? 'bg-[#FA2D48] shadow-[0_0_8px_rgba(250,45,72,0.5)]'
                        : 'bg-white/15 group-hover:bg-white/25'
                    )}
                    style={{
                      height: `${Math.max(15, Math.min(100, heightPercent))}%`,
                    }}
                  />
                );
              })}
            </div>
          )}

          {/* Style 3 (Default): Glowing Laser Neon Dot Slider */}
          {timelineStyle === 'neon' && (
            <div
              ref={scrubberRef}
              data-no-global-haptic="true"
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2.5 flex items-center cursor-pointer group touch-none"
              title="Tap or slide to seek"
            >
              <div className="relative w-full h-2 rounded-full bg-white/15 flex items-center">
                <div className="absolute inset-0 rounded-full overflow-hidden pointer-events-none">
                  <div
                    className={cn(
                      'w-full h-full bg-gradient-to-r from-[#D4AF37] to-[#FA2D48] rounded-full origin-left will-change-transform',
                      isTapSeeking && !isScrubbing ? 'transition-transform duration-150 ease-out' : 'transition-none'
                    )}
                    style={{ transform: `scaleX(${currentDisplayProgress})` }}
                  />
                </div>
                <div
                  className={cn(
                    'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 rounded-full bg-white shadow-[0_0_12px_#FA2D48] ring-2 ring-[#FA2D48]',
                    isTapSeeking && !isScrubbing ? 'transition-[left,transform] duration-150 ease-out' : 'transition-transform duration-100',
                    isScrubbing ? 'w-4 h-4 scale-110' : 'w-3.5 h-3.5'
                  )}
                  style={{ left: `${currentDisplayProgress * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Style 4: Audiophile Minimal Dot */}
          {timelineStyle === 'minimal' && (
            <div
              ref={scrubberRef}
              data-no-global-haptic="true"
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2.5 flex items-center cursor-pointer group touch-none"
              title="Tap or slide to seek"
            >
              <div className="relative w-full h-1.5 flex items-center">
                <div className="w-full h-[1.5px] bg-white/20" />
                <div
                  className={cn(
                    'absolute left-0 right-0 h-[2px] bg-[#D4AF37] origin-left will-change-transform',
                    isTapSeeking && !isScrubbing ? 'transition-transform duration-150 ease-out' : 'transition-none'
                  )}
                  style={{ transform: `scaleX(${currentDisplayProgress})` }}
                />
                <div
                  className={cn(
                    'pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-[#D4AF37] shadow-[0_0_8px_#D4AF37]',
                    isTapSeeking && !isScrubbing ? 'transition-[left] duration-150 ease-out' : ''
                  )}
                  style={{ left: `${currentDisplayProgress * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Scrubber Times + Style Cycler Button (Minimal Icon Only, No Text) */}
          <div className="flex items-center justify-between text-[11px] font-mono text-white/45">
            <span>{formatTime(currentTime)}</span>
            <button
              onClick={cycleTimelineStyle}
              className="p-1.5 rounded-full text-white/40 active:text-[#FA2D48] active:scale-90 transition-transform"
              title="Change timeline style"
              aria-label="Change timeline style"
            >
              <Layers size={13} className="text-[#FA2D48]" />
            </button>
            <button
              onClick={() => {
                hapticSelection();
                setShowTotalDuration((prev) => !prev);
              }}
              className="hover:text-white/80 active:scale-95 transition-all cursor-pointer select-none text-right font-mono"
              title={showTotalDuration ? "Showing Total Duration (tap for remaining)" : "Showing Remaining Time (tap for total)"}
            >
              {showTotalDuration ? formatTime(duration) : `-${formatTime(remainingTime)}`}
            </button>
          </div>
        </div>
        )}

        {/* Primary Controls (Touch Optimized for Android, No Sticky Hover) */}
        <div className="flex items-center justify-between px-2 pt-1 [@media(max-width:379px)]:px-0 [&>button]:[@media(max-width:379px)]:shrink-0">
          <button
            onClick={() => {
              hapticLight();
              onToggleShuffle();
            }}
            className={cn(
              'p-2.5 rounded-full transition-colors active:scale-90',
              shuffle ? 'text-[#FA2D48]' : 'text-white/40 active:text-white/80'
            )}
            aria-label="Shuffle"
          >
            <Shuffle size={20} />
          </button>

          <button
            onClick={() => {
              hapticLight();
              onPrev();
            }}
            className="p-3 text-white/80 active:opacity-60 active:scale-90 transition-transform"
            aria-label="Previous track"
          >
            <SkipBack size={28} fill="currentColor" />
          </button>

          <button
            onClick={() => {
              hapticMedium();
              isPlaying ? onPause() : onPlay();
            }}
            className="w-16 h-16 sm:w-16 sm:h-16 short-land:w-11 short-land:h-11 rounded-full bg-white text-black flex items-center justify-center shadow-[0_4px_24px_rgba(255,255,255,0.3)] active:scale-95 transition-all"
            aria-label={isBuffering ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
          >
            {isBuffering ? (
              <Loader2 size={28} className="animate-spin text-[#FA2D48]" />
            ) : isPlaying ? (
              <Pause size={28} fill="black" />
            ) : (
              <Play size={28} fill="black" className="ml-1" />
            )}
          </button>

          <button
            onClick={() => {
              hapticLight();
              onNext();
            }}
            className="p-3 text-white/80 active:opacity-60 active:scale-90 transition-transform"
            aria-label="Next track"
          >
            <SkipForward size={28} fill="currentColor" />
          </button>

          <button
            onClick={() => {
              hapticLight();
              onCycleRepeat();
            }}
            className={cn(
              'p-2.5 rounded-full transition-colors active:scale-90',
              repeat !== 'none' ? 'text-[#FA2D48]' : 'text-white/40 active:text-white/80'
            )}
            aria-label="Repeat mode"
          >
            {repeat === 'one' ? <Repeat1 size={20} /> : <Repeat size={20} />}
          </button>
        </div>

        {/* ========================================================= */}
        {/* FLOATING BORDERLESS VOLUME & UTILITY ROW */}
        {/* ========================================================= */}
        <div className="flex items-center gap-2 sm:gap-3 px-1.5 py-1 w-full [@media(max-width:379px)]:gap-1">
          <button
            onClick={onToggleMute}
            className="text-white/60 hover:text-white transition-colors flex-shrink-0"
            aria-label={isMuted ? 'Unmute' : 'Mute'}
          >
            {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          <div className="relative min-w-0 flex-1 flex items-center touch-none">
            <input
              type="range"
              min="0"
              max="1"
              step="0.01"
              value={isMuted ? 0 : volume}
              data-no-global-haptic="true"
              onChange={(e) => {
                const nextVol = Number(e.target.value);
                const pct = Math.round(nextVol * 100);
                if (pct % 5 === 0) {
                  hapticVolumeTick(nextVol);
                }
                onVolumeChange(nextVol);
              }}
              className={cn(
                'w-full min-w-0 h-1 rounded-full appearance-none cursor-pointer touch-none',
                'bg-white/20 accent-[#FA2D48] focus:outline-none'
              )}
              aria-label="Volume slider"
            />
          </div>

          <span className="text-[10px] font-mono text-white/40 w-7 text-right font-semibold">
            {Math.round((isMuted ? 0 : volume) * 100)}%
          </span>

          <div className="w-[1px] h-4 bg-white/10 mx-0.5" />

          {/* Sleep Timer (Subtle, Refined, No AI Slop) */}
          {onOpenSleepTimer && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenSleepTimer();
              }}
              className={cn(
                'p-1.5 rounded-full transition-all flex items-center gap-1 active:scale-90',
                sleepOption
                  ? 'text-amber-300'
                  : 'text-white/50 active:text-white'
              )}
              aria-label="Sleep Timer"
              title={sleepOption ? `Sleep Timer Active: ${sleepBadgeText}` : 'Sleep Timer'}
            >
              <Moon size={15} className={sleepOption ? 'fill-amber-400 text-amber-400' : ''} />
              {sleepBadgeText && (
                <span className="text-[10px] font-mono font-medium tracking-tight text-amber-300">
                  {sleepBadgeText}
                </span>
              )}
            </button>
          )}

          {/* Download (With Real Streaming Circular Progress Ring) */}
          {onDownloadTrack && (
            <button
              disabled={downloadProgress?.isDownloading}
              onClick={() => {
                if (downloadProgress?.isDownloading) return;
                onDownloadTrack();
              }}
              className={cn(
                'p-1.5 rounded-full transition-all active:scale-90 relative flex items-center justify-center',
                downloadProgress?.isDownloading
                  ? 'text-[#FA2D48]'
                  : isDownloaded ? 'text-emerald-400' : 'text-white/50 active:text-white'
              )}
              title={
                downloadProgress?.isDownloading
                  ? `Downloading: ${downloadProgress.percent}%`
                  : isDownloaded
                    ? 'Saved Offline'
                    : 'Download Song'
              }
            >
              <DownloadIndicator
                busy={downloadProgress?.isDownloading ?? false}
                downloaded={isDownloaded}
                percent={downloadProgress?.percent}
              />
            </button>
          )}

          {/* Add to Playlist */}
          {onOpenAddToPlaylist && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenAddToPlaylist();
              }}
              className="p-1.5 rounded-full text-white/60 hover:text-white hover:bg-white/10 transition-colors"
              title="Add to Playlist"
            >
              <FolderPlus size={15} />
            </button>
          )}
        </div>

        {/* Bottom Bar: Lyrics Toggle & Up Next Queue */}
        <div className="flex items-center justify-between pt-1 short-land:pt-0 px-1 text-white/60">
          <button
            onClick={() => {
              hapticSelection();
              followLyrics.current = false;
              setShowLyrics((prev) => !prev);
            }}
            className="player-glass"
            aria-pressed={showLyrics}
            aria-label="Toggle Lyrics"
          >
            <Quote size={14} />
            <span>Lyrics</span>
          </button>

          <button
            onClick={() => {
              hapticSelection();
              onOpenQueue();
            }}
            className="player-glass"
            aria-label="View Queue"
          >
            <ListMusic size={14} />
            <span>Up Next</span>
          </button>
        </div>

        {/* Subtle swipe-up affordance indicator bar */}
        <div
          onClick={() => {
            hapticSelection();
            onOpenQueue();
          }}
          className="flex short-land:hidden flex-col items-center justify-center pt-2 pb-1 cursor-pointer group select-none active:scale-95 transition-all"
          title="Open Queue & Lyrics"
        >
          <div className="w-10 h-1 rounded-full bg-white/20 group-hover:bg-white/40 transition-colors" />
        </div>
      </div>
    </div>

      {aiPackStatus.supported && !isLiveStream && showAiPrompt && karaokeEnabled && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center p-4 bg-black/65 backdrop-blur-md"
          onClick={() => {
            if (!aiPackStatus.downloading) setShowAiPrompt(false);
          }}
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="w-full max-w-sm rounded-3xl bg-[#0D0D11]/95 backdrop-blur-2xl border border-white/12 p-5 shadow-2xl space-y-4"
          >
            <div className="flex items-start justify-between gap-3">
              <div className="flex items-center gap-3 min-w-0">
                <PureVoiceEmblem
                  size={24}
                  state={aiPackStatus.downloading ? 'syncing' : 'active'}
                />
                <div className="space-y-0.5 min-w-0">
                  <p className="text-[10px] font-semibold uppercase tracking-[0.18em] text-[#ffb899]/80">
                    Flare Acoustic Engine
                  </p>
                  <h3 className="text-base font-bold text-white tracking-tight">
                    Veena Voice Separation
                  </h3>
                </div>
              </div>
              {!aiPackStatus.downloading && (
                <button
                  type="button"
                  onClick={() => setShowAiPrompt(false)}
                  aria-label="Close"
                  className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] flex items-center justify-center text-white/60 hover:text-white transition-colors shrink-0"
                >
                  <X size={15} />
                </button>
              )}
            </div>

            <p className="text-xs leading-relaxed text-white/70">
              Download Open-Unmix UMX-HQ (~34 MB) once. PureVoice reduces vocals on your device as the song plays.
            </p>

            {aiPackStatus.downloading && (() => {
              const pct = Number.isFinite(aiPackStatus.progress) ? Math.max(0, Math.min(100, aiPackStatus.progress)) : 0;
              return (
              <div className="space-y-1.5">
                <div className="w-full h-1.5 rounded-full bg-white/10 overflow-hidden">
                  <div
                    className="h-full pv-shimmer-fill transition-all duration-200"
                    style={{ width: `${Math.max(6, pct)}%` }}
                  />
                </div>
                <div className="flex items-center justify-between text-[11px] text-white/60">
                  <span>Setting up offline voice pack…</span>
                  <span className="font-mono text-white/85">{pct}%</span>
                </div>
              </div>
              );
            })()}

            {aiPackStatus.error && (
              <p className="text-xs text-[#ff637b] bg-[#FA2D48]/10 border border-[#FA2D48]/25 rounded-xl px-3 py-2">
                {aiPackStatus.error}
              </p>
            )}

            <div className="flex items-center gap-2.5 pt-1">
              <button
                type="button"
                disabled={aiPackStatus.downloading}
                onClick={() => void handleConfirmAiDownload()}
                className="flex-1 py-2.5 px-4 rounded-2xl bg-white text-black font-semibold text-xs hover:bg-white/90 active:scale-[0.98] disabled:opacity-50 transition-all"
              >
                {aiPackStatus.downloading
                  ? `Installing (${Number.isFinite(aiPackStatus.progress) ? aiPackStatus.progress : 0}%)`
                  : aiPackStatus.error
                    ? 'Retry Download (~34 MB)'
                    : 'Download (~34 MB)'}
              </button>
              {!aiPackStatus.downloading && (
                <button
                  type="button"
                  onClick={() => {
                    hapticLight();
                    setShowAiPrompt(false);
                  }}
                  className="py-2.5 px-3.5 rounded-2xl bg-white/[0.06] hover:bg-white/[0.11] border border-white/10 text-xs font-medium text-white/75 active:scale-[0.98] transition-all"
                >
                  Use DSP
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
