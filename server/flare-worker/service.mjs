import {freeVoice} from './freeVoice.mjs';
import {usage,hold,price} from './budget.mjs';
import {transcribe,speak} from './audio.mjs';
import {modelRequest} from '../../src/services/assistant/reasoning.mjs';
import {voiceBody} from '../../src/services/assistant/voicePolicy.mjs';

import {gptRequest,gptResult} from './openai.mjs';
const routes={
  transcribe:['STT'],voice:['VOICE'],usage:['USAGE'],
  openai:['OPENAI','https://api.openai.com/v1/responses','Authorization'],
  gemini:['GEMINI','https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent','x-goog-api-key'],
  sarvam:['SARVAM','https://api.sarvam.ai/text-to-speech','api-subscription-key'],
  elevenlabs:['ELEVENLABS','https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128','xi-api-key']
};
export function reserve(old,env,provider,client,units,now,device=client,turn){
  const {day,month,daily,monthly}=usage(old,env,now);
  const key=routes[provider][0];
  const add=(bucket,id,qty,variable)=>{
    const limit=Number(env[variable]);
    bucket[id]=(bucket[id]||0)+qty;
    return Number.isSafeInteger(limit)&&bucket[id]<=limit;
  };
  // The user allowance counts model turns. Protect audio routes independently.
  const chat=provider==='openai'||provider==='gemini';
  const prior=daily['last-'+device];
  const retry=chat&&turn&&prior?.id===turn&&prior.until>now.getTime()&&prior.attempts<4;
  if(chat&&turn)daily['last-'+device]={id:turn,until:retry?prior.until:now.getTime()+45000,attempts:retry?prior.attempts+1:1};
  if(!Number.isSafeInteger(units)||units<1||
     (chat&&!retry&&(!add(daily,'turn-'+device,1,'DEVICE_DAILY_REQUESTS')||
       !add(daily,'net-'+client,1,'IP_DAILY_REQUESTS')))||
     (!chat&&!add(daily,(provider==='transcribe'?'mic-':'speech-')+client,1,'IP_DAILY_REQUESTS'))||
     !add(daily,key,units,key+'_DAILY')||
     (provider!=='gemini'&&!add(monthly,key,units,key+'_MONTHLY')))return null;
  const cap=Number(env.MONTHLY_INR)*1e6;
  monthly.inr+=hold(provider,units);
  if(!Number.isSafeInteger(cap)||!Number.isSafeInteger(monthly.inr)||monthly.inr>cap)return null;
  return {day,month,daily,monthly};
}
function fail(status,retry){
  return new Response(null,{status,headers:{'Cache-Control':'no-store',...(retry?{'Retry-After':String(retry)}:{})}});
}
async function parse(req){
  const reader=req.body?.getReader();
  if(!reader)return;
  const buf=new Uint8Array(12288);
  let n=0;
  while(true){
    const {done,value}=await reader.read();
    if(done)break;
    if(n+value.length>buf.length){await reader.cancel();return;}
    buf.set(value,n);n+=value.length;
  }
  return JSON.parse(new TextDecoder('utf-8',{fatal:true}).decode(buf.subarray(0,n)));
}
export async function serve(req,env,send=(url,init)=>fetch(url,init)){
  const url=new URL(req.url);
  const provider=url.pathname.match(/^\/v1\/(gemini|sarvam|elevenlabs|transcribe|voice|usage)$/)?.[1];
  if(!provider||url.search)return fail(404);
  if(env.LEGACY_VOICES==='false'&&['elevenlabs','sarvam'].includes(provider))return fail(503);
  if(req.method!=='POST')return fail(405);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||req.headers.has('Authorization'))return fail(403);
  const audio=provider==='transcribe'||provider==='voice';
  if(provider==='transcribe'){
    if(req.headers.get('Content-Type')!=='application/octet-stream')return fail(415);
    const size=Number(req.headers.get('Content-Length'));
    if(!Number.isInteger(size)||size<3200||size>384000||size%2)return fail(400);
  }else if(!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))return fail(415);
  // Keep the mobile wire protocol stable for installed versions.
  const useGPT=provider==='gemini' && env.GPT_ENABLED==='true' && !!env.OPENAI_API_KEY?.trim();
  const [key,endpoint,header]=routes[provider];
  const secret=audio?env.OPENAI_API_KEY?.trim():env[key+'_API_KEY']?.trim();
  const free=provider==='voice'&&env.VOICE_MODE==='free';
  if(provider==='voice'&&!free&&env.VOICE_MODE!=='openai')return fail(503);
  if(audio&&!free&&env.GPT_ENABLED!=='true')return fail(503);
  if(env.ENABLED!=='true'||(provider!=='usage'&&!free&&!secret&&!useGPT))return fail(503);
  let stage="burst";
  try{
    if(!(await env.BURST.limit({key:ip})).success)return fail(429,60);
    const day=new Date().toISOString().slice(0,10);
    const hash=async value=>Array.from(new Uint8Array(await crypto.subtle.digest('SHA-256',new TextEncoder().encode(day+'|'+value))).slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
    const client=await hash(ip);
    const token=req.headers.get('X-Veena-Install');
    if(token&&!/^[a-f0-9]{32}$/.test(token))return fail(400);
    const device=token?await hash('device:'+token):client;
    const quota=env.QUOTA.get(env.QUOTA.idFromName('global-v1'));
    if(provider==='usage'){
      if(!token)return fail(403);
      const totals=await quota.snapshot(client,device);
      const remaining=totals.spent>=totals.limit?0:Math.min(totals.device,totals.network);
      return Response.json({remaining},{headers:{'Cache-Control':'no-store'}});
    }
    let turn;
    const take=(name,n)=>quota.take(name,client,n,device,turn);
    const settle=async(id,name,usage)=>{
      if(typeof id==='string')await quota.settle(id,price(name,usage)??null).catch(()=>{});
    };
    const ai=provider==='gemini';
    const pcm=provider==='transcribe'?new Uint8Array(await req.arrayBuffer()):null;
    if(pcm&&pcm.length!==Number(req.headers.get('Content-Length')))return fail(400);
    const input=pcm?{text:'pcm'}:await parse(req).catch(()=>null);
    if(!input||typeof input.text!=='string'||!input.text.trim()||input.text.length>(ai?360:350)||
      Object.keys(input).some(k=>k!=='text'&&!(ai&&(k==='context'||k==='turn')))||
      (ai&&(typeof input.context!=='string'||input.context.length>6000)))return fail(400);
    if(ai){
      if(input.turn!==undefined&&(typeof input.turn!=='string'||!/^[a-f0-9]{32}$/.test(input.turn)))return fail(400);
      turn=await hash(JSON.stringify([input.turn??crypto.randomUUID(),input.text,input.context]));
    }
    stage="request";
    const body=audio?input:ai?modelRequest(input).body:voiceBody(provider,input.text);
    if(JSON.stringify(body).length>26000)return fail(400);
    if(free)return freeVoice(input.text,env,send,take,req.signal);
    if(audio){
      let ticket=await take(provider,pcm?Math.ceil(pcm.length/32000):input.text.length);
      if(!ticket)return fail(429,3600);
      stage=provider;
      if(pcm)return await transcribe(pcm,secret,send);
      const render=async()=>{
        let metered;
        try{return await speak(input.text,secret,send,u=>{metered=u});}
        finally{await settle(ticket,'voice',metered);}
      };
      const started=Date.now();
      try{return await render();}
      catch(error){
        // Never repeat the user action, only a failed voice render.
        if(req.signal.aborted||Date.now()-started>4600||error?.message==='Voice connection'||
           !(ticket=await take(provider,input.text.length)))throw error;
        return await render();
      }
    }
    let timeout=ai?9500:5000;
    const chat=useGPT&&await take('openai',1);
    if(chat){
      stage='openai';
      const start=Date.now();
      const request=gptRequest(body);
      let metered;
      try{
        const result=await send(routes.openai[1],{method:'POST',redirect:'manual',signal:AbortSignal.timeout(5500),
          headers:{'Content-Type':'application/json',Authorization:'Bearer '+env.OPENAI_API_KEY.trim()},
          body:JSON.stringify(request)});
        if(result.ok){
          const data=await result.json();
          metered=data.usage;
          return Response.json(gptResult(data,request),{headers:{'Cache-Control':'no-store','X-Flare-Provider':'openai'}});
        }
        if(result.status===400||result.status===403)return fail(422);
        await result.body?.cancel();
      }catch{console.warn('Flare GPT unavailable');}finally{await settle(chat,'openai',metered);}
      timeout-=Date.now()-start;
      if(timeout<500)return fail(503);
    }
    if(!secret)return useGPT&&!chat?fail(429,3600):fail(503);
    stage='quota';
    const fallback=await take(provider,ai?1:body.text.length);
    if(!fallback)return fail(429,3600);
    stage="upstream";
    let fallbackUsage;
    try{
    const response=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(timeout),
      headers:{'Content-Type':'application/json',[header]:secret},body:JSON.stringify(body)});
    if(!response.ok){
      console.warn('Flare upstream',provider,response.status);
      return response.status===429?fail(429,60):fail(502);
    }
    if(ai&&typeof fallback==='string'){
      const raw=await response.text();
      try{fallbackUsage=JSON.parse(raw).usageMetadata;}catch{}
      return new Response(raw,{headers:{'X-Flare-Provider':provider,'Content-Type':'application/json','Cache-Control':'no-store'}});
    }
    return new Response(response.body,{headers:{'X-Flare-Provider':provider,'Content-Type':provider==='elevenlabs'?'audio/mpeg':'application/json','Cache-Control':'no-store'}});
    }finally{await settle(fallback,provider,fallbackUsage);}
  }catch(error){
    // Only record the operation and category, never provider messages or request contents.
    const category=error instanceof TypeError?'type':error?.name==='TimeoutError'?'timeout':'runtime';
    console.warn('Flare unavailable',provider,stage,category);
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store','X-Flare-Stage':stage}});
  }
}
