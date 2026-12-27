import React, { useState, useEffect, useRef } from 'react';
import { X, SlidersHorizontal, RotateCcw, Volume2, Check, BookmarkPlus, Trash2 } from 'lucide-react';
import { cn } from '@/lib/utils';
import {
  engine,
  getSavedCustomEqPresets,
  saveCustomEqPreset,
  deleteCustomEqPreset,
  type SavedCustomEqPreset,
} from '@/services/audioEngine';
import { hapticSelection, hapticImpact, hapticLight, hapticMilestone, hapticEQTtick, hapticSuccess } from '@/services/haptics';
import type { EqPreset } from '@/types/music';

interface EqualizerModalProps {
  onClose: () => void;
}

export const FREQ_LABELS = ['32 Hz', '64 Hz', '250 Hz', '1 kHz', '4 kHz', '16 kHz'];
export const FREQ_VALUES = [32, 64, 250, 1000, 4000, 16000];

export const PRESET_OPTIONS: { id: EqPreset; label: string; gains: number[] }[] = [
  { id: 'flat', label: 'Flat', gains: [0, 0, 0, 0, 0, 0] },
  { id: 'bass_boost', label: 'Bass Booster', gains: [7, 5, 2, 0, -1, -2] },
  { id: 'vocal', label: 'Vocal', gains: [-2, 0, 3, 5, 3, 1] },
  { id: 'electronic', label: 'Electronic', gains: [6, 4, 0, 2, 5, 6] },
  { id: 'rock', label: 'Rock', gains: [5, 3, -1, 1, 4, 5] },
  { id: 'acoustic', label: 'Acoustic', gains: [3, 2, 1, 2, 3, 2] },
  { id: 'jazz', label: 'Jazz', gains: [4, 2, -1, 2, 3, 3] },
];

interface FaderProps {
  freq: string;
  gain: number;
  enabled: boolean;
  onChange: (gain: number) => void;
}

