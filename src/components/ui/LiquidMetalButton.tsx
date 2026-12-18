/*
 * Adapted from Johuniq/Joly UI Liquid Metal Button.
MIT License

Copyright (c) 2025 Johuniq

Permission is hereby granted, free of charge, to any person obtaining a copy
of this software and associated documentation files (the "Software"), to deal
in the Software without restriction, including without limitation the rights
to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
copies of the Software, and to permit persons to whom the Software is
furnished to do so, subject to the following conditions:

The above copyright notice and this permission notice shall be included in all
copies or substantial portions of the Software.

THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
SOFTWARE.
*/
import { useEffect, useRef, type ButtonHTMLAttributes } from 'react';
import type { ShaderMount } from '@paper-design/shaders';
import './liquidMetalButton.css';

export function LiquidMetalButton({
  children, className, ...props
}: ButtonHTMLAttributes<HTMLButtonElement>) {
  const buttonRef = useRef<HTMLButtonElement>(null);
  const metalRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    const button = buttonRef.current;
    const metal = metalRef.current;
    if (!button || !metal) return;
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let mounted = true;
    let shader: ShaderMount | undefined;

    const updateSpeed = () => {
      shader?.setSpeed(motion.matches ? 0 : button.matches(':hover, :focus-visible') ? 1 : .6);
    };

    void import('@paper-design/shaders').then(({ liquidMetalFragmentShader, ShaderMount }) => {
      if (!mounted) return;
      shader = new ShaderMount(metal, liquidMetalFragmentShader, {
        u_colorBack: [0, 0, 0, 0],
        u_colorTint: [1, 1, 1, 1],
        u_repetition: 4,
        u_softness: .5,
        u_shiftRed: .3,
        u_shiftBlue: .3,
        u_distortion: 0,
        u_contour: 0,
        u_angle: 45,
        u_scale: 1,
        u_shape: 0,
        u_offsetX: .1,
        u_offsetY: -.1,
      }, undefined, 0, 1200, 1, 32_000);
      updateSpeed();
    }).catch(() => {
      // The static metal rim stays visible when WebGL is unavailable.
    });

    const events = ['pointerenter', 'pointerleave', 'focus', 'blur'];
    events.forEach(event => button.addEventListener(event, updateSpeed));
    motion.addEventListener('change', updateSpeed);
    return () => {
      mounted = false;
      events.forEach(event => button.removeEventListener(event, updateSpeed));
      motion.removeEventListener('change', updateSpeed);
      shader?.dispose();
    };
  }, []);

  return (
    <button ref={buttonRef} type="button" className={['veena-metal-button', className].filter(Boolean).join(' ')} {...props}>
      <span ref={metalRef} className="veena-metal-button-rim" aria-hidden="true" />
      <span className="veena-metal-button-label">{children}</span>
    </button>
  );
}
