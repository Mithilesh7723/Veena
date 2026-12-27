import {build} from 'esbuild';
import assert from 'node:assert/strict';
import {gateway} from '../server/assistant/gateway.mjs';
const output=await build({entryPoints:['src/services/assistant/flare.ts'],bundle:true,format:'esm',write:false});
const {validateReply}=await import('data:text/javascript;base64,'+Buffer.from(output.outputFiles[0].contents).toString('base64'));
const id='f'.repeat(32);
for(const actions of [['delete'],['download'],['play:https://bad'],['pause','next'],['timer:181'],['dock','fullscreen'],['mood:unknown'],[null],['pause','timer:1','dock','artist']]){
  assert.throws(()=>validateReply({actions,id,reply:'Hi'}));
}
assert.throws(()=>validateReply({id,actions:[],reply:'Hi',url:'https://bad'}));
assert.deepEqual(validateReply({id,actions:['mood:romantic','fullscreen','timer:30'],reply:'Hi'}).actions.map(a=>a.type),['mood','open','timer']);
const server=gateway({answer:async({text})=>text==='90s'?{reply:'Playing {song}',actions:['mood:90s']}:{reply:'Namaste',actions:[]},async *speak(text){assert.equal(text,'Namaste');yield 'audio'}},'123456');
await new Promise(resolve=>server.listen(0,'127.0.0.1',resolve));
let token='';
const post=(path,data)=>fetch('http://127.0.0.1:'+server.address().port+'/'+path,{method:'POST',headers:{'content-type':'application/json',authorization:'Bearer '+token},body:JSON.stringify(data)});
try{
  assert.equal((await post('ask',{text:'Hello'})).status,403);
  assert.equal((await post('pair',{pin:'123457'})).status,403);
  token=(await (await post('pair',{pin:'123456'})).json()).token;
  assert.equal((await post('pair',{pin:'123456'})).status,403);
  assert.equal((await post('ask',{text:'x'.repeat(361)})).status,400);
  const offer=validateReply(await (await post('ask',{text:'ajj mera mood accha nhi h',locale:'hi',offerMood:true})).json());
  assert.deepEqual(offer.actions,[]);
  assert.equal(offer.reply,'Namaste');
  const intro=validateReply(await (await post('ask',{text:'90s',choice:'retro'})).json());
  assert.equal(intro.actions[0].mood,'90s');
  assert.equal((await (await post('announce',{id:intro.id,title:'Pehla Nasha'})).json()).reply,'Playing Pehla Nasha');
  assert.equal((await post('announce',{id:intro.id,title:'Replay'})).status,400);
  const plain=await (await post('ask',{text:'hello'})).json();
  assert.equal((await post('voice',{id:plain.id})).status,404);
  const reply=validateReply(await (await post('ask',{text:'hello',voice:true,voiceProvider:'sarvam-elevenlabs'})).json());
  assert.equal((await post('voice',{id:reply.id})).status,200);
  assert.equal((await post('voice',{id:reply.id})).status,404);
  for(let i=0;i<12;i++)await post('ask',{text:'hello'});
  assert.equal((await post('ask',{text:'hello'})).status,429);
  console.log('Flare validation, pairing, consent, voice replay and rate limit checks passed');
}finally{server.close()}
import {gemini} from '../server/assistant/gemini.mjs';
const originalFetch=globalThis.fetch;
try {
  for(const [intent,reply,expected] of [['clarify','Which decade',[]],['execute','Would you like this?',[]],['execute','Playing {song}',['mood:90s']]]){
    globalThis.fetch=async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({intent,reply,actions:['mood:90s']})}]}}]});
    assert.deepEqual((await gemini('test').answer({text:'test'})).actions,expected);
  }
}finally{globalThis.fetch=originalFetch}
import {cloudVoice} from '../server/assistant/cloudVoice.mjs';
import {readFileSync} from 'node:fs';
const wav=readFileSync('server/assistant/hindi-preview.wav');
import {execFileSync} from 'node:child_process';
const mp3=execFileSync('ffmpeg',['-loglevel','error','-i','pipe:0','-f','mp3','pipe:1'],{input:wav});
for(const [text,language] of [['नमस्ते','hi-IN'],['Chaliye kuch sunte hain','hi-IN'],['Hello','en-IN']]){
  for(const failure of [0,401,402,403,429,503,'timeout','invalid']){
    const calls=[],cooldown=new Map();
    const hosts=['api.elevenlabs.io','api.sarvam.ai'];
    if(language==='hi-IN')hosts.reverse();
    const post=async(url,opts)=>{
      calls.push(new URL(url).hostname);
      const body=JSON.parse(opts.body);
      assert.equal(body.text,text==='Chaliye kuch sunte hain'?'चलिए, कुछ सुनते हैं':text);
      if(new URL(url).hostname===hosts[0]&&failure){
        if(failure==='timeout')throw Error('timeout');
        if(failure==='invalid')return new Response('invalid');
        return new Response('',{status:failure});
      }
      if(url.includes('elevenlabs')){
        assert.equal(body.language_code,language.slice(0,2));
        return new Response(mp3);
      }
      assert.equal(body.language_code,language);
      return Response.json({audios:[wav.toString('base64')]});
    };
    const speak=async()=>{
      let bytes=0;
      for await(const chunk of cloudVoice(text,()=> 'test',post,cooldown))bytes+=Buffer.from(chunk,'base64').length;
      assert(bytes>96000);
    };
    await speak();
    assert.deepEqual(calls,failure?hosts:[hosts[0]]);
    if(failure){
      calls.length=0;await speak();assert.deepEqual(calls,[hosts[1]]);
      const first=language==='hi-IN'?'sarvam':'elevenlabs'; cooldown.set(first,0);
      assert(!(await cloudVoice(text,()=> 'test',async()=>language==='hi-IN'?Response.json({audios:[wav.toString('base64')]}):new Response(mp3),cooldown).next()).done);
      assert(!cooldown.has(first));
    }
  }
}
await assert.rejects(cloudVoice('hello',()=>'',()=>assert.fail(),new Map()).next());
const denied=[];
await assert.rejects(cloudVoice('hello',()=> 'test',async url=>{denied.push(new URL(url).hostname);return new Response('',{status:429})},new Map()).next());
assert.deepEqual(denied,['api.elevenlabs.io','api.sarvam.ai']);
console.log('Language-specific voice order, fallback, cooldown, recovery and double failure passed');
try {
  const turns=['older',...Array(8).fill('middle'),'last','latest'].map(question=>({question,answer:'Answer'}));
  let request;
  globalThis.fetch=async(_,opts)=>{
    request=JSON.parse(opts.body).contents[0].parts;
    return Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({related:true,intent:'execute',reply:'Pausing now.',actions:['pause']})}]}}]});
  };
  const result=await gemini('test').answer({text:'Pause music',context:JSON.stringify({turns,heard:['pause my music']})});
  assert.equal(result.related,false);
  assert.equal(result.reply,'');
  assert.deepEqual(result.actions,['pause']);
  assert(!request[0].text.includes('older'));
  assert(request[0].text.includes('latest'));
  assert(request[1].text.includes('pause my music'));
}finally{globalThis.fetch=originalFetch}
console.log('Ten-turn history, recognition alternatives and silent controls passed');
try {
  globalThis.fetch=async()=>Response.json({candidates:[{finishReason:'STOP',content:{parts:[{text:JSON.stringify({
    related:true,intent:'execute',reply:'He was a singer. Playing {song}.',actions:['artist:Kishore Kumar']
  })}]}}]});
  const answer=await gemini('test').answer({text:'Tell me about Kishore Kumar'});
  assert.deepEqual(answer.actions,[]);
  assert.equal(answer.reply,'He was a singer.');
}finally{globalThis.fetch=originalFetch}
