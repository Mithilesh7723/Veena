import { useEffect, useRef, type RefObject } from 'react';
import { Mesh, Program, Renderer, Triangle, Vec3 } from 'ogl';
import { fragment, vertex } from './voicePoweredOrbShaders';

export default function VoicePoweredOrb({ analyserRef, matching, micLevel }: { micLevel?: RefObject<number>; analyserRef: RefObject<AnalyserNode>; matching: boolean }) {
  const containerRef = useRef<HTMLDivElement>(null);
  const matchingRef = useRef(matching);
  matchingRef.current = matching;

  useEffect(() => {
    const container = containerRef.current;
    if (!container) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let renderer: Renderer;
    try {
      renderer = new Renderer({ alpha: true, premultipliedAlpha: true, dpr: Math.min(devicePixelRatio || 1, 1.5), antialias: false });
    } catch {
      return;
    }
    const { gl } = renderer;
    gl.clearColor(0, 0, 0, 0);
    const geometry = new Triangle(gl);
    const uniforms = {
      iTime: { value: 0 },
      iResolution: { value: new Vec3(1, 1, 1) },
      hover: { value: 0 },
      rot: { value: 0 },
    };
    const program = new Program(gl, { vertex, fragment, uniforms, depthTest: false, depthWrite: false });
    const scene = new Mesh(gl, { geometry, program });
    const samples = new Float32Array(512);
    let frame = 0;
    let last = 0;
    let time = 0;
    let level = 0;

    const draw = (now: number) => {
      if (gl.isContextLost()) return;
      const delta = last ? Math.min((now - last) / 1000, 0.05) : 0;
      last = now;
      const analyser = analyserRef.current;
      let strength = motion.matches ? 0 : micLevel?.current ?? 0;
      if (analyser && !motion.matches) {
        analyser.getFloatTimeDomainData(samples);
        for (const sample of samples) strength += sample * sample;
        strength = Math.min(1, Math.max(0, Math.sqrt(strength / samples.length) - 0.003) * 8);
      }
      const responseSeconds = strength > level ? 0.06 : 0.24;
      level += (strength - level) * (1 - Math.exp(-delta / responseSeconds));
      time += motion.matches ? 0 : delta * (matchingRef.current ? 1.45 : 0.68 + level * 0.75);
      uniforms.iTime.value = time;
      uniforms.hover.value = motion.matches ? 0 : level;
      uniforms.rot.value = time * 0.32;
      renderer.render({ scene });
      if (!motion.matches) frame = requestAnimationFrame(draw);
    };
    const resize = () => {
      const { clientWidth: width, clientHeight: height } = container;
      if (!width || !height) return;
      renderer.setSize(width, height);
      uniforms.iResolution.value.set(gl.canvas.width, gl.canvas.height, 1);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    gl.canvas.addEventListener('webglcontextlost', () => gl.canvas.remove(), { once: true });
    container.append(gl.canvas);
    const observer = new ResizeObserver(resize);
    observer.observe(container);
    motion.addEventListener('change', resize);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      motion.removeEventListener('change', resize);
      gl.canvas.remove();
      geometry.remove();
      program.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [analyserRef, micLevel]);

  return <div ref={containerRef} className="veena-recognition-orb" aria-hidden="true" />;
}
