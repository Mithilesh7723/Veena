import {catalogIntent,asksAnother,constrainPick,isResume,localPick,requestedSource,type Choice,type PickMusic} from '@/services/assistant/collection';
import {loadCollection} from '@/services/assistant/loadCollection';
import {directControl,staleActions,wantsTaste} from '@/services/assistant/routing';
import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { Capacitor, registerPlugin, type Plugin } from '@capacitor/core';
import { ChevronLeft, Settings, ShieldCheck, X } from 'lucide-react';
import { requestMicrophone } from '@/services/songRecognition';
import { afterIntroduction, changesMusic } from '@/services/assistant/moodConversation';
import { dockTranscript, recognizedPlan, type AssistantAction } from '@/services/assistantCommand';
import { configureFlare, checkFlare, askFlare, validateReply, playReply } from '@/services/assistant/flare';
import { engine } from '@/services/audioEngine';
import { registerBackHandler } from '@/services/backHandler';
import VoicePoweredOrb from './ui/VoicePoweredOrb';
import './songRecognitionOverlay.css';
import './assistant.css';

const wake = registerPlugin<Plugin & {
  cue(options: {name:string; level:number}): Promise<void>;
  enable(options:{inApp:boolean;background:boolean}): Promise<void>;
  disable(): Promise<void>;
  resumeWake(): Promise<void>;
  reserve(options: {owner:'manual'|'search'; hold:boolean}): Promise<void>;
  renderPanel(data:{open:boolean;phase:string;text:string;message:string}):Promise<void>;
  foreground():Promise<void>;
  openWakeSettings():Promise<void>;
  status(): Promise<{canOpen:boolean;inApp:boolean;background:boolean;state:string; enabled:boolean; granted:boolean}>;
}>('HandsFree');
const mic = registerPlugin<Plugin & {
  start(options:{session:number; locale:string; fallback:boolean; hints?:string[]; assistant:boolean}): Promise<{text:string; alternatives?:string[]}>;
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

import {loadListeningTaste} from '@/services/recommendationEngine';
async function listeningSummary(){
  const {weights,allowed}=await loadListeningTaste();
  const top=(prefix:string)=>[...weights].filter(([label,w])=>label.startsWith(prefix)&&w>0)
    .sort((a,b)=>b[1]-a[1]).slice(0,4).map(([key])=>key.slice(prefix.length,prefix.length+40));
  return {artists:top('artist:'),styles:top('style:'),languages:[...allowed].slice(0,5)};
}

export default function HandsFree({onCommand, onPrepare, offerSetup,onCollection,screenName,autoQueue}:{onCollection:(choice:Choice)=>boolean;screenName:string;autoQueue:boolean;onPrepare:(cmd:AssistantAction,signal?:AbortSignal,catalog?:ReturnType<typeof catalogIntent>,spoken?:string)=>Promise<{title:string;play:()=>boolean}|null>;offerSetup:boolean; onCommand:(plan:AssistantAction[])=>boolean}) {
  const [state, setState] = useState('off');
  const [page, setPage] = useState<'setup'|'assistant'|'settings'|'overlay'|null>(null);
  const [caption, setCaption] = useState('');
  const [hint, setHint] = useState('');
  const [phase, setPhase] = useState<'idle'|'starting'|'listening'|'processing'|'speaking'>('idle');
  const [pending, setPending] = useState(false);
  const [canOpen,setCanOpen]=useState(true);
  useEffect(()=>{
    localStorage.removeItem('flare.token');
    const refresh=()=>{void wake.status().then(s=>setCanOpen(s.canOpen)).catch(()=>{});};
    refresh();
    window.addEventListener('focus',refresh);
    return ()=>window.removeEventListener('focus',refresh);
  },[]);
  const [cloud,setCloud] = useState(()=>localStorage.getItem('flare.enabled')==='1');
  const [spoken,setSpoken] = useState(()=>localStorage.getItem('flare.voice.sarvam-elevenlabs')==='1');
  const [personal,setPersonal]=useState(()=>localStorage.getItem('flare.taste')==='1');
  const [keyStatus,setKeyStatus]=useState('');
  const library=useRef<{until:number;pick?:PickMusic;options?:string[];played:string[]}>({until:0,played:[]});
  const lastAction=useRef<{type:string;until:number}>();
  const playCollection=useRef(onCollection);
  playCollection.current=onCollection;
  function remember(choice:Choice,previous:string[]){
    if(!playCollection.current(choice))return false;
    lastAction.current={type:'play '+choice.pick.source,until:Date.now()+90000};
    library.current={until:Date.now()+90000,pick:choice.pick,played:[...previous,choice.tracks[0].id].slice(-12)};
    return true;
  }
  const prepare=useRef(onPrepare);
  prepare.current=onPrepare;
  const pendingTurn=useRef<AbortController|null>(null);
  const capturing=useRef(0);
  const [transcript,setTranscript]=useState('');
  const [reply,setReply] = useState('');
  const memory = useRef<{until:number;turns:{question:string;answer:string}[]}>({until:0,turns:[]});
  const voice = useRef<AudioContext|null>(null);
  const disposeVoice=useRef<number>();
  function releaseVoice(){
    clearTimeout(disposeVoice.current);
    const ctx=voice.current;
    voice.current=null;
    if(ctx && ctx.state!=='closed')void ctx.close().catch(()=>{});
  }
  const fromProfile = useRef(false);
  const screen = useRef(page);
  screen.current = page;
  const stoppedByTap = useRef(false);
  const level = useRef(0), analyser = useRef<AnalyserNode|null>(null);
  const command = useRef(onCommand);
  command.current = onCommand;
  const session = useRef(0), revision = useRef(0);
  const timer = useRef<number>();
  const origin = useRef<{x:number; y:number} | null>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  const [modes,setModes]=useState({inApp:false,background:false});

  const floating=useRef(false);
  const panelTap=useRef<()=>void>(()=>{});
  useEffect(()=>{
    if(!floating.current)return;
    void wake.renderPanel({open:page==='assistant',phase,text:transcript,
      message:hint||reply||(caption===transcript?'Done':caption)||'Tap to speak'}).catch(()=>{});
    if(page!=='assistant')floating.current=false;
  },[page,phase,transcript,reply,caption,hint]);
  function execute(actions:AssistantAction[]){
    const handled=command.current(actions);
    if(handled)lastAction.current={type:actions.map(a=>a.type).join(', '),until:Date.now()+90000};
    if(handled && floating.current && actions.some(a=>a.type==='open'||a.type==='find'||a.type==='playlist')){
      floating.current=false;
      void wake.foreground().catch(()=>{});
    }
    return handled;
  }

  function finish() {
    pendingTurn.current?.abort();pendingTurn.current=null;
    capturing.current=0;
    if(voice.current){
      clearTimeout(disposeVoice.current);
      void voice.current.suspend().catch(()=>{});
      disposeVoice.current=window.setTimeout(releaseVoice,20000);
    }
    analyser.current=null;

    setReply('');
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
    setKeyStatus('');
    setPage('settings');
  }

  function back() {
    if (screen.current === 'settings' && !fromProfile.current) {
      setHint('');
      setPage('assistant');
    } else close();
  }

  async function toggleWake(key:'inApp'|'background') {
    const next={...modes,[key]:!modes[key]};
    if(next[key]){await start(true,next);return;}
    setPending(true);setHint('');
    try{
      if(next.inApp||next.background)await wake.enable(next);
      else await wake.disable();
      setModes(next);
    }catch{setHint('Couldn’t change voice wake. Please try again.');}
    finally{setPending(false);}
  }

  function close() {

    if (screen.current === 'setup') localStorage.setItem(setupKey,'1');
    revision.current++;
    if (session.current) void cue('off');
    finish();
    setPending(false);
    setPage(null);
  }

  async function enableCloud(enabled:boolean) {
    if(enabled){
      try {await checkFlare();}
      catch {
        try{await configureFlare();}
        catch{setHint('Ask Veena needs a personal Gemini key. You can still use basic voice controls.');return;}
      }
    }
    localStorage.setItem('flare.enabled',enabled?'1':'0');
    if(!enabled){
      memory.current={until:0,turns:[]};library.current={until:0,played:[]};
      setSpoken(false);
      localStorage.removeItem('flare.voice.sarvam-elevenlabs');
    }
    setCloud(enabled);
    setHint('');
  }

  async function ask(text:string,id:number,manual:boolean,preview=false,alternatives:string[]=[],track=engine.currentTrack,revisionAtStart=engine.selectionRevision){
    clearTimeout(timer.current);

    const stale=(plan:AssistantAction[])=>staleActions(plan,engine.currentTrack?.id!==track?.id,engine.selectionRevision!==revisionAtStart);
    const turn=pendingTurn.current=new AbortController();
    const current=()=>session.current===id&&!turn.signal.aborted;
    const wantsVoice=localStorage.getItem('flare.voice.sarvam-elevenlabs')==='1' && !engine.muted;
    setPhase('processing');
    setCaption('One moment…');
    setReply('');
    setTranscript(preview?'':text);
    engine.setVoiceListening(false);
    timer.current=window.setTimeout(()=>{if(current())finish()},55000);
    try{
      const catalog=catalogIntent(text)||(asksAnother(text)&&(!library.current.pick||library.current.until<=Date.now())?'different':undefined);
      if(catalog){
        library.current={until:0,played:[]};
        memory.current={until:0,turns:[]};
        lastAction.current=undefined;
      }
      const recent=library.current.until>Date.now()?library.current:undefined;
      const player={catalog,soundtrackAction:'play:Soundtrack <work title> for songs from a show, movie or album; artist:<name> for a performer',lastAction:lastAction.current&&lastAction.current.until>Date.now()?lastAction.current.type:undefined,state:!track?'empty':engine.isPlaying?'playing':'paused',position:Math.floor(engine.currentTime),
        screen:screenName,upNext:Math.max(0,engine.queue.length-engine.queueIndex-1),shuffle:engine.shuffle,
        repeat:engine.repeat,autoQueue,karaoke:engine.karaokeEnabled,
        source:engine.queue[engine.queueIndex]?.assistantSource||engine.queue[engine.queueIndex]?.queueOrigin,hasTrack:!!track};
      const metadata=(personal&&wantsTaste(text)||/(?:this (?:track|song|singer|artist)|like this|similar to|ऐसा ही|इस जैसा|who (?:sings|sang)|what.s playing|is gaane|ye gaana|इस गाने|ये गाना)/i.test(text)) && track
        ? JSON.stringify({song:track.title,artist:track.artist,album:track.album,genre:track.genre,language:track.language}).slice(0,220):'';
      const turns=memory.current.until>Date.now()?memory.current.turns:[];
      const preferences=!preview && wantsTaste(text,turns.at(-1)?.answer) && localStorage.getItem('flare.taste')==='1'
        ? await listeningSummary().catch(()=>undefined):undefined;
      if(!current())return;
      const heard=[...new Set(alternatives)].filter(t=>t && t!==text).slice(0,4).map(t=>t.slice(0,180));
      let raw;
      try{
        raw=await askFlare({text,context:preview?'':JSON.stringify({heard,turns,metadata,preferences,player,
          lastCollection:recent?.pick?.source,playlistOptions:recent?.options?.map((_,i)=>String(i+1))})},turn.signal);
      }catch{
        if(!current())return;
        if(preview)throw Error();
        if(stale(recognizedPlan(text,alternatives))){close();return;}
        offline(text,alternatives,manual);
        return;
      }
      if(!current())return;
      const result=validateReply(raw);
      if(stale(result.actions)){close();return;}
      if(preview&&result.actions.length)throw Error();
      if(catalog&&(!result.actions.length||!result.actions.some(a=>['search','namedArtist','mood'].includes(a.type)))&&
        (catalog==='different'||/^(?:please )?(?:play|put on|start|shuffle|something)|chalao|bajao|चलाओ|बजाओ/i.test(text))){
        result.actions=[{type:'suggest'}];result.reply='';
      }
      const proposed=result.actions.find(a=>a.type==='collection');
      const explicit=localPick(text);
      // Keep personal music requests scoped even if the proposed tool is a catalog search.
      const scope=requestedSource(text);
      if(!explicit&&scope&&result.actions.some(a=>['search','namedArtist','mood','suggest','station'].includes(a.type))){
        result.actions=[];result.reply='Which saved songs should I play?';
      }
      const another=recent?.pick&&asksAnother(text)&&engine.queue[engine.queueIndex]?.assistantSource===recent.pick.source;
      const follow=recent?.pick&&!requestedSource(text)&&(another||result.related&&!!proposed);
      const action=result.actions[0];
      let pick=proposed?.type==='collection'?{...proposed.pick}:undefined;
      if(action?.type==='liked')pick={source:'liked'};
      if(explicit&&action&&!['pause','like','download'].includes(action.type)){
        pick=constrainPick(explicit,pick);
      }
      if(follow&&recent?.pick&&(another||pick||action?.type==='next'||action?.type==='mood'||action?.type==='search')){
        pick={...recent.pick,order:'another',filter:another?recent.pick.filter:pick?.filter|| (action?.type==='mood'?action.mood:recent.pick.filter)};
      }
      if(recent?.options&&result.related&&action){
        const ordinal=['first','second','third'].findIndex((v,i)=>new RegExp('\\b'+v+'\\b','i').test(text)||text.trim()===String(i+1));
        const name=recent.options[ordinal]||recent.options.find(v=>text.toLowerCase().includes(v.toLowerCase()));
        if(name)pick={source:'playlist',name};
      }
      if(pick?.source==='playlist'&&recent?.options){
        const index=Number(pick.name)-1;
        if(recent.options[index])pick.name=recent.options[index];
      }
      if(pick)result.actions=[{type:'collection',pick}];
      if(stale(result.actions)){close();return;}
      const selection=result.actions.find(a=>['search','namedArtist','mood','collection','suggest'].includes(a.type));
      const excluded=follow?recent?.played||[]:[];
      let prepared:{title:string;play:()=>boolean}|null=null;
      if(pick){
        const choice=await loadCollection(pick,excluded,personal);
        if(!current())return;
        if(stale(result.actions)){close();return;}
        if('message' in choice){
          library.current={until:choice.options?Date.now()+90000:0,options:choice.options,played:[]};
          result.actions=[];result.reply=choice.message;
        }else{
          prepared={title:choice.tracks[0].title.slice(0,110),play:()=>remember(choice,excluded)};
          if(!result.reply.includes('{song}'))result.reply=/[अ-ह]|chalao|bajao|gaane/i.test(text)?'चलिए, {song} सुनते हैं।':'Let’s listen to {song}.';
        }
      }else{
        if(!preview&&(!result.related||selection))library.current={until:0,played:[]};
        prepared=selection?await prepare.current(selection,turn.signal,catalog,text).catch(()=>null):null;
      }
      if(!current())return;
      if(stale(result.actions)){close();return;}
      if(selection&&result.actions.length){
        if(!prepared){finish();setHint('I couldn’t find a matching recording. Try another song or artist.');return;}
        const template=result.reply.includes('{song}')?result.reply:catalog?'Let’s try {song}.':result.reply+' {song}';
        result.reply=template.replaceAll('{song}',()=>prepared.title.trim()).slice(0,350);
      }
      const rest=result.actions.filter(a=>a!==selection);
      const defer=Boolean(prepared)||changesMusic(rest);
      const commit=()=>{
        if(prepared&&!prepared.play())return false;
        if(prepared&&!pick&&selection)lastAction.current={type:selection.type,until:Date.now()+90000};
        return !rest.length||execute(rest);
      };
      if(!defer && !commit()){
        finish();setHint('I couldn’t do that here.');return;
      }
      if(!preview)memory.current={until:Date.now()+90000,turns:[...(result.related?turns:[]),{question:text.slice(0,220),answer:library.current.options?'Choose a playlist by name or number':result.reply.slice(0,240)}].slice(-2)};
      if(!result.reply){
        if(defer&&!commit()){finish();setHint('I couldn’t do that here.');return;}
        finish();void cue('done');setCaption(text);timer.current=window.setTimeout(close,1800);return;
      }
      setReply(result.reply);
      setCaption('');
      const outcome=await afterIntroduction(async()=>{
          if(!wantsVoice)return;
          if(engine.muted)throw Error();
          clearTimeout(disposeVoice.current);
          const ctx=voice.current=voice.current && voice.current.state!=='closed'?voice.current:new AudioContext();
          await ctx.resume();
          if(!current())return;
          await playReply(ctx,result.reply,engine.volume,meter=>{
            if(!current())return;
            analyser.current=meter;
            engine.setVoiceListening(true);
            setPhase('speaking');
            clearTimeout(timer.current);
            timer.current=window.setTimeout(finish,40000);
          },turn.signal);
      },()=>current() && (!defer || !stale(result.actions)),()=>!defer || commit());
      if(!current())return;
      finish();
      if(outcome==='cancelled')return;
      if(outcome==='unavailable'){setHint('I couldn’t do that here.');return;}
      const failed=outcome==='text-only';
      setReply(result.reply);
      if(failed)setHint('Veena Voice couldn’t read this reply aloud.');
      if(!manual||result.actions.length)timer.current=window.setTimeout(close,wantsVoice&&!failed?1200:6000);
    }catch{
      if(!current())return;
      finish();
      setHint('I couldn’t finish that request. Please try again.');
    }
  }

  async function offline(text:string,alternatives:string[]=[],manual:boolean){
    const recent=library.current.until>Date.now()?library.current:undefined;
    const catalog=catalogIntent(text)||(asksAnother(text)&&!recent?.pick?'different':undefined);
    if(catalog&&(catalog==='different'||/^(?:please )?(?:play|put on|start|shuffle|something)|chalao|bajao|चलाओ|बजाओ/i.test(text))){
      library.current={until:0,played:[]};memory.current={until:0,turns:[]};
      const id=session.current,rev=engine.selectionRevision;
      const ready=await prepare.current({type:'suggest'},pendingTurn.current?.signal,catalog).catch(()=>null);
      if(session.current!==id)return;
      if(engine.selectionRevision!==rev){close();return;}
      finish();
      if(!ready?.play()){setHint('I couldn’t find a different song.');return;}
      setCaption(ready.title);timer.current=window.setTimeout(close,2000);return;
    }
    const another=asksAnother(text);
    const option=recent?.options?.[(['first','second','third'].indexOf(text.toLowerCase()))];
    const pick:PickMusic|undefined=option?{source:'playlist',name:option}:another&&recent?.pick?{...recent.pick,order:'another'}:localPick(text);
    if(pick){
      const id=session.current,rev=engine.selectionRevision;
      const previous=another?recent?.played||[]:[];
      const choice=await loadCollection(pick,previous,personal).catch(()=>({message:'Couldn’t open your music. Try again.',options:undefined}));
      if(session.current!==id)return;
      if(rev!==engine.selectionRevision){close();return;}
      finish();
      if('message' in choice){
        library.current={until:Date.now()+90000,played:[],options:choice.options};
        setCaption(choice.message);setReply(choice.message);return;
      }
      const ok=remember(choice,previous);
      setCaption(ok?choice.tracks[0].title:'Couldn’t start playback.');
      timer.current=window.setTimeout(close,2000);return;
    }
    if(isResume(text)&&engine.currentTrack){
      execute([{type:'resume'}]);finish();setCaption(text);timer.current=window.setTimeout(close,950);return;
    }
    if(requestedSource(text)&&recognizedPlan(text,alternatives).some(a=>['search','mood','suggest','namedArtist'].includes(a.type))){
      finish();setHint('Which saved songs should I play?');return;
    }
    library.current={until:0,played:[]};
    const plan=recognizedPlan(text,alternatives);
    const handled=plan.length>0&&execute(plan);
    finish();
    void cue(handled?'done':'miss');
    setCaption(text);
    if(!handled)setHint('Try “Play Kishore Kumar songs”, “Open Dock” or “Go back ten seconds”.');
    if(handled||!manual)timer.current=window.setTimeout(close,handled?950:3500);
  }

  function previewVoice(){
    if(session.current || searching)return;
    const id=session.current=-Math.floor(performance.now()+1);
    setPage('assistant');
    setHint('');
    void wake.reserve({owner:'manual',hold:true}).then(()=>{
      if(session.current===id)void ask('Reply in Hindi with this exact sentence only. Do not perform any action: चलिए, आपका मूड हल्का करते हैं।',id,true,true);
    }).catch(()=>{if(session.current===id)finish()});
  }

  async function listen(manual:boolean) {
    if (session.current || searching) {
      if (!manual) void wake.resumeWake();
      return;
    }
    clearTimeout(timer.current);
    setReply('');
    setTranscript('');
    stoppedByTap.current = false;
    const atWake=engine.currentTrack;
    const atRevision=engine.selectionRevision;
    const id = session.current = -Math.floor(performance.now()+1);
    setPage('assistant');
    setHint('');
    setPhase('starting');
    setCaption('Getting ready…');
    try {
      if (manual) await wake.reserve({owner:'manual', hold:true});
      if (session.current !== id) return;
      engine.setVoiceListening(true);
      // The ready callback plays the chime once Android is actually listening.
      timer.current = window.setTimeout(close, 18000);
      capturing.current=id;
      if (session.current !== id) return;
      const capture=(fallback:boolean)=>mic.start({session:id,locale:navigator.language.startsWith('hi')?'hi-IN':'en-IN',fallback,assistant:true, hints:localStorage.getItem('flare.taste')==='1'?[engine.currentTrack?.title,...(engine.currentTrack?.artist||'').split(',')].filter((t):t is string=>!!t):[]});
      const {text:rawText,alternatives}=await capture(false).catch(async err=>{
        if(session.current!==id || stoppedByTap.current || !['RETRY_SERVICE','NO_MATCH'].includes(err?.code))throw err;
        setTranscript('');
        setCaption('Listening again…');
        setPhase('starting');
        await new Promise(resolve=>setTimeout(resolve,240));
        if(session.current!==id)throw err;
        return capture(true);
      });
      if (session.current !== id) return;
      capturing.current=0;
      const text=dockTranscript(rawText,alternatives);
      setTranscript(text);
      const direct=directControl(text,alternatives);
      if(isResume(text)&&atWake&&!engine.isPlaying&&!(memory.current.until>Date.now()&&/[?？]/.test(memory.current.turns.at(-1)?.answer||''))&&!alternatives?.some(a=>/never|don.t|not |मत|नहीं/i.test(a))){
        if(engine.selectionRevision!==atRevision){close();return;}
        void offline(text,[],manual);return;
      }
      const changed=engine.currentTrack?.id!==atWake?.id;
      const manualChange=engine.selectionRevision!==atRevision;
      if(direct){
        if(staleActions([direct],changed,manualChange)){close();return;}
        offline(text,[],manual);return;
      }
      if(localStorage.getItem('flare.enabled')==='1'){
        if(text.length>360){finish();setHint('Please try a shorter request.');return;}
        await ask(text,id,manual,false,text===rawText?alternatives:[],atWake,atRevision);
      }else if(staleActions(recognizedPlan(text,alternatives),changed,manualChange))close();
      else offline(text,alternatives,manual);
    } catch {
      if (session.current !== id) return;
      finish();
      if (stoppedByTap.current) { void cue('off'); return; }
      void cue('miss');
      setHint('I didn’t catch that. Tap to try again.');
      if (!manual) timer.current = window.setTimeout(close, 2400);
    }
  }

  async function start(handsFree:boolean,next={inApp:true,background:false}) {
    const token = ++revision.current;
    finish();
    setPending(true);
    setHint('');
    try {
      const {granted} = await requestMicrophone();
      if (token !== revision.current) return;
      if (!granted) {
        setHint('Allow Veena to use your microphone in your phone’s settings.');
        return;
      }
      localStorage.setItem(setupKey,'1');
      if (handsFree) {
        setState('loading');
        await wake.enable(next);
        setModes(next);
        if (token === revision.current && screen.current === 'setup') {
          const status=await wake.status();
          if(token===revision.current)setPage(!next.background||status.canOpen?null:'overlay');
        }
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
    let alive = true;
    const speech = mic.addListener('speech', e => {
      if (!session.current || session.current !== e.session || capturing.current!==e.session) return;
      if(e.phase==='ready')void cue('wake');
      if (e.phase === 'level') level.current = e.level;
      if (e.phase === 'listening') { setPhase('listening'); setCaption('Listening…'); }
      if (e.transcript?.trim()) setTranscript(e.transcript.trim());
      if (e.phase === 'processing') setCaption('Finishing up…');
    });
    const panelListener=wake.addListener('panelAction',({action})=>{
      if(!alive || !floating.current)return;
      if(action==='dismiss')close();
      else panelTap.current();
    });
    const listener = wake.addListener('wakeState', ({state:next,floating:overlay,inApp,background}) => {
      if (!alive) return;
      setModes({inApp,background});
      if(next==='expired'){close();return;}
      if (next === 'error') setHint('Couldn’t start auto wake. Check your connection and microphone.');
      setState(next);
      if (next === 'wake') {
        floating.current=!!overlay;
        if (screen.current === 'settings' && !overlay) void wake.resumeWake();
        else void listen(false);
      }
    });
    const restore = async () => {
      const status = await wake.status();
      if (!alive || document.hidden) return;
      setState(status.state);
      setModes({inApp:status.inApp&&status.granted,background:status.background&&status.granted});
    };
    void restore().catch(() => {});
    const open = (event:Event) => {
      if (searching || screen.current) return;
      // A manual tap takes priority over a pending background dismissal.
      if (session.current) finish();
      floating.current=false;
      clearTimeout(timer.current);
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
      releaseVoice();
      window.removeEventListener('veena-assistant-settings',settings);
      window.removeEventListener('veena-assistant',open);
      void speech.then(h=>h.remove());
      void panelListener.then(h=>h.remove());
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
  const action = phase==='speaking' ? 'Stop speaking' : listening ? 'Tap to stop' : phase === 'processing' ? 'Cancel' : 'Tap to speak';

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
      timer.current = window.setTimeout(finish, 3500);
      void mic.stop({session:id}).catch(() => { if (session.current === id) finish(); });
    } else {
      void cue('off');
      finish();
    }
  }
  panelTap.current=()=>{if(session.current)toggleSpeech();else void listen(true);};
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
          <h2>Voice wake</h2>
          <p>Say “Hey Veena” or “Hello Veena” to start speaking.</p>
          <button type="button" className="assistant-wake" role="switch" aria-checked={modes.inApp} disabled={pending} onClick={()=>void toggleWake('inApp')}>
            <span>In-app voice wake</span><span className="assistant-switch" aria-hidden="true"><span/></span>
          </button>
          <p>Listen while you’re using Veena.</p>
          <button type="button" className="assistant-wake" role="switch" aria-checked={modes.background} disabled={pending} onClick={()=>void toggleWake('background')}>
            <span>Background voice wake</span><span className="assistant-switch" aria-hidden="true"><span/></span>
          </button>
          <p>Listen while you use other apps or the screen is off. This uses more battery.</p>
          {state==='loading' && <p role="status">Getting voice wake ready…</p>}
          {hint && <p role="status" className="text-rose-200">{hint}</p>}
          {modes.background && !canOpen && <>
            <p>To see floating Halo over your current app, allow “Display over other apps” for Veena.</p>
            <button type="button" className="assistant-choice" onClick={()=>void wake.openWakeSettings().catch(()=>setHint('Open your phone’s settings and choose Veena.'))}>Open phone settings</button>
          </>}
          <h2>Flare Intelligence™</h2>
          <button type="button" className="assistant-wake" role="switch" aria-checked={cloud} disabled={pending}
            onClick={()=>enableCloud(!cloud)}>
            <span>Ask Veena</span><span className="assistant-switch" aria-hidden="true"><span/></span>
          </button>
          <p>Ask a question, find music for your mood or ask Veena to narrow down a suggestion.</p>
          {cloud && <>
            <button type="button" className="assistant-wake" role="switch" aria-checked={personal} onClick={()=>{
              localStorage.setItem('flare.taste',personal?'0':'1');setPersonal(!personal);
              memory.current={until:0,turns:[]};library.current={until:0,played:[]};
            }}><span>Use my music taste</span><span className="assistant-switch" aria-hidden="true"><span/></span></button>
            <p>Get suggestions based on the artists, genres and languages you listen to most.</p>
            <button type="button" className="assistant-wake" role="switch" aria-checked={spoken} onClick={()=>{
              localStorage.setItem('flare.voice.sarvam-elevenlabs',spoken?'0':'1');setSpoken(!spoken);
            }}><span>Veena Voice</span><span className="assistant-switch" aria-hidden="true"><span/></span></button>
            <p>Hear Veena’s answers and the name of the next song before it plays. Turn this off to read replies instead.</p>
            {spoken && <button type="button" className="assistant-choice" onClick={previewVoice}>Hear Veena in Hindi</button>}
          </>}
          <h2>What can I say?</h2>
          <p>After the chime, speak in Hindi, English or a mix of both.</p>
          <ul>
            <li>“Play Tum Hi Ho”</li>
            <li lang="hi">“अगला गाना बजाओ”</li>
            <li>“Kuch soft sa chalao”</li>
          </ul>
          <h2><ShieldCheck size={17}/> Microphone &amp; privacy</h2>
          <p>Voice wake listens for “Hello Veena” and “Hey Veena” on your phone. Veena doesn’t save or share this background audio.</p>
          <p>After the chime, your speech may be processed online. Music searches share your search terms.</p>
          <details>
            <summary>What does Veena share?</summary>
            <p>Ask Veena shares your request online, including possible ways your words were heard, song titles and artist names. For follow-ups, it can include your last two exchanges for up to 90 seconds. Requests may be reviewed, so leave out private details.</p>
            <p>Ask Veena uses playback status and the current screen. Saved songs are selected on this phone. Use my music taste shares a summary of your favourite artists, genres and languages. Your full listening history stays on your phone.</p>
            <p>Veena Voice shares the text it reads aloud, including song titles.</p>
          </details>
          <details>
            <summary>Personal keys</summary>
            <p>Your own keys take priority and stay on this phone. Without a key, requests use Veena’s shared service when available. Usage limits and charges may apply.</p>
            <button className="assistant-choice" onClick={()=>void configureFlare().then(()=>setKeyStatus('Keys saved on this phone.')).catch(error=>setKeyStatus(error?.message==='Cancelled'?'':'Couldn’t save your keys. Please check them and try again.'))}>Manage keys</button>
            {keyStatus && <p role="status">{keyStatus}</p>}
          </details>
          <details>
            <summary>How to control listening</summary>
            <p>Voice wake needs internet for the first setup and uses extra battery. Similar sounds can sometimes wake Veena by mistake.</p>
            <p>Turn off both switches here or tap Stop listening in Veena’s notification. You can still tap the orb to speak. To block microphone access entirely, use your phone’s settings.</p>
          </details>
        </div>
      ) : page==='overlay' ? (
        <div className="assistant-intro">
          <h2>Bring Veena anywhere</h2>
          <p>See what Veena hears and read answers over your current app. Allow “Display over other apps” for Veena, or keep using voice alone.</p>
          <button className="assistant-choice primary w-full" onClick={()=>void wake.openWakeSettings().then(close).catch(()=>setHint('Open Veena in your phone’s settings.'))}>Allow floating Halo</button>
          <button className="assistant-choice w-full" onClick={close}>Voice only</button>
          {hint && <p role="status">{hint}</p>}
        </div>
      ) : setup ? (
        <div className="assistant-intro">
          <div className="veena-recognition-visual">
            <VoicePoweredOrb analyserRef={analyser} micLevel={level} matching={false}/>
          </div>
          <h2>Want to go hands-free?</h2>
          <p>Say “Hello Veena” or “Hey Veena”. After the chime, ask for a song, skip a track or adjust the volume.</p>
          <p>Start with voice wake inside Veena. You can also allow listening in the background. Background audio stays on your phone. After the chime, your request may be processed online.</p>
          <p className="assistant-tip">You can always tap the orb to speak or change voice wake in Assistant settings.</p>
          {hint && <p role="status" className="text-rose-200">{hint}</p>}
          <button disabled={pending} className="assistant-choice primary w-full" onClick={()=>void start(true)}>Only in Veena</button>
          <button disabled={pending} className="assistant-choice w-full" onClick={()=>void start(true,{inApp:true,background:true})}>In Veena and in the background</button>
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
          {reply ? <div className="max-h-[26dvh] overflow-y-auto px-3 text-lg leading-relaxed text-white/90">
              {transcript && <div className="mb-2 text-sm leading-snug text-white/65 break-words">I heard “{transcript}”</div>}
              {reply}
            </div> : <>
            {transcript && phase!=='idle' ? <>
              <h2 className="max-h-[20dvh] overflow-y-auto" ref={node=>{if(node)node.scrollTop=node.scrollHeight}}>{transcript}</h2>
              <p>{phase==='processing'?'Thinking…':caption}</p>
            </> : <>
            <h2>{caption || (state==='loading' ? 'Getting “Hello Veena” ready…' : 'What shall we play?')}</h2>
            <p>“Play Tum Hi Ho”  ·  “अगला गाना”</p>
            </>}
          </>}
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