function TouchFader({ freq, gain, enabled, onChange }: FaderProps) {
  const trackRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);
  const lastGainRef = useRef(gain);

  const calculateGain = (clientY: number) => {
    if (!trackRef.current) return;
    const rect = trackRef.current.getBoundingClientRect();
    const orbRadius = 12; // 24px orb / 2
    const topLimit = rect.top + orbRadius;
    const bottomLimit = rect.bottom - orbRadius;
    const effectiveHeight = bottomLimit - topLimit;
    const clampedY = Math.max(topLimit, Math.min(bottomLimit, clientY));
    const fraction = effectiveHeight > 0 ? (bottomLimit - clampedY) / effectiveHeight : 0.5; // 0 at bottom, 1 at top
    const newGain = Math.max(-12, Math.min(12, Math.round(fraction * 24 - 12)));
    if (newGain !== lastGainRef.current) {
      lastGainRef.current = newGain;
      if (newGain === -12 || newGain === 0 || newGain === 12) {
        hapticEQTtick();
      }
    }
    onChange(newGain);
  };

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!enabled) return;
    isDraggingRef.current = true;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
    calculateGain(e.clientY);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !enabled) return;
    calculateGain(e.clientY);
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
  };

  // Convert gain (-12..+12) to fraction (0..1)
  const normGain = (gain + 12) / 24;

  return (
    <div className="flex flex-col items-center gap-1 sm:gap-2 touch-none select-none">
      {/* Gain dB label (Strictly single-line, zero wrap) */}
      <span
        className={cn(
          'text-[9px] sm:text-[10px] font-mono font-bold transition-colors whitespace-nowrap leading-none text-center h-3 flex items-center justify-center',
          gain > 0
            ? 'text-[#FA2D48]'
            : gain < 0
            ? 'text-sky-400'
            : 'text-white/40'
        )}
      >
        {gain > 0 ? `+${gain}dB` : `${gain}dB`}
      </span>

      {/* Vertical Track Container */}
      <div
        ref={trackRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className={cn(
          'relative w-7 sm:w-10 h-28 sm:h-36 short-land:h-28 flex items-center justify-center cursor-pointer py-1 sm:py-2 short-land:py-1 touch-none select-none',
          !enabled && 'opacity-30 pointer-events-none'
        )}
      >
        {/* Track Slot */}
        <div className="relative w-2 h-full rounded-full bg-white/10 overflow-hidden pointer-events-none shadow-[inset_0_1px_2px_rgba(0,0,0,0.8)]">
          {/* Zero dB baseline marker */}
          <div className="absolute top-1/2 left-0 right-0 h-[1px] bg-white/30" />
          {/* Active Fill from 0dB */}
          {gain > 0 && (
            <div
              className="absolute left-0 right-0 bg-[#FA2D48] shadow-[0_0_8px_#FA2D48]"
              style={{
                bottom: '50%',
                height: `${(gain / 12) * 50}%`,
              }}
            />
          )}
          {gain < 0 && (
            <div
              className="absolute left-0 right-0 bg-sky-400 shadow-[0_0_8px_#38bdf8]"
              style={{
                top: '50%',
                height: `${(Math.abs(gain) / 12) * 50}%`,
              }}
            />
          )}
        </div>

        {/* Fader Handle / Obsidian Acoustic Orb */}
        <div
          className={cn(
            'absolute left-1/2 -translate-x-1/2 w-6 h-6 rounded-full',
            'bg-gradient-to-b from-white/35 via-white/10 to-black/60 backdrop-blur-md',
            'border border-white/50 shadow-[0_4px_16px_rgba(0,0,0,0.7),inset_0_1.5px_2px_rgba(255,255,255,0.8),inset_0_-1px_2px_rgba(0,0,0,0.6)]',
            'flex items-center justify-center transition-transform active:scale-125 pointer-events-none'
          )}
          style={{
            bottom: `calc(${normGain} * (100% - 24px))`,
          }}
        >
          {/* Specular highlight crest */}
          <div className="absolute top-1 w-2 sm:w-2.5 h-1 rounded-full bg-white/80 blur-[0.3px]" />
          {/* Core glowing jewel */}
          <div
            className={cn(
              'w-1.5 h-1.5 sm:w-2 sm:2 rounded-full transition-all duration-150',
              gain > 0
                ? 'bg-[#FA2D48] shadow-[0_0_8px_#FA2D48]'
                : gain < 0
                ? 'bg-sky-400 shadow-[0_0_8px_#38bdf8]'
                : 'bg-white/50'
            )}
          />
        </div>
      </div>

      {/* Frequency Label */}
      <span className="text-[9px] sm:text-[11px] font-semibold text-white/70 whitespace-nowrap">
        {freq}
      </span>
    </div>
  );
}

interface RotaryProps {
  label: string;
  sublabel: string;
  value: number; // 0..10
  min?: number;
  max?: number;
  accentColor: string;
  enabled?: boolean;
  onChange: (val: number) => void;
  icon?: React.ReactNode;
}

