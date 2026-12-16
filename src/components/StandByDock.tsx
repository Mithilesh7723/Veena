import React, { useState, useEffect, useRef } from 'react';
import {
  Play, Pause, SkipBack, SkipForward, Heart, Clock, Disc, X, Loader2,
  Shuffle, Repeat, Repeat1, Moon, Sun, Volume2, VolumeX,
} from 'lucide-react';
import { cn } from '@/lib/utils';
import { getQualityPillLabel, type PlayerState } from '@/types/music';
import CachedImage from '@/components/ui/CachedImage';
import MusicalWaves from '@/components/ui/MusicalWaves';
import MarqueeText from '@/components/ui/MarqueeText';
import { hapticSelection, hapticMedium, hapticLight } from '@/services/haptics';
import OrbitSpikeClock from '@/components/OrbitSpikeClock';
import DotMatrixClock from '@/components/DotMatrixClock';
import { mediaNotificationService } from '@/services/mediaNotification';
import { engine } from '@/services/audioEngine';
import { sleepTimerService, type SleepTimerOption } from '@/services/sleepTimer';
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
  onVolumeChange: (volume: number) => void;
  onToggleShuffle?: () => void;
  onCycleRepeat?: () => void;
  onOpenSleepTimer?: () => void;
  onToggleLike?: () => void;
  isLiked?: boolean;
  onClose?: () => void;
}

const OLED_SHIFT_OFFSETS = [
  { x: 0, y: 0 },
  { x: 3, y: 2 },
  { x: -3, y: 3 },
  { x: -4, y: -2 },
  { x: 4, y: -3 },
];

