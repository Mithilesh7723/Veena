import React, { useRef, useState, useEffect } from 'react';
import {
  Play, Pause, SkipForward, SkipBack,
  Volume2, VolumeX, ListMusic, Moon, Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { hapticMedium, hapticLight, hapticSelection, hapticMilestone, hapticVolumeTick } from '@/services/haptics';
import { sleepTimerService, SleepTimerOption } from '@/services/sleepTimer';
import { getQualityPillLabel, type PlayerState } from '@/types/music';
import { usePlaybackProgress } from '@/services/playbackProgress';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';

interface PlayerDockProps {
  state: PlayerState;
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (ratio: number) => void;
  onVolumeChange: (vol: number) => void;
  onToggleMute: () => void;
  onToggleShuffle: () => void;
  onCycleRepeat: () => void;
  onExpandPlayer: () => void;
  onOpenQueue: () => void;
  onOpenQuality: () => void;
  className?: string;
}

export default function PlayerDock({
  state,
  onPlay,
  onPause,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleMute,
  onExpandPlayer,
  onOpenQueue,
  onOpenQuality,
  className,
}: PlayerDockProps) {
  const { currentTrack, isPlaying, isBuffering, progress: stateProgress, volume, isMuted } = state;
  const liveProgress = usePlaybackProgress();
  const progress = liveProgress || stateProgress;
  const scrubberRef = useRef<HTMLDivElement>(null);

  const [sleepOption, setSleepOption] = useState<SleepTimerOption>(null);
  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null);

  // Touch and drag scrubbing state (GPU-composited 120Hz + anti-snapback hold)
  const [isScrubbing, setIsScrubbing] = useState(false);
  const [isTapSeeking, setIsTapSeeking] = useState(false);
  const [previewProgress, setPreviewProgress] = useState<number | null>(null);
  const scrubStartXRef = useRef(0);
  const hasDraggedRef = useRef(false);
  const seekHoldTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
    setPreviewProgress(null);
    setIsTapSeeking(false);
    setIsScrubbing(false);
  }, [currentTrack?.id]);

  useEffect(() => {
    return () => {
      if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
    };
  }, []);

  // Swipe up gesture state for mini player
  const swipeStartY = useRef<number | null>(null);
  const swipeStartX = useRef<number | null>(null);
  const hasSwipedUp = useRef<boolean>(false);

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

  // Interactive hold-and-slide seeker scrubbing
  const calculateScrubRatio = (clientX: number): number => {
    const rect = scrubberRef.current?.getBoundingClientRect();
    if (!rect || rect.width <= 0) return 0;
    return Math.max(0, Math.min(1, (clientX - rect.left) / rect.width));
  };

  const handleScrubberPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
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
    const ratio = calculateScrubRatio(e.clientX);
    setPreviewProgress(ratio);
    hapticLight();
  };

  const handleScrubberPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    e.stopPropagation();
    if (!isScrubbing) return;
    if (!hasDraggedRef.current && Math.abs(e.clientX - scrubStartXRef.current) > 4) {
      hasDraggedRef.current = true;
      setIsTapSeeking(false);
    }
    const ratio = calculateScrubRatio(e.clientX);
    setPreviewProgress(ratio);
  };

  const handleScrubberPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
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
      const ratio = calculateScrubRatio(e.clientX);
      setIsScrubbing(false);
      setPreviewProgress(ratio);
      onSeek(ratio);
      if (seekHoldTimerRef.current) clearTimeout(seekHoldTimerRef.current);
      seekHoldTimerRef.current = setTimeout(() => {
        setPreviewProgress(null);
        setIsTapSeeking(false);
        seekHoldTimerRef.current = null;
      }, 260);
    }
  };

  // Swipe up on mini player to expand to Fullscreen Player
  const handleCapsulePointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    swipeStartY.current = e.clientY;
    swipeStartX.current = e.clientX;
    hasSwipedUp.current = false;
  };

  const handleCapsulePointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (swipeStartY.current === null || swipeStartX.current === null || hasSwipedUp.current) return;
    const deltaY = e.clientY - swipeStartY.current;
    const rawDeltaX = e.clientX - swipeStartX.current;
    const absDeltaX = Math.abs(rawDeltaX);
    const absDeltaY = Math.abs(deltaY);

    // Upward swipe detected -> expand fullscreen player
    if (deltaY < -24 && absDeltaX < 36) {
      hasSwipedUp.current = true;
      swipeStartY.current = null;
      swipeStartX.current = null;
      hapticMedium();
      onExpandPlayer();
      return;
    }

    // Horizontal swipe detected -> Right-to-Left (swipe left) = Next track, Left-to-Right = Previous track
    if (absDeltaX > 36 && absDeltaX > absDeltaY * 1.2) {
      hasSwipedUp.current = true;
      swipeStartY.current = null;
      swipeStartX.current = null;
      hapticMedium();
      if (rawDeltaX < 0) {
        onNext();
      } else {
        onPrev();
      }
    }
  };

  const handleCapsulePointerUp = () => {
    swipeStartY.current = null;
    swipeStartX.current = null;
    window.setTimeout(() => {
      hasSwipedUp.current = false;
    }, 50);
  };

  const handleCapsuleClick = (e: React.MouseEvent<HTMLDivElement>) => {
    // If the click came from a button or scrubber, ignore
    if (hasSwipedUp.current) {
      hasSwipedUp.current = false;
      return;
    }
    hapticMedium();
    onExpandPlayer();
  };

  if (!currentTrack) return null;

  const isLiveStream = /live/i.test(currentTrack.formatBadge || '') || (currentTrack.duration || 0) <= 0;
  const currentDisplayProgress = previewProgress !== null ? previewProgress : progress;

  return (
    <footer
      className={cn(
        'fixed z-40 transition-all duration-300',
        'bottom-[calc(4.05rem+env(safe-area-inset-bottom,0px))] short-land:bottom-[calc(3.35rem+env(safe-area-inset-bottom,0px))] left-2 right-2 sm:left-4 sm:right-4 max-w-lg md:max-w-2xl mx-auto short-land:left-auto short-land:right-3 short-land:w-[330px] short-land:mx-0',
        'lg:bottom-4 lg:left-[280px] lg:right-8 lg:max-w-none lg:mx-0',
        className
      )}
    >
      {/* Liquid Ambient Reflection (Single GPU-cached blur texture) */}
      <div
        className="absolute -inset-1 rounded-3xl opacity-35 pointer-events-none transition-opacity duration-700 -z-10 transform-gpu"
        style={{
          backgroundImage: `url(${currentTrack.artworkUrl})`,
          backgroundSize: 'cover',
          backgroundPosition: 'center',
          filter: 'blur(16px) saturate(165%)',
          transform: 'translate3d(0, 0, 0)',
          willChange: 'transform',
        }}
      />

      {/* Liquid Translucent Glass Container (Click anywhere or swipe up to expand) */}
      <div
        onClick={handleCapsuleClick}
        onPointerDown={handleCapsulePointerDown}
        onPointerMove={handleCapsulePointerMove}
        onPointerUp={handleCapsulePointerUp}
        onPointerCancel={handleCapsulePointerUp}
        className="relative rounded-2xl bg-black/80 backdrop-blur-md backdrop-saturate-150 border border-white/[0.16] shadow-[inset_0_1px_1.5px_rgba(255,255,255,0.28),inset_0_-1px_1px_rgba(255,255,255,0.06)] overflow-hidden cursor-pointer select-none touch-none active:scale-[0.99] transition-transform"
      >
        {/* Specular top rim light highlight */}
        <div className="absolute top-0 left-8 right-8 h-[1px] bg-gradient-to-r from-transparent via-white/40 to-transparent pointer-events-none" />

        {/* Scrubber line: hidden cleanly for 24/7 live radio broadcasts */}
        {!isLiveStream && (
        <div
          ref={scrubberRef}
          data-no-global-haptic="true"
          onPointerDown={handleScrubberPointerDown}
          onPointerMove={handleScrubberPointerMove}
          onPointerUp={handleScrubberPointerUp}
          onPointerCancel={handleScrubberPointerUp}
          onClick={(e) => e.stopPropagation()}
          className="absolute bottom-1 left-4 right-4 h-3 flex items-center cursor-pointer group z-20 touch-none"
          title="Tap or drag to seek"
        >
          <div className="relative w-full h-[2.5px] rounded-full bg-white/15 group-hover:h-[4px]">
            <div className="absolute inset-0 rounded-full overflow-hidden pointer-events-none">
              <div
                className={cn(
                  'w-full h-full rounded-full bg-gradient-to-r from-[#FA2D48] to-[#FF375F] origin-left will-change-transform',
                  isTapSeeking && !isScrubbing ? 'transition-transform duration-150 ease-out' : 'transition-none'
                )}
                style={{ transform: `scaleX(${currentDisplayProgress})` }}
              />
            </div>
            {isScrubbing && (
              <div
                className="pointer-events-none absolute top-1/2 -translate-x-1/2 -translate-y-1/2 w-2.5 h-2.5 rounded-full bg-white shadow-[0_0_8px_#FA2D48]"
                style={{ left: `${currentDisplayProgress * 100}%` }}
              />
            )}
          </div>
        </div>
        )}

        {/* Dock Controls Body (Elevated margin above bottom seeker) */}
        <div className="flex items-center justify-between px-3.5 pt-2.5 pb-4 sm:px-4 sm:pt-3 sm:pb-[18px] md:px-5">
          {/* Left: Artwork + Title + MusicalWaves + Artist + Sleep Indicator */}
          <button
            type="button"
            aria-label="Expand now playing"
            onClick={(e) => {
              e.stopPropagation();
              handleCapsuleClick(e as unknown as React.MouseEvent<HTMLDivElement>);
            }}
            className="flex items-center gap-3 min-w-0 flex-1 max-w-[210px] sm:max-w-xs md:max-w-sm text-left bg-transparent border-0 p-0 focus:outline-none"
          >
            <div className="relative w-12 h-12 rounded-xl overflow-hidden shadow-lg flex-shrink-0 bg-white/5 ring-1 ring-white/20">
              <CachedImage
                src={currentTrack.artworkUrl}
                alt={currentTrack.title}
                className="w-full h-full object-cover"
              />
            </div>
            <div className="min-w-0 flex-1 pr-1">
              <div className="flex items-center gap-1.5 min-w-0">
                <MarqueeText
                  text={currentTrack.title}
                  active
                  containerClassName="flex-1 min-w-0"
                  className="text-white text-sm font-semibold leading-tight"
                />
                {isPlaying && (
                  <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" className="ml-0.5 shrink-0" />
                )}
                {sleepOption && (
                  <span className="shrink-0 inline-flex items-center gap-1 text-[10px] font-mono font-medium text-amber-300/90 tracking-tight">
                    <Moon size={10} className="fill-amber-400/90 text-amber-400" />
                    <span>{sleepBadgeText}</span>
                  </span>
                )}
              </div>
              <MarqueeText
                text={currentTrack.artist}
                active
                containerClassName="mt-0.5"
                className="text-white/55 text-xs font-medium leading-tight"
              />
            </div>
          </button>

          {/* Right on Mobile / Tablet screens (< lg): Clean Apple iOS controls (Prev on tablet md+, Play/Pause & Next) */}
          <div
            className="flex lg:hidden items-center gap-1 sm:gap-1.5 md:gap-2"
            onPointerDown={(e) => e.stopPropagation()}
          >
            {isLiveStream && (
              <span className="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#FA2D48]/20 border border-[#FA2D48]/35 text-[9px] font-black text-[#FA2D48] mr-1">
                <span className="w-1.5 h-1.5 rounded-full bg-[#FA2D48] animate-pulse" />
                LIVE
              </span>
            )}
            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticLight();
                onPrev();
              }}
              className="hidden md:flex p-2 text-white/80 active:scale-90 transition-transform"
              aria-label="Previous"
            >
              <SkipBack size={20} fill="currentColor" />
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticMedium();
                if (isPlaying) {
                  onPause();
                } else {
                  onPlay();
                }
              }}
              className="p-2 sm:p-2.5 text-white active:scale-90 transition-transform relative flex items-center justify-center"
              aria-label={isBuffering ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 size={22} className="animate-spin text-[#FA2D48]" />
              ) : isPlaying ? (
                <Pause size={22} fill="currentColor" />
              ) : (
                <Play size={22} fill="currentColor" className="ml-0.5" />
              )}
            </button>
            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticLight();
                onNext();
              }}
              className="p-2 sm:p-2.5 text-white/85 active:scale-90 transition-transform"
              aria-label="Next"
            >
              <SkipForward size={22} fill="currentColor" />
            </button>
          </div>

          {/* Desktop Controls (Center playback + Right quality/volume/queue, visible at lg:) */}
          <div
            className="hidden lg:flex items-center gap-3"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticLight();
                onPrev();
              }}
              className="p-2 text-white/70 active:scale-90 transition-transform hover:text-white"
              aria-label="Previous"
            >
              <SkipBack size={18} fill="currentColor" />
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticMedium();
                isPlaying ? onPause() : onPlay();
              }}
              className="w-10 h-10 rounded-full bg-white text-black flex items-center justify-center active:scale-90 transition-transform shadow-[0_2px_12px_rgba(255,255,255,0.25)] hover:scale-105"
              aria-label={isBuffering ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
            >
              {isBuffering ? (
                <Loader2 size={18} className="animate-spin text-[#FA2D48]" />
              ) : isPlaying ? (
                <Pause size={18} fill="black" />
              ) : (
                <Play size={18} fill="black" className="ml-0.5" />
              )}
            </button>

            <button
              onClick={(e) => {
                e.stopPropagation();
                hapticLight();
                onNext();
              }}
              className="p-2 text-white/70 active:scale-90 transition-transform hover:text-white"
              aria-label="Next"
            >
              <SkipForward size={18} fill="currentColor" />
            </button>
          </div>

          {/* Right: Audio Quality Badge + Volume + Queue (Desktop, visible at lg:) */}
          <div
            className="hidden lg:flex items-center gap-3"
            onPointerDown={(e) => e.stopPropagation()}
          >
            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenQuality();
              }}
              className={cn(
                'inline-flex items-center px-2 py-0.5 rounded text-[10px] font-bold tracking-wider uppercase active:scale-95 transition-transform',
                state.quality === 'lossless'
                  ? 'text-[#FA2D48] bg-[#FA2D48]/15 border border-[#FA2D48]/30 hover:bg-[#FA2D48]/25'
                  : 'text-white/75 bg-white/[0.08] hover:bg-white/15 border border-white/10'
              )}
            >
              <span>{getQualityPillLabel(state.quality, currentTrack.formatBadge)}</span>
            </button>

            <div className="flex items-center gap-2" onClick={(e) => e.stopPropagation()}>
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  onToggleMute();
                }}
                className="p-1.5 text-white/40 hover:text-white active:text-white transition-colors"
              >
                {isMuted || volume === 0 ? <VolumeX size={16} /> : <Volume2 size={16} />}
              </button>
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
                className="w-20 accent-white h-1 bg-white/20 rounded-full cursor-pointer"
              />
            </div>

            <button
              onClick={(e) => {
                e.stopPropagation();
                onOpenQueue();
              }}
              className="p-2 text-white/60 hover:text-white active:text-white rounded-lg active:scale-95 transition-transform"
              aria-label="Queue"
            >
              <ListMusic size={18} />
            </button>
          </div>
        </div>
      </div>
    </footer>
  );
}
