import React, { useState, useEffect } from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Volume2, VolumeX,
  Heart, Radio, Clock, Disc, X, Compass, Check, Loader2,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getQualityPillLabel, AUDIO_QUALITY_SPECS, type Track, type PlayerState } from '@/types/music';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';
import { hapticSelection, hapticMedium, hapticLight } from '@/services/haptics';
import OrbitSpikeClock from '@/components/OrbitSpikeClock';
import DotMatrixClock from '@/components/DotMatrixClock';
import { mediaNotificationService } from '@/services/mediaNotification';
import { engine } from '@/services/audioEngine';
import { usePlaybackProgress } from '@/services/playbackProgress';

export type ClockTheme = 'orbit' | 'digital' | 'matrix';

interface StandByDockProps {
  playerState: PlayerState;
  isPartyActive: boolean;
  isPartyHost: boolean;
  partyCode?: string;
  lagMs?: number;
  onPlay: () => void;
  onPause: () => void;
  onNext: () => void;
  onPrev: () => void;
  onSeek: (ratio: number) => void;
  onToggleLike?: () => void;
  isLiked?: boolean;
  onClose?: () => void;
}

export default function StandByDock({
  playerState,
  isPartyActive,
  isPartyHost,
  partyCode,
  lagMs = 0,
  onPlay,
  onPause,
  onNext,
  onPrev,
  onSeek,
  onToggleLike,
  isLiked = false,
  onClose,
}: StandByDockProps) {
  const [time, setTime] = useState(new Date());
  const [theme, setTheme] = useState<ClockTheme>(() => {
    try {
      const saved = localStorage.getItem('veena_clock_theme');
      if (saved === 'orbit' || saved === 'digital' || saved === 'matrix') return saved as ClockTheme;
      if (saved === 'analogue') return 'orbit';
      if (saved === 'digital_bold') return 'digital';
      if (saved === 'retro_solar') return 'matrix';
      return 'orbit';
    } catch (_) {
      return 'orbit';
    }
  });

  // Immersive fullscreen is maintained steadily by MainActivity; only release forced orientation on exit
  useEffect(() => {
    return () => {
      mediaNotificationService.setScreenOrientation('unspecified');
    };
  }, []);

  // Ticking clock loop
  useEffect(() => {
    const timer = setInterval(() => {
      setTime(new Date());
    }, 1000);
    return () => clearInterval(timer);
  }, []);

  const handleCycleTheme = () => {
    hapticSelection();
    setTheme((prev) => {
      const nextTheme: ClockTheme =
        prev === 'orbit' ? 'digital' : prev === 'digital' ? 'matrix' : 'orbit';
      try {
        localStorage.setItem('veena_clock_theme', nextTheme);
      } catch (_) {}
      return nextTheme;
    });
  };

  const currentTrack = playerState.currentTrack;
  const isPlaying = playerState.isPlaying;
  const isBuffering = playerState.isBuffering;

  // Format time helpers
  const hours = time.getHours();
  const minutes = time.getMinutes();
  const seconds = time.getSeconds();
  const dayName = time.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  const monthName = time.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const dateNum = time.getDate();

  // Analogue angles
  const secAngle = seconds * 6; // 360 / 60
  const minAngle = minutes * 6 + seconds * 0.1;
  const hrAngle = (hours % 12) * 30 + minutes * 0.5;

  const [isScrubbing, setIsScrubbing] = useState(false);
  const [previewRatio, setPreviewRatio] = useState<number | null>(null);

  const formatSec = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    return `${m}:${s.toString().padStart(2, '0')}`;
  };

  const liveProgress = usePlaybackProgress();
  const progressRatio = previewRatio !== null ? previewRatio : (liveProgress || playerState.progress || 0);
  const currentDuration = currentTrack?.duration || 0;
  const currentTimeSec = progressRatio * currentDuration;

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    setPreviewRatio(ratio);
    hapticLight();
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    setPreviewRatio(ratio);
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (isScrubbing) {
      if (e.type !== 'pointercancel') {
        const rect = e.currentTarget.getBoundingClientRect();
        const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
        onSeek(ratio);
      }
      setIsScrubbing(false);
      setPreviewRatio(null);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[150] bg-black text-white flex flex-col landscape:flex-row items-center justify-center landscape:justify-center px-4 sm:px-8 md:px-12 py-8 landscape:py-4 gap-4 landscape:gap-0 select-none overflow-hidden veena-fade-in"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'max(2rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(2rem, env(safe-area-inset-right, 0px))',
      }}
    >
      {/* Absolute top controls with notch/cutout safe-area padding */}
      <div
        className="absolute top-0 left-0 right-0 flex items-center justify-between pointer-events-auto z-20"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(1.5rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(1.5rem, env(safe-area-inset-right, 0px))',
        }}
      >
        <div className="w-24" />

        {/* Minimal Centered Party Session Indication (No pill, no dot, sleek typography) */}
        {isPartyActive ? (
          <div className="text-[11px] font-mono tracking-[0.25em] text-white/40 uppercase select-none pointer-events-none text-center">
            {isPartyHost ? `VEENA SYNC • HOST #${partyCode}` : `VEENA SYNC • GUEST #${partyCode}`}
          </div>
        ) : (
          <div />
        )}

        <div className="flex items-center gap-2">
          {/* Clock Theme Switcher Button (Minimalist, No Sparkles, No AI Slop) */}
          <button
            onClick={handleCycleTheme}
            className="flex items-center gap-1.5 min-h-[36px] px-3 py-1.5 rounded-full bg-white/[0.08] hover:bg-white/[0.14] active:scale-95 backdrop-blur-2xl border border-white/20 text-xs font-medium text-white/80 transition-all shadow-[inset_0_1px_1px_rgba(255,255,255,0.25)]"
            title="Switch Clock Style"
          >
            <Clock size={13} className="text-white/70" />
            <span className="capitalize">{theme === 'orbit' ? 'Orbit' : theme === 'digital' ? 'Digital' : 'Matrix'}</span>
          </button>

          {/* Close / Return to Portrait Button */}
          {onClose && (
            <button
              onClick={() => {
                hapticSelection();
                onClose();
              }}
              className="w-9 h-9 rounded-full bg-white/10 hover:bg-white/20 active:scale-90 flex items-center justify-center text-white/70 hover:text-white transition-all"
              aria-label="Exit StandBy"
            >
              <X size={15} />
            </button>
          )}
        </div>
      </div>

      {/* ========================================================= */}
      {/* CLOCK MODULE (Top in portrait, Left in landscape - Dead Center) */}
      {/* ========================================================= */}
      <div className="flex flex-col items-center justify-center w-full landscape:flex-1 landscape:w-1/2 landscape:h-full">
        {/* THEME 1: ORBIT SPIKE RADIAL ANALOGUE CHRONO */}
        {theme === 'orbit' && (
          <div className="relative flex flex-col items-center justify-center">
            <OrbitSpikeClock />
            {/* Minimalist Date line below dial */}
            <p className="mt-2 text-xs font-mono tracking-widest text-white/50 uppercase">
              {dayName} • {monthName} {dateNum}
            </p>
          </div>
        )}

        {/* THEME 2: ARCHITECTURAL CYBER STACKED CHRONO (Centered & Balanced) */}
        {theme === 'digital' && (
          <div className="flex flex-col items-center justify-center text-center select-none w-full max-w-xs">
            {/* Centered Massive Stacked Numerals */}
            <div className="flex flex-col items-center justify-center tracking-tighter leading-none">
              <span className="text-7xl sm:text-8xl md:text-9xl font-black font-mono text-white tabular-nums drop-shadow-[0_8px_32px_rgba(255,255,255,0.12)]">
                {String(hours).padStart(2, '0')}
              </span>
              <span className="text-7xl sm:text-8xl md:text-9xl font-black font-mono text-white/90 tabular-nums drop-shadow-[0_8px_32px_rgba(255,255,255,0.12)] mt-1 sm:mt-2">
                {String(minutes).padStart(2, '0')}
              </span>
            </div>

            {/* Centered Sub-Info - Ultra-sleek, minimal typographic date & live seconds */}
            <div className="flex items-center justify-center gap-2 mt-3 text-xs font-mono tracking-widest uppercase text-white/50">
              <span className="text-white/80 font-medium">{dayName}</span>
              <span className="text-white/20">•</span>
              <span>{monthName} {dateNum}</span>
              <span className="text-white/20">•</span>
              <span className="text-[#FA2D48] font-semibold">{String(seconds).padStart(2, '0')}s</span>
            </div>
          </div>
        )}

        {/* THEME 3: NOTHING OS / TEENAGE ENGINEERING 5x7 DOT-MATRIX LED */}
        {theme === 'matrix' && (
          <DotMatrixClock time={time} />
        )}
      </div>

      {/* Divider: Vertical in landscape, horizontal in portrait */}
      <div className="hidden landscape:block h-52 w-px bg-gradient-to-b from-transparent via-white/15 to-transparent flex-shrink-0 mx-2 sm:mx-6" />
      <div className="block landscape:hidden w-48 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent my-1" />

      {/* ========================================================= */}
      {/* MUSIC CONTROLS DOCK (Bottom in portrait, Right in landscape - Dead Center) */}
      {/* ========================================================= */}
      <div className="flex flex-col items-center justify-center w-full landscape:flex-1 landscape:w-1/2 landscape:h-full px-4 sm:px-6">
        <div className="w-full max-w-sm space-y-4">
        {currentTrack ? (
          <>
            {/* Track Info & Art */}
            <div className="flex items-center gap-4">
              <div className="relative w-20 h-20 sm:w-24 sm:h-24 rounded-2xl overflow-hidden bg-white/5 border border-white/20 shadow-[0_12px_36px_rgba(0,0,0,0.8)] flex-shrink-0">
                <CachedImage
                  src={currentTrack.artworkUrl}
                  alt={currentTrack.title}
                  className="w-full h-full object-cover"
                />
                {isPlaying && (
                  <div className="absolute inset-0 bg-black/30 backdrop-blur-[1px] flex items-center justify-center">
                    <MusicalWaves isPlaying={isPlaying} size="md" color="#FA2D48" />
                  </div>
                )}
              </div>

              <div className="flex-1 min-w-0 space-y-1">
                <div className="flex items-center gap-2">
                  <span className="inline-flex items-center gap-1.5 px-1.5 py-0.5 rounded text-[9px] font-black uppercase tracking-wider bg-[#FA2D48]/20 border border-[#FA2D48]/40 text-[#FA2D48]">
                    <span>{getQualityPillLabel(playerState.quality, currentTrack.formatBadge)}</span>
                    {isPlaying && (
                      <MusicalWaves isPlaying={isPlaying} size="xs" color="#FA2D48" barCount={3} />
                    )}
                  </span>
                  <span className="text-[10px] font-mono text-white/40 truncate">
                    {engine.getActiveAudioTelemetry().bitrateText}
                  </span>
                </div>

                <MarqueeText
                  as="h3"
                  text={currentTrack.title}
                  active
                  className="text-white font-extrabold text-base sm:text-lg tracking-tight"
                />
                <MarqueeText
                  as="p"
                  text={currentTrack.artist}
                  active
                  className="text-white/60 text-xs sm:text-sm"
                />
              </div>

              {/* Like Button */}
              {onToggleLike && (
                <button
                  onClick={() => {
                    hapticSelection();
                    onToggleLike();
                  }}
                  className="p-2 rounded-full hover:bg-white/10 active:scale-90 transition-all text-white/60 hover:text-white"
                >
                  <Heart size={18} className={isLiked ? 'fill-[#FA2D48] text-[#FA2D48]' : ''} />
                </button>
              )}
            </div>

            {/* Scrubber / Progress Bar with interactive sliding */}
            <div className="space-y-1.5">
              <div
                onPointerDown={handleSeekPointerDown}
                onPointerMove={handleSeekPointerMove}
                onPointerUp={handleSeekPointerUp}
                onPointerCancel={handleSeekPointerUp}
                className="relative h-3 w-full flex items-center cursor-pointer touch-none group"
                title="Hold and slide to seek"
              >
                <div className="w-full h-1.5 rounded-full bg-white/15 overflow-hidden group-hover:h-2 transition-all">
                  <div
                    className="h-full bg-[#FA2D48] rounded-full transition-all"
                    style={{ width: `${progressRatio * 100}%` }}
                  />
                </div>
              </div>

              <div className="flex items-center justify-between text-[11px] font-mono text-white/40">
                <span>{formatSec(currentTimeSec)}</span>
                <span>-{formatSec(Math.max(0, currentDuration - currentTimeSec))}</span>
              </div>
            </div>

            {/* Transport Controls */}
            <div className="flex items-center justify-center gap-6 pt-1">
              <button
                onClick={() => {
                  hapticLight();
                  onPrev();
                }}
                className="p-2.5 rounded-full hover:bg-white/10 active:scale-90 transition-all text-white/70 hover:text-white"
                aria-label="Previous"
              >
                <SkipBack size={20} />
              </button>

              <button
                onClick={() => {
                  hapticMedium();
                  isPlaying ? onPause() : onPlay();
                }}
                className="w-12 h-12 rounded-full bg-white text-black flex items-center justify-center hover:scale-105 active:scale-95 transition-all shadow-[0_0_24px_rgba(255,255,255,0.4)]"
                aria-label={isBuffering ? 'Loading track' : isPlaying ? 'Pause' : 'Play'}
              >
                {isBuffering ? (
                  <Loader2 size={20} className="animate-spin text-[#FA2D48]" />
                ) : isPlaying ? (
                  <Pause size={20} className="fill-black" />
                ) : (
                  <Play size={20} className="fill-black ml-0.5" />
                )}
              </button>

              <button
                onClick={() => {
                  hapticLight();
                  onNext();
                }}
                className="p-2.5 rounded-full hover:bg-white/10 active:scale-90 transition-all text-white/70 hover:text-white"
                aria-label="Next"
              >
                <SkipForward size={20} />
              </button>
            </div>
          </>
        ) : (
          <div className="flex flex-col items-center justify-center text-center space-y-2 py-8">
            <div className="w-14 h-14 rounded-2xl bg-white/[0.06] border border-white/10 flex items-center justify-center text-white/30">
              <Disc size={26} />
            </div>
            <p className="text-white/60 text-sm font-semibold">No Track Playing</p>
            <p className="text-white/30 text-xs">Select music from Listen Now or Library</p>
          </div>
        )}
        </div>
      </div>
    </div>
  );
}
