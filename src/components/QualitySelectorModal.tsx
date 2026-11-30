import React from 'react';
import { X, Check } from 'lucide-react';
import { cn } from '@/lib/utils';
import type { AudioQuality } from '@/types/music';
import { AUDIO_QUALITY_SPECS } from '@/types/music';
import { hapticSelection } from '@/services/haptics';

interface QualitySelectorModalProps {
  currentQuality: AudioQuality;
  currentLosslessHz: 48000 | 96000 | 192000;
  onSelect: (quality: AudioQuality, hz?: 48000 | 96000 | 192000) => void;
  onClose: () => void;
}

const LOSSLESS_OPTIONS: Array<{ hz: 48000 | 96000 | 192000; label: string; desc: string }> = [
  { hz: 48000,  label: '48 kHz',  desc: 'Standard studio master. CD-quality ceiling.' },
  { hz: 96000,  label: '96 kHz',  desc: 'High-resolution. Industry broadcast standard.' },
  { hz: 192000, label: '192 kHz', desc: 'Ultra Hi-Res. Full audiophile headroom.' },
];

export default function QualitySelectorModal({
  currentQuality,
  currentLosslessHz,
  onSelect,
  onClose,
}: QualitySelectorModalProps) {
  const qualities = (['low', 'medium', 'high', 'lossless'] as AudioQuality[]);

  return (
    <div className="fixed inset-0 z-[200] flex items-end landscape:items-center md:items-center justify-center p-0 landscape:p-3 md:p-4 select-none animate-in fade-in duration-200" role="dialog" aria-modal="true" aria-label="Select audio quality">
      {/* Backdrop */}
      <div className="absolute inset-0 bg-black/80 backdrop-blur-md" onClick={onClose} />

      {/* Modal Card */}
      <div className="relative z-10 rounded-t-3xl landscape:rounded-3xl md:rounded-3xl w-full max-w-sm landscape:max-w-md max-h-[92vh] overflow-y-auto p-5 space-y-4 bg-[#0C0C10]/95 backdrop-blur-3xl border border-white/20 shadow-[0_24px_80px_rgba(0,0,0,0.95),inset_0_1px_1.5px_rgba(255,255,255,0.3)]">
        {/* Specular top rim light */}
        <div className="absolute top-0 left-0 right-0 h-[1px] bg-gradient-to-r from-transparent via-white/35 to-transparent pointer-events-none" />

        <div className="flex items-center justify-between pb-1">
          <div>
            <h2 className="text-white font-semibold text-base">Audio Quality</h2>
            <p className="text-white/40 text-xs mt-0.5">Select your streaming audio resolution</p>
          </div>
          <button
            onClick={onClose}
            className="w-7 h-7 rounded-full bg-white/10 active:scale-90 flex items-center justify-center text-white/50 active:text-white transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Quality tiers */}
        <div className="space-y-2">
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
                  'w-full flex items-center gap-3 px-4 py-3 rounded-2xl transition-all duration-200 text-left active:scale-[0.98]',
                  isActive
                    ? 'bg-white/[0.18] backdrop-blur-2xl border border-white/30 text-white shadow-[0_4px_20px_rgba(0,0,0,0.5),inset_0_1px_1.5px_rgba(255,255,255,0.35)]'
                    : 'bg-black/40 backdrop-blur-xl border border-white/10 hover:border-white/20 text-white/80 shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]'
                )}
                aria-pressed={isActive}
              >
                <div className="flex-1 min-w-0">
                  <div className="flex items-center gap-2 mb-0.5">
                    <span className={cn('text-sm font-semibold', isActive ? 'text-white' : 'text-white/80')}>
                      {spec.label}
                    </span>
                    <span className={cn('text-xs font-mono font-bold tracking-wider', spec.badgeColor)}>
                      {spec.badge}
                    </span>
                  </div>
                  <p className="text-white/40 text-xs leading-tight">
                    {spec.bitrate} · {spec.sampleRate} · {spec.bitDepth}
                  </p>
                  <p className="text-white/25 text-[11px] mt-0.5">{spec.description}</p>
                </div>
                {isActive && (
                  <Check size={16} className="text-[#FA2D48] flex-shrink-0" aria-hidden="true" />
                )}
              </button>
            );
          })}
        </div>

        {/* Lossless Hz selector — only visible when lossless is selected */}
        {currentQuality === 'lossless' && (
          <div className="space-y-2 pt-2 border-t border-white/[0.08]">
            <p className="text-white/40 text-xs font-medium tracking-wider uppercase">
              Sample Rate
            </p>
            <div className="grid grid-cols-3 gap-2">
              {LOSSLESS_OPTIONS.map(({ hz, label, desc }) => {
                const isActive = currentLosslessHz === hz;
                return (
                  <button
                    key={hz}
                    onClick={() => {
                      hapticSelection();
                      onSelect('lossless', hz);
                    }}
                    className={cn(
                      'flex flex-col items-center justify-center py-2.5 rounded-2xl transition-all duration-200 border active:scale-95',
                      isActive
                        ? 'bg-white/[0.2] backdrop-blur-2xl border-white/35 text-white shadow-[0_4px_16px_rgba(0,0,0,0.4),inset_0_1px_1.5px_rgba(255,255,255,0.35)]'
                        : 'bg-black/40 backdrop-blur-xl border-white/10 text-white/60 hover:text-white shadow-[inset_0_1px_1px_rgba(255,255,255,0.1)]'
                    )}
                    aria-label={`${label} — ${desc}`}
                    aria-pressed={isActive}
                  >
                    <span className={cn('text-sm font-bold', isActive ? 'text-white' : 'text-white/60')}>
                      {label}
                    </span>
                    <span className="text-white/30 text-[9px] mt-0.5 font-medium">
                      24-bit
                    </span>
                  </button>
                );
              })}
            </div>
            <p className="text-white/25 text-[11px] text-center">
              {LOSSLESS_OPTIONS.find(o => o.hz === currentLosslessHz)?.desc}
            </p>
          </div>
        )}

        <p className="text-white/30 text-[10px] text-center leading-relaxed">
          Lossless audio preserves every bit of the original studio recording. An external DAC is recommended for 96 kHz or 192 kHz playback.
        </p>
      </div>
    </div>
  );
}
