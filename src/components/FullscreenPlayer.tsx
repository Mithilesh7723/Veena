import React, { useState, useEffect, useRef } from 'react';
import {
  ChevronDown, ChevronUp, Play, Pause, SkipBack, SkipForward,
  Shuffle, Repeat, Repeat1, Volume2, VolumeX, Heart,
  ListMusic, Quote, Radio, SlidersHorizontal, Sparkles, X,
  Disc3, Layers, Download, CheckCircle2, Moon, FolderPlus,
  Clock,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import type { PlayerState, LyricLine } from '@/types/music';
import { hapticMedium, hapticLight, hapticSuccess, hapticSelection, hapticImpact, hapticMilestone, hapticVolumeTick } from '@/services/haptics';
import { sleepTimerService, type SleepTimerOption } from '@/services/sleepTimer';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';

interface FullscreenPlayerProps {
  state: PlayerState;
  analyser: AnalyserNode | null;
  lyrics: LyricLine[];
  isLiked?: boolean;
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
  onOpenQuality: () => void;
  onOpenEqualizer?: () => void;
  onOpenParty?: () => void;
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
  isLiked = false,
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
  onOpenQuality,
  onOpenEqualizer,
  onOpenParty,
  onOpenSleepTimer,
  onOpenAddToPlaylist,
  onOpenStandBy,
  onDownloadTrack,
  isDownloaded = false,
  downloadProgress,
}: FullscreenPlayerProps) {
  const { currentTrack, isPlaying, progress, volume, isMuted, shuffle, repeat, quality, losslessHz } = state;
  const [showLyrics, setShowLyrics] = useState(false);
  const [isFlipped, setIsFlipped] = useState(false);
  const [timelineStyle, setTimelineStyle] = useState<TimelineStyle>('pill');
  const [touchStartX, setTouchStartX] = useState<number | null>(null);
  const [touchStartY, setTouchStartY] = useState<number | null>(null);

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
  const scrubberRef = useRef<HTMLDivElement>(null);

  // Interactive hold-and-slide scrubbing state
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<number | null>(null);

  const duration = currentTrack?.duration ?? 0;
  const currentDisplayProgress = previewProgress !== null ? previewProgress : progress;
  const currentTime = currentDisplayProgress * duration;
  const remainingTime = Math.max(0, duration - currentTime);

  // Active lyric index calculation
  let activeLyricIdx = -1;
  for (let i = lyrics.length - 1; i >= 0; i--) {
    if (lyrics[i].time <= currentTime) {
      activeLyricIdx = i;
      break;
    }
  }

  // Smooth auto-scroll for kinetic lyrics
  useEffect(() => {
    if (!showLyrics || activeLyricIdx < 0) return;
    const container = lyricsRef.current;
    const activeEl = container?.children[activeLyricIdx] as HTMLElement | undefined;
    activeEl?.scrollIntoView({ behavior: 'smooth', block: 'center' });
  }, [activeLyricIdx, showLyrics]);

  const calcScrubRatio = (clientX: number): number => {
    const rect = scrubberRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handlePointerDownScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const ratio = calcScrubRatio(e.clientX);
    setPreviewProgress(ratio);
    hapticLight();
    onSeek(ratio);
  };

  const handlePointerMoveScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    const ratio = calcScrubRatio(e.clientX);
    setPreviewProgress(ratio);
    hapticMilestone(ratio * 100, 0, 100, 5, 'fs_scrubber');
    onSeek(ratio);
  };

  const handlePointerUpScrub = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (isScrubbing) {
      const ratio = calcScrubRatio(e.clientX);
      onSeek(ratio);
      setIsScrubbing(false);
      setPreviewProgress(null);
    }
  };

  const handleTouchStart = (e: React.TouchEvent) => {
    setTouchStartX(e.touches[0].clientX);
    setTouchStartY(e.touches[0].clientY);
  };

  const handleTouchEnd = (e: React.TouchEvent) => {
    if (touchStartX === null || touchStartY === null) return;
    const deltaX = touchStartX - e.changedTouches[0].clientX;
    const deltaY = touchStartY - e.changedTouches[0].clientY;

    // Horizontal swipe for next/prev track
    if (Math.abs(deltaX) > 60 && Math.abs(deltaY) < 40) {
      if (deltaX > 0) {
        hapticLight();
        onNext();
      } else {
        hapticLight();
        onPrev();
      }
    }

    // Upward swipe to open Up Next / Queue
    if (deltaY > 60 && Math.abs(deltaX) < 50) {
      hapticLight();
      onOpenQueue();
    }

    // Downward swipe to collapse player
    if (deltaY < -70 && Math.abs(deltaX) < 50) {
      hapticLight();
      onClose();
    }

    setTouchStartX(null);
    setTouchStartY(null);
  };

  const cycleTimelineStyle = () => {
    hapticSelection();
    const styles: TimelineStyle[] = ['pill', 'waveform', 'neon', 'minimal'];
    const idx = styles.indexOf(timelineStyle);
    setTimelineStyle(styles[(idx + 1) % styles.length]);
  };

  if (!currentTrack) return null;

  return (
    <div
      onTouchStart={handleTouchStart}
      onTouchEnd={handleTouchEnd}
      className="fixed inset-0 z-[100] flex flex-col bg-[#050507] overflow-hidden select-none animate-in fade-in duration-300"
    >
      {/* ========================================================= */}
      {/* 1. DYNAMIC AMBIENT ARTWORK GLOW */}
      {/* ========================================================= */}
      <div className="absolute inset-0 overflow-hidden pointer-events-none">
        <CachedImage
          src={currentTrack.artworkUrl}
          alt=""
          aria-hidden="true"
          className="w-full h-full object-cover scale-150 blur-[110px] opacity-35 brightness-75 transition-all duration-1000"
        />
        <div className="absolute -top-[25%] -left-[15%] w-[85vw] h-[85vw] rounded-full bg-[#FA2D48]/25 blur-[140px]" />
        <div className="absolute -bottom-[25%] -right-[15%] w-[90vw] h-[90vw] rounded-full bg-[#D4AF37]/15 blur-[150px]" />
        <div className="absolute inset-0 bg-gradient-to-b from-black/60 via-black/20 to-black/90" />
      </div>

      {/* ========================================================= */}
      {/* 2. TOP LUXURY NAVIGATION BAR */}
      {/* ========================================================= */}
      <div
        className="relative z-20 flex items-center justify-between px-5 pb-2 short-land:pb-1 flex-shrink-0"
        style={{
          paddingTop: 'max(1.25rem, env(safe-area-inset-top, 20px))',
          paddingLeft: 'max(1.25rem, env(safe-area-inset-left, 20px))',
          paddingRight: 'max(1.25rem, env(safe-area-inset-right, 20px))',
        }}
      >
        <button
          onClick={() => {
            hapticLight();
            onClose();
          }}
          className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-95 flex items-center justify-center text-white/80 hover:text-white transition-all backdrop-blur-md border border-white/5"
          aria-label="Dismiss player"
        >
          <ChevronDown size={20} />
        </button>

        {/* Center Drag Handle (Tactile Swipe Down Indicator) */}
        <div
          onClick={onClose}
          className="absolute left-1/2 -translate-x-1/2 flex flex-col items-center cursor-pointer py-1 px-6 pointer-events-auto active:opacity-60 transition-opacity"
          aria-label="Swipe down to dismiss"
        >
          <div className="w-12 h-1.5 rounded-full bg-white/30 mb-1 shadow-sm" />
          <div className="flex items-center gap-1.5">
            <span className="text-[9px] font-bold tracking-widest text-white/40 uppercase">
              NOW PLAYING
            </span>
            {isPlaying && (
              <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" barCount={3} />
            )}
          </div>
        </div>

        {/* Top Right Quick Actions */}
        <div className="flex items-center gap-2">
          {onOpenParty && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenParty();
              }}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 backdrop-blur-md active:scale-95 transition-all"
              title="Veena Sync (Party)"
            >
              <Radio size={14} className="text-[#FA2D48]" />
            </button>
          )}

          {onOpenEqualizer && (
            <button
              onClick={() => {
                hapticSelection();
                onOpenEqualizer();
              }}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 backdrop-blur-md active:scale-95 transition-all"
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
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 flex items-center justify-center text-white/80 hover:text-white border border-white/10 backdrop-blur-md active:scale-95 transition-all shadow-sm"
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
      <div className="relative z-10 flex-1 min-h-0 flex flex-col landscape:flex-row items-center justify-center landscape:justify-between px-4 sm:px-6 md:px-10 max-w-5xl mx-auto w-full gap-2 sm:gap-4 landscape:gap-8 overflow-y-auto landscape:overflow-hidden">
        {/* LEFT PANE: 3D Flippable Artwork / Vinyl OR Synced Kinetic Lyrics */}
        <div className="flex-1 short-land:flex-none short-land:w-[42%] short-land:h-full landscape:w-1/2 landscape:h-full flex flex-col items-center justify-center min-h-0 w-full max-w-md landscape:max-w-none">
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
                  {/* FRONT: Square Album Art */}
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
                      src={currentTrack.artworkUrl}
                      alt={currentTrack.title}
                      className="w-full h-full object-cover"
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
                    style={{ backfaceVisibility: 'hidden' }}
                  >
                    {/* Outer Vinyl Grooves */}
                    <div
                      className={cn(
                        'w-full h-full rounded-full relative flex items-center justify-center',
                        'bg-[radial-gradient(circle,rgba(255,255,255,0.08)_1px,transparent_1px)] bg-[length:4px_4px]',
                        'border-4 border-[#1c1c1f]',
                        isPlaying && 'animate-[spin_4s_linear_infinite]'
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
            /* Synced Kinetic Lyrics View */
            <div
              ref={lyricsRef}
              className="flex-1 overflow-y-auto py-4 sm:py-8 space-y-4 sm:space-y-6 scroll-smooth scrollbar-none text-left w-full max-h-[50vh] landscape:max-h-full"
            >
              {lyrics.length > 0 ? (
                lyrics.map((line, idx) => {
                  const isActive = idx === activeLyricIdx;
                  return (
                    <p
                      key={idx}
                      onClick={() => {
                        hapticSelection();
                        onSeek(line.time / duration);
                      }}
                      className={cn(
                        'text-xl sm:text-2xl md:text-3xl font-extrabold cursor-pointer transition-all duration-300 leading-snug',
                        isActive
                          ? 'text-white scale-100 drop-shadow-[0_0_28px_rgba(255,255,255,0.75)]'
                          : 'text-white/25 hover:text-white/60 blur-[0.6px]'
                      )}
                    >
                      {line.text}
                    </p>
                  );
                })
              ) : (
                <div className="flex flex-col items-center justify-center h-full text-center space-y-2 py-8">
                  <Quote size={28} className="text-white/20" />
                  <p className="text-white/60 font-semibold text-xs sm:text-sm">Lyrics are not available for this track.</p>
                  <p className="text-white/30 text-[11px] sm:text-xs">Enjoying studio master playback in Lossless audio.</p>
                </div>
              )}
            </div>
          )}
        </div>

        {/* RIGHT PANE: Track details, scrubber timeline, controls, and volume */}
        <div className="landscape:w-1/2 short-land:w-[56%] landscape:h-full flex flex-col justify-center px-1 sm:px-4 md:px-6 pb-safe pb-4 landscape:pb-0 short-land:pb-1 space-y-1.5 sm:space-y-4 short-land:space-y-1.5 max-w-xl landscape:max-w-none w-full flex-shrink-0 landscape:flex-shrink">
        {/* Track Title, Artist & Like */}
        <div className="flex items-center justify-between">
          <div className="min-w-0 pr-4 space-y-1 short-land:space-y-0.5">
            <h2 className="text-xl sm:text-2xl short-land:text-base font-extrabold text-white truncate tracking-tight">
              {currentTrack.title}
            </h2>
            <div className="flex items-center gap-2">
              <p className="text-sm font-semibold text-white/60 truncate">
                {currentTrack.artist}
              </p>
              <button
                onClick={() => {
                  hapticSelection();
                  onOpenQuality();
                }}
                className="inline-flex items-center gap-1.5 px-2 py-0.5 rounded-full bg-[#FA2D48]/15 hover:bg-[#FA2D48]/25 text-[#FA2D48] text-[9px] font-extrabold border border-[#FA2D48]/30 tracking-wider uppercase backdrop-blur-md transition-all active:scale-95 flex-shrink-0"
              >
                <span>{quality === 'lossless' ? 'LOSSLESS' : 'HIGH'}</span>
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
        {/* SWITCHABLE TIMELINE PROGRESS BAR */}
        {/* ========================================================= */}
        <div className="space-y-1.5">
          {/* Style 1: Classic Pill */}
          {timelineStyle === 'pill' && (
            <div
              ref={scrubberRef}
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2 flex items-center cursor-pointer transition-all group touch-none"
              title="Hold and slide to seek"
            >
              <div className="relative w-full h-2 group-hover:h-2.5 bg-white/15 rounded-full overflow-hidden transition-all">
                <div
                  className="absolute left-0 top-0 h-full bg-white rounded-full transition-all"
                  style={{ width: `${currentDisplayProgress * 100}%` }}
                />
              </div>
            </div>
          )}

          {/* Style 2: Kinetic Waveform Bars */}
          {timelineStyle === 'waveform' && (
            <div
              ref={scrubberRef}
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative h-7 flex items-center justify-between gap-1 cursor-pointer group py-1 touch-none"
              title="Hold and slide to seek"
            >
              {Array.from({ length: 36 }).map((_, i) => {
                const ratio = i / 36;
                const isPassed = ratio <= currentDisplayProgress;
                // Generate synthetic responsive wave heights
                const heightPercent = 25 + Math.sin(i * 0.45) * 45 + ((i % 4) * 8);
                return (
                  <div
                    key={i}
                    className={cn(
                      'flex-1 rounded-full transition-all duration-150',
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

          {/* Style 3: Glowing Laser Neon */}
          {timelineStyle === 'neon' && (
            <div
              ref={scrubberRef}
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2.5 flex items-center cursor-pointer group touch-none"
              title="Hold and slide to seek"
            >
              <div className="relative w-full h-2 rounded-full bg-white/10 flex items-center">
                <div
                  className="h-full bg-gradient-to-r from-[#D4AF37] to-[#FA2D48] rounded-full shadow-[0_0_14px_#FA2D48] transition-all relative"
                  style={{ width: `${currentDisplayProgress * 100}%` }}
                >
                  <div className="absolute right-0 top-1/2 -translate-y-1/2 w-3.5 h-3.5 rounded-full bg-white shadow-[0_0_12px_#FA2D48] ring-2 ring-[#FA2D48]" />
                </div>
              </div>
            </div>
          )}

          {/* Style 4: Audiophile Minimal Dot */}
          {timelineStyle === 'minimal' && (
            <div
              ref={scrubberRef}
              onPointerDown={handlePointerDownScrub}
              onPointerMove={handlePointerMoveScrub}
              onPointerUp={handlePointerUpScrub}
              onPointerCancel={handlePointerUpScrub}
              className="relative py-2 flex items-center cursor-pointer group touch-none"
              title="Hold and slide to seek"
            >
              <div className="relative w-full h-1.5 flex items-center">
                <div className="w-full h-[1px] bg-white/20" />
                <div
                  className="absolute left-0 h-[1.5px] bg-[#D4AF37]"
                  style={{ width: `${currentDisplayProgress * 100}%` }}
                />
                <div
                  className="absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-2.5 h-2.5 rounded-full bg-[#D4AF37] shadow-[0_0_8px_#D4AF37]"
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

        {/* Primary Controls (Touch Optimized for Android, No Sticky Hover) */}
        <div className="flex items-center justify-between px-2 pt-1">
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
            aria-label={isPlaying ? 'Pause' : 'Play'}
          >
            {isPlaying ? (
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
        <div className="flex items-center gap-2 sm:gap-3 px-1.5 py-1 w-full">
          <button
            onClick={onToggleMute}
            className="text-white/60 hover:text-white transition-colors flex-shrink-0"
          >
            {isMuted || volume === 0 ? <VolumeX size={15} /> : <Volume2 size={15} />}
          </button>

          <div className="relative flex-1 flex items-center">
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
                'w-full h-1 rounded-full appearance-none cursor-pointer',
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
              onClick={() => {
                hapticSelection();
                onDownloadTrack();
              }}
              className={cn(
                'p-1.5 rounded-full transition-all active:scale-90 relative flex items-center justify-center',
                isDownloaded
                  ? 'text-emerald-400'
                  : 'text-white/50 active:text-white'
              )}
              title={
                downloadProgress?.isDownloading
                  ? `Downloading: ${downloadProgress.percent}%`
                  : isDownloaded
                    ? 'Saved Offline'
                    : 'Download Song'
              }
            >
              {downloadProgress?.isDownloading ? (
                <div className="relative w-4 h-4 flex items-center justify-center">
                  <svg className="w-4 h-4 -rotate-90">
                    <circle cx="8" cy="8" r="6" stroke="rgba(255,255,255,0.2)" strokeWidth="1.5" fill="none" />
                    <circle
                      cx="8"
                      cy="8"
                      r="6"
                      stroke="#FA2D48"
                      strokeWidth="1.5"
                      fill="none"
                      strokeDasharray="37.7"
                      strokeDashoffset={37.7 - (37.7 * ((downloadProgress.percent || 1) / 100))}
                      strokeLinecap="round"
                    />
                  </svg>
                  <span className="absolute text-[6px] font-mono font-bold text-white leading-none">
                    {downloadProgress.percent > 0 ? downloadProgress.percent : ''}
                  </span>
                </div>
              ) : isDownloaded ? (
                <CheckCircle2 size={15} />
              ) : (
                <Download size={15} />
              )}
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
              setShowLyrics((prev) => !prev);
            }}
            className={cn(
              'flex items-center gap-1.5 px-4 py-2 short-land:py-1.5 rounded-full transition-all text-xs font-semibold backdrop-blur-2xl active:scale-95',
              showLyrics
                ? 'bg-white text-black shadow-[0_2px_12px_rgba(255,255,255,0.4)] font-bold'
                : 'bg-black/40 border border-white/20 text-white shadow-[0_4px_16px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.25)] hover:border-white/30'
            )}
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
            className="flex items-center gap-1.5 px-4 py-2 landscape:py-1.5 rounded-full bg-black/40 backdrop-blur-2xl border border-white/20 text-white text-xs font-semibold shadow-[0_4px_16px_rgba(0,0,0,0.4),inset_0_1px_1px_rgba(255,255,255,0.25)] hover:border-white/30 transition-all active:scale-95"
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
    </div>
  );
}
