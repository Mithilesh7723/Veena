import { useLayoutEffect, useRef, useState, type PointerEvent } from 'react';
import { engine } from '@/services/audioEngine';
import { hapticSelection } from '@/services/haptics';

const turn = 2 * Math.PI;
const secondsPerTurn = 30;
type Drag = {
  time: number; scratch?: ReturnType<typeof engine.startVinylScratch>;
  id: number; x: number; y: number; dead: number; last: number | null;
  start: number; target: number; rotation: number; active: boolean; tick: number;
};

export function useVinylSeek(visible: boolean, playing: boolean, trackId: string | undefined,
  duration: number, progress: number, seek: (ratio: number) => void, format: (s: number) => string) {
  const [preview, setPreview] = useState<number | null>(null);
  const disc = useRef<HTMLDivElement>(null);
  const label = useRef<HTMLDivElement>(null);
  const drag = useRef<Drag | null>(null);
  const angle = useRef(0);
  const speed = useRef(0);
  const suppressClick = useRef(false);
  const frame = useRef(0);
  const wake = useRef(() => {});

  useLayoutEffect(() => {
    if (!visible) return;
    let previous = performance.now();
    const render = (now: number) => {
      frame.current = 0;
      const dt = Math.min(50, Math.max(0, now - previous));
      previous = now;
      const gesture = drag.current;
      if (gesture?.active) setPreview(gesture.target / duration);
      if (!gesture) {
        const goal = playing ? turn / 4000 : 0;
        speed.current += (goal - speed.current) * (1 - Math.exp(-dt / 105));
        if (Math.abs(speed.current - goal) < .00001) speed.current = goal;
        angle.current = (angle.current + speed.current * dt) % turn;
      }
      if (disc.current) disc.current.style.transform = 'rotate(' + angle.current + 'rad)';
      if (!gesture && (playing || speed.current)) frame.current = requestAnimationFrame(render);
    };
    wake.current = () => {
      if (!frame.current) frame.current = requestAnimationFrame(render);
    };
    wake.current();
    return () => { cancelAnimationFrame(frame.current); frame.current = 0; };
  }, [visible, playing, duration]);

  useLayoutEffect(() => {
    const cancel = () => {
      drag.current?.scratch?.stop();
      drag.current = null;
      setPreview(null);
      if (label.current) label.current.hidden = true;
      if (visible) wake.current();
    };
    cancel();
    if (!visible) return;
    const interrupt = (ev?: Event) => {
      const pe = ev as PointerEvent | undefined;
      if (pe && 'isPrimary' in pe && (!pe.isPrimary || drag.current?.id === pe.pointerId)) return;
      if (drag.current) cancel();
    };
    window.addEventListener('blur', interrupt);
    window.addEventListener('pointerdown', interrupt, true);
    document.addEventListener('visibilitychange', interrupt);
    return () => {
      window.removeEventListener('blur', interrupt);
      window.removeEventListener('pointerdown', interrupt, true);
      document.removeEventListener('visibilitychange', interrupt);
      drag.current?.scratch?.stop();
      drag.current = null;
    };
  }, [visible, trackId, duration]);

  function down(e: PointerEvent<HTMLDivElement>) {
    if (!e.isPrimary || e.button !== 0) return;
    suppressClick.current = false;
    if (!visible || !(duration > 0) || !Number.isFinite(duration)) return;
    const rect = e.currentTarget.getBoundingClientRect();
    const x = rect.left + rect.width / 2, y = rect.top + rect.height / 2;
    const dead = rect.width * .115;
    const start = progress * duration;
    e.currentTarget.setPointerCapture(e.pointerId);
    speed.current = 0;
    engine.unlockFromUserGesture();
    let scratch: ReturnType<typeof engine.startVinylScratch>;
    try { scratch = engine.startVinylScratch(); } catch { /* Seeking works without audio effects. */ }
    drag.current = { time: e.timeStamp, scratch, id: e.pointerId, x, y, dead, start, target: start, rotation: 0, active: false, tick: 0,
      last: Math.hypot(e.clientX-x, e.clientY-y) < dead ? null : Math.atan2(e.clientY-y, e.clientX-x) };
  }

  function move(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    const x = e.clientX - d.x, y = e.clientY - d.y;
    if (Math.hypot(x,y) < d.dead) { d.last = null; return; }
    const a = Math.atan2(y,x), last = d.last;
    d.last = a;
    if (last === null) return;
    // Unwrap the seam at ±π so a full turn can continue into another.
    const delta = Math.atan2(Math.sin(a-last), Math.cos(a-last));
    d.rotation += delta;
    if (!d.active && Math.abs(d.rotation) < .028) return;
    angle.current += d.active ? delta : d.rotation;
    if (!d.active) {
      if (!d.scratch) {
        try { d.scratch = engine.startVinylScratch(); } catch { /* Seeking works without audio effects. */ }
      }
    }
    if (e.type === 'pointermove') d.scratch?.move(d.rotation, e.timeStamp - d.time);
    if (!d.active) hapticSelection();
    d.time = e.timeStamp;
    d.active = suppressClick.current = true;
    d.target = Math.max(0, Math.min(duration, d.target + d.rotation * secondsPerTurn / turn));
    d.rotation = 0;
    const offset = d.target - d.start;
    const tick = Math.trunc(offset / 5);
    if (tick !== d.tick) { d.tick = tick; hapticSelection(); }
    const node = label.current;
    if (node) {
      node.hidden = false;
      const text = format(d.target) + '   ' + (offset < 0 ? '−' : '+') + Math.abs(offset).toFixed(1) + 's';
      if (node.textContent !== text) node.textContent = text;
    }
    wake.current();
  }

  function finish(e: PointerEvent<HTMLDivElement>) {
    const d = drag.current;
    if (!d || d.id !== e.pointerId) return;
    if (e.type === 'pointerup') move(e);
    d.scratch?.stop();
    drag.current = null;
    if (label.current) label.current.hidden = true;
    wake.current();
    setPreview(null);
    if (e.type === 'pointerup' && d.active) seek(d.target / duration);
  }

  return { disc, label, preview, handlers: {
    onPointerDown: down, onPointerMove: move, onPointerUp: finish,
    onPointerCancel: finish, onLostPointerCapture: finish,
    onClick: (e: React.MouseEvent) => { if (suppressClick.current) e.stopPropagation(); },
    onContextMenu: (e: React.MouseEvent) => e.preventDefault(),
  }};
}
