import test from 'node:test';
import assert from 'node:assert/strict';
import {serve,reserve} from './service.mjs';
import {readFileSync} from 'node:fs';
const config=JSON.parse(readFileSync(new URL('./wrangler.jsonc',import.meta.url)));
const defaults={...config.vars,ENABLED:'true',GEMINI_API_KEY:'fake-google',SARVAM_API_KEY:'fake-sarvam',ELEVENLABS_API_KEY:'fake-eleven',BURST:{limit:async()=>({success:true})},QUOTA:{idFromName:()=>1,get:()=>({take:async()=>true})}};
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
  const env={...defaults,IP_DAILY_REQUESTS:1,GEMINI_DAILY:1,SARVAM_DAILY:5,SARVAM_MONTHLY:6};
  const now=new Date('2026-01-30Z');
  const one=reserve(null,env,'gemini','a',1,now);
  assert.ok(one);assert.equal(reserve(one,env,'gemini','b',1,now),null);
  assert.equal(reserve(one,env,'sarvam','a',1,now),null);
  const two=reserve(one,env,'sarvam','b',5,now);
  assert.ok(two);assert.equal(reserve(two,env,'sarvam','c',1,now),null);
  assert.equal(reserve(two,env,'sarvam','a',2,new Date('2026-01-31Z')),null);
  assert.ok(reserve(two,env,'sarvam','a',1,new Date('2026-01-31Z')));
  assert.ok(reserve(two,env,'sarvam','a',5,new Date('2026-02-01Z')));
});
