import React from 'react';
import { cn } from '@/lib/utils';

interface MusicalWavesProps {
  isPlaying?: boolean;
  color?: string;
  barCount?: 3 | 4;
  size?: 'xs' | 'sm' | 'md' | 'lg';
  className?: string;
}

export default function MusicalWaves({
  isPlaying = true,
  color = '#FA2D48',
  barCount = 4,
  size = 'sm',
  className,
}: MusicalWavesProps) {
  const heightClass = {
    xs: 'h-2.5 gap-[1.5px]',
    sm: 'h-3.5 gap-[2px]',
    md: 'h-4.5 gap-[2.5px]',
    lg: 'h-6 gap-1',
  }[size];

  const barWidthClass = {
    xs: 'w-[2px] rounded-[1px]',
    sm: 'w-[2.5px] rounded-full',
    md: 'w-[3px] rounded-full',
    lg: 'w-1 rounded-full',
  }[size];

  const barConfigs = [
    { duration: '0.75s', delay: '0.05s' },
    { duration: '0.62s', delay: '0.22s' },
    { duration: '0.84s', delay: '0.12s' },
    { duration: '0.70s', delay: '0.28s' },
  ];

  const bars = barConfigs.slice(0, barCount);

  return (
    <div
      className={cn('inline-flex items-end justify-center pointer-events-none select-none', heightClass, className)}
      aria-label={isPlaying ? 'Audio playing' : 'Audio paused'}
    >
      {bars.map((cfg, i) => (
        <span
          key={i}
          className={cn('inline-block origin-bottom transition-all duration-200', barWidthClass)}
          style={{
            backgroundColor: color.startsWith('#') || color.startsWith('rgb') ? color : undefined,
            height: '100%',
            transform: isPlaying ? undefined : 'scaleY(0.22)',
            opacity: isPlaying ? 1 : 0.45,
            animation: isPlaying
              ? `veena-wave-${i} ${cfg.duration} ease-in-out infinite alternate ${cfg.delay}`
              : 'none',
          }}
        />
      ))}
      <style>{`
        @keyframes veena-wave-0 {
          0% { transform: scaleY(0.25); }
          50% { transform: scaleY(0.92); }
          100% { transform: scaleY(0.42); }
        }
        @keyframes veena-wave-1 {
          0% { transform: scaleY(0.85); }
          50% { transform: scaleY(0.28); }
          100% { transform: scaleY(1); }
        }
        @keyframes veena-wave-2 {
          0% { transform: scaleY(0.35); }
          50% { transform: scaleY(0.95); }
          100% { transform: scaleY(0.22); }
        }
        @keyframes veena-wave-3 {
          0% { transform: scaleY(0.9); }
          50% { transform: scaleY(0.22); }
          100% { transform: scaleY(0.78); }
        }
      `}</style>
    </div>
  );
}
