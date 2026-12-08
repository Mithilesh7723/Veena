import React, { useState, useEffect } from 'react';
import { X, Check, PowerOff, Plus, Minus } from 'lucide-react';
import { cn } from '@/lib/utils';
import { sleepTimerService, SleepTimerOption } from '@/services/sleepTimer';
import { hapticSelection, hapticSuccess, hapticLight } from '@/services/haptics';
import { DotMatrixDigits } from '@/components/DotMatrixClock';

interface SleepTimerModalProps {
  onClose: () => void;
}

export default function SleepTimerModal({ onClose }: SleepTimerModalProps) {
  const [currentOption, setCurrentOption] = useState<SleepTimerOption>(null);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);
  const [customMinutes, setCustomMinutes] = useState<number>(() => {
    try {
      const saved = Number(localStorage.getItem('veena_sleep_custom_min') || '20');
      return Number.isFinite(saved) && saved >= 1 && saved <= 180 ? saved : 20;
    } catch {
      return 20;
    }
  });

  useEffect(() => {
    return sleepTimerService.subscribe((rem, opt) => {
      setRemainingSec(rem);
      setCurrentOption(opt);
    });
  }, []);

  // ── Toggle-to-disable: tapping the active option again cancels it ─────────
  const handleSelect = (opt: SleepTimerOption) => {
    hapticSelection();
    if (currentOption === opt) {
      sleepTimerService.setTimer(null);
      hapticLight();
    } else {
      sleepTimerService.setTimer(opt);
      hapticSuccess();
    }
  };

  const handleTurnOff = (e: React.MouseEvent) => {
    e.stopPropagation();
    hapticLight();
    sleepTimerService.setTimer(null);
  };

  const handleStartCustom = () => {
    hapticSuccess();
    const clamped = Math.max(1, Math.min(180, Math.round(customMinutes) || 20));
    setCustomMinutes(clamped);
    try { localStorage.setItem('veena_sleep_custom_min', String(clamped)); } catch {}
    sleepTimerService.setTimer(clamped);
  };

  const options: { label: string; desc: string; value: SleepTimerOption }[] = [
    { label: '15 min', desc: 'Short power nap',   value: 15 },
    { label: '30 min', desc: 'Bedtime unwind',     value: 30 },
    { label: '45 min', desc: 'Deep rest cycle',    value: 45 },
    { label: '1 hour', desc: 'Full sleep album',   value: 60 },
    { label: 'End of Track', desc: 'Finish playing song', value: 'end_of_track' },
  ];

  const isTimerRunning = currentOption !== null;

  return (
    <div
      className="fixed inset-0 z-[250] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 bg-black/75 backdrop-blur-md veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Sleep Timer"
    >
      {/* Backdrop tap to close */}
      <div className="absolute inset-0" onClick={onClose} />

      {/* Modal Card */}
      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-sm landscape:max-w-3xl md:max-w-2xl rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'veena-liquid-sheet veena-sheet-in',
          'flex flex-col max-h-[92vh] overflow-y-auto p-4 sm:p-5 space-y-3'
        )}
      >
        {/* Specular rim */}
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Drag pill */}
        <div className="flex justify-center -mt-1 mb-1">
          <div className="w-10 h-1 rounded-full bg-white/25" />
        </div>

        {/* Header */}
        <div className="flex items-center justify-between pb-1">
          <div>
            <h3 className="text-white font-semibold text-base tracking-tight">Sleep Timer</h3>
            <p className="text-white/45 text-xs">Auto-stop playback at sleep</p>
          </div>
          <button
            onClick={() => {
              hapticSelection();
              onClose();
            }}
            className="w-7 h-7 rounded-full bg-white/10 active:scale-90 flex items-center justify-center text-white/50 active:text-white transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        <div className={cn(isTimerRunning ? 'grid grid-cols-1 landscape:grid-cols-2 md:grid-cols-2 gap-4 items-center' : '')}>
        {/* ── Active Timer Display (Pure Dot Matrix, No Ring) ─────────── */}
        {isTimerRunning && (
          <div className="flex flex-col items-center gap-3 py-3">
            {currentOption === 'end_of_track' ? (
              <div className="flex flex-col items-center gap-1 py-4">
                <span className="text-[10px] font-mono uppercase tracking-widest text-amber-300/60 font-bold">Active</span>
                <span className="text-amber-300 font-bold text-lg font-mono tracking-tight">End of Track</span>
                <span className="text-white/30 text-[10px]">Stops when this song ends</span>
              </div>
            ) : (
              <div className="flex flex-col items-center justify-center py-2">
                <DotMatrixDigits
                  text={
                    remainingSec !== null
                      ? `${Math.floor(remainingSec / 60).toString().padStart(2, '0')}:${(remainingSec % 60).toString().padStart(2, '0')}`
                      : '--:--'
                  }
                  dotSizeClass="w-1.5 h-1.5"
                  gapClass="gap-0.5"
                  digitGapClass="gap-1.5"
                  activeColorClass="bg-white shadow-[0_0_6px_rgba(255,255,255,0.9),0_0_1px_#ffffff]"
                  colonColorClass="bg-[#FA2D48] shadow-[0_0_6px_#FA2D48] animate-pulse"
                  inactiveColorClass="bg-white/[0.05]"
                />
                <span className="text-[9px] font-mono uppercase tracking-[0.25em] text-[#FA2D48] font-bold mt-3">
                  Time Remaining
                </span>
              </div>
            )}

            {/* Action pills when active: +5 min & Turn Off */}
            <div className="flex items-center gap-2">
              {typeof currentOption === 'number' && (
                <button
                  onClick={() => {
                    hapticSelection();
                    sleepTimerService.extendTimer(5);
                  }}
                  className="flex items-center gap-1 px-3.5 py-1.5 rounded-full bg-amber-400/15 border border-amber-400/30 active:scale-95 text-amber-200 text-xs font-semibold transition-all hover:bg-amber-400/25"
                >
                  <Plus size={12} />
                  5 min
                </button>
              )}
              <button
                onClick={handleTurnOff}
                className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.08] border border-white/10 active:scale-95 text-white/60 text-xs font-semibold transition-all hover:bg-white/[0.14] hover:text-white"
              >
                <PowerOff size={11} className="text-[#FA2D48]" />
                Turn Off
              </button>
            </div>
          </div>
        )}

        {/* ── Options Grid ─────────────────────────────────────────────── */}
        <div className="space-y-2.5 pt-1">
          <div className="grid grid-cols-2 gap-2">
            {options.map((opt) => {
              const isSelected = currentOption === opt.value;
              const isFullSpan = opt.value === 'end_of_track';
              return (
                <button
                  key={String(opt.value)}
                  onClick={() => handleSelect(opt.value)}
                  className={cn(
                    'relative flex flex-col items-start p-3 rounded-2xl transition-all text-left select-none active:scale-[0.97]',
                    isFullSpan ? 'col-span-2' : 'col-span-1',
                    isSelected
                      ? 'bg-white text-black shadow-[0_2px_16px_rgba(255,255,255,0.35)] border border-white font-bold'
                      : 'bg-white/[0.07] backdrop-blur-2xl text-white/80 border border-white/15 hover:bg-white/[0.12] shadow-[inset_0_1px_1px_rgba(255,255,255,0.25)]'
                  )}
                >
                  <div className="flex items-center justify-between w-full">
                    <span className={cn('text-xs font-bold', isSelected ? 'text-black' : 'text-white')}>
                      {opt.label}
                    </span>
                    {isSelected && (
                      <span className="flex items-center gap-1 text-[10px] font-semibold text-black/50">
                        <Check size={10} strokeWidth={3} className="text-black" />
                        tap to cancel
                      </span>
                    )}
                  </div>
                  <span className={cn('text-[10px] mt-1', isSelected ? 'text-black/55' : 'text-white/40')}>
                    {opt.desc}
                  </span>
                </button>
              );
            })}
          </div>

          {/* Custom minutes picker */}
          <div className="flex items-center justify-between gap-2 p-2.5 rounded-2xl bg-white/[0.05] border border-white/10">
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setCustomMinutes((m) => Math.max(1, m - 5));
                }}
                className="w-8 h-8 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] active:scale-90 flex items-center justify-center text-white/80"
                aria-label="Decrease custom minutes"
              >
                <Minus size={14} />
              </button>
              <input
                type="number"
                min={1}
                max={180}
                value={customMinutes}
                onChange={(e) => setCustomMinutes(Math.max(1, Math.min(180, Number(e.target.value) || 1)))}
                className="w-12 text-center bg-transparent text-white font-mono text-sm font-bold outline-none"
                aria-label="Custom sleep minutes"
              />
              <span className="text-[11px] text-white/45 pr-1">min</span>
              <button
                type="button"
                onClick={() => {
                  hapticLight();
                  setCustomMinutes((m) => Math.min(180, m + 5));
                }}
                className="w-8 h-8 rounded-xl bg-white/[0.08] hover:bg-white/[0.15] active:scale-90 flex items-center justify-center text-white/80"
                aria-label="Increase custom minutes"
              >
                <Plus size={14} />
              </button>
            </div>
            <button
              type="button"
              onClick={handleStartCustom}
              className="px-3.5 py-2 rounded-xl bg-[#FA2D48]/90 hover:bg-[#FA2D48] text-white text-xs font-bold active:scale-95 transition-all"
            >
              Set Custom
            </button>
          </div>
        </div>
        </div>
      </div>
    </div>
  );
}
