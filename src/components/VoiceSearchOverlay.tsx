import { registerPlugin, type Plugin } from '@capacitor/core';
import { engine } from '@/services/audioEngine';
import { playVoiceSearchCue } from '@/services/haptics';
import { X } from 'lucide-react';
import { useEffect, useRef, useState } from 'react';
import { registerBackHandler } from '@/services/backHandler';
import { requestMicrophone } from '@/services/songRecognition';
import { LiquidMetalButton } from './ui/LiquidMetalButton';
import VoiceSearchRibbon from './ui/VoiceSearchRibbon';
import './voiceSearchOverlay.css';

type SpeechEvent =
  | { session: number; phase: 'listening' | 'processing' }
  | { session: number; phase: 'transcript'; transcript: string }
  | { session: number; phase: 'level'; level: number };

const speech = registerPlugin<Plugin & {
  start(options: { session: number }): Promise<{ text: string }>;
  stop(options: { session: number }): Promise<void>;
  cancel(options: { session: number }): Promise<void>;
}>('VoiceSearch');
let nextSession = 0;

export default function VoiceSearchOverlay({ onClose, onSearch }: {
  onClose: () => void;
  onSearch: (query: string) => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const voiceLevel = useRef(0);
  const session = useRef(0);
  const [attempt, setAttempt] = useState(0);
  const [phase, setPhase] = useState<'starting' | 'listening' | 'processing' | 'error'>('starting');
  const [transcript, setTranscript] = useState('');
  const [error, setError] = useState('');

  useEffect(() => {
    const element = dialog.current;
    element?.showModal();
    const unregister = registerBackHandler(() => { onClose(); return true; }, 400);
    return () => { unregister(); element?.close(); };
  }, [onClose]);

  useEffect(() => {
    let canceled = false;
    const id = ++nextSession;
    session.current = id;
    voiceLevel.current = 0;
    let removeListener: (() => Promise<void>) | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    const cancel = () => {
      canceled = true;
      void speech.cancel({ session: id }).catch(() => {});
    };
    const interrupted = () => { if (document.hidden) onClose(); };
    document.addEventListener('visibilitychange', interrupted);

    async function listen() {
      try {
        const { granted } = await requestMicrophone();
        if (canceled) return;
        if (!granted) throw new Error('Allow microphone access to search by voice.');
        const listener = await speech.addListener('speech', (event: SpeechEvent) => {
          if (canceled || event.session !== id) return;
          if (event.phase === 'level') {
            voiceLevel.current = event.level;
          } else if (event.phase === 'transcript') {
            setTranscript(event.transcript);
          } else {
            if (event.phase === 'processing') voiceLevel.current = 0;
            setPhase(event.phase);
          }
        });
        if (canceled) {
          await listener.remove();
          return;
        }
        removeListener = () => listener.remove();
        timeout = setTimeout(() => {
          cancel();
          setError('Voice search timed out. Try again.');
          setPhase('error');
        }, 25_000);
        playVoiceSearchCue(engine.muted ? 0 : engine.volume);
        const { text } = await speech.start({ session: id });
        if (!canceled) onSearch(text);
      } catch (cause) {
        if (canceled) return;
        if ((cause as { code?: string } | null)?.code === 'CANCELED') {
          onClose();
          return;
        }
        setError(cause instanceof Error ? cause.message : 'Voice search is unavailable. Try again.');
        setPhase('error');
      } finally {
        voiceLevel.current = 0;
        clearTimeout(timeout);
        if (removeListener) void removeListener().catch(() => {});
        removeListener = undefined;
      }
    }
    void listen();
    return () => {
      document.removeEventListener('visibilitychange', interrupted);
      clearTimeout(timeout);
      if (removeListener) void removeListener().catch(() => {});
      removeListener = undefined;
      cancel();
    };
  }, [attempt, onClose, onSearch]);

  const headline = {
    starting: 'Opening microphone',
    listening: 'Listening…',
    processing: 'Finishing up…',
    error: 'Try voice search again',
  }[phase];

  return (
    <dialog
      ref={dialog}
      className="veena-voice-overlay"
      data-phase={phase}
      aria-labelledby="veena-voice-title"
      onCancel={(event) => { event.preventDefault(); onClose(); }}
    >
      <header className="veena-voice-header">
        <span id="veena-voice-title">Veena Search</span>
        <button type="button" className="veena-voice-close" aria-label="Close voice search" onClick={onClose}>
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <div className="veena-voice-content">
        <div className="veena-voice-stage" aria-hidden="true">
          <VoiceSearchRibbon levelRef={voiceLevel} processing={phase !== 'listening'} />
        </div>
        <h2 role="status">{headline}</h2>
        <p data-transcribed={Boolean(transcript) && phase !== 'error'}>{phase === 'error' ? error : transcript || 'Say a song, artist, album, or playlist.'}</p>
        <div className="veena-voice-controls">
          {phase === 'listening' && (
            <LiquidMetalButton onClick={() => {
              setPhase('processing');
              void speech.stop({ session: session.current }).catch(() => {});
            }}>
              Done
            </LiquidMetalButton>
          )}
          {phase === 'error' && (
            <LiquidMetalButton onClick={() => {
              setTranscript('');
              setPhase('starting');
              setAttempt(value => value + 1);
            }}>
              Try again
            </LiquidMetalButton>
          )}
        </div>
      </div>
      <footer className="veena-voice-credit">Powered by <span>Flare Acoustic Engine<sup>™</sup></span></footer>
    </dialog>
  );
}