function TactileRotaryDial({
  label,
  sublabel,
  value,
  min = 0,
  max = 10,
  accentColor,
  enabled = true,
  onChange,
  icon,
}: RotaryProps) {
  const dialRef = useRef<HTMLDivElement | null>(null);
  const isDraggingRef = useRef(false);
  const startYRef = useRef(0);
  const startValRef = useRef(value);
  const lastValRef = useRef(value);

  const handlePointerDown = (e: React.PointerEvent) => {
    if (!enabled) return;
    isDraggingRef.current = true;
    startYRef.current = e.clientY;
    startValRef.current = value;
    (e.currentTarget as HTMLElement).setPointerCapture(e.pointerId);
  };

  const handlePointerMove = (e: React.PointerEvent) => {
    if (!isDraggingRef.current || !enabled) return;
    const deltaY = startYRef.current - e.clientY;
    const stepDelta = Math.round(deltaY / 14);
    const nextVal = Math.max(min, Math.min(max, startValRef.current + stepDelta));
    if (nextVal !== lastValRef.current) {
      lastValRef.current = nextVal;
      hapticMilestone(nextVal, min, max, 1, `rotary_${label}`);
      onChange(nextVal);
    }
  };

  const handlePointerUp = (e: React.PointerEvent) => {
    if (!isDraggingRef.current) return;
    isDraggingRef.current = false;
    try {
      (e.currentTarget as HTMLElement).releasePointerCapture(e.pointerId);
    } catch {}
  };

  const step = (delta: number) => {
    if (!enabled) return;
    const next = Math.max(min, Math.min(max, value + delta));
    if (next !== value) {
      hapticMilestone(next, min, max, 1, `rotary_${label}`);
      onChange(next);
    }
  };

  const angle = -135 + (value / max) * 270;

  return (
    <div className={cn(
      'flex-1 bg-black/40 backdrop-blur-2xl rounded-2xl p-2 sm:p-3 short-land:p-1.5 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)] flex flex-col items-center transition-opacity',
      !enabled && 'opacity-40 pointer-events-none'
    )}>
      <div className="flex items-center justify-between w-full mb-1 short-land:mb-0.5">
        <div className="flex items-center gap-1 sm:gap-1.5 truncate">
          {icon}
          <span className="text-[11px] sm:text-xs font-bold text-white tracking-tight truncate">{label}</span>
        </div>
        <span
          className="text-[9px] sm:text-[10px] font-mono font-bold px-1.5 py-0.5 rounded-md flex-shrink-0"
          style={{
            color: value > 0 ? accentColor : 'rgba(255,255,255,0.4)',
            backgroundColor: value > 0 ? `${accentColor}18` : 'transparent',
          }}
        >
          {value > 0 ? `+${value}` : '0'}
        </span>
      </div>
      <p className="text-[9px] sm:text-[10px] text-white/40 mb-1.5 sm:mb-2 short-land:hidden w-full text-left truncate">{sublabel}</p>

      {/* Rotary Dial Container */}
      <div
        ref={dialRef}
        onPointerDown={handlePointerDown}
        onPointerMove={handlePointerMove}
        onPointerUp={handlePointerUp}
        onPointerCancel={handlePointerUp}
        className="relative w-14 h-14 sm:w-[72px] sm:h-[72px] short-land:w-11 short-land:h-11 rounded-full flex items-center justify-center cursor-grab active:cursor-grabbing touch-none select-none my-1 short-land:my-0.5"
      >
        {/* Notch Arc SVG: Exact 270-degree sweep from bottom-left (21.72, 78.28) clockwise to bottom-right (78.28, 78.28) */}
        <svg className="absolute inset-0 w-full h-full pointer-events-none" viewBox="0 0 100 100">
          <path
            d="M 21.72 78.28 A 40 40 0 1 1 78.28 78.28"
            fill="none"
            stroke="rgba(255, 255, 255, 0.12)"
            strokeWidth="5"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray="100"
            strokeDashoffset="0"
          />
          <path
            d="M 21.72 78.28 A 40 40 0 1 1 78.28 78.28"
            fill="none"
            stroke={accentColor}
            strokeWidth="5"
            strokeLinecap="round"
            pathLength="100"
            strokeDasharray="100"
            strokeDashoffset={100 - (value / max) * 100}
            className="transition-all duration-150"
          />
        </svg>

        {/* Tactile Knob Body */}
        <div
          className={cn(
            'w-10 h-10 sm:w-12 sm:h-12 short-land:w-8 short-land:h-8 rounded-full flex items-center justify-center transition-transform',
            'bg-gradient-to-b from-white/20 via-[#18181B] to-black/90',
            'border border-white/25 shadow-[0_4px_16px_rgba(0,0,0,0.8),inset_0_1px_1.5px_rgba(255,255,255,0.35)]'
          )}
          style={{ transform: `rotate(${angle}deg)` }}
        >
          {/* Radial indicator tick */}
          <div
            className="w-1 h-2.5 sm:h-3 short-land:h-2 rounded-full mb-3 sm:mb-4 short-land:mb-2"
            style={{ backgroundColor: value > 0 ? accentColor : 'rgba(255,255,255,0.4)' }}
          />
        </div>
      </div>

      {/* Stepper Buttons (Zero text-wrapping) */}
      <div className="flex items-center gap-1 sm:gap-1.5 mt-1 sm:mt-2 short-land:mt-0.5 w-full justify-center">
        <button
          onClick={() => step(-1)}
          className="w-6 h-6 sm:w-7 sm:h-7 short-land:w-5 short-land:h-5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] active:scale-90 border border-white/10 text-white/70 flex items-center justify-center font-bold text-xs sm:text-sm shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]"
        >
          -
        </button>
        <span className="text-xs sm:text-sm short-land:text-[11px] font-mono font-bold text-white min-w-[1.8rem] sm:min-w-[2.2rem] text-center tabular-nums">{value}</span>
        <button
          onClick={() => step(1)}
          className="w-6 h-6 sm:w-7 sm:h-7 short-land:w-5 short-land:h-5 rounded-lg bg-white/[0.08] hover:bg-white/[0.15] active:scale-90 border border-white/10 text-white/70 flex items-center justify-center font-bold text-xs sm:text-sm shadow-[inset_0_1px_1px_rgba(255,255,255,0.2)]"
        >
          +
        </button>
      </div>
    </div>
  );
}

