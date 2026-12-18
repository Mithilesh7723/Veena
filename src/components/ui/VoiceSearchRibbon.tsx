import { useEffect, useRef, type RefObject } from 'react';
import { Mesh, Program, Renderer, Triangle } from 'ogl';

const vertex = /* glsl */ `
  attribute vec2 position;
  varying vec2 uv;
  void main() {
    uv = position * .5 + .5;
    gl_Position = vec4(position, 0., 1.);
  }
`;

const fragment = /* glsl */ `
  precision mediump float;
  varying vec2 uv;
  uniform float time;
  uniform float level;

  vec3 ribbon(vec2 p, float width, float offset, float sway, vec3 tint) {
    float taper = pow(max(0., 1. - abs(p.x)), .82);
    float motion = .22 + level * .36;
    float bend = sin(p.x * 5.1 + time * sway + offset);
    float fold = sin(p.x * 9.8 - time * .9 + offset * .7) * .23;
    float spine = (bend + fold) * taper * motion;
    float distance = abs(p.y - spine);
    float bodyWidth = width * (.34 + taper * .66);
    float body = exp(-pow(distance / bodyWidth, 2.));
    float glow = exp(-distance / (bodyWidth * 3.4));
    float edge = exp(-pow(distance / (bodyWidth * .24), 2.));
    float light = .68 + .32 * sin(p.x * 3.9 - time * .7 + offset);
    return (tint * (body * .48 + glow * .44) + mix(tint, vec3(1., .95, .86), .62) * edge * .34)
      * taper * light;
  }

  void main() {
    vec2 p = uv * 2. - 1.;
    vec3 color = ribbon(p, .053, .7, 1.12, vec3(1., .68, .35));
    color += ribbon(p, .081, 2.5, .84, vec3(.53, .30, .86));
    color += ribbon(p, .047, 4.0, 1.04, vec3(.36, .67, .92));
    color += ribbon(p, .035, 5.25, .92, vec3(.94, .46, .42));
    float fade = 1. - smoothstep(.69, 1., abs(p.x));
    color *= fade * (1. - smoothstep(.76, 1., abs(p.y)));
    float alpha = min(1., max(color.r, max(color.g, color.b)));
    gl_FragColor = vec4(min(color, vec3(alpha)), alpha);
  }
`;

export default function VoiceSearchRibbon({ levelRef, processing }: {
  levelRef: RefObject<number>;
  processing: boolean;
}) {
  const stage = useRef<HTMLDivElement>(null);
  const processingRef = useRef(processing);
  processingRef.current = processing;

  useEffect(() => {
    const element = stage.current;
    if (!element) return;
    const reducedMotion = matchMedia('(prefers-reduced-motion: reduce)');
    let renderer: Renderer;
    try {
      renderer = new Renderer({ alpha: true, premultipliedAlpha: true, dpr: Math.min(devicePixelRatio || 1, 1.5) });
    } catch {
      return;
    }
    const { gl } = renderer;
    gl.clearColor(0, 0, 0, 0);
    const uniforms = { time: { value: .45 }, level: { value: 0 } };
    const geometry = new Triangle(gl);
    const program = new Program(gl, { vertex, fragment, uniforms, depthTest: false, depthWrite: false });
    const scene = new Mesh(gl, { geometry, program });
    let frame = 0;
    let previous = 0;

    const draw = (now: number) => {
      if (gl.isContextLost()) return;
      const delta = previous ? Math.min(.05, (now - previous) / 1000) : 0;
      previous = now;
      if (reducedMotion.matches) {
        uniforms.time.value = .45;
        uniforms.level.value = 0;
      } else {
        const energy = processingRef.current ? 0 : (levelRef.current ?? 0);
        const speed = energy > uniforms.level.value ? .065 : .27;
        uniforms.level.value += (energy - uniforms.level.value) * (1 - Math.exp(-delta / speed));
        uniforms.time.value += delta * (processingRef.current ? 1.12 : .72 + uniforms.level.value * .58);
      }
      renderer.render({ scene });
      if (!reducedMotion.matches) frame = requestAnimationFrame(draw);
    };
    const resize = () => {
      const { clientWidth, clientHeight } = element;
      if (!clientWidth || !clientHeight) return;
      renderer.setSize(clientWidth, clientHeight);
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(draw);
    };
    const observer = new ResizeObserver(resize);
    gl.canvas.addEventListener('webglcontextlost', () => gl.canvas.remove(), { once: true });
    element.append(gl.canvas);
    observer.observe(element);
    reducedMotion.addEventListener('change', resize);
    resize();
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
      reducedMotion.removeEventListener('change', resize);
      gl.canvas.remove();
      geometry.remove();
      program.remove();
      gl.getExtension('WEBGL_lose_context')?.loseContext();
    };
  }, [levelRef]);

  return (
    <div ref={stage} className="veena-voice-ribbon" aria-hidden="true">
      <svg viewBox="0 0 400 120" fill="none">
        <path d="M0 60Q64 61 112 42T204 60T300 64T400 60" stroke="#eac59b" />
        <path d="M0 60Q77 52 130 73T221 56T306 55T400 60" stroke="#a38cc8" />
        <path d="M0 60Q68 70 118 54T195 55T278 65T400 60" stroke="#81accf" />
      </svg>
    </div>
  );
}
