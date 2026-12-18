import { useEffect, useRef } from 'react';
import './karaokeEntrance.css';

export default function KaraokeEntrance({ closing, pending, onFinish }: { closing: boolean; pending: boolean; onFinish: () => void }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  const finish = useRef(onFinish);
  finish.current = onFinish;
  const waiting = useRef(pending);
  waiting.current = pending;

  useEffect(() => {
    const surface = canvas.current!;
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    const duration = closing ? 1500 : 2450;
    const layer = surface.parentElement!;
    const fade = layer.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, fill: 'both' });
    let timeout: number;
    const leave = () => {
      if (waiting.current) {
        timeout = window.setTimeout(leave, 100);
        return;
      }
      fade.reverse();
      timeout = window.setTimeout(() => finish.current(), 190);
    };
    timeout = window.setTimeout(leave, duration - 190);
    const ctx = surface.getContext('2d');
    let frame = 0;
    if (ctx && !reduced) {
      const scale = Math.min(devicePixelRatio, 1.5);
      const w = surface.width = Math.round(surface.clientWidth * scale);
      const h = surface.height = Math.round(surface.clientHeight * scale);
      const unit = Math.min(w, h);
      const light = ctx.createLinearGradient(0, 0, w, h);
      light.addColorStop(0, '#9b72ff');
      light.addColorStop(.42, '#ff486f');
      light.addColorStop(.62, '#ffce94');
      light.addColorStop(1, '#c461ff');
      ctx.strokeStyle = light;
      ctx.lineWidth = scale;
      const start = performance.now();
      const draw = (now: number) => {
        const progress = Math.max(0, (now - start) / duration);
        const t = closing ? 1 - Math.min(1, progress) : waiting.current ? Math.min(.6, progress) : Math.min(1, progress);
        ctx.clearRect(0, 0, w, h);
        // Offset each contour in phase to form a single twisting ribbon of light.
        for (let i = 0; i < 32; i++) {
          const depth = i / 32;
          const radius = unit * (.08 + .34 * (1 - Math.exp(-8 * t)) + .12 * depth + 6 * Math.max(0, t - .68) ** 2);
          ctx.globalAlpha = .12 + .52 * Math.sin(Math.PI * depth) ** 4;
          ctx.beginPath();
          for (let j = 0; j <= 144; j++) {
            const angle = j * Math.PI / 72;
            const r = radius * (1 + .13 * Math.sin(3 * angle + 5 * progress + depth * 2)
              + .055 * Math.cos(5 * angle - 4 * t + depth));
            ctx.lineTo(w / 2 + r * Math.cos(angle), h / 2 + r * Math.sin(angle));
          }
          ctx.stroke();
        }
        if (progress < 1 || waiting.current) frame = requestAnimationFrame(draw);
      };
      frame = requestAnimationFrame(draw);
    }
    return () => {
      clearTimeout(timeout);
      cancelAnimationFrame(frame);
      fade.cancel();
    };
  }, [closing]);

  return (
    <div className="absolute inset-0 z-[150] grid place-items-center touch-none bg-[radial-gradient(ellipse_at_center,#401527_0%,#140b18_40%,#040305_78%)]">
      <canvas ref={canvas} aria-hidden="true" className="absolute inset-0 h-full w-full" />
      <div role="status" className="karaoke-caption" data-closing={closing}>
        <img src="/veena-gold-logo.png" alt="Veena" className="mx-auto w-24 object-contain" />
        <p className="karaoke-title">
          {closing ? 'Welcome back' : 'Step into'}{' '}
          <span>{closing ? 'to Veena' : 'your world'}</span>
        </p>
      </div>
      <p className="absolute bottom-[9%] text-xs tracking-wide text-white/60">
        Powered by <span className="text-white/85">Flare Acoustic Engine™</span>
      </p>
    </div>
  );
}
