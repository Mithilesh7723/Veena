import {modelRequest} from '../../src/services/assistant/reasoning.mjs';
import {voiceBody} from '../../src/services/assistant/voicePolicy.mjs';

const routes={
  gemini:['GEMINI','https://generativelanguage.googleapis.com/v1beta/models/gemini-3.1-flash-lite:generateContent','x-goog-api-key'],
  sarvam:['SARVAM','https://api.sarvam.ai/text-to-speech','api-subscription-key'],
  elevenlabs:['ELEVENLABS','https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128','xi-api-key']
};
export function reserve(old,env,provider,client,units,now){
  const day=now.toISOString().slice(0,10),month=day.slice(0,7);
  const daily=old?.day===day?{...old.daily}:{};
  const monthly=old?.month===month?{...old.monthly}:{};
  const key=routes[provider][0];
  const add=(bucket,id,qty,variable)=>{
    const limit=Number(env[variable]);
    bucket[id]=(bucket[id]||0)+qty;
    return Number.isSafeInteger(limit)&&bucket[id]<=limit;
  };
  if(!Number.isSafeInteger(units)||units<1||
     !add(daily,'ip-'+client,1,'IP_DAILY_REQUESTS')||
     !add(daily,key,units,key+'_DAILY')||
     (provider!=='gemini'&&!add(monthly,key,units,key+'_MONTHLY')))return null;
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
  const provider=url.pathname.match(/^\/v1\/(gemini|sarvam|elevenlabs)$/)?.[1];
  if(!provider||url.search)return fail(404);
  if(req.method!=='POST')return fail(405);
  const ip=req.headers.get('CF-Connecting-IP');
  if(!ip||req.headers.has('Authorization'))return fail(403);
  if(!/^application\/json(?:;|$)/i.test(req.headers.get('Content-Type')||''))return fail(415);
  const [key,endpoint,header]=routes[provider];
  const secret=env[key+'_API_KEY']?.trim();
  if(env.ENABLED!=='true'||!secret)return fail(503);
  let stage="burst";
  try{
    if(!(await env.BURST.limit({key:ip})).success)return fail(429,60);
    const ai=provider==='gemini';
    const input=await parse(req).catch(()=>null);
    if(!input||typeof input.text!=='string'||!input.text.trim()||input.text.length>(ai?360:350)||
      Object.keys(input).some(k=>k!=='text'&&!(ai&&k==='context'))||
      (ai&&(typeof input.context!=='string'||input.context.length>6000)))return fail(400);
    stage="request";
    const body=ai?modelRequest(input).body:voiceBody(provider,input.text);
    if(JSON.stringify(body).length>26000)return fail(400);
    const digest=await crypto.subtle.digest('SHA-256',new TextEncoder().encode(new Date().toISOString().slice(0,10)+'|'+ip));
    const client=Array.from(new Uint8Array(digest).slice(0,16),b=>b.toString(16).padStart(2,'0')).join('');
    stage="quota";
    const quota=env.QUOTA.get(env.QUOTA.idFromName('global-v1'));
    if(!await quota.take(provider,client,ai?1:body.text.length))return fail(429,3600);
    stage="upstream";
    const response=await send(endpoint,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(ai?9500:5000),
      headers:{'Content-Type':'application/json',[header]:secret},body:JSON.stringify(body)});
    if(!response.ok){
      console.warn('Flare upstream',provider,response.status);
      return response.status===429?fail(429,60):fail(502);
    }
    return new Response(response.body,{headers:{'Content-Type':provider==='elevenlabs'?'audio/mpeg':'application/json','Cache-Control':'no-store'}});
  }catch(error){
    // Only record the operation and category, never provider messages or request contents.
    const category=error instanceof TypeError?'type':error?.name==='TimeoutError'?'timeout':'runtime';
    console.warn('Flare unavailable',provider,stage,category);
    return new Response(null,{status:503,headers:{'Cache-Control':'no-store','X-Flare-Stage':stage}});
  }
}
