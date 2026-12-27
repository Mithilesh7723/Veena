import './popupGlass.css';
import { useLayoutEffect, useRef } from 'react';
import { createPortal } from 'react-dom';

import { registerBackHandler } from '@/services/backHandler';

export type ConsentRequest = 'cloud' | 'inApp' | 'background';

export default function AssistantConsent({ request, accept, cancel }: {
  request: ConsentRequest; accept: () => void; cancel: () => void;
}) {
  const ref = useRef<HTMLDialogElement>(null);
  const dismiss = useRef(cancel);
  dismiss.current = cancel;
  useLayoutEffect(() => {
    const sheet = ref.current!;
    sheet.showModal();
    const unregister = registerBackHandler(() => { dismiss.current(); return true; }, 450);
    return () => { unregister(); sheet.close(); };
  }, []);
  const cloud = request === 'cloud';
  const background = request === 'background';
  return createPortal(
    <dialog ref={ref} className="veena-consent veena-glass" aria-labelledby="consent-heading" aria-describedby="consent-detail"
      onCancel={e=>{e.preventDefault(); cancel();}}
      onClick={e=>{if(e.target===e.currentTarget)cancel();}}>
      <div>
        <div className="consent-mark" aria-hidden="true"><VeenaMark wake={!cloud}/></div>
        <h2 id="consent-heading">{cloud ? 'Turn on Ask Veena?' :
          background ? 'Listen in the background?' : 'Turn on Veena Wake?'}</h2>
        <div id="consent-detail">
          {cloud ? <>
            <p>After you tap or say the wake phrase, OpenAI receives your spoken request. OpenAI or Gemini may use playback details and up to ten recent exchanges to answer.</p>
            <p>Veena Voice uses AI-generated speech. Requests may be reviewed. Avoid private details.</p>
          </> : <>
            <p>Veena uses your microphone {background ? 'while you use other apps or your screen is off' : 'while the app is open'}. This uses extra battery.</p>
            <p>“Hey Veena” and “Hello Veena” are detected on your phone. Veena never saves or sends that background audio.</p>
            <p>After the chime, speech recognition and search may go online. AI answers are available only when Ask Veena is on.</p>
          </>}
        </div>
        <div className="consent-actions">
          <button type="button" onClick={cancel}>Not now</button>
          <button type="button" className="glass-control" onClick={accept}>{cloud ? 'Enable Ask Veena' : background ? 'Enable background' : 'Enable Veena Wake'}</button>
        </div>
      </div>
    </dialog>, document.body);
}

// A plucked V-shaped string inside an open, tilted sound hole.
function VeenaMark({wake}:{wake:boolean}) {
  return <svg width="42" height="38" viewBox="0 0 48 44" fill="none" aria-hidden="true">
    <defs>
      <linearGradient id="veena-string" x1="4" y1="35" x2="42" y2="6" gradientUnits="userSpaceOnUse">
        <stop stopColor="#ad8255"/><stop offset=".34" stopColor="#ffe7bd"/>
        <stop offset=".58" stopColor="#fff7e7"/><stop offset=".8" stopColor="#c59e72"/>
        <stop offset="1" stopColor="#fff4d7"/>
      </linearGradient>
    </defs>
    <g stroke="url(#veena-string)" strokeLinecap="round">
      <path d="M8 25C3 11 24-2 36 9M40 17C45 32 22 48 10 33" strokeWidth="1.35"/>
      {wake ? <path d="M12 23Q16 23 17 19T21 24T25 20T29 22T35 21" strokeWidth="2"/> :
        <path d="M2 19C13 11 20 19 23 32C27 21 34 8 46 5C35 11 30 19 23 35C18 23 13 15 2 19Z" fill="url(#veena-string)" strokeWidth=".7"/>}
      <path d="M14 35Q24 41 34 30" strokeWidth=".75" opacity=".65"/>
    </g>
  </svg>;
}
