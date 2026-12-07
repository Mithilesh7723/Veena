import React from 'react';
import { X, Check, Activity } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AudioQuality } from '@/types/music';
import { AUDIO_QUALITY_SPECS } from '@/types/music';
import { hapticSelection } from '@/services/haptics';

interface QualitySelectorModalProps {
  currentQuality: AudioQuality;
  currentLosslessHz: 48000 | 96000 | 192000;
  supportedSampleRates?: Record<48000 | 96000 | 192000, boolean>;
  activeTelemetry?: {
    bitrateText: string;
    isTrueLossless: boolean;
    hardwareRateHz: number;
  };
  onSelect: (quality: AudioQuality, hz?: 48000 | 96000 | 192000) => void;
  onClose: () => void;
}

const LOSSLESS_OPTIONS: Array<{ hz: 48000 | 96000 | 192000; label: string }> = [
  { hz: 48000, label: '48 kHz' },
  { hz: 96000, label: '96 kHz' },
  { hz: 192000, label: '192 kHz' },
];

export default function QualitySelectorModal({
  currentQuality,
  currentLosslessHz,
  supportedSampleRates,
  activeTelemetry,
  onSelect,
  onClose,
}: QualitySelectorModalProps) {
  const qualities: AudioQuality[] = ['low', 'medium', 'high', 'lossless'];

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end landscape:items-center md:items-center justify-center p-0 landscape:p-3 md:p-4 select-none veena-fade-in"
      role="dialog"
      aria-modal="true"
      aria-label="Audio Quality"
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-sm landscape:max-w-xl md:max-w-md max-h-[90vh] overflow-y-auto rounded-t-[28px] landscape:rounded-[28px] md:rounded-[28px] p-5 space-y-4 veena-liquid-sheet veena-sheet-in"
      >
        <div className="absolute top-0 left-8 right-8 h-px bg-gradient-to-r from-transparent via-white/30 to-transparent pointer-events-none" />

        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-white font-semibold text-base tracking-tight">Audio Quality</h2>
            <p className="text-white/45 text-xs">Switches active stream bitrate live</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/[0.06] hover:bg-white/[0.12] border border-white/[0.08] flex items-center justify-center text-white/60 hover:text-white active:scale-95 transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Live Verified Telemetry */}
        {activeTelemetry && (
          <div className="flex items-center justify-between gap-2 px-3.5 py-2.5 rounded-xl veena-liquid-panel">
            <div className="flex items-center gap-2 min-w-0">
              <Activity size={13} className="text-[#FA2D48] shrink-0" />
              <span className="text-xs font-medium text-white/85 truncate">
                {activeTelemetry.bitrateText}
              </span>
            </div>
            <span className="text-[10px] font-mono text-white/50 shrink-0">
              {(activeTelemetry.hardwareRateHz / 1000).toFixed(activeTelemetry.hardwareRateHz % 1000 === 0 ? 0 : 1)} kHz DAC
            </span>
          </div>
        )}

        {/* Quality Tiers */}
        <div className="divide-y divide-white/[0.07] rounded-2xl veena-liquid-panel overflow-hidden">
          {qualities.map((q) => {
            const spec = AUDIO_QUALITY_SPECS[q];
            const isActive = currentQuality === q;
            return (
              <button
                key={q}
                onClick={() => {
                  hapticSelection();
                  onSelect(q, q === 'lossless' ? currentLosslessHz : undefined);
                }}
                className={cn(
                  'w-full flex items-center justify-between px-4 py-3 text-left transition-colors active:bg-white/[0.06]',
                  isActive ? 'bg-white/[0.055]' : 'hover:bg-white/[0.03]'
                )}
                aria-pressed={isActive}
              >
                <div className="min-w-0 pr-3">
                  <div className="flex items-center gap-2">
                    <span className={cn('text-sm font-medium', isActive ? 'text-white' : 'text-white/80')}>
                      {spec.label}
                    </span>
                    <span className="text-[10px] font-mono text-white/40 uppercase">
                      {spec.badge}
                    </span>
                  </div>
                  <p className="text-xs text-white/45 mt-0.5">
                    {spec.bitrate} · {spec.sampleRate}
                  </p>
                </div>
                {isActive && <Check size={16} className="text-[#FA2D48] shrink-0" />}
              </button>
            );
          })}
        </div>

        {/* Sample Rate Segmented Control (Lossless / Studio Master) */}
        {currentQuality === 'lossless' && (
          <div className="space-y-2">
            <div className="flex items-center justify-between px-1">
              <p className="text-[11px] font-medium text-white/45">Output Sample Rate (24-bit)</p>
              <span className="text-[10px] text-white/35">Native DAC rates highlighted</span>
            </div>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl veena-liquid-panel">
              {LOSSLESS_OPTIONS.map(({ hz, label }) => {
                const isActive = currentLosslessHz === hz;
                const isNative = supportedSampleRates ? supportedSampleRates[hz] : hz === 48000;
                return (
                  <button
                    key={hz}
                    onClick={() => {
                      hapticSelection();
                      onSelect('lossless', hz);
                    }}
                    className={cn(
                      'py-2 px-1 rounded-lg text-xs font-semibold transition-all active:scale-95 flex flex-col items-center gap-0.5',
                      isActive
                        ? 'bg-white text-black shadow-sm'
                        : 'text-white/70 hover:text-white'
                    )}
                    aria-pressed={isActive}
                  >
                    <span>{label}</span>
                    <span
                      className={cn(
                        'text-[9px] font-mono uppercase tracking-wider',
                        isActive
                          ? isNative ? 'text-emerald-700' : 'text-black/55'
                          : isNative ? 'text-emerald-400/90' : 'text-white/35'
                      )}
                    >
                      {isNative ? 'Native' : 'Resampled'}
                    </span>
                  </button>
                );
              })}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
