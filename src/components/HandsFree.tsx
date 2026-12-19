import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin, type Plugin } from '@capacitor/core';
import { ChevronLeft, Settings, ShieldCheck, X } from 'lucide-react';
import { requestMicrophone } from '@/services/songRecognition';
import { engine } from '@/services/audioEngine';
import { registerBackHandler } from '@/services/backHandler';
import VoicePoweredOrb from './ui/VoicePoweredOrb';
import './songRecognitionOverlay.css';
import './assistant.css';

const wake = registerPlugin<Plugin & {
  cue(options: {name:string; level:number}): Promise<void>;
  enable(): Promise<void>;
  disable(): Promise<void>;
  resumeWake(): Promise<void>;
  reserve(options: {owner:'manual'|'search'; hold:boolean}): Promise<void>;
  status(): Promise<{state:string; enabled:boolean; granted:boolean}>;
}>('HandsFree');
const mic = registerPlugin<Plugin & {
  start(options:{session:number; locale:string; fallback:boolean}): Promise<{text:string; alternatives?:string[]}>;
  stop(options:{session:number}): Promise<void>;
  cancel(options:{session:number}): Promise<void>;
}>('VoiceSearch');

let searching = false;
export async function reserveSearchMic(hold: boolean) {
  if (Capacitor.getPlatform() !== 'android') return;
  searching = hold;
  await wake.reserve({owner:'search', hold});
}

const setupKey = 'veena.assistant.setup';
const cue = (name:string) => wake.cue({name, level:engine.muted ? 0 : engine.volume}).catch(() => {});

