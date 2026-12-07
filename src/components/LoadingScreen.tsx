import React, { useEffect, useRef, useState } from 'react';
import { cn } from '@/lib/utils';

interface LoadingScreenProps {
  onLoaded?: () => void;
  minDuration?: number; // ms to display
}

/**
 * Luxury Apple-Caliber Splash Transition.
 */
export default function LoadingScreen({ onLoaded, minDuration = 800 }: LoadingScreenProps) {
  const [stage, setStage] = useState<'visible' | 'exiting' | 'finished'>('visible');
  const onLoadedRef = useRef(onLoaded);
  onLoadedRef.current = onLoaded;

  useEffect(() => {
    const initialSplash = document.getElementById('initial-splash');
    if (initialSplash) {
      initialSplash.remove();
    }

    let finishTimer: ReturnType<typeof setTimeout> | null = null;
    const exitTimer = setTimeout(() => {
      setStage('exiting');
      finishTimer = setTimeout(() => {
        setStage('finished');
        onLoadedRef.current?.();
      }, 300);
    }, minDuration);

    return () => {
      clearTimeout(exitTimer);
      if (finishTimer) clearTimeout(finishTimer);
    };
  }, [minDuration]);

  if (stage === 'finished') return null;

  return (
    <div
      className={cn(
        'fixed inset-0 z-[9999] flex items-center justify-center bg-[#050507] select-none pointer-events-none transition-opacity duration-300 ease-out',
        stage === 'exiting' ? 'opacity-0' : 'opacity-100'
      )}
      style={{
        backgroundColor: '#050507',
        willChange: 'opacity',
      }}
    >
      {/* Authentic Golden VEENA Script Logo - Exact 1:1 scale & position matching native splash */}
      <img
        src="/veena-gold-logo.png"
        alt="VEENA"
        style={{
          width: '185px',
          maxWidth: '54vw',
          height: 'auto',
          marginTop: '-30px',
        }}
        className="object-contain select-none"
      />
    </div>
  );
}
