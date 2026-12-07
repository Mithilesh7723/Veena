import React, { useRef, useEffect, useCallback } from 'react';
import { cn } from '@/lib/utils';

interface AudioVisualizerProps {
  analyser: AnalyserNode | null;
  mode?: 'wave' | 'spectrum' | 'orb';
  primaryColor?: string;
  accentColor?: string;
  className?: string;
  isPlaying?: boolean;
}

export default function AudioVisualizer({
  analyser,
  mode = 'wave',
  primaryColor = '#FA2D48',
  accentColor = '#FF375F',
  className,
  isPlaying = false,
}: AudioVisualizerProps) {
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const rafRef = useRef(0);

  const drawWave = useCallback((
    ctx: CanvasRenderingContext2D,
    data: Uint8Array,
    W: number,
    H: number
  ) => {
    ctx.clearRect(0, 0, W, H);
    const sliceW = W / data.length;
    let x = 0;

    // Mirrored top-bottom wave
    for (let mirror = 0; mirror < 2; mirror++) {
      const gradient = ctx.createLinearGradient(0, 0, W, 0);
      gradient.addColorStop(0, 'transparent');
      gradient.addColorStop(0.3, primaryColor + 'cc');
      gradient.addColorStop(0.7, accentColor + 'cc');
      gradient.addColorStop(1, 'transparent');

      ctx.beginPath();
      ctx.strokeStyle = gradient;
      ctx.lineWidth = mirror === 0 ? 2 : 1.5;
      ctx.lineJoin = 'round';
      ctx.lineCap = 'round';

      x = 0;
      for (let i = 0; i < data.length; i++) {
        const v = data[i] / 128.0;
        const amplitude = H * 0.35;
        const y = mirror === 0
          ? H / 2 - (v - 1) * amplitude
          : H / 2 + (v - 1) * amplitude;

        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
        x += sliceW;
      }
      ctx.stroke();
    }

    // Center shimmer line
    const shimmer = ctx.createLinearGradient(0, 0, W, 0);
    shimmer.addColorStop(0, 'transparent');
    shimmer.addColorStop(0.5, primaryColor + '22');
    shimmer.addColorStop(1, 'transparent');
    ctx.fillStyle = shimmer;
    ctx.fillRect(0, H / 2 - 0.5, W, 1);
  }, [primaryColor, accentColor]);

  const drawSpectrum = useCallback((
    ctx: CanvasRenderingContext2D,
    data: Uint8Array,
    W: number,
    H: number
  ) => {
    ctx.clearRect(0, 0, W, H);
    const barCount = Math.min(80, Math.floor(W / 4));
    const barW = (W / barCount) * 0.75;
    const gap = (W / barCount) * 0.25;

    for (let i = 0; i < barCount; i++) {
      const dataIndex = Math.floor((i / barCount) * (data.length * 0.6));
      const value = data[dataIndex] / 255;
      const barH = value * H * 0.9;
      const x = i * (barW + gap) + gap / 2;
      const y = H - barH;

      // Gradient per bar
      const g = ctx.createLinearGradient(0, y, 0, H);
      const hue = 180 + (i / barCount) * 60; // cyan to gold
      g.addColorStop(0, `hsla(${hue}, 90%, 70%, 0.95)`);
      g.addColorStop(0.6, `hsla(${hue - 20}, 80%, 55%, 0.7)`);
      g.addColorStop(1, `hsla(${hue - 40}, 70%, 40%, 0.3)`);

      ctx.fillStyle = g;
      ctx.beginPath();
      ctx.roundRect(x, y, barW, barH, [2, 2, 0, 0]);
      ctx.fill();

      // Peak indicator
      if (value > 0.1) {
        ctx.fillStyle = primaryColor + 'cc';
        ctx.fillRect(x, y - 3, barW, 2);
      }
    }
  }, [primaryColor]);

  const drawOrb = useCallback((
    ctx: CanvasRenderingContext2D,
    data: Uint8Array,
    W: number,
    H: number,
    tick: number
  ) => {
    ctx.clearRect(0, 0, W, H);
    const cx = W / 2, cy = H / 2;
    const baseR = Math.min(W, H) * 0.28;

    // Compute average amplitude
    let avg = 0;
    for (let i = 0; i < data.length; i++) avg += data[i];
    avg = avg / data.length / 255;

    const pulseR = baseR * (1 + avg * 0.4);
    const spikes = 128;

    // Outer reactive ring
    ctx.beginPath();
    for (let i = 0; i <= spikes; i++) {
      const angle = (i / spikes) * Math.PI * 2 - Math.PI / 2;
      const dataIdx = Math.floor((i / spikes) * (data.length * 0.5));
      const spike = (data[dataIdx] / 255) * baseR * 0.5;
      const r = pulseR + spike;
      const x = cx + r * Math.cos(angle);
      const y = cy + r * Math.sin(angle);
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();

    const outerGrad = ctx.createRadialGradient(cx, cy, pulseR * 0.5, cx, cy, pulseR * 1.6);
    outerGrad.addColorStop(0, primaryColor + '55');
    outerGrad.addColorStop(0.5, accentColor + '33');
    outerGrad.addColorStop(1, 'transparent');
    ctx.fillStyle = outerGrad;
    ctx.fill();

    // Core glow orb
    const coreR = baseR * (0.55 + avg * 0.25);
    const coreGrad = ctx.createRadialGradient(cx - coreR * 0.2, cy - coreR * 0.2, 0, cx, cy, coreR);
    coreGrad.addColorStop(0, '#ffffff44');
    coreGrad.addColorStop(0.3, primaryColor + 'bb');
    coreGrad.addColorStop(0.75, accentColor + '66');
    coreGrad.addColorStop(1, 'transparent');

    ctx.beginPath();
    ctx.arc(cx, cy, coreR, 0, Math.PI * 2);
    ctx.fillStyle = coreGrad;
    ctx.fill();

    // Rotating iridescent shimmer ring
    const shimmerR = coreR * 1.1;
    ctx.save();
    ctx.translate(cx, cy);
    ctx.rotate(tick * 0.008);
    ctx.translate(-cx, -cy);
    ctx.beginPath();
    ctx.arc(cx, cy, shimmerR, 0, Math.PI * 2);
    ctx.strokeStyle = primaryColor + '55';
    ctx.lineWidth = 1.5;
    ctx.setLineDash([shimmerR * 0.08, shimmerR * 0.04]);
    ctx.stroke();
    ctx.restore();
    ctx.setLineDash([]);
  }, [primaryColor, accentColor]);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext('2d');
    if (!ctx) return;

    let tick = 0;
    let cachedW = Math.max(1, Math.round(canvas.clientWidth * window.devicePixelRatio));
    let cachedH = Math.max(1, Math.round(canvas.clientHeight * window.devicePixelRatio));
    canvas.width = cachedW;
    canvas.height = cachedH;

    let ro: ResizeObserver | null = null;
    if (typeof ResizeObserver !== 'undefined') {
      ro = new ResizeObserver((entries) => {
        const rect = entries[0]?.contentRect;
        if (!rect) return;
        const dpr = window.devicePixelRatio || 1;
        cachedW = Math.max(1, Math.round(rect.width * dpr));
        cachedH = Math.max(1, Math.round(rect.height * dpr));
        if (canvas.width !== cachedW || canvas.height !== cachedH) {
          canvas.width = cachedW;
          canvas.height = cachedH;
        }
      });
      ro.observe(canvas);
    }

    const binCount = analyser?.frequencyBinCount ?? 256;
    const dataBuf = new Uint8Array(binCount);

    const draw = () => {
      const W = cachedW;
      const H = cachedH;

      if (analyser && isPlaying) {
        if (mode === 'wave') {
          analyser.getByteTimeDomainData(dataBuf);
        } else {
          analyser.getByteFrequencyData(dataBuf);
        }
      } else {
        // Idle animation — gentle breathing sine
        for (let i = 0; i < dataBuf.length; i++) {
          dataBuf[i] = 128 + Math.sin((i / dataBuf.length) * Math.PI * 4 + tick * 0.04) * (isPlaying ? 30 : 8);
        }
      }

      if (mode === 'wave') drawWave(ctx, dataBuf, W, H);
      else if (mode === 'spectrum') drawSpectrum(ctx, dataBuf, W, H);
      else drawOrb(ctx, dataBuf, W, H, tick);

      tick++;
      rafRef.current = requestAnimationFrame(draw);
    };

    draw();
    return () => {
      cancelAnimationFrame(rafRef.current);
      if (ro) ro.disconnect();
    };
  }, [analyser, mode, isPlaying, drawWave, drawSpectrum, drawOrb]);

  return (
    <canvas
      ref={canvasRef}
      className={cn('w-full h-full block', className)}
      aria-hidden="true"
    />
  );
}
