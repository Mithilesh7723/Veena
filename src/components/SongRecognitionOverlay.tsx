import { useEffect, useRef, useState, type RefObject } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { registerBackHandler } from '@/services/backHandler';
import type { SongMatch } from '@/services/songRecognition';
import VoicePoweredOrb from './ui/VoicePoweredOrb';
import './songRecognitionOverlay.css';

export type RecognitionState =
  | { phase: 'permission' | 'matching' }
  | { phase: 'listening'; stream: MediaStream; startedAt: number; captureMs: number }
  | { phase: 'found'; match: SongMatch }
  | { phase: 'retry'; title: string; detail: string };

const waveShape = [3, 6, 4, 10, 5, 9, 15, 7, 12, 19, 10, 16, 23, 14, 19, 12, 21, 8, 16, 10, 14, 7, 11, 5, 8, 4, 6, 3, 4];

function ListeningCaption({ startedAt, captureMs }: { startedAt: number; captureMs: number }) {
  const captions = ['Play the original recording nearby.', 'Keep the music playing.', 'Listening for a match.'];
  const [caption, setCaption] = useState(0);
  useEffect(() => {
    const step = captureMs / 3;
    const timers = [0, 1].map(index => window.setTimeout(
      () => setCaption(index + 1), Math.max(0, startedAt + step * (index + 1) - performance.now()),
    ));
    return () => timers.forEach(timer => clearTimeout(timer));
  }, [startedAt, captureMs]);
  return <p key={caption} className="veena-recognition-caption" aria-hidden={caption > 0}>{captions[caption]}</p>;
}

function ListeningWave({ analyserRef, startedAt, captureMs }: {
  analyserRef: RefObject<AnalyserNode>; startedAt: number; captureMs: number;
}) {
  const waveRef = useRef<SVGGElement>(null);
  useEffect(() => {
    const wave = waveRef.current;
    if (!wave) return;
    const bars = Array.from(wave.querySelectorAll('line'));
    const bins = new Uint8Array(256);
    const heights = waveShape.map(height => height * 0.48);
    const motion = matchMedia('(prefers-reduced-motion: reduce)');
    let timer = 0;
    const draw = () => {
      const elapsed = performance.now() - startedAt;
      const progress = Math.min(1, Math.max(0, elapsed / captureMs));
      const analyser = motion.matches ? null : analyserRef.current;
      analyser?.getByteFrequencyData(bins);
      bars.forEach((bar, index) => {
        const bin = Math.max(1, Math.round(1.17 ** index));
        const energy = analyser ? Math.max(bins[bin - 1], bins[bin], bins[bin + 1]) / 255 : 0;
        const height = waveShape[index] * (0.48 + energy * 1.35);
        heights[index] += (height - heights[index]) * 0.24;
        bar.setAttribute('y1', String(24 - heights[index] / 2));
        bar.setAttribute('y2', String(24 + heights[index] / 2));
        bar.classList.toggle('veena-recognition-wave-played', (index + 1) / bars.length <= progress);
      });
      if (progress < 1) timer = window.setTimeout(draw, motion.matches ? 160 : 33);
    };
    draw();
    return () => clearTimeout(timer);
  }, [analyserRef, startedAt, captureMs]);

  return (
    <svg className="veena-recognition-wave" viewBox="0 0 232 48" aria-hidden="true">
      <g ref={waveRef}>
        {waveShape.map((height, index) => (
          <line key={index} x1={index * 8 + 4} x2={index * 8 + 4} y1={24 - height / 4} y2={24 + height / 4} />
        ))}
      </g>
    </svg>
  );
}

