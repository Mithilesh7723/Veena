import React, { useEffect, useState } from 'react';
import { cn } from '@/lib/utils';

interface LoadingScreenProps {
  onLoaded?: () => void;
  minDuration?: number; // ms to display
}

/**
 * Luxury Apple-Caliber Splash Transition.
 * Perfectly mirrors the Android native splash icon with zero black frame gap,
 * fluid breathing ambient glow, silky specular shimmer, and liquid glass fade-out.
 */
export default function LoadingScreen({ onLoaded, minDuration = 800 }: LoadingScreenProps) {
  const [stage, setStage] = useState<'visible' | 'exiting' | 'finished'>('visible');

  useEffect(() => {
    // Remove static HTML initial splash as soon as React mounts
    const initialSplash = document.getElementById('initial-splash');
    if (initialSplash) {
      initialSplash.remove();
    }

    const exitTimer = setTimeout(() => {
      setStage('exiting');
      setTimeout(() => {
        setStage('finished');
        onLoaded?.();
      }, 350);
    }, minDuration);

    return () => {
      clearTimeout(exitTimer);
    };
  }, [minDuration, onLoaded]);

  if (stage === 'finished') return null;

  return (
    <div
      className={cn(
        'fixed inset-0 z-[9999] flex items-center justify-center bg-[#050507] select-none pointer-events-none transition-opacity duration-350 ease-out',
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
