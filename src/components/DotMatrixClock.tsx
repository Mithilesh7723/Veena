import React from 'react';

// 5x7 Nothing-style dot matrix font definitions
export const DOT_MATRIX_PATTERNS: Record<string, number[][]> = {
  '0': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 1, 1],
    [1, 0, 1, 0, 1],
    [1, 1, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '1': [
    [0, 0, 1, 0, 0],
    [0, 1, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 1, 1, 0],
  ],
  '2': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 0, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 1],
  ],
  '3': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '4': [
    [0, 0, 0, 1, 0],
    [0, 0, 1, 1, 0],
    [0, 1, 0, 1, 0],
    [1, 0, 0, 1, 0],
    [1, 1, 1, 1, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 0, 1, 0],
  ],
  '5': [
    [1, 1, 1, 1, 1],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '6': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 0],
    [1, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '7': [
    [1, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 1, 0],
    [0, 0, 1, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0],
    [0, 1, 0, 0, 0],
  ],
  '8': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
  '9': [
    [0, 1, 1, 1, 0],
    [1, 0, 0, 0, 1],
    [1, 0, 0, 0, 1],
    [0, 1, 1, 1, 1],
    [0, 0, 0, 0, 1],
    [0, 0, 0, 0, 1],
    [0, 1, 1, 1, 0],
  ],
};

export const COLON_PATTERN = [
  [0],
  [1],
  [0],
  [0],
  [1],
  [0],
  [0],
];

interface MatrixDigitProps {
  char: string;
  isColon?: boolean;
  dotSizeClass?: string;
  gapClass?: string;
  activeColorClass?: string;
  colonColorClass?: string;
  inactiveColorClass?: string;
}

export function MatrixDigit({
  char,
  isColon = false,
  dotSizeClass = 'w-2 h-2 sm:w-2.5 sm:h-2.5 md:w-3 md:h-3',
  gapClass = 'gap-1 sm:gap-1.5 md:gap-2',
  activeColorClass = 'bg-white shadow-[0_0_8px_rgba(255,255,255,0.9),0_0_2px_#ffffff]',
  colonColorClass = 'bg-[#FA2D48] shadow-[0_0_8px_#FA2D48,0_0_2px_#FA2D48] animate-pulse',
  inactiveColorClass = 'bg-white/[0.04]',
}: MatrixDigitProps) {
  const pattern = isColon ? COLON_PATTERN : (DOT_MATRIX_PATTERNS[char] || DOT_MATRIX_PATTERNS['0']);

  return (
    <div className={`flex flex-col ${gapClass} flex-shrink-0`}>
      {pattern.map((row, rIdx) => (
        <div key={rIdx} className={`flex ${gapClass}`}>
          {row.map((active, cIdx) => (
            <div
              key={cIdx}
              className={`${dotSizeClass} rounded-full transition-all duration-150 flex-shrink-0 ${
                active
                  ? isColon
                    ? colonColorClass
                    : activeColorClass
                  : inactiveColorClass
              }`}
            />
          ))}
        </div>
      ))}
    </div>
  );
}

export interface DotMatrixDigitsProps {
  text: string; // e.g. "17:43" or "29:59"
  dotSizeClass?: string;
  gapClass?: string;
  digitGapClass?: string;
  activeColorClass?: string;
  colonColorClass?: string;
  inactiveColorClass?: string;
  className?: string;
}

export function DotMatrixDigits({
  text,
  dotSizeClass,
  gapClass,
  digitGapClass = 'gap-2.5 sm:gap-3.5 md:gap-4',
  activeColorClass,
  colonColorClass,
  inactiveColorClass,
  className = '',
}: DotMatrixDigitsProps) {
  return (
    <div className={`flex items-center justify-center ${digitGapClass} select-none ${className}`}>
      {text.split('').map((ch, idx) => {
        const isColon = ch === ':';
        return (
          <MatrixDigit
            key={`${idx}-${ch}`}
            char={ch}
            isColon={isColon}
            dotSizeClass={dotSizeClass}
            gapClass={gapClass}
            activeColorClass={activeColorClass}
            colonColorClass={colonColorClass}
            inactiveColorClass={inactiveColorClass}
          />
        );
      })}
    </div>
  );
}

interface DotMatrixClockProps {
  time?: Date;
  use24Hour?: boolean;
}

export default function DotMatrixClock({ time = new Date(), use24Hour = true }: DotMatrixClockProps) {
  const rawHour = time.getHours();
  const displayHour = use24Hour ? rawHour : (rawHour % 12 || 12);
  const hours = String(displayHour).padStart(2, '0');
  const minutes = String(time.getMinutes()).padStart(2, '0');
  const ampm = rawHour >= 12 ? 'PM' : 'AM';
  const dayName = time.toLocaleDateString('en-US', { weekday: 'short' }).toUpperCase();
  const monthName = time.toLocaleDateString('en-US', { month: 'short' }).toUpperCase();
  const dateNum = time.getDate();

  return (
    <div className="flex flex-col items-center justify-center select-none w-full max-w-md px-2">
      {/* 5x7 LED Dot Matrix Display - Raw, Borderless & Floating on OLED Black */}
      <div className="flex items-center justify-center py-2 w-full">
        <DotMatrixDigits
          text={`${hours}:${minutes}`}
          dotSizeClass="w-1.5 h-1.5 sm:w-2 sm:h-2 md:w-2.5 md:h-2.5"
          gapClass="gap-1 sm:gap-1.5"
          digitGapClass="gap-2.5 sm:gap-3.5 md:gap-4"
        />
      </div>

      {/* Bottom Sub-Info: Monospace Date + Day */}
      <div className="flex items-center gap-2.5 mt-4 text-xs font-mono text-white/50 tracking-widest uppercase">
        <span className="text-white/80 font-semibold">{dayName}</span>
        <span>•</span>
        <span>{monthName} {dateNum}</span>
        {!use24Hour && (
          <>
            <span>•</span>
            <span className="text-[#FA2D48] font-bold">{ampm}</span>
          </>
        )}
      </div>
    </div>
  );
}
