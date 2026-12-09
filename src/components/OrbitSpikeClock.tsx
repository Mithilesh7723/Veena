import React, { useEffect, useState, useRef } from 'react';
import { cn } from '@/lib/utils';

interface OrbitSpikeClockProps {
  className?: string;
  size?: number; // Size in px
  use24Hour?: boolean;
}

export default function OrbitSpikeClock({ className, size, use24Hour = true }: OrbitSpikeClockProps) {
  const [time, setTime] = useState(() => new Date());
  
  // Continuous rotation angles to ensure seamless monotonic ticking without rewind glitches
  const [secAngle, setSecAngle] = useState(() => new Date().getSeconds() * 6);
  const [minAngle, setMinAngle] = useState(() => new Date().getMinutes() * 6 + (new Date().getSeconds() / 60) * 6);
  const prevSecRef = useRef(new Date().getSeconds());
  const prevMinRef = useRef(new Date().getMinutes());
  const minSweepRef = useRef(0);

  useEffect(() => {
    const interval = setInterval(() => {
      const now = new Date();
      setTime(now);

      const currentSec = now.getSeconds();
      const currentMin = now.getMinutes();

      // Calculate forward-only angle deltas
      let secDelta = currentSec - prevSecRef.current;
      if (secDelta < 0) secDelta += 60; // crossed 59 -> 0
      if (secDelta > 0) {
        setSecAngle((prev) => prev + secDelta * 6);
        prevSecRef.current = currentSec;
      }

      let minDelta = currentMin - prevMinRef.current;
      if (minDelta < 0) minDelta += 60;
      if (minDelta > 0 || secDelta > 0) {
        if (minDelta > 0) minSweepRef.current += 1;
        setMinAngle(currentMin * 6 + (currentSec / 60) * 6 + minSweepRef.current * 360);
        prevMinRef.current = currentMin;
      }
    }, 1000);

    return () => clearInterval(interval);
  }, []);

  const rawHours = time.getHours();
  const hours = use24Hour ? rawHours : (rawHours % 12 || 12);
  const ampm = rawHours >= 12 ? 'PM' : 'AM';
  const minutes = time.getMinutes();

  // Spikes array from 0 to 59
  const spikes = Array.from({ length: 60 }, (_, i) => i);

  return (
    <div
      className={cn(
        'relative flex items-center justify-center select-none overflow-hidden font-["Comfortaa",cursive]',
        className
      )}
      style={{
        // Dynamic clock size variable (fluidly responsive across any aspect ratio)
        ['--clock-size' as any]: size ? `${size}px` : 'min(280px, 60vh, 42vw)',
        width: 'var(--clock-size)',
        height: 'var(--clock-size)',
      }}
    >
      {/* ── 1. OUTER ROTATING SECONDS DIAL ──────────────────────── */}
      <div
        className="absolute inset-0 m-auto transition-transform duration-1000 ease-linear pointer-events-none"
        style={{
          ['--dail-size' as any]: 'calc((var(--clock-size) / 2) - 12px)',
          transform: `rotate(${-secAngle}deg)`,
          width: 'var(--clock-size)',
          height: 'var(--clock-size)',
        }}
      >
        {spikes.map((s) => {
          const isFifth = s % 5 === 0;
          const spikeRotate = s * 6;
          // Number counter-rotation to keep digits upright
          const textRotate = secAngle - spikeRotate;
          const screenAngle = ((spikeRotate - secAngle) % 360 + 360) % 360;
          const underCapsule = screenAngle <= 20 || screenAngle >= 340;

          return (
            <i
              key={`sec-${s}`}
              className={cn(
                'absolute inset-0 m-auto not-italic z-[5] pointer-events-none transition-opacity duration-300',
                underCapsule && 'opacity-0',
                isFifth ? 'w-[10px] h-[1.5px] bg-white' : 'w-[6px] h-[1px] bg-white/40'
              )}
              style={{
                transformOrigin: '50% 50%',
                transform: `rotate(${spikeRotate}deg) translateX(var(--dail-size))`,
                boxShadow: isFifth ? '-6px 0 rgba(255, 255, 255, 0.7)' : undefined,
              }}
            >
              {isFifth && (
                <span
                  className="absolute text-[13px] sm:text-[14px] font-black text-white/90 transition-transform duration-1000 ease-linear pointer-events-none"
                  style={{
                    right: '18px',
                    top: '-9px',
                    transform: `rotate(${textRotate}deg)`,
                    lineHeight: '18px',
                  }}
                >
                  {s.toString().padStart(2, '0')}
                </span>
              )}
            </i>
          );
        })}
      </div>

      {/* ── 2. INNER ROTATING MINUTES DIAL (Clean precision ticks without number crumble) ── */}
      <div
        className="absolute inset-0 m-auto transition-transform duration-1000 ease-linear pointer-events-none"
        style={{
          ['--dail-size' as any]: 'calc((var(--clock-size) / 2) - 52px)',
          transform: `rotate(${-minAngle}deg)`,
          width: 'var(--clock-size)',
          height: 'var(--clock-size)',
        }}
      >
        {spikes.map((m) => {
          const isFifth = m % 5 === 0;
          const isFifteenth = m % 15 === 0;
          const spikeRotate = m * 6;

          return (
            <i
              key={`min-${m}`}
              className={cn(
                'absolute inset-0 m-auto not-italic z-[6] pointer-events-none',
                isFifteenth
                  ? 'w-[10px] h-[2px] bg-white'
                  : isFifth
                  ? 'w-[8px] h-[1.5px] bg-white/80'
                  : 'w-[4.5px] h-[1px] bg-white/30'
              )}
              style={{
                transformOrigin: '50% 50%',
                transform: `rotate(${spikeRotate}deg) translateX(var(--dail-size))`,
                boxShadow: isFifteenth
                  ? '-4px 0 rgba(255, 255, 255, 0.6)'
                  : isFifth
                  ? '-3px 0 rgba(255, 255, 255, 0.4)'
                  : undefined,
              }}
            />
          );
        })}
      </div>

      {/* ── 3. BOLD HOUR DISPLAY (Centered at 50%, 50%) ── */}
      <div
        className="absolute inset-0 m-auto flex flex-col items-center justify-center font-black text-white tracking-tighter z-[8] select-none pointer-events-none drop-shadow-[0_0_20px_rgba(255,255,255,0.15)] text-center"
        style={{
          width: 'calc(var(--clock-size) * 0.28)',
          height: 'calc(var(--clock-size) * 0.28)',
          fontSize: 'calc(var(--clock-size) * 0.20)',
          lineHeight: 1,
        }}
      >
        <span>{hours.toString().padStart(2, '0')}</span>
        {!use24Hour && (
          <span
            className="font-mono font-semibold tracking-[0.18em] text-white/45 mt-0.5"
            style={{ fontSize: 'calc(var(--clock-size) * 0.045)' }}
          >
            {ampm}
          </span>
        )}
      </div>

      {/* ── 4. RIGHT ACTIVE MINUTE CAPSULE INDICATOR (Minute shown at start/left of arc) ── */}
      <div
        className="absolute right-0 top-0 bottom-0 my-auto z-[20] flex items-center justify-start font-black text-white select-none pointer-events-none bg-black border-2 border-white/90 border-r-0 box-border shadow-[-6px_0_14px_rgba(0,0,0,0.95)]"
        style={{
          height: 'calc(var(--clock-size) * 0.12)',
          width: 'calc(var(--clock-size) * 0.35)',
          borderRadius: '40px 0 0 40px',
          paddingLeft: 'calc(var(--clock-size) * 0.05)',
          fontSize: 'calc(var(--clock-size) * 0.088)',
          lineHeight: 1,
        }}
      >
        <span className="tracking-tight text-white font-black">
          {minutes.toString().padStart(2, '0')}
        </span>
      </div>
    </div>
  );
}
