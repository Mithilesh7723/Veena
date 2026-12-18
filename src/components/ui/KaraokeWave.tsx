import { useEffect, useRef } from 'react';
import { engine } from '@/services/audioEngine';

export default function KaraokeWave({ playing }: { playing: boolean }) {
  const canvas = useRef<HTMLCanvasElement>(null);
  useEffect(() => {
    const node = canvas.current;
    const ctx = node?.getContext('2d');
    if (!node || !ctx) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    const gradient = ctx.createLinearGradient(0, 0, 360, 0);
    gradient.addColorStop(0, '#ff4867');
    gradient.addColorStop(.46, '#ffb899');
    gradient.addColorStop(.72, '#ffc7df');
    gradient.addColorStop(1, '#fa2d4800');
    const bins = new Uint8Array(512);
    const start = performance.now();
    let frame = 0;
    function draw(now: number) {
      if (!ctx) return;
      const moving = playing && !motion.matches;
      const elapsed = now - start;
      if (moving) engine.getAnalyser()?.getByteFrequencyData(bins);
      ctx.clearRect(0, 0, 360, 80);
      ctx.strokeStyle = gradient;
      ctx.lineCap = 'round';
      ctx.lineWidth = 4;
      for (let i = 0; i < 45; i++) {
        const x = 4 + i * 8;
        const energy = moving ? bins[2 + Math.floor(i * i / 10)] / 255 : .24;
        const crest = motion.matches ? 0 : Math.exp(-Math.pow((elapsed - i * 12 - 120) / 120, 2));
        const height = 1 + Math.sin(Math.PI * i / 45) * Math.min(35, 31 * energy * energy + 24 * crest);
        ctx.beginPath();
        ctx.moveTo(x, 40 - height);
        ctx.lineTo(x, 40 + height);
        ctx.stroke();
      }
      if (moving || (!motion.matches && elapsed < 1000)) frame = requestAnimationFrame(draw);
    }
    function restart() {
      cancelAnimationFrame(frame);
      draw(performance.now());
    }
    restart();
    motion.addEventListener('change', restart);
    return () => {
      cancelAnimationFrame(frame);
      motion.removeEventListener('change', restart);
    };
  }, [playing]);

  return <canvas ref={canvas} width={360} height={80} className="flex-1 min-w-[28px] max-w-[168px] h-9" role="img" aria-label="Karaoke enabled" />;
}
