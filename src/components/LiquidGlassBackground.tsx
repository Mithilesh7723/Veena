import React, { useEffect, useRef, useState } from 'react';

interface LiquidGlassBackgroundProps {
  artworkUrl?: string;
  isPlaying?: boolean;
  children: React.ReactNode;
}

function extractPalette(url: string, cb: (colors: string[]) => void) {
  const img = new Image();
  img.crossOrigin = 'anonymous';
  img.onload = () => {
    const canvas = document.createElement('canvas');
    canvas.width = 8;
    canvas.height = 8;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(img, 0, 0, 8, 8);
    const data = ctx.getImageData(0, 0, 8, 8).data;

    // Sample 4 dominant-ish colours from corners
    const sample = (px: number) => {
      const i = px * 4;
      return `${data[i]},${data[i + 1]},${data[i + 2]}`;
    };

    cb([
      `rgb(${sample(0)})`,       // top-left
      `rgb(${sample(7)})`,       // top-right
      `rgb(${sample(56)})`,      // bottom-left
      `rgb(${sample(63)})`,      // bottom-right
    ]);
  };
  img.onerror = () => cb([]);
  img.src = url;
}

export default function LiquidGlassBackground({
  artworkUrl,
  isPlaying,
  children,
}: LiquidGlassBackgroundProps) {
  const [palette, setPalette] = useState<string[]>([]);
  const prevUrl = useRef('');

  useEffect(() => {
    if (!artworkUrl || artworkUrl === prevUrl.current) return;
    prevUrl.current = artworkUrl;
    extractPalette(artworkUrl, (colors) => {
      setPalette(colors);
    });
  }, [artworkUrl]);

  const [c0, c1, c2, c3] = palette.length >= 4
    ? palette
    : ['rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)', 'rgba(0,0,0,0)'];

  return (
    <div className="relative w-full h-full overflow-hidden bg-[#070709]">
      {/* Deep obsidian base */}
      <div className="absolute inset-0 bg-gradient-to-br from-[#070709] via-[#0c0c12] to-[#070709]" />

      {/* Dynamic ambient blobs from album colors */}
      <div
        className="absolute inset-0 transition-all duration-[2000ms] ease-in-out pointer-events-none"
        aria-hidden="true"
      >
        {/* Primary color blob — top right */}
        <div
          className="absolute -top-1/4 -right-1/4 w-[70%] aspect-square rounded-full blur-[120px] animate-ambient-pulse"
          style={{
            background: c0,
            opacity: artworkUrl ? 0.22 : 0.08,
            animationDelay: '0ms',
          }}
        />
        {/* Secondary blob — bottom left */}
        <div
          className="absolute -bottom-1/3 -left-1/4 w-[65%] aspect-square rounded-full blur-[100px] animate-ambient-pulse"
          style={{
            background: c2,
            opacity: artworkUrl ? 0.18 : 0.06,
            animationDelay: '3500ms',
          }}
        />
        {/* Accent blob — center, beat-reactive */}
        <div
          className="absolute top-1/3 left-1/3 w-[40%] aspect-square rounded-full blur-[80px] animate-ambient-pulse"
          style={{
            background: c1,
            opacity: artworkUrl ? (isPlaying ? 0.14 : 0.08) : 0.04,
            animationDelay: '1800ms',
            transform: isPlaying ? 'scale(1.08)' : 'scale(1)',
            transition: 'transform 0.6s ease-out',
          }}
        />
        {/* Deep violet foundation */}
        <div
          className="absolute top-0 left-0 w-full h-full"
          style={{
            background: 'radial-gradient(ellipse 100% 100% at 50% 100%, rgba(80,20,120,0.12) 0%, transparent 70%)',
          }}
        />
        {/* Gold shimmer — VEENA signature */}
        <div
          className="absolute top-0 left-0 w-full h-full"
          style={{
            background: 'radial-gradient(ellipse 60% 40% at 85% 15%, rgba(212,175,55,0.07) 0%, transparent 70%)',
          }}
        />
      </div>

      {/* Fine grain overlay for luxury texture */}
      <div
        className="absolute inset-0 opacity-[0.03] pointer-events-none"
        style={{
          backgroundImage: `url("data:image/svg+xml,%3Csvg viewBox='0 0 256 256' xmlns='http://www.w3.org/2000/svg'%3E%3Cfilter id='noise'%3E%3CfeTurbulence type='fractalNoise' baseFrequency='0.9' numOctaves='4' stitchTiles='stitch'/%3E%3C/filter%3E%3Crect width='100%25' height='100%25' filter='url(%23noise)' opacity='1'/%3E%3C/svg%3E")`,
          backgroundRepeat: 'repeat',
          backgroundSize: '256px 256px',
          mixBlendMode: 'overlay',
        }}
      />

      {/* Content */}
      <div className="relative z-10 w-full h-full">
        {children}
      </div>
    </div>
  );
}
