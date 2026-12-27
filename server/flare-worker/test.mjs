import test from 'node:test';
import assert from 'node:assert/strict';
import {serve,reserve} from './service.mjs';
import {readFileSync} from 'node:fs';
const config=JSON.parse(readFileSync(new URL('./wrangler.jsonc',import.meta.url)));
const defaults={...config.vars,LEGACY_VOICES:'true',ENABLED:'true',GEMINI_API_KEY:'fake-google',SARVAM_API_KEY:'fake-sarvam',ELEVENLABS_API_KEY:'fake-eleven',BURST:{limit:async()=>({success:true})},QUOTA:{idFromName:()=>1,get:()=>({take:async()=>true})}};
function request(path,data,headers={}){
  return new Request('https://test.example/v1/'+path,{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/json',...headers},body:JSON.stringify(data)});
}
const ai={text:'play the song',context:JSON.stringify({player:{state:'paused'}})};
test('fixed routes, server prompt and voice policy',async()=>{
  for(const [name,host,key] of [['gemini','generativelanguage.googleapis.com','x-goog-api-key'],['sarvam','api.sarvam.ai','api-subscription-key'],['elevenlabs','api.elevenlabs.io','xi-api-key']]){
    const r=await serve(request(name,name==='gemini'?ai:{text:'Hello'}),defaults,async(url,init)=>{
      assert.equal(new URL(url).hostname,host);
      assert.equal(init.redirect,'manual');
      assert.equal(init.headers[key],defaults[name.toUpperCase()+'_API_KEY']);
      const body=JSON.parse(init.body);
      assert.ok(name==='gemini'?body.tools.length:body.text);
      return new Response('ok',{headers:{'x-secret':'hidden'}});
    });
    assert.equal(r.status,200);assert.equal(r.headers.get('x-secret'),null);
    assert.equal(await r.text(),'ok');
  }
});
test('reject unsupported input before calling upstream',async()=>{
  let called=false;
  for(const [path,data,status] of [['random',ai,404],['gemini?url=x',ai,404],['gemini',{...ai,tools:[]},400],['sarvam',{text:'x'.repeat(351)},400],['gemini',{...ai,context:'x'.repeat(13000)},400],['elevenlabs',{text:'Hello',model:'x'},400]]){
    assert.equal((await serve(request(path,data),defaults,()=>{called=true})).status,status);
  }
  assert.equal(called,false);
});
test('rate limits and outages fail closed',async()=>{
  let calls=0;
  for(const [patch,status] of [[{ENABLED:'false'},503],[{GEMINI_API_KEY:''},503],[{BURST:{limit:async()=>({success:false})}},429],[{QUOTA:{idFromName:()=>1,get:()=>({take:async()=>false})}},429],[{QUOTA:null},503]]){
    assert.equal((await serve(request('gemini',ai),{...defaults,...patch},()=>{calls++})).status,status);
  }
  assert.equal(calls,0);
  const r=await serve(request('gemini',ai),defaults,async()=>new Response('private',{status:401}));
  assert.equal(r.status,502);assert.equal(await r.text(),'');
});
test('UTC quotas across IPs, days and months',()=>{
  const env={...defaults,IP_DAILY_REQUESTS:1,GEMINI_DAILY:1,VOICE_DAILY:5,VOICE_MONTHLY:6};
  const now=new Date('2026-01-30Z');
  const one=reserve(null,env,'gemini','a',1,now);
  assert.ok(one);assert.equal(reserve(one,env,'gemini','b',1,now),null);
  assert.equal(reserve(one,env,'openai','a',1,now),null);
  const two=reserve(one,env,'voice','b',5,now);
  assert.ok(two);assert.equal(reserve(two,env,'voice','c',1,now),null);
  assert.equal(reserve(two,env,'voice','a',2,new Date('2026-01-31Z')),null);
  assert.ok(reserve(two,env,'voice','a',1,new Date('2026-01-31Z')));
  assert.ok(reserve(two,env,'voice','a',5,new Date('2026-02-01Z')));
});

import {reason} from '../../src/services/assistant/reasoning.mjs';
const gpt={...defaults,GPT_ENABLED:'true',OPENAI_API_KEY:'test-secret'};
for(const [text,tool,args,expected] of [
  ['play the song','respond',{intent:'execute',related:false,reply:'',actions:['resume']},'resume'],
  ['play my favourites','playCollection',{related:false,source:'liked',reply:'Playing {song}',name:null,order:null,filter:null},'collection:{"source":"liked"}'],
  ['what is a sitar','respond',{intent:'answer',related:false,reply:'A string instrument.',actions:[]},null]
])test('GPT through phone decoder - '+text,async()=>{
  const input={text,context:expected?ai.context:'{}'};
  const plan=await reason(input,async()=>{
    const response=await serve(request('gemini',input),gpt,async(url,init)=>{
      assert.equal(url,'https://api.openai.com/v1/responses');
      assert.equal(init.headers.Authorization,'Bearer test-secret');
      const body=JSON.parse(init.body);
      assert.equal(body.store,false);
      assert.equal(body.model,'gpt-6-luna');
      assert.ok(body.tools.some(t=>t.name===tool&&t.strict));
      return Response.json({status:'completed',output:[{type:'function_call',name:tool,arguments:JSON.stringify(args)}]});
    });
    return response.json();
  });
  assert.deepEqual(plan.actions,expected?[expected]:[]);
});
test('GPT outage falls back once, refusal never falls through',async()=>{
  for(const [result,count] of [[new Response(null,{status:429}),2],[Response.json({status:'completed',output:[]}),2],[Response.json({status:'completed',output:[{content:[{type:'refusal'}]}]}),1]]){
    let calls=0;
    const response=await serve(request('gemini',ai),gpt,async()=>++calls===1?result:Response.json({ok:true}));
    assert.equal(calls,count);
    assert.equal(response.status,200);
    if(count===1)assert.equal((await response.json()).candidates[0].finishReason,'SAFETY');
  }
});
test('GPT monthly cap survives day changes and disabled mode bypasses GPT',async()=>{
  const env={...gpt,OPENAI_MONTHLY:1};
  const used=reserve(null,env,'openai','a',1,new Date('2026-01-01Z'));
  assert.ok(used);
  assert.equal(reserve(used,env,'openai','b',1,new Date('2026-01-02Z')),null);
  const seen=[];
  await serve(request('gemini',ai),{...gpt,GPT_ENABLED:'false'},async url=>{seen.push(new URL(url).hostname);return Response.json({})});
  assert.deepEqual(seen,['generativelanguage.googleapis.com']);
});

test('command audio is bounded, metered and sent only to transcription',async()=>{
  const audio=bytes=>new Request('https://test.example/v1/transcribe',{method:'POST',headers:{'CF-Connecting-IP':'192.0.2.1','Content-Type':'application/octet-stream','Content-Length':String(bytes)},body:new Uint8Array(bytes)});
  for(const n of [0,3201,384002])assert.equal((await serve(audio(n),gpt)).status,400);
  const charges=[];
  const env={...gpt,QUOTA:{idFromName:()=>1,get:()=>({take:async(p,c,n)=>{charges.push([p,n]);return true}})}};
  const res=await serve(audio(32002),env,async(url,{body})=>{
    assert.equal(url,'https://api.openai.com/v1/audio/transcriptions');
    assert.equal(body.get('model'),'gpt-transcribe');
    assert.equal(body.get('file').size,32046);
    assert.deepEqual(body.getAll('languages[]'),['hi','en']);
    return Response.json({text:' कालो '});
  });
  assert.deepEqual(charges,[['transcribe',2]]);
  assert.equal((await res.json()).text,'कालो');
});
test('voice returns WAV only for matching speech',async()=>{
  for(const transcript of ['नमस्ते','completely different']){
    const socket=new EventTarget();
    socket.accept=socket.close=()=>{};
    socket.send=()=>{
      for(const event of [{type:'response.output_audio.delta',delta:'AAAAAA=='},{type:'response.output_audio_transcript.done',transcript},{type:'response.done',response:{status:'completed'}}])
        socket.dispatchEvent(new MessageEvent('message',{data:JSON.stringify(event)}));
    };
    const r=await serve(request('voice',{text:'नमस्ते'}),{...gpt,VOICE_MODE:'openai'},async()=>({webSocket:socket}));
    assert.equal(r.status,transcript==='नमस्ते'?200:503);
    if(r.ok)assert.equal((await r.arrayBuffer()).byteLength,48);
  }
});

test('legacy voice switch prevents all upstream calls',async()=>{
  for(const name of ['sarvam','elevenlabs']){
    const r=await serve(request(name,{text:'hello'}),{...defaults,LEGACY_VOICES:'false'},()=>assert.fail());
    assert.equal(r.status,503);
  }
});

test('follow-up type survives the phone decoder without granting an action',async()=>{
  const result=await reason(ai,async()=>{
    const r=await serve(request('gemini',ai),gpt,async(url,init)=>{
      const spec=JSON.parse(init.body).tools.find(t=>t.name==='respond').parameters;
      assert.ok(spec.required.includes('followUp'));
      return Response.json({status:'completed',output:[{type:'function_call',name:'respond',arguments:JSON.stringify({intent:'clarify',followUp:'choice',actions:[],reply:'पुराने गाने या कुछ नया?',related:false})}]});
    });
    return r.json();
  });
  assert.equal(result.followUp,'choice');
  assert.deepEqual(result.actions,[]);
});
import {price,summary} from './budget.mjs';
test('monthly INR cap includes every device and rolls over only at UTC month boundary',()=>{
  const now=new Date('2026-12-01Z');
  const env={...defaults,MONTHLY_INR:5};
  const a=reserve(null,env,'voice','a',5,now,'one');
  const b=reserve(a,env,'voice','b',5,now,'two');
  assert.equal(summary(b,env,now,'a','one').spent,5);
  for(const p of ['openai','voice','transcribe','gemini'])assert.equal(reserve(b,env,p,'c',1,new Date('2026-12-31Z'),'three'),null);
  assert.ok(reserve(b,env,'openai','a',1,new Date('2027-01-01Z'),'one'));
  assert.equal(reserve(null,{...env,MONTHLY_INR:undefined},'voice','a',1,now),null);
});
test('install follows network changes and separate installs share IP cap',()=>{
  const now=new Date(),env={...defaults,DEVICE_DAILY_REQUESTS:1,IP_DAILY_REQUESTS:2};
  const a=reserve(null,env,'openai','home',1,now,'a');
  assert.equal(reserve(a,env,'openai','mobile',1,now,'a'),null);
  const b=reserve(a,env,'openai','home',1,now,'b');
  assert.ok(b);
  assert.equal(reserve(b,env,'openai','home',1,now,'c'),null);
  assert.equal(summary(b,env,now,'home','b').network,0);
  assert.equal(summary(b,env,now,'mobile','c').device,1);
});
test('cached input, audio and missing usage are handled conservatively',()=>{
  assert.equal(price('openai',{input_tokens:1000,input_tokens_details:{cached_tokens:500},output_tokens:100}),11750);
  assert.equal(price('voice',{input_tokens:200,output_tokens:300}),612000);
  assert.equal(price('voice',{}),undefined);
  assert.equal(price('openai',{input_tokens:-1,output_tokens:3}),undefined);
});
test('usage requires a valid installation and never calls a provider',async()=>{
  const env={...defaults,QUOTA:{idFromName:()=>1,get:()=>({snapshot:async()=>({limit:500,spent:1,device:240,network:219})})}};
  const get=token=>serve(request('usage',{},token?{'X-Veena-Install':token}:{}),env,()=>assert.fail());
  assert.equal((await get()).status,403);
  assert.equal((await get('invalid')).status,400);
  const r=await get('a'.repeat(32));
  assert.equal(r.headers.get('Cache-Control'),'no-store');
  assert.deepEqual(await r.json(),{remaining:219});
});

import {freeVoice} from './freeVoice.mjs';
const freeEnv={...defaults,SARVAM_FREE_ONLY:'true',ELEVENLABS_FREE_ONLY:'true'};
function sample(url){
  const sarvam=url.includes('sarvam');
  const bytes=(sarvam?'RIFF':'ID3')+'a'.repeat(80);
  return sarvam?Response.json({audios:[btoa(bytes)]}):new Response(bytes);
}
test('free voice language order and automatic switch without paid speech',async()=>{
  for(const [text,first] of [['Hello there','elevenlabs'],['चलिए, सुनते हैं।','sarvam'],['Chaliye kuch sunte hain','sarvam']]){
    for(const code of [200,401,402,429,500]){
      const calls=[];
      const r=await freeVoice(text,freeEnv,async url=>{
        calls.push(new URL(url).hostname);
        return calls.length===1&&code!==200?new Response(null,{status:code}):sample(url);
      },async()=>true,new AbortController().signal,new Map());
      assert.equal(r.status,200);
      assert.equal(calls[0],'api.'+first+'.'+(first==='sarvam'?'ai':'io'));
      assert.equal(calls.length,code===200?1:2);
      assert(!calls.some(h=>h.includes('openai')));
      assert.equal(new Set(calls).size,calls.length);
    }
  }
});
test('unconfirmed accounts and exhausted free voices produce text-only',async()=>{
  const req=()=>request('voice',{text:'Hello'});
  let calls=0;
  const r=await serve(req(),{...freeEnv,SARVAM_FREE_ONLY:'false',ELEVENLABS_FREE_ONLY:'false'},()=>{calls++});
  assert.equal(r.status,503);
  const x=await serve(req(),{...freeEnv,QUOTA:{idFromName:()=>1,get:()=>({take:async()=>false})}},()=>{calls++});
  assert.equal(x.status,429);assert.equal(calls,0);
  const success=await serve(req(),freeEnv,async url=>sample(url));
  assert.equal(success.headers.get('X-Flare-Provider'),'elevenlabs');
});

test('150 spoken questions, independent of reply generation, then reset at midnight UTC',()=>{
  const now=new Date('2026-12-27T23:59:58Z');
  let state;
  for(let n=1;n<=150;n++){
    const take=(p,u)=>reserve(state,defaults,p,'home',u,now,'phone',String(n));
    state=take('transcribe',4);
    assert.ok(state);
    assert.equal(summary(state,defaults,now,'home','phone').device,151-n);
    state=take('openai',1);
    assert.ok(state);
    state=take('elevenlabs',5);
    assert.ok(state);
    assert.equal(summary(state,defaults,now,'home','phone').device,150-n);
  }
  assert.equal(reserve(state,defaults,'openai','home',1,now,'phone','151'),null);
  assert.equal(reserve(state,defaults,'gemini','home',1,now,'phone','151'),null);
  assert.equal(summary(state,defaults,new Date('2026-12-28Z'),'home','phone').device,150);
});
test('fallback and short retries charge provider budget but share one turn',()=>{
  const now=new Date();
  const a=reserve(null,defaults,'openai','n',1,now,'d','q');
  const b=reserve(a,defaults,'gemini','n',1,now,'d','q');
  const c=reserve(b,defaults,'openai','n',1,now,'d','q');
  assert.equal(summary(c,defaults,now,'n','d').device,149);
  assert.equal(c.daily.OPENAI,2);
  assert.equal(c.daily.GEMINI,1);
  const expired=reserve(c,defaults,'openai','n',1,new Date(now.getTime()+46000),'d','q');
  assert.equal(summary(expired,defaults,new Date(now.getTime()+46000),'n','d').device,148);
});