export default function HandsFree({onCommand, offerSetup}:{offerSetup:boolean; onCommand:(text:string, alternatives?:string[])=>boolean}) {
  const [state, setState] = useState('off');
  const [page, setPage] = useState<'setup'|'assistant'|'settings'|null>(null);
  const [caption, setCaption] = useState('');
  const [hint, setHint] = useState('');
  const [phase, setPhase] = useState<'idle'|'starting'|'listening'|'processing'>('idle');
  const [pending, setPending] = useState(false);
  const fromProfile = useRef(false);
  const screen = useRef(page);
  screen.current = page;
  const stoppedByTap = useRef(false);
  const level = useRef(0), analyser = useRef<AnalyserNode>(null);
  const command = useRef(onCommand);
  command.current = onCommand;
  const session = useRef(0), revision = useRef(0);
  const timer = useRef<number>();
  const origin = useRef<{x:number; y:number} | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const active = state === 'ready' || state === 'loading' || state === 'wake';

  function finish() {
    clearTimeout(timer.current);
    const id = session.current;
    session.current = 0;
    if (id) {
      void mic.cancel({session:id}).catch(() => {});
      engine.setVoiceListening(false);
      level.current = 0;
      void wake.reserve({owner:'manual', hold:false});
      void wake.resumeWake();
    }
    setPhase('idle');
    setCaption('');
  }

  function openSettings(profile:boolean) {
    revision.current++;
    finish();
    setPending(false);
    setHint('');
    fromProfile.current = profile;
    setPage('settings');
  }

  function back() {
    if (screen.current === 'settings' && !fromProfile.current) {
      setHint('');
      setPage('assistant');
    } else close();
  }

  async function toggleWake() {
    if (!active) { await start(true); return; }
    setPending(true);
    setHint('');
    try {
      await wake.disable();
      setState('off');
    } catch { setHint('Couldn’t stop listening. Use the Android notification.'); }
    finally { setPending(false); }
  }

  function close() {
    if (screen.current === 'setup') localStorage.setItem(setupKey,'1');
    revision.current++;
    if (session.current) void cue('off');
    finish();
    setPending(false);
    setPage(null);
  }

  async function listen(manual:boolean) {
    if (session.current || searching) {
      if (!manual) void wake.resumeWake();
      return;
    }
    stoppedByTap.current = false;
    const id = session.current = -Math.floor(performance.now()+1);
    setPage('assistant');
    setHint('');
    setPhase('starting');
    setCaption('Hello');
    try {
      if (manual) await wake.reserve({owner:'manual', hold:true});
      if (session.current !== id) return;
      engine.setVoiceListening(true);
      await cue('wake');
      if (session.current !== id) return;
      timer.current = window.setTimeout(close, 12000);
      await new Promise(resolve => setTimeout(resolve, 335));
      if (session.current !== id) return;
      const {text,alternatives} = await mic.start({session:id, locale:navigator.language || 'en-IN', fallback:false});
      if (session.current !== id) return;
      const handled = command.current(text,alternatives);
      void cue(handled ? 'done' : 'miss');
      finish();
      if (handled) {
        setCaption(text);
        timer.current = window.setTimeout(close, 950);
      } else {
        setCaption(text);
        setHint('I couldn’t do that. Try saying it another way.');
        if (!manual) timer.current = window.setTimeout(close, 3200);
      }
    } catch {
      if (session.current !== id) return;
      finish();
      if (stoppedByTap.current) { void cue('off'); return; }
      void cue('miss');
      setHint('I didn’t catch that. Tap to try again.');
      if (!manual) timer.current = window.setTimeout(close, 2400);
    }
  }

  async function start(handsFree:boolean) {
    const token = ++revision.current;
    finish();
    setPending(true);
    setHint('');
    try {
      const {granted} = await requestMicrophone();
      if (token !== revision.current) return;
      if (!granted) {
        setHint('Allow microphone access in Android settings to use voice commands.');
        return;
      }
      localStorage.setItem(setupKey,'1');
      if (handsFree) {
        setState('loading');
        await wake.enable();
        if (token === revision.current && screen.current === 'setup') setPage(null);
      } else void listen(true);
    } catch {
      if (token === revision.current) {
        if (handsFree) setState('off');
        setHint('Couldn’t start the microphone. Try again.');
      }
    } finally {
      if (token === revision.current) setPending(false);
    }
  }

  useEffect(() => {
    let alive = true, previous = 'off';
    const speech = mic.addListener('speech', e => {
      if (!session.current || session.current !== e.session) return;
      if (e.phase === 'level') level.current = e.level;
      if (e.phase === 'listening') { setPhase('listening'); setCaption('Listening…'); }
      if (e.transcript) setCaption(e.transcript);
      if (e.phase === 'processing') { setPhase('processing'); setCaption('One moment…'); }
    });
    const listener = wake.addListener('wakeState', ({state:next}) => {
      if (!alive) return;
      if (next === 'ready' && previous === 'loading') void cue('ready');
      if (next === 'error') setHint('Couldn’t start auto wake. Check your connection and microphone.');
      if (next === 'off' && previous !== 'error') void cue('off');
      previous = next;
      setState(next);
      if (next === 'wake') {
        if (screen.current === 'settings') void wake.resumeWake();
        else void listen(false);
      }
    });
    const restore = async () => {
      const status = await wake.status();
      if (!alive || document.hidden) return;
      previous = status.state;
      setState(status.state);
      if (status.enabled && status.granted && status.state === 'off') await wake.enable();
    };
    void restore().catch(() => {});
    const open = (event:Event) => {
      if (searching || session.current) return;
      origin.current = (event as CustomEvent).detail ?? null;
      setHint('');
      if (localStorage.getItem(setupKey)) {
        setPage('assistant');
        void start(false);
      } else setPage('setup');
    };
    const settings = () => openSettings(true);
    window.addEventListener('veena-assistant-settings',settings);
    window.addEventListener('veena-assistant',open);
    return () => {
      alive = false;
      revision.current++;
      finish();
      window.removeEventListener('veena-assistant-settings',settings);
      window.removeEventListener('veena-assistant',open);
      void speech.then(h=>h.remove());
      void listener.then(h=>h.remove());
    };
  },[]);

  useEffect(() => {
    if (!offerSetup || localStorage.getItem(setupKey)) return;
    const offer = () => {
      if (!document.hidden && !screen.current && !searching && !localStorage.getItem(setupKey)) setPage('setup');
    };
    offer();
    document.addEventListener('visibilitychange',offer);
    return () => document.removeEventListener('visibilitychange',offer);
  },[offerSetup]);

  useLayoutEffect(() => {
    if (!page) return;
    const el = dialog.current;
    el?.showModal();
    const point = origin.current;
    origin.current = null;
    const orb = el?.querySelector<HTMLElement>('.assistant-orb');
    if (orb && !matchMedia('(prefers-reduced-motion: reduce)').matches) {
      const rect = orb.getBoundingClientRect();
      const dx = point ? point.x - rect.left - rect.width / 2 : 0;
      const dy = point ? point.y - rect.top - rect.height / 2 : 0;
      orb.animate([
        { transform: `translate3d(${dx}px,${dy}px,0) scale(${point ? .15 : .66})` },
        { transform: 'translate3d(0,0,0) scale(1)' },
      ], { duration: 490, easing: 'cubic-bezier(.2,.74,.18,1)' });
    }
    const unregister = registerBackHandler(() => { back(); return true; }, 410);
    return () => { unregister(); el?.close(); };
  },[!!page]);

  if (!page) return null;
  const setup = page === 'setup';
  const settings = page === 'settings';
  const listening = phase === 'starting' || phase === 'listening';
  const action = listening ? 'Tap to stop' : phase === 'processing' ? 'Cancel' : 'Tap to speak';

  function toggleSpeech() {
    if (pending) return;
    const id = session.current;
    if (!id) { void start(false); return; }
    if (phase === 'listening') {
      stoppedByTap.current = true;
      // End capture and give Android a chance to return the final words.
      setPhase('processing');
      setCaption('One moment…');
      clearTimeout(timer.current);
      timer.current = window.setTimeout(finish, 1800);
      void mic.stop({session:id}).catch(() => { if (session.current === id) finish(); });
    } else {
      void cue('off');
      finish();
    }
  }
  return createPortal(
    <dialog ref={dialog} className="veena-recognition-overlay assistant-dialog" aria-label="Veena Assistant"
      onCancel={e => { e.preventDefault(); back(); }}>
      <header className="veena-recognition-header">
        {settings && !fromProfile.current ? (
          <button type="button" className="assistant-nav" aria-label="Back to assistant" onClick={back}><ChevronLeft size={22}/></button>
        ) : !settings && !setup && (
          <button type="button" className="assistant-nav" aria-label="Assistant settings" onClick={()=>openSettings(false)}><Settings size={20}/></button>
        )}
        {settings ? 'Assistant settings' : 'Veena Assistant'}
        <button className="veena-recognition-close" type="button" aria-label="Close assistant" onClick={close}><X size={19}/></button>
      </header>
      {settings ? (
        <div className="assistant-settings">
          <button type="button" className="assistant-wake" role="switch" aria-label="Auto wake"
            aria-checked={active} disabled={pending} onClick={toggleWake}>
            <span>Auto wake</span>
            <span className="assistant-switch" aria-hidden="true"><span/></span>
          </button>
          <p aria-live="polite">{state === 'loading' ? 'Getting “Hello Veena” ready…' : active
            ? 'Say “Hello Veena” or “Hey Veena”, even when the app is in the background.'
            : 'Turn this on to say “Hello Veena” or “Hey Veena” without touching your phone.'}</p>
          {hint && <p role="status" className="text-rose-200">{hint}</p>}
          <h2>What can I say?</h2>
          <p>When you hear the chime, ask in Hindi or English.</p>
          <ul>
            <li>“Play Tum Hi Ho”</li>
            <li lang="hi">“अगला गाना बजाओ”</li>
            <li>“Suggest a song”</li>
          </ul>
          <h2><ShieldCheck size={17}/> Microphone &amp; privacy</h2>
          <p>With Auto wake on, your phone listens for “Hello Veena” and “Hey Veena” even when you use other apps. Veena doesn’t save or send this background audio.</p>
          <p>Once you hear the chime, Android may send what you say to its speech service to understand your request. If you search for music, the music provider gets your search terms.</p>
          <details>
            <summary>How to control listening</summary>
            <p>You’ll need internet the first time you turn this on. Leaving the microphone on uses more battery. Similar sounds can sometimes wake Veena by mistake.</p>
            <p>Turn off Auto wake here or tap Stop listening in the Android notification. You can still use Tap to speak. To block all microphone access, change Veena’s permissions in Android settings.</p>
          </details>
        </div>
      ) : setup ? (
        <div className="assistant-intro">
          <div className="veena-recognition-visual">
            <VoicePoweredOrb analyserRef={analyser} micLevel={level} matching={false}/>
          </div>
          <h2>Enable “Hello Veena”?</h2>
          <p>Say “Hello Veena” or “Hey Veena”. When you hear the chime, ask for a song in Hindi or English.</p>
          <p>Your phone listens for those two phrases in the background. That audio stays on your phone. After the chime, Android may use the internet to understand you.</p>
          <p className="assistant-tip">Change this anytime in Settings → Veena Assistant.</p>
          {hint && <p role="status" className="text-rose-200">{hint}</p>}
          <button disabled={pending} className="assistant-choice primary w-full" onClick={()=>void start(true)}>Enable Hello Veena</button>
          <button disabled={pending} className="assistant-choice w-full text-white/80" onClick={close}>Not now</button>
        </div>
      ) : <>
      <div className="assistant-panel">
        <div className="veena-recognition-visual assistant-orb">
          <button type="button" className="assistant-orb-hit" aria-label={action}
            disabled={pending} onClick={toggleSpeech} />
          <VoicePoweredOrb analyserRef={analyser} micLevel={level} matching={phase === 'processing'}/>
        </div>
        <div className="veena-recognition-copy" aria-live="polite">
          <h2>{caption || (state==='loading' ? 'Getting “Hello Veena” ready…' : 'What shall we play?')}</h2>
          <p>“Play Tum Hi Ho”  ·  “अगला गाना”</p>
        </div>
        {hint && <p role="status" className="mt-3 text-sm text-rose-200">{hint}</p>}
      </div>
      <div className="mx-auto w-full max-w-sm pb-8">
          <button type="button" disabled={pending} className="assistant-speak" data-listening={listening}
            onClick={toggleSpeech}>
            <span className="assistant-rim" aria-hidden="true" />
            <svg aria-hidden="true" width="20" height="20" viewBox="0 0 24 24" fill="none">
              {phase !== 'idle' ? <rect x="5" y="5" width="14" height="14" rx="4" fill="currentColor"/> :
                <path d="M2 11v2m4-6v10m4-14v18m4-12v6m4-10v14m4-9v4"
                  stroke="currentColor" strokeWidth="1.85" strokeLinecap="round"/>}
            </svg>
            {action}
          </button>
      </div>
      </>}
      <footer className="veena-recognition-credit">Powered by <span>Flare Intelligence<sup>™</sup></span></footer>
    </dialog>,document.body);
}
