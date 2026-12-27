import {cachedReply,rememberReply,clearReplyCache} from './replyCache';
import {validPick} from './collection';

import {registerPlugin} from '@capacitor/core';
import type {AssistantAction} from '../assistantCommand';

const screens=['fullscreen','dock','home','browse','library','lyrics','queue','equalizer','search','playlists','settings','timer'] as const;
const transport=['pause','resume','next','previous','minimize','hideLyrics','refresh','playlist','recent','liked','repeatList'] as const;
import {parseMix} from './mix';
export function validateReply(data:unknown){
  const obj=data as Record<string,unknown>;
  if(!obj || typeof obj!=='object'||Object.keys(obj).some(k=>!['reply','actions','id','related','followUp'].includes(k))||
     (obj.related!==undefined&&typeof obj.related!=='boolean')||typeof obj.id!=='string'||!/^[a-f0-9]{32}$/.test(obj.id)||typeof obj.reply!=='string'||obj.reply.length>350||
     !Array.isArray(obj.actions)||obj.actions.length>3||(!obj.actions.length&&!obj.reply.trim()))throw Error('Invalid answer');
  const actions:AssistantAction[]=[];
  const groups=new Set<string>();
  for(const name of obj.actions){
    if(typeof name!=='string')throw Error('Invalid action');
    const screen=screens.find(s=>s===name);
    const op=transport.find(s=>s===name);
    const group=screen?'screen':name.startsWith('timer:')?'timer':'playback';
    if(groups.has(group))throw Error('Conflicting actions');
    groups.add(group);
    if(screen)actions.push({type:'open',name:screen});
    else if(name.startsWith('collection:')){
      const pick=JSON.parse(name.slice(11));
      if(!validPick(pick)||obj.actions.length!==1)throw Error('Invalid collection');
      actions.push({type:'collection',pick});
    }
    else if(op)actions.push({type:op});
    else if(/^timer:[1-9]\d{0,2}$/.test(name)&&Number(name.slice(6))<=180)actions.push({type:'timer',minutes:Number(name.slice(6))});
    else if(name.startsWith('mood:')){parseMix(name.slice(5));actions.push({type:'mood',mood:name.slice(5),refine:false});}
    else if(/^(artist|find):[\p{L}\p{N}\p{M} .'’&(),-]{1,110}$/u.test(name)&&name.split(':')[1].trim())
      actions.push(name.startsWith('artist:')?{type:'namedArtist',name:name.slice(7)}:{type:'find',term:name.slice(5)});
    else if(/^station:(Vividh Bharati|Radio Maharani|Radio Rimjhim|Punjabi Radio USA|Classic FM)$/i.test(name))actions.push({type:'station',name:name.slice(8).toLowerCase()});
    else if(/^timer:(off|end)$/.test(name))actions.push({type:'timer',minutes:name.endsWith('off')?null:'end_of_track'});
    else if(/^(seek:[+-]?|position:)\d{1,4}$/.test(name))actions.push({type:'seek',seconds:Number(name.split(':')[1]),absolute:name.startsWith('position:')});
    else if(/^volume:(100|\d{1,2}|up|down)$/.test(name))actions.push({type:'volume',value:name.slice(7)});
    else if(/^repeat:(one|all|none)$/.test(name))actions.push({type:'repeat',mode:name.slice(7) as 'one'|'all'|'none'});
    else if(/^(mute|like):(on|off)$/.test(name))actions.push({type:name.startsWith('like:')?'like':'mute',enabled:name.endsWith(':on')});
    else if(/^(karaoke|auto queue|shuffle|spatial audio):(on|off)$/.test(name))actions.push({type:'toggle',feature:name.split(':')[0],enabled:name.endsWith(':on')});
    else if(/^play:[\p{L}\p{N}\p{M} .'’&(),:–—-]{1,110}$/u.test(name)&&name.slice(5).trim()&&!/^(?:https?|file|javascript|data):/i.test(name.slice(5).trim()))
      actions.push({type:'search',term:name.slice(5).trim()});
    else throw Error('Unsupported action');
  }
  return {...(typeof obj.followUp==='string'&&['choice','done','answer'].includes(obj.followUp)?{followUp:obj.followUp}:{}),actions,related:obj.related===true,id:obj.id,reply:obj.reply.trim()};
}
import {reason} from './reasoning.mjs';
const native=registerPlugin<{
  status():Promise<Record<string,boolean>>;
  configure():Promise<void>;
  cancel(options:{id:string}):Promise<void>;
  request(options:{id:string;provider:string;body:string;sharedBody:string}):Promise<{status:number;data:string}>;
}>('Flare');
export async function configureFlare(){await native.configure();cooldown.clear();clearReplyCache();}
export const checkFlare=()=>native.status();
let requestNumber=0;
async function post(provider:string,body:unknown,shared:unknown,signal?:AbortSignal){
  if(signal?.aborted)throw Error('Cancelled');
  const id=String(++requestNumber);
  const cancel=()=>void native.cancel({id}).catch(()=>{});
  signal?.addEventListener('abort',cancel,{once:true});
  try{return await native.request({id,provider,body:JSON.stringify(body),sharedBody:JSON.stringify(shared)});}
  finally{signal?.removeEventListener('abort',cancel);}
}
export async function assistantUsage(signal:AbortSignal){
  const res=await post('usage',{},{},signal);
  if(res.status!==200)throw Error('Usage unavailable');
  const data=JSON.parse(res.data);
  if(!Number.isSafeInteger(data.remaining)||data.remaining<0)throw Error('Invalid usage');
  return data.remaining as number;
}
export function flareFailure(error:unknown){
  const status=(error as {status?:number})?.status;
  if(status===408||status===504)return 'The answer took too long. Please ask again.';
  if(status===502||status===503)return 'Ask Veena is temporarily unavailable. Please try again shortly.';
  if(status===400||status===413)return 'Try asking in a shorter sentence.';
  if(status===495)return 'Veena couldn’t make a secure connection. Check your network and phone clock.';
  if(status===500)return 'Veena couldn’t complete this request. Please try again.';
  if(status===429)return 'Ask Veena has reached its limit. Try later. Music controls still work.';
  if(status===401||status===403)return 'Ask Veena couldn’t sign in. Check your key in Assistant settings.';
  if(status===422)return 'I couldn’t understand the reply. Could you ask another way?';
  return 'Ask Veena couldn’t connect. Try again in a moment. Music controls still work.';
}

export async function askFlare(input:{text:string;context:string},signal?:AbortSignal){
  const started=Date.now();
  const shared={...input,turn:crypto.randomUUID().replaceAll('-','')};
  for(let attempt=0;;attempt++){
    if(signal?.aborted)throw Error('Cancelled');
    let status=0;
    try{
      const answer=await reason(input,async body=>{
        const res=await post(globalThis.localStorage?.getItem('flare.cloudSpeech')==='1'?'gpt':'gemini',body,shared,signal);
        status=res.status;
        if(status!==200)throw Error('Unavailable');
        const data=JSON.parse(res.data);
        const stop=data?.candidates?.[0]?.finishReason;
        if(data?.promptFeedback?.blockReason || ['SAFETY','BLOCKLIST','PROHIBITED_CONTENT','RECITATION','SPII'].includes(stop)){
          status=422;
          throw Error('Blocked');
        }
        return data;
      });
      if(signal?.aborted)throw Error('Cancelled');
      const raw={...answer,id:crypto.randomUUID().replaceAll('-','')};
      return validateReply(raw);
    }catch(error){
      if(signal?.aborted)throw Error('Cancelled');
      const code=(error as {code?:string})?.code;
      if(!status && code==='TIMEOUT')status=408;
      if(!status && code==='TLS')status=495;
      if(!status && code==='KEY')status=401;
      // Allow the first Android read timeout (up to 13s) to reach the retry.
      // Retry generation only, never a playback action or a quota rejection.
      if(attempt || Date.now()-started>18000 || ![0,200,408,500,502,503,504].includes(status))
        throw Object.assign(Error('Assistant unavailable'),{status:status===200?422:status,malformed:status===200});
      await new Promise<void>((resolve,reject)=>{
        const cancel=()=>{clearTimeout(timer); reject(Error('Cancelled'))};
        const timer=setTimeout(()=>{signal?.removeEventListener('abort',cancel); resolve()},350);
        signal?.addEventListener('abort',cancel,{once:true});
      });
    }
  }
}

const cooldown=new Map<string,number>();
async function speech(ctx:AudioContext,provider:string,original:string,signal?:AbortSignal){
  const res=await post(provider,{text:original},{text:original},signal);
  if(res.status!==200)throw Object.assign(Error('Voice unavailable'),{status:res.status});
  const audio=res.data;
  if(!audio || ctx.state!=='running')throw Error('No voice');
  return ctx.decodeAudioData(Uint8Array.from(atob(audio),c=>c.charCodeAt(0)).buffer);
}

export async function playReply(ctx:AudioContext,text:string,volume:number,onMeter:(meter:AnalyserNode)=>void,signal?:AbortSignal){
  // The shared Worker handles provider selection. Never retry through paid speech.
  const order=globalThis.localStorage?.getItem('flare.cloudSpeech')==='1'?['voice']:[];
  for(const provider of order){
    if(signal?.aborted||ctx.state!=='running')return;
    const cached=cachedReply(text);
    if(!cached&&(cooldown.get(provider)??0)>Date.now())continue;
    let buffer:AudioBuffer;
    try {buffer=cached??await rememberReply(text,()=>speech(ctx,provider,text,signal),signal);}
    catch(error){
      if(signal?.aborted||ctx.state!=='running')return;
      const status=(error as {status?:number}).status??0;
      cooldown.set(provider,Date.now()+([401,402,403].includes(status)?300000:status===429?60000:15000));
      continue;
    }
    if(signal?.aborted||ctx.state!=='running')return;
    const source=ctx.createBufferSource(),gain=ctx.createGain(),meter=ctx.createAnalyser();
    source.buffer=buffer;
    gain.gain.value=Math.min(.8,volume);
    source.connect(meter).connect(gain).connect(ctx.destination);
    onMeter(meter);
    return new Promise<void>(resolve=>{
      const done=()=>{
        signal?.removeEventListener('abort',stop);
        source.onended=null;
        source.disconnect?.();meter.disconnect?.();gain.disconnect?.();
        resolve();
      };
      const stop=()=>{try{source.stop();}catch{}done();};
      source.onended=done;
      signal?.addEventListener('abort',stop,{once:true});
      source.start();
    });
  }
  throw Error('No voice');
}
