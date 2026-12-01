import React, { useState, useEffect } from 'react';
import { X, Moon, Check, PowerOff } from 'lucide-react';
import { cn } from '@/lib/utils';
import { sleepTimerService, SleepTimerOption } from '@/services/sleepTimer';
import { hapticSelection, hapticSuccess, hapticLight } from '@/services/haptics';
import { DotMatrixDigits } from '@/components/DotMatrixClock';

interface SleepTimerModalProps {
  onClose: () => void;
}

const OPTION_DURATION_SEC: Partial<Record<string, number>> = {
  '15': 15 * 60,
  '30': 30 * 60,
  '45': 45 * 60,
  '60': 60 * 60,
};

export default function SleepTimerModal({ onClose }: SleepTimerModalProps) {
  const [currentOption, setCurrentOption] = useState<SleepTimerOption>(null);
  const [remainingSec, setRemainingSec] = useState<number | null>(null);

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
      // Don't auto-close — let user see the countdown
    }
  };

  const handleTurnOff = (e: React.MouseEvent) => {
    e.stopPropagation();
    hapticLight();
    sleepTimerService.setTimer(null);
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
      className="fixed inset-0 z-[250] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 sm:p-4 bg-black/75 backdrop-blur-md animate-in fade-in duration-200"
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
          'bg-[#101014]/90 backdrop-blur-3xl border border-white/20',
          'shadow-[0_24px_80px_rgba(0,0,0,0.9),inset_0_1px_1.5px_rgba(255,255,255,0.3)]',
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
          <div className="flex items-center gap-2.5">
            <div className="w-7 h-7 rounded-lg bg-amber-400/10 border border-amber-400/20 flex items-center justify-center text-amber-400">
              <Moon size={14} />
            </div>
            <div>
              <h3 className="text-white font-bold text-sm tracking-tight">Sleep Timer</h3>
              <p className="text-white/40 text-[11px]">Auto-stop playback at sleep</p>
            </div>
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

            {/* Turn Off button */}
            <button
              onClick={handleTurnOff}
              className="flex items-center gap-1.5 px-3.5 py-1.5 rounded-full bg-white/[0.08] border border-white/10 active:scale-95 text-white/60 text-xs font-semibold transition-all hover:bg-white/[0.14] hover:text-white"
            >
              <PowerOff size={11} className="text-[#FA2D48]" />
              Turn Off Timer
            </button>
          </div>
        )}

        {/* ── Options Grid ─────────────────────────────────────────────── */}
        <div className="grid grid-cols-2 gap-2 pt-1">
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
        </div>
      </div>
    </div>
  );
}