export default function EqualizerModal({ onClose }: EqualizerModalProps) {
  const [enabled, setEnabled] = useState(() => engine.getEqEnabled());
  const [activePreset, setActivePreset] = useState<EqPreset>(() => (engine.getEqPreset() as EqPreset) || 'flat');
  const [activeCustomId, setActiveCustomId] = useState<string | null>(() => {
    try { return localStorage.getItem('veena_eq_active_custom_id'); } catch { return null; }
  });
  const [customPresets, setCustomPresets] = useState<SavedCustomEqPreset[]>(() => getSavedCustomEqPresets());
  const [showSaveInput, setShowSaveInput] = useState(false);
  const [newPresetName, setNewPresetName] = useState('');
  const [gains, setGains] = useState<number[]>([0, 0, 0, 0, 0, 0]);
  const [bassBoost, setBassBoostState] = useState(engine.bassBoost);
  const [spatialAudio, setSpatialAudioState] = useState(engine.spatialAudio);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);

  // The assistant can tune the equalizer while this panel is open.
  useEffect(() => {
    const sync = () => {
    setEnabled(engine.getEqEnabled());
    setActivePreset((engine.getEqPreset() as EqPreset) || 'flat');
    setGains(engine.getEqGains());
    setBassBoostState(engine.bassBoost);
    setSpatialAudioState(engine.spatialAudio);
    };
    sync();
    window.addEventListener('veena-tone-change',sync);
    return ()=>window.removeEventListener('veena-tone-change',sync);
  }, []);

  // Draw frequency response curve (HiDPI DPR-scaled)
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    const dpr = Math.min(window.devicePixelRatio || 1, 2.5);
    const width = canvas.clientWidth || 380;
    const height = canvas.clientHeight || 80;
    const targetW = Math.round(width * dpr);
    const targetH = Math.round(height * dpr);
    if (canvas.width !== targetW || canvas.height !== targetH) {
      canvas.width = targetW;
      canvas.height = targetH;
    }
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, width, height);

    // Grid lines
    ctx.strokeStyle = 'rgba(255, 255, 255, 0.07)';
    ctx.lineWidth = 1;
    // 0dB baseline
    const zeroY = height / 2;
    ctx.beginPath();
    ctx.setLineDash([4, 4]);
    ctx.moveTo(0, zeroY);
    ctx.lineTo(width, zeroY);
    ctx.stroke();
    ctx.setLineDash([]);

    // Curve calculation
    const points: { x: number; y: number }[] = [];
    const step = width / (gains.length - 1);
    gains.forEach((g, i) => {
      const x = i * step;
      const currentGain = enabled ? g : 0;
      const y = zeroY - (currentGain / 12) * (height / 2 - 14);
      points.push({ x, y });
    });

    // Spline curve
    ctx.beginPath();
    ctx.moveTo(points[0].x, points[0].y);
    for (let i = 0; i < points.length - 1; i++) {
      const xc = (points[i].x + points[i + 1].x) / 2;
      const yc = (points[i].y + points[i + 1].y) / 2;
      ctx.quadraticCurveTo(points[i].x, points[i].y, xc, yc);
    }
    ctx.lineTo(points[points.length - 1].x, points[points.length - 1].y);

    // Stroke
    ctx.strokeStyle = enabled ? '#FA2D48' : 'rgba(255, 255, 255, 0.3)';
    ctx.lineWidth = 2.5;
    ctx.stroke();

    // Fill under curve
    ctx.lineTo(width, height);
    ctx.lineTo(0, height);
    ctx.closePath();
    const grad = ctx.createLinearGradient(0, 0, 0, height);
    if (enabled) {
      grad.addColorStop(0, 'rgba(250, 45, 72, 0.3)');
      grad.addColorStop(1, 'rgba(250, 45, 72, 0.0)');
    } else {
      grad.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
      grad.addColorStop(1, 'rgba(255, 255, 255, 0.0)');
    }
    ctx.fillStyle = grad;
    ctx.fill();

    // Node dots
    points.forEach((p) => {
      ctx.beginPath();
      ctx.arc(p.x, p.y, 4, 0, Math.PI * 2);
      ctx.fillStyle = enabled ? '#FFFFFF' : '#888888';
      ctx.shadowColor = enabled ? '#FA2D48' : 'transparent';
      ctx.shadowBlur = 8;
      ctx.fill();
      ctx.shadowBlur = 0;
    });
  }, [gains, enabled]);

  const handleGainChange = (bandIndex: number, newGain: number) => {
    const next = [...gains];
    next[bandIndex] = newGain;
    setGains(next);
    setActivePreset('custom');
    setActiveCustomId(null);
    try { localStorage.removeItem('veena_eq_active_custom_id'); } catch {}
    if (enabled) {
      engine.setEqBand(bandIndex, newGain);
    }
    if (newGain === 0) {
      hapticImpact('light');
    }
  };

  const handleApplyPreset = (preset: typeof PRESET_OPTIONS[0]) => {
    hapticSelection();
    setActivePreset(preset.id);
    setActiveCustomId(null);
    try { localStorage.removeItem('veena_eq_active_custom_id'); } catch {}
    setGains(preset.gains);
    engine.applyEqPreset(preset.id, preset.gains);
  };

  const handleApplyCustomPreset = (preset: SavedCustomEqPreset) => {
    hapticSelection();
    setActivePreset('custom');
    setActiveCustomId(preset.id);
    try { localStorage.setItem('veena_eq_active_custom_id', preset.id); } catch {}
    setGains([...preset.gains]);
    engine.applyEqPreset('custom', preset.gains);
  };

  const handleSaveCustomPreset = () => {
    const name = newPresetName.trim();
    if (!name) return;
    hapticSuccess();
    const updated = saveCustomEqPreset(name, gains);
    setCustomPresets(updated);
    const saved = updated.find((p) => p.name.toLowerCase() === name.toLowerCase());
    if (saved) {
      setActivePreset('custom');
      setActiveCustomId(saved.id);
      try { localStorage.setItem('veena_eq_active_custom_id', saved.id); } catch {}
      engine.applyEqPreset('custom', saved.gains);
    }
    setNewPresetName('');
    setShowSaveInput(false);
  };

  const handleDeleteCustomPreset = (id: string, e: React.MouseEvent) => {
    e.stopPropagation();
    hapticLight();
    const updated = deleteCustomEqPreset(id);
    setCustomPresets(updated);
    if (activeCustomId === id) {
      setActiveCustomId(null);
      try { localStorage.removeItem('veena_eq_active_custom_id'); } catch {}
    }
  };

  const handleBassBoostChange = (val: number) => {
    setBassBoostState(val);
    engine.setBassBoost(val);
  };

  const handleSpatialChange = (val: number) => {
    setSpatialAudioState(val);
    engine.setSpatialExpansion(val);
  };

  const handleReset = () => {
    hapticSelection();
    setActivePreset('flat');
    setActiveCustomId(null);
    try { localStorage.removeItem('veena_eq_active_custom_id'); } catch {}
    const flat = [0, 0, 0, 0, 0, 0];
    setGains(flat);
    engine.applyEqPreset('flat', flat);
    setBassBoostState(0);
    engine.setBassBoost(0);
    setSpatialAudioState(0);
    engine.setSpatialExpansion(0);
  };

  const handleToggleEnable = () => {
    hapticSelection();
    const next = !enabled;
    setEnabled(next);
    engine.setEqualizerEnabled(next);
    if (next) {
      engine.applyEqPreset(activePreset, gains);
    }
  };

  return (
    <div
      className="fixed inset-0 z-[250] flex items-end landscape:items-center sm:items-center justify-center p-0 landscape:p-3 short-land:p-2 sm:p-4 bg-black/80 backdrop-blur-md veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Equalizer"
    >
      {/* Tap backdrop to close */}
      <div className="absolute inset-0" onClick={onClose} />

      <div
        onClick={(e) => e.stopPropagation()}
        className={cn(
          'relative z-10 w-full max-w-lg landscape:max-w-4xl md:max-w-4xl veena-liquid-sheet veena-sheet-in rounded-t-3xl landscape:rounded-3xl sm:rounded-3xl',
          'flex flex-col max-h-[92vh] short-land:max-h-[95vh] overflow-hidden'
        )}
      >
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />
        {/* Header */}
        <div className="flex items-center justify-between px-5 py-4 short-land:px-4 short-land:py-2 border-b border-white/[0.05] flex-shrink-0">
          <div className="flex items-center gap-2.5">
            <div className="w-8 h-8 short-land:w-7 short-land:h-7 rounded-xl bg-[#FA2D48]/15 border border-[#FA2D48]/30 flex items-center justify-center text-[#FA2D48]">
              <SlidersHorizontal size={17} />
            </div>
            <div>
              <h3 className="text-base short-land:text-sm font-bold text-white tracking-tight">
                Graphic Equalizer
              </h3>
              <p className="text-xs text-white/50 short-land:hidden">Audiophile frequency tuning</p>
            </div>
          </div>

          <div className="flex items-center gap-3">
            {/* Master On/Off Toggle Switch */}
            <button
              onClick={handleToggleEnable}
              role="switch"
              aria-checked={enabled}
              aria-label="Graphic equalizer"
              className={cn(
                'veena-toggle flex items-center gap-2 px-2.5 py-1 rounded-full text-xs font-semibold transition-all',
                'bg-black/40 border border-white/15 backdrop-blur-md shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)] active:scale-95'
              )}
            >
              <span className={cn('text-[11px] font-bold tracking-wide transition-colors', enabled ? 'text-white' : 'text-white/40')}>
                {enabled ? 'ON' : 'OFF'}
              </span>
              <div
                className={cn(
                  'w-8 h-[18px] rounded-full transition-colors duration-200 relative p-0.5 flex items-center',
                  enabled ? 'bg-[#FA2D48] shadow-[0_0_10px_rgba(250,45,72,0.5)]' : 'bg-white/20'
                )}
              >
                <div
                  className={cn(
                    'veena-toggle-travel w-3.5 h-3.5 rounded-full transition-transform duration-200',
                    enabled ? 'translate-x-3.5' : 'translate-x-0'
                  )}
                ><span className="veena-toggle-thumb" /></div>
              </div>
            </button>

            <button
              onClick={onClose}
              className="w-8 h-8 rounded-full bg-white/10 hover:bg-white/15 active:scale-95 flex items-center justify-center text-white/70 hover:text-white transition-all"
            >
              <X size={16} />
            </button>
          </div>
        </div>

        {/* Content Body: Responsive 2-Column in Landscape & Desktop */}
        <div className="p-4 sm:p-5 short-land:p-3 overflow-y-auto overscroll-contain touch-pan-y flex-1 min-h-0 landscape:grid landscape:grid-cols-2 md:grid md:grid-cols-2 gap-4 short-land:gap-3 space-y-4 landscape:space-y-0 md:space-y-0">
          {/* LEFT COLUMN: Response Curve, Presets, Rotary Dials */}
          <div className="space-y-3.5 short-land:space-y-2 flex flex-col justify-between">
            {/* Real-time Response Canvas */}
            <div className="relative w-full h-20 sm:h-24 short-land:h-14 rounded-2xl bg-black/50 backdrop-blur-xl border border-white/[0.1] p-2 short-land:p-1 flex items-center justify-center overflow-hidden shadow-[inset_0_1px_2px_rgba(0,0,0,0.5)]">
              <canvas
                ref={canvasRef}
                width={380}
                height={80}
                className="w-full h-full object-contain"
              />
              <div className="absolute top-2 left-3 text-[9px] font-mono text-white/30 tracking-wider">
                +12 dB
              </div>
              <div className="absolute bottom-2 left-3 text-[9px] font-mono text-white/30 tracking-wider">
                -12 dB
              </div>
              <div className="absolute top-1/2 -translate-y-1/2 right-3 text-[9px] font-mono text-white/30 tracking-wider">
                0 dB
              </div>
            </div>

            {/* Preset Buttons Carousel + Custom Saved Presets */}
            <div className={cn('space-y-1.5 short-land:space-y-1 transition-opacity', !enabled && 'opacity-40 pointer-events-none')}>
              <div className="flex items-center justify-between gap-2">
                <span className="text-[10px] font-bold text-white/40 tracking-wider uppercase short-land:hidden">
                  Acoustic Presets
                </span>
                <button
                  type="button"
                  onClick={() => {
                    hapticSelection();
                    setShowSaveInput((v) => !v);
                  }}
                  className="inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-white/[0.08] hover:bg-white/[0.14] border border-white/15 text-[10px] font-semibold text-white/80 active:scale-95 transition-all"
                >
                  <BookmarkPlus size={11} className="text-[#FA2D48]" />
                  Save Custom
                </button>
              </div>
              {showSaveInput && (
                <div className="flex items-center gap-2 pt-0.5">
                  <input
                    type="text"
                    value={newPresetName}
                    maxLength={28}
                    onChange={(e) => setNewPresetName(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter') handleSaveCustomPreset();
                    }}
                    placeholder="Name preset (e.g. Night Bass)"
                    className="flex-1 min-w-0 px-3 py-1.5 rounded-xl bg-black/50 border border-white/20 text-xs text-white placeholder-white/35 outline-none focus:border-[#FA2D48]"
                  />
                  <button
                    type="button"
                    onClick={handleSaveCustomPreset}
                    className="px-3 py-1.5 rounded-xl bg-[#FA2D48] text-white text-xs font-bold active:scale-95 shrink-0"
                  >
                    Save
                  </button>
                </div>
              )}
              <div className="flex items-center gap-2 overflow-x-auto pb-1 short-land:pb-0 scrollbar-none">
                {customPresets.map((cp) => {
                  const isSelected = activePreset === 'custom' && activeCustomId === cp.id;
                  return (
                    <div
                      key={cp.id}
                      onClick={() => handleApplyCustomPreset(cp)}
                      className={cn(
                        'px-3 py-1.5 short-land:px-2.5 short-land:py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 cursor-pointer active:scale-95',
                        isSelected
                          ? 'bg-[#FA2D48] text-white shadow-[0_2px_10px_rgba(250,45,72,0.4)] font-bold'
                          : 'bg-[#FA2D48]/10 text-white/85 border border-[#FA2D48]/30 hover:bg-[#FA2D48]/20'
                      )}
                    >
                      {isSelected && <Check size={12} strokeWidth={3} />}
                      <span>{cp.name}</span>
                      <button
                        type="button"
                        onClick={(e) => handleDeleteCustomPreset(cp.id, e)}
                        className="ml-0.5 text-white/60 hover:text-white"
                        aria-label={`Delete ${cp.name}`}
                      >
                        <Trash2 size={11} />
                      </button>
                    </div>
                  );
                })}
                {PRESET_OPTIONS.map((p) => {
                  const isSelected = activePreset === p.id && !activeCustomId;
                  return (
                    <button
                      key={p.id}
                      onClick={() => handleApplyPreset(p)}
                      className={cn(
                        'px-3.5 py-1.5 short-land:px-2.5 short-land:py-1 rounded-full text-xs font-semibold whitespace-nowrap transition-all flex items-center gap-1.5 active:scale-95',
                        isSelected
                          ? 'bg-white text-black shadow-[0_2px_10px_rgba(255,255,255,0.3)] font-bold'
                          : 'bg-white/[0.03] backdrop-blur-2xl text-white/70 border border-white/[0.1] hover:bg-white/[0.08] hover:text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.14)]'
                      )}
                    >
                      {isSelected && <Check size={12} strokeWidth={3} />}
                      {p.label}
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Dual Tactile Knobs: Bass Boost + and Spatial Audio */}
            <div className="flex items-center gap-3">
              <TactileRotaryDial
                label="Bass Boost +"
                sublabel="Sub-bass impact (0-10)"
                value={bassBoost}
                min={0}
                max={10}
                accentColor="#FA2D48"
                enabled={enabled}
                onChange={handleBassBoostChange}
                icon={<Volume2 size={13} className="text-[#FA2D48]" />}
              />
              <TactileRotaryDial
                label="Spatial Audio"
                sublabel="Soundstage width (0-10)"
                value={spatialAudio}
                min={0}
                max={10}
                accentColor="#38BDF8"
                enabled={enabled}
                onChange={handleSpatialChange}
                icon={<SlidersHorizontal size={13} className="text-sky-400" />}
              />
            </div>
          </div>

          {/* RIGHT COLUMN: 6 Band Vertical Faders */}
          <div className="flex flex-col justify-center">
            <div className="bg-black/40 backdrop-blur-2xl rounded-2xl p-2.5 sm:p-4 short-land:p-2 border border-white/15 shadow-[0_8px_32px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.2)]">
              <div className="grid grid-cols-6 gap-0.5 sm:gap-2 md:gap-4 items-center justify-items-center">
                {FREQ_LABELS.map((freq, idx) => (
                  <TouchFader
                    key={freq}
                    freq={freq}
                    gain={gains[idx] ?? 0}
                    enabled={enabled}
                    onChange={(newGain) => handleGainChange(idx, newGain)}
                  />
                ))}
              </div>
            </div>
          </div>
        </div>

        {/* Footer Actions */}
        <div className="px-5 py-3.5 short-land:px-4 short-land:py-2 border-t border-white/[0.08] flex items-center justify-between bg-black/40 flex-shrink-0">
          <button
            onClick={handleReset}
            className="flex items-center gap-1.5 text-xs font-semibold text-white/50 hover:text-white transition-colors"
          >
            <RotateCcw size={13} />
            <span>Reset to Flat</span>
          </button>

          <button
            onClick={onClose}
            className="px-5 py-2 rounded-full text-xs font-bold text-white bg-[#FA2D48] hover:bg-[#ff3b53] active:scale-95 transition-all shadow-[0_2px_12px_rgba(250,45,72,0.4)]"
          >
            Done
          </button>
        </div>
      </div>
    </div>
  );
}
