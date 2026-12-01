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

const LOSSLESS_OPTIONS: Array<{ hz: 48000 | 96000 | 192000; label: string }> = [
  { hz: 48000, label: '48 kHz' },
  { hz: 96000, label: '96 kHz' },
  { hz: 192000, label: '192 kHz' },
];

export default function QualitySelectorModal({
  currentQuality,
  currentLosslessHz,
  onSelect,
  onClose,
}: QualitySelectorModalProps) {
  const qualities: AudioQuality[] = ['low', 'medium', 'high', 'lossless'];

  return (
    <div
      className="fixed inset-0 z-[200] flex items-end landscape:items-center md:items-center justify-center p-0 landscape:p-3 md:p-4 select-none animate-in fade-in duration-200"
      role="dialog"
      aria-modal="true"
      aria-label="Audio Quality"
    >
      <div className="absolute inset-0 bg-black/75 backdrop-blur-md" onClick={onClose} />

      <div
        onClick={(e) => e.stopPropagation()}
        className="relative z-10 w-full max-w-sm landscape:max-w-xl md:max-w-md max-h-[90vh] overflow-y-auto rounded-t-[28px] landscape:rounded-[28px] md:rounded-[28px] p-5 space-y-4 bg-[#111115]/95 backdrop-blur-3xl border border-white/15 shadow-[0_24px_80px_rgba(0,0,0,0.9)]"
      >
        {/* Header */}
        <div className="flex items-center justify-between">
          <div>
            <h2 className="text-white font-semibold text-base tracking-tight">Audio Quality</h2>
            <p className="text-white/45 text-xs">Streaming resolution</p>
          </div>
          <button
            onClick={onClose}
            className="w-8 h-8 rounded-full bg-white/[0.08] hover:bg-white/[0.14] flex items-center justify-center text-white/60 hover:text-white active:scale-95 transition-all"
            aria-label="Close"
          >
            <X size={15} />
          </button>
        </div>

        {/* Quality Tiers */}
        <div className="divide-y divide-white/[0.07] rounded-2xl bg-white/[0.04] border border-white/10 overflow-hidden">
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
                  'w-full flex items-center justify-between px-4 py-3 text-left transition-colors active:bg-white/[0.08]',
                  isActive ? 'bg-white/[0.08]' : 'hover:bg-white/[0.04]'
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

        {/* Sample Rate Segmented Control (Lossless only) */}
        {currentQuality === 'lossless' && (
          <div className="space-y-2">
            <p className="text-[11px] font-medium text-white/45 px-1">Sample Rate (24-bit)</p>
            <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-white/[0.05] border border-white/10">
              {LOSSLESS_OPTIONS.map(({ hz, label }) => {
                const isActive = currentLosslessHz === hz;
                return (
                  <button
                    key={hz}
                    onClick={() => {
                      hapticSelection();
                      onSelect('lossless', hz);
                    }}
                    className={cn(
                      'py-2 rounded-lg text-xs font-semibold transition-all active:scale-95',
                      isActive
                        ? 'bg-white text-black shadow-sm'
                        : 'text-white/60 hover:text-white'
                    )}
                    aria-pressed={isActive}
                  >
                    {label}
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