export default function SongRecognitionOverlay({ state, onClose, onRetry }: {
  state: RecognitionState;
  onClose: () => void;
  onRetry: () => void;
}) {
  const closeRef = useRef<HTMLButtonElement>(null);
  const analyserRef = useRef<AnalyserNode | null>(null);
  const stream = state.phase === 'listening' ? state.stream : null;
  useEffect(() => {
    if (!stream || !window.AudioContext || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    let context: AudioContext | undefined;
    try {
      context = new AudioContext();
      const analyser = context.createAnalyser();
      analyser.fftSize = 512;
      analyser.smoothingTimeConstant = 0.62;
      analyser.minDecibels = -82;
      analyser.maxDecibels = -21;
      context.createMediaStreamSource(stream).connect(analyser);
      analyserRef.current = analyser;
      void context.resume().catch(() => {});
    } catch {
      void context?.close().catch(() => {});
      return;
    }
    return () => {
      analyserRef.current = null;
      void context.close().catch(() => {});
    };
  }, [stream]);
  useEffect(() => {
    const app = document.getElementById('root');
    const previousFocus = document.activeElement;
    const wasInert = app?.inert ?? false;
    closeRef.current?.focus({ preventScroll: true });
    if (app) app.inert = true;

    const onEscape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented) return;
      event.preventDefault();
      event.stopPropagation();
      onClose();
    };
    document.addEventListener('keydown', onEscape);
    return () => {
      document.removeEventListener('keydown', onEscape);
      if (app) app.inert = wasInert;
      if (previousFocus instanceof HTMLElement) previousFocus.focus({ preventScroll: true });
    };
  }, [onClose]);

  useEffect(() => registerBackHandler(() => {
    onClose();
    return true;
  }, 280), [onClose]);

  useEffect(() => {
    if (state.phase !== 'found') return;
    const delay = matchMedia('(prefers-reduced-motion: reduce)').matches ? 0 : 620;
    const timer = window.setTimeout(onClose, delay);
    return () => window.clearTimeout(timer);
  }, [state.phase, onClose]);

  const title = state.phase === 'found' ? state.match.title
    : state.phase === 'retry' ? state.title
      : state.phase === 'matching' ? 'Finding the song'
        : state.phase === 'listening' ? 'Listening…' : 'Identify a song';
  const detail = state.phase === 'found' ? state.match.artist
    : state.phase === 'retry' ? state.detail
      : state.phase === 'permission' ? 'Allow microphone access to listen.' : '';

  return createPortal(
    <section className="veena-recognition-overlay" aria-label="Veena Search">
      <div className="veena-recognition-header">
        <span>Veena Search</span>
        <button ref={closeRef} type="button" className="veena-recognition-close" aria-label="Close song identification" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </div>
      <div className="veena-recognition-body">
        <div className="veena-recognition-visual">
          <VoicePoweredOrb analyserRef={analyserRef} matching={state.phase === 'matching'} />
          {state.phase === 'found' && (
            <svg className="veena-recognition-match-mark" viewBox="0 0 80 80" aria-hidden="true">
              <path d="M22 36v8m9-15v22m9-30v38m9-27v16m9-11v6" />
              <path className="veena-recognition-spark" d="M61 15l2.2 5.8L69 23l-5.8 2.2L61 31l-2.2-5.8L53 23l5.8-2.2z" />
            </svg>
          )}
        </div>
        <div className="veena-recognition-copy" role="status" aria-atomic="true">
          <h2>{title}</h2>
          {detail && <p>{detail}</p>}
          {state.phase === 'listening' && <ListeningCaption startedAt={state.startedAt} captureMs={state.captureMs} />}
        </div>
        <div className="veena-recognition-control">
          {state.phase === 'listening' && <ListeningWave analyserRef={analyserRef} startedAt={state.startedAt} captureMs={state.captureMs} />}
          {state.phase === 'retry' && (
            <button type="button" data-no-global-haptic="true" className="veena-recognition-action" onClick={onRetry}>Try again</button>
          )}
        </div>
      </div>
      <footer className="veena-recognition-credit">Powered by <span>Flare Acoustic Engine<sup>™</sup></span></footer>
    </section>,
    document.body,
  );
}