export default function StandByDock({
  playerState,
  isPartyActive,
  isPartyHost,
  partyCode,
  onPlay,
  onPause,
  onNext,
  onPrev,
  onSeek,
  onVolumeChange,
  onToggleShuffle,
  onCycleRepeat,
  onOpenSleepTimer,
  onToggleLike,
  isLiked = false,
  onClose,
}: StandByDockProps) {
  const [gestureVolume, setGestureVolume] = useState<number | null>(null);
  const volumeGesture = useRef<{ id: number; x: number; startY: number; lastY: number; active: boolean } | null>(null);
  const volumeTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const volumeFrame = useRef<number | null>(null);
  const dockVolume = useRef(playerState.volume);
  if (!volumeGesture.current?.active && gestureVolume === null) dockVolume.current = playerState.volume;
  useEffect(() => () => {
    clearTimeout(volumeTimer.current);
    if (volumeFrame.current !== null) cancelAnimationFrame(volumeFrame.current);
  }, []);

  const deferVolumeHide = () => {
    clearTimeout(volumeTimer.current);
    volumeTimer.current = setTimeout(() => setGestureVolume(null), 950);
  };

  const updateDockVolume = (delta: number) => {
    const level = Math.max(0, Math.min(1, dockVolume.current + delta));
    if (level === dockVolume.current) return;
    dockVolume.current = level;
    if (volumeFrame.current !== null) return;
    volumeFrame.current = requestAnimationFrame(() => {
      volumeFrame.current = null;
      setGestureVolume(dockVolume.current);
      onVolumeChange(dockVolume.current);
    });
  };

  const onDockPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    const rect = event.currentTarget.getBoundingClientRect();
    if (!event.isPrimary || event.button !== 0 || event.clientX - rect.left > rect.width * 0.42 ||
        (event.target as Element).closest('button, input, [role=slider], [role=button]')) return;
    volumeGesture.current = { id: event.pointerId, x: event.clientX, startY: event.clientY, lastY: event.clientY, active: false };
  };

  const onDockPointerMove = (event: React.PointerEvent<HTMLDivElement>) => {
    const gesture = volumeGesture.current;
    if (!gesture || gesture.id !== event.pointerId) return;
    if (!gesture.active) {
      const vertical = Math.abs(gesture.startY - event.clientY);
      if (vertical < 8 || vertical < Math.abs(gesture.x - event.clientX) * 1.25) return;
      gesture.active = true;
      // Count movement beyond the threshold even when the first event covers a fast swipe.
      gesture.lastY = gesture.startY - Math.sign(gesture.startY - event.clientY) * 8;
      event.currentTarget.setPointerCapture(event.pointerId);
      clearTimeout(volumeTimer.current);
      setGestureVolume(dockVolume.current);
    }
    const delta = gesture.lastY - event.clientY;
    gesture.lastY = event.clientY;
    updateDockVolume(delta / Math.max(150, event.currentTarget.clientHeight * 0.6));
  };

  const onDockPointerEnd = (event: React.PointerEvent<HTMLDivElement>) => {
    if (volumeGesture.current?.id !== event.pointerId) return;
    const active = volumeGesture.current.active;
    volumeGesture.current = null;
    if (active) deferVolumeHide();
  };

  const [time, setTime] = useState(new Date());
  const [alwaysOn, setAlwaysOn] = useState(() => {
    try { return localStorage.getItem('veena_standby_always_on') === 'true'; } catch { return false; }
  });
  const [brightness, setBrightness] = useState<number | null>(() => {
    try {
      const raw = localStorage.getItem('veena_standby_brightness');
      if (!raw || raw === 'auto') return null;
      const saved = Number(raw);
      return Number.isFinite(saved) ? Math.max(20, Math.min(100, Math.round(saved))) : null;
    } catch { return null; }
  });
  const [showBrightnessBar, setShowBrightnessBar] = useState(false);
  const [isScrubbingBrightness, setIsScrubbingBrightness] = useState(false);
  const isDraggingBrightnessRef = useRef(false);
  const lastManualBrightnessRef = useRef<number>(75);
  const lastHapticStepRef = useRef<number>(-1);
  const lastNativeBrightAtRef = useRef<number>(0);
  const nativeBrightTimerRef = useRef<number | null>(null);
  const [use24Hour, setUse24Hour] = useState(() => {
    try { return localStorage.getItem('veena_standby_24h') !== 'false'; } catch { return true; }
  });
  const [oledShiftIdx, setOledShiftIdx] = useState(0);
  const [sleepOption, setSleepOption] = useState<SleepTimerOption>(null);
  const [sleepRemaining, setSleepRemaining] = useState<number | null>(null);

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

  // Always-On Display & Brightness remain pure user choices while StandBy Dock is active
  useEffect(() => {
    return () => {
      mediaNotificationService.setKeepScreenOn(false);
      mediaNotificationService.setScreenBrightness(-1);
      mediaNotificationService.setScreenOrientation('unspecified');
    };
  }, []);

  useEffect(() => {
    mediaNotificationService.setKeepScreenOn(alwaysOn);
  }, [alwaysOn]);

  useEffect(() => {
    if (brightness !== null) {
      lastManualBrightnessRef.current = brightness;
    }
    const level = brightness === null ? -1 : brightness / 100;
    const now = performance.now();
    if (nativeBrightTimerRef.current !== null) {
      window.clearTimeout(nativeBrightTimerRef.current);
      nativeBrightTimerRef.current = null;
    }
    if (!isDraggingBrightnessRef.current || now - lastNativeBrightAtRef.current >= 28) {
      lastNativeBrightAtRef.current = now;
      mediaNotificationService.setScreenBrightness(level);
    } else {
      nativeBrightTimerRef.current = window.setTimeout(() => {
        nativeBrightTimerRef.current = null;
        lastNativeBrightAtRef.current = performance.now();
        mediaNotificationService.setScreenBrightness(level);
      }, 28);
    }
  }, [brightness]);

  useEffect(() => {
    return () => {
      if (nativeBrightTimerRef.current !== null) {
        window.clearTimeout(nativeBrightTimerRef.current);
      }
    };
  }, []);

  const toggleAlwaysOn = () => {
    hapticSelection();
    setAlwaysOn((prev) => {
      const next = !prev;
      try { localStorage.setItem('veena_standby_always_on', String(next)); } catch {}
      return next;
    });
  };

  const updateBrightness = (val: number | null, withTickHaptic = false) => {
    if (val === null) {
      lastHapticStepRef.current = -1;
      setBrightness(null);
      try { localStorage.setItem('veena_standby_brightness', 'auto'); } catch {}
      return;
    }
    const clamped = Math.max(20, Math.min(100, Math.round(val)));
    if (withTickHaptic) {
      const step = Math.floor(clamped / 5);
      if (step !== lastHapticStepRef.current) {
        lastHapticStepRef.current = step;
        hapticLight();
      }
    }
    setBrightness(clamped);
    try { localStorage.setItem('veena_standby_brightness', String(clamped)); } catch {}
  };

  const handleBrightnessPointer = (e: React.PointerEvent<HTMLDivElement>, withTickHaptic = true) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 1;
    updateBrightness(20 + ratio * 80, withTickHaptic);
  };

  // Subtle OLED burn-in pixel shift every 60s when screen is kept awake in StandBy
  useEffect(() => {
    if (!alwaysOn) {
      setOledShiftIdx(0);
      return;
    }
    const id = window.setInterval(() => {
      setOledShiftIdx((prev) => (prev + 1) % OLED_SHIFT_OFFSETS.length);
    }, 60_000);
    return () => clearInterval(id);
  }, [alwaysOn]);

  useEffect(() => {
    return sleepTimerService.subscribe((rem, opt) => {
      setSleepRemaining(rem);
      setSleepOption(opt);
    });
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

  const toggleClockFormat = () => {
    hapticSelection();
    setUse24Hour((prev) => {
      const next = !prev;
      try { localStorage.setItem('veena_standby_24h', String(next)); } catch {}
      return next;
    });
  };

  const currentTrack = playerState.currentTrack;
  const isPlaying = playerState.isPlaying;
  const isBuffering = playerState.isBuffering;
  const { shuffle, repeat } = playerState;

  // Format time helpers
  const rawHours = time.getHours();
  const displayHours = use24Hour ? rawHours : (rawHours % 12 || 12);
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const minutes = time.getMinutes();
  const seconds = time.getSeconds();
  const dayName = time.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  const monthName = time.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const dateNum = time.getDate();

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
  const isLiveStream = !!currentTrack && (/live/i.test(currentTrack.formatBadge || '') || currentDuration <= 0);
  const currentTimeSec = progressRatio * currentDuration;

  const sleepBadgeText = sleepOption === 'end_of_track'
    ? 'End'
    : (sleepRemaining !== null && sleepRemaining > 0)
      ? `${Math.ceil(sleepRemaining / 60)}m`
      : null;

  const shift = OLED_SHIFT_OFFSETS[oledShiftIdx] || OLED_SHIFT_OFFSETS[0];

  const handleSeekPointerDown = (e: React.PointerEvent<HTMLDivElement>) => {
    if (isLiveStream) return;
    e.currentTarget.setPointerCapture(e.pointerId);
    setIsScrubbing(true);
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    setPreviewRatio(ratio);
    hapticLight();
  };

  const handleSeekPointerMove = (e: React.PointerEvent<HTMLDivElement>) => {
    if (!isScrubbing || isLiveStream) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const ratio = rect.width > 0 ? Math.max(0, Math.min(1, (e.clientX - rect.left) / rect.width)) : 0;
    setPreviewRatio(ratio);
  };

  const handleSeekPointerUp = (e: React.PointerEvent<HTMLDivElement>) => {
    try {
      e.currentTarget.releasePointerCapture(e.pointerId);
    } catch (_) {}
    if (isScrubbing) {
      if (e.type !== 'pointercancel' && !isLiveStream) {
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
      className="fixed inset-0 z-[150] bg-black text-white flex flex-col landscape:flex-row items-center justify-center landscape:justify-center px-4 sm:px-8 md:px-12 py-8 landscape:py-4 select-none touch-none overflow-hidden veena-fade-in"
      style={{
        paddingTop: 'max(0.75rem, env(safe-area-inset-top, 0px))',
        paddingBottom: 'max(0.75rem, env(safe-area-inset-bottom, 0px))',
        paddingLeft: 'max(2rem, env(safe-area-inset-left, 0px))',
        paddingRight: 'max(2rem, env(safe-area-inset-right, 0px))',
      }}
      onPointerDown={onDockPointerDown}
      onPointerMove={onDockPointerMove}
      onPointerUp={onDockPointerEnd}
      onPointerCancel={onDockPointerEnd}
      onLostPointerCapture={(event) => {
        // Transferring implicit touch capture from a child to the dock also emits this event.
        if (event.target === event.currentTarget) onDockPointerEnd(event);
      }}
      onWheel={(event) => {
        const rect = event.currentTarget.getBoundingClientRect();
        if (event.clientX - rect.left > rect.width * 0.42 || Math.abs(event.deltaX) > Math.abs(event.deltaY)) return;
        setGestureVolume(dockVolume.current);
        updateDockVolume(event.deltaY < 0 ? 0.035 : -0.035);
        deferVolumeHide();
      }}
      onClick={() => {
        if (showBrightnessBar) setShowBrightnessBar(false);
      }}
    >
      {gestureVolume !== null && (
        <div
          className="pointer-events-none absolute left-0 top-1/2 z-30 flex -translate-y-1/2 flex-col items-center gap-2 rounded-2xl border border-white/15 bg-black/80 px-2.5 py-3 shadow-xl"
          style={{ marginLeft: 'max(0.75rem, env(safe-area-inset-left, 0px))' }}
          role="meter" aria-label="Dock volume" aria-valuemin={0} aria-valuemax={100}
          aria-valuenow={Math.round(gestureVolume * 100)}
        >
          <span className="text-[10px] tabular-nums text-white/80">{Math.round(gestureVolume * 100)}%</span>
          <div className="relative h-24 w-2 overflow-hidden rounded-full bg-white/15">
            <div className="absolute inset-x-0 bottom-0 rounded-full bg-white" style={{ height: `${gestureVolume * 100}%` }} />
          </div>
          {gestureVolume > 0 ? <Volume2 size={15} /> : <VolumeX size={15} />}
        </div>
      )}
      {/* Absolute top controls with notch/cutout safe-area padding */}
      <div
        className="absolute top-0 left-0 right-0 flex items-center justify-between pointer-events-auto z-20"
        style={{
          paddingTop: 'max(1rem, env(safe-area-inset-top, 0px))',
          paddingLeft: 'max(1.5rem, env(safe-area-inset-left, 0px))',
          paddingRight: 'max(1.5rem, env(safe-area-inset-right, 0px))',
        }}
        onClick={(e) => e.stopPropagation()}
      >
        <button
          type="button"
          role="switch"
          aria-checked={alwaysOn}
          aria-label="Always On Display"
          onClick={toggleAlwaysOn}
          className="veena-toggle group flex items-center py-1.5 pr-3 text-left transition-transform active:scale-95"
        >
          <span className="relative inline-flex w-6 h-3 items-center mr-2.5 flex-shrink-0">
            <span
              className={cn(
                'block h-[1px] w-full transition-colors duration-300',
                alwaysOn ? 'bg-[#D4AF37]/65' : 'bg-white/20'
              )}
            />
            <span
              className={cn(
                'veena-toggle-travel absolute top-1/2 -translate-y-1/2 h-[5px] w-2.5 transition-all duration-300',
                alwaysOn
                  ? 'translate-x-3.5 [--veena-thumb-color:#E6C76A]'
                  : 'translate-x-0 [--veena-thumb-color:rgba(255,255,255,0.35)]'
              )}
            ><span className="veena-toggle-thumb" /></span>
          </span>
          <span
            className={cn(
              'text-[11px] font-medium tracking-[0.06em] transition-colors duration-300',
              alwaysOn ? 'text-white/90' : 'text-white/35 group-hover:text-white/60'
            )}
          >
            Always On
          </span>
        </button>

        {/* Minimal Centered Party Session Indication */}
        {isPartyActive ? (
          <div className="text-[11px] font-mono tracking-[0.25em] text-white/40 uppercase select-none pointer-events-none text-center">
            {isPartyHost ? `VEENA SYNC • HOST #${partyCode}` : `VEENA SYNC • GUEST #${partyCode}`}
          </div>
        ) : (
          <div />
        )}

        <div className="relative flex items-center space-x-3">
          {/* Custom Brightness Trigger */}
          <button
            type="button"
            onClick={() => {
              hapticSelection();
              setShowBrightnessBar((v) => !v);
            }}
            className={cn(
              'flex items-center px-1.5 py-1.5 text-[11px] font-mono tracking-wide transition-colors active:scale-95',
              showBrightnessBar || brightness !== null ? 'text-[#E6C76A]' : 'text-white/55 hover:text-white'
            )}
            aria-label="Adjust Brightness"
            title="Screen Brightness"
          >
            <Sun size={13} className="mr-1.5" />
            <span className="tabular-nums">{brightness === null ? 'Auto' : `${brightness}%`}</span>
          </button>

          {/* 12h / 24h Toggle */}
          <button
            type="button"
            onClick={toggleClockFormat}
            className="px-1.5 py-1.5 text-[11px] font-mono font-medium tracking-wider text-white/60 hover:text-white active:scale-95 transition-colors"
            title="Toggle 12h/24h Clock"
          >
            {use24Hour ? '24H' : '12H'}
          </button>

          {/* Clock Theme Switcher */}
          <button
            type="button"
            onClick={handleCycleTheme}
            className="flex items-center px-1.5 py-1.5 text-[11px] font-medium tracking-wide text-white/65 hover:text-white active:scale-95 transition-colors"
            title="Switch Clock Style"
          >
            <Clock size={12} className="mr-1.5 text-white/50" />
            <span>{theme === 'orbit' ? 'Orbit' : theme === 'digital' ? 'Digital' : 'Matrix'}</span>
          </button>

          {/* Close Button */}
          {onClose && (
            <button
              type="button"
              onClick={() => {
                hapticSelection();
                onClose();
              }}
              className="p-1.5 text-white/45 hover:text-white active:scale-90 transition-colors"
              aria-label="Exit StandBy"
            >
              <X size={16} />
            </button>
          )}

          {/* Apple-Style Translucent Liquid Glass Brightness Control */}
          {showBrightnessBar && (
            <div
              className="absolute right-0 top-10 z-30 w-60 rounded-[22px] border border-white/[0.16] px-4 py-3.5 shadow-[0_24px_64px_rgba(0,0,0,0.75),inset_0_1px_0_rgba(255,255,255,0.2)] veena-fade-in"
              style={{
                background: 'rgba(18, 18, 24, 0.44)',
                backdropFilter: 'blur(28px) saturate(180%)',
                WebkitBackdropFilter: 'blur(28px) saturate(180%)',
              }}
              onClick={(e) => e.stopPropagation()}
            >
              <div className="flex items-center justify-between mb-3">
                <div className="flex items-center">
                  <Sun size={12} className="mr-1.5 text-[#E6C76A]" />
                  <span className="text-[10px] font-semibold uppercase tracking-[0.18em] text-white/60">
                    Brightness
                  </span>
                </div>
                <span className="text-[11px] font-mono tabular-nums font-medium text-white/90">
                  {brightness === null ? 'Auto' : `${brightness}%`}
                </span>
              </div>

              <div
                onPointerDown={(e) => {
                  e.stopPropagation();
                  isDraggingBrightnessRef.current = true;
                  setIsScrubbingBrightness(true);
                  try { e.currentTarget.setPointerCapture(e.pointerId); } catch {}
                  hapticSelection();
                  handleBrightnessPointer(e, false);
                }}
                onPointerMove={(e) => {
                  if (!isDraggingBrightnessRef.current) return;
                  handleBrightnessPointer(e, true);
                }}
                onPointerUp={(e) => {
                  isDraggingBrightnessRef.current = false;
                  setIsScrubbingBrightness(false);
                  try { e.currentTarget.releasePointerCapture(e.pointerId); } catch {}
                }}
                onPointerCancel={() => {
                  isDraggingBrightnessRef.current = false;
                  setIsScrubbingBrightness(false);
                }}
                role="slider"
                aria-label="StandBy Brightness"
                aria-valuemin={20}
                aria-valuemax={100}
                aria-valuenow={brightness ?? 100}
                className="relative h-7 flex items-center cursor-pointer touch-none select-none"
              >
                <div className="relative w-full h-[6px] rounded-full bg-white/[0.14] overflow-hidden">
                  <div
                    className={cn(
                      'h-full rounded-full',
                      isScrubbingBrightness ? 'transition-none' : 'transition-all duration-150',
                      brightness === null
                        ? 'bg-white/35'
                        : 'bg-gradient-to-r from-[#E6C76A]/85 to-white'
                    )}
                    style={{ width: `${Math.max(0, Math.min(100, (((brightness ?? lastManualBrightnessRef.current) - 20) / 80) * 100))}%` }}
                  />
                </div>
                <div
                  className={cn(
                    'absolute top-1/2 -translate-y-1/2 -translate-x-1/2 w-4 h-4 rounded-full pointer-events-none',
                    isScrubbingBrightness ? 'transition-none scale-110' : 'transition-all duration-150',
                    brightness === null
                      ? 'bg-white/80 shadow-[0_2px_8px_rgba(0,0,0,0.45)]'
                      : 'bg-white shadow-[0_2px_10px_rgba(0,0,0,0.5),0_0_12px_rgba(255,255,255,0.55)]'
                  )}
                  style={{ left: `${Math.max(0, Math.min(100, (((brightness ?? lastManualBrightnessRef.current) - 20) / 80) * 100))}%` }}
                />
              </div>

              <div className="mt-2.5 pt-2.5 border-t border-white/[0.08] flex items-center justify-between">
                <span className="text-[11px] font-medium text-white/75 tracking-tight">
                  Auto Brightness
                </span>
                <button
                  type="button"
                  role="switch"
                  aria-label="Auto Brightness"
                  aria-checked={brightness === null}
                  onClick={(e) => {
                    e.stopPropagation();
                    hapticSelection();
                    if (brightness === null) {
                      updateBrightness(lastManualBrightnessRef.current, false);
                    } else {
                      updateBrightness(null, false);
                    }
                  }}
                  className={cn(
                    'veena-toggle relative inline-flex items-center w-9 h-5 rounded-full transition-colors duration-200',
                    brightness === null ? 'bg-[#E6C76A]' : 'bg-white/[0.16]'
                  )}
                >
                  <span
                    className={cn(
                      'veena-toggle-travel inline-block w-3.5 h-3.5 rounded-full transition-transform duration-200',
                      brightness === null ? 'translate-x-[19px]' : 'translate-x-[3px]'
                    )}
                  ><span className="veena-toggle-thumb" /></span>
                </button>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Wrapper with subtle OLED pixel shift + smooth dimmer luminance */}
      <div
        className={cn(
          'w-full h-full flex flex-col landscape:flex-row items-center justify-center',
          isScrubbingBrightness ? 'transition-none' : 'transition-opacity duration-300 ease-out'
        )}
        style={{
          transform: `translate3d(${shift.x}px, ${shift.y}px, 0)`,
          opacity: brightness === null ? 1 : 0.45 + (brightness / 100) * 0.55,
        }}
      >
        {/* ========================================================= */}
        {/* CLOCK MODULE (Top in portrait, Left in landscape)          */}
        {/* ========================================================= */}
        <div className="flex flex-col items-center justify-center w-full landscape:flex-1 landscape:w-1/2 landscape:h-full">
          {theme === 'orbit' && (
            <div className="relative flex flex-col items-center justify-center">
              <OrbitSpikeClock use24Hour={use24Hour} />
              <p className="mt-2 text-xs font-mono tracking-widest text-white/50 uppercase">
                {dayName} • {monthName} {dateNum}{!use24Hour ? ` • ${ampm}` : ''}
              </p>
            </div>
          )}

          {theme === 'digital' && (
            <div className="flex flex-col items-center justify-center text-center select-none w-full max-w-xs">
              <div className="flex flex-col items-center justify-center tracking-tighter leading-none">
                <span className="text-7xl sm:text-8xl md:text-9xl font-black font-mono text-white tabular-nums drop-shadow-[0_8px_32px_rgba(255,255,255,0.12)]">
                  {String(displayHours).padStart(2, '0')}
                </span>
                <span className="text-7xl sm:text-8xl md:text-9xl font-black font-mono text-white/90 tabular-nums drop-shadow-[0_8px_32px_rgba(255,255,255,0.12)] mt-1 sm:mt-2">
                  {String(minutes).padStart(2, '0')}
                </span>
              </div>

              <div className="flex items-center justify-center gap-2 mt-3 text-xs font-mono tracking-widest uppercase text-white/50">
                <span className="text-white/80 font-medium">{dayName}</span>
                <span className="text-white/20">•</span>
                <span>{monthName} {dateNum}</span>
                {!use24Hour && (
                  <>
                    <span className="text-white/20">•</span>
                    <span className="text-white/80 font-bold">{ampm}</span>
                  </>
                )}
                <span className="text-white/20">•</span>
                <span className="text-[#FA2D48] font-semibold">{String(seconds).padStart(2, '0')}s</span>
              </div>
            </div>
          )}

          {theme === 'matrix' && (
            <DotMatrixClock time={time} use24Hour={use24Hour} />
          )}
        </div>

        {/* Divider */}
        <div className="hidden landscape:block h-52 w-px bg-gradient-to-b from-transparent via-white/15 to-transparent flex-shrink-0 mx-2 sm:mx-6" />
        <div className="block landscape:hidden w-48 h-px bg-gradient-to-r from-transparent via-white/15 to-transparent my-1" />

        {/* ========================================================= */}
        {/* MUSIC CONTROLS DOCK                                       */}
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
                  <div className="flex items-center">
                    <span className="inline-flex items-center mr-2.5 text-[10px] font-bold uppercase tracking-[0.14em] text-[#FA2D48]">
                      <span className="mr-1.5">{getQualityPillLabel(playerState.quality, currentTrack.formatBadge)}</span>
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

                {onToggleLike && (
                  <button
                    onClick={() => {
                      hapticSelection();
                      onToggleLike();
                    }}
                    className="p-2 rounded-full hover:bg-white/10 active:scale-90 transition-all text-white/60 hover:text-white"
                    aria-label="Toggle favorite"
                  >
                    <Heart size={18} className={isLiked ? 'fill-[#FA2D48] text-[#FA2D48]' : ''} />
                  </button>
                )}
              </div>

              {/* Scrubber (GPU scaleX) or Minimal Live Rail */}
              {isLiveStream ? (
                <div className="space-y-1.5 py-1">
                  <div className="relative w-full h-1.5 rounded-full bg-white/15 overflow-hidden">
                    <div className="w-full h-full bg-[#FA2D48]/85 rounded-full" />
                  </div>
                  <div className="flex items-center justify-between text-[11px] font-mono text-white/55">
                    <span className="inline-flex items-center gap-1.5 uppercase tracking-wider text-white/75 font-semibold">
                      <span className="w-1.5 h-1.5 rounded-full bg-[#FA2D48]" />
                      LIVE
                    </span>
                    <span>Radio</span>
                  </div>
                </div>
              ) : (
                <div className="space-y-1.5">
                  <div
                    onPointerDown={handleSeekPointerDown}
                    onPointerMove={handleSeekPointerMove}
                    onPointerUp={handleSeekPointerUp}
                    onPointerCancel={handleSeekPointerUp}
                    className="relative h-3 w-full flex items-center cursor-pointer touch-none group"
                    title="Hold and slide to seek"
                  >
                    <div className="relative w-full h-1.5 rounded-full bg-white/15 overflow-hidden group-hover:h-2 transition-all">
                      <div
                        className="absolute inset-0 bg-[#FA2D48] rounded-full origin-left will-change-transform"
                        style={{ transform: `scaleX(${Math.max(0, Math.min(1, progressRatio))})` }}
                      />
                    </div>
                  </div>

                  <div className="flex items-center justify-between text-[11px] font-mono text-white/40">
                    <span>{formatSec(currentTimeSec)}</span>
                    <span>-{formatSec(Math.max(0, currentDuration - currentTimeSec))}</span>
                  </div>
                </div>
              )}

              {/* Transport + Shuffle/Repeat/Sleep Status Pills */}
              <div className="flex items-center justify-center gap-3 sm:gap-5 pt-1">
                {onToggleShuffle && (
                  <button
                    onClick={() => {
                      hapticLight();
                      onToggleShuffle();
                    }}
                    className={cn(
                      'p-2 rounded-full transition-colors active:scale-90',
                      shuffle ? 'text-[#FA2D48]' : 'text-white/40 hover:text-white/75'
                    )}
                    aria-label="Shuffle"
                  >
                    <Shuffle size={16} />
                  </button>
                )}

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

                {onCycleRepeat && (
                  <button
                    onClick={() => {
                      hapticLight();
                      onCycleRepeat();
                    }}
                    className={cn(
                      'p-2 rounded-full transition-colors active:scale-90',
                      repeat !== 'none' ? 'text-[#FA2D48]' : 'text-white/40 hover:text-white/75'
                    )}
                    aria-label="Repeat"
                  >
                    {repeat === 'one' ? <Repeat1 size={16} /> : <Repeat size={16} />}
                  </button>
                )}
              </div>

              {sleepBadgeText && (
                <div className="flex justify-center pt-1">
                  <button
                    onClick={() => {
                      hapticSelection();
                      onOpenSleepTimer?.();
                    }}
                    className="inline-flex items-center text-[11px] font-mono text-[#E6C76A]/80 hover:text-[#E6C76A] active:scale-95 transition-colors"
                  >
                    <Moon size={11} className="mr-1.5 text-[#E6C76A]" />
                    <span>Sleep in {sleepBadgeText}</span>
                  </button>
                </div>
              )}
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
    </div>
  );
}
