import assert from 'node:assert/strict';
import {build} from 'esbuild';
import {reason,modelRequest} from '../src/services/assistant/reasoning.mjs';
import {gptRequest,gptResult} from '../server/flare-worker/openai.mjs';
const bundle=await build({entryPoints:['src/services/assistant/musicSession.ts'],bundle:true,write:false,format:'esm'});
const {MusicSession,compactContext,continuing,singerRequest,allowVersion}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const session=new MusicSession();
const track={id:'a',title:'Sample',artist:'Composer, Singer',vocalists:['Singer'],composers:['Composer'],album:'Film',source:'lossless'};
session.expect('a','Singer');
assert.equal(session.active(track),undefined);
session.started(track);
assert.equal(session.active(track),'Singer');
for(const suffix of ['',' (From Film)',' - Remix',' | official video',' (Live)',' Reprise',' slowed',' - Lo-Fi',' [Remastered]']){
  assert(session.seen({...track,id:'new',title:'Sample'+suffix,artist:'Channel'},true),suffix);
}
assert.deepEqual(session.singers({...track,id:'new',vocalists:undefined}),['Singer']);
assert.deepEqual(session.singers({...track,id:'video',source:'youtube',vocalists:undefined}),[]);
for(const text of ['play another song by the same singer','Play other songs by this artist','isi singer ka ek aur gaana chalao','इस सिंगर का दूसरा गाना चलाओ'])assert(singerRequest(text),text);
for(const text of ['who is this singer','do not play another by this artist','which other songs by this singer','इस सिंगर का दूसरा गाना मत चलाओ','Play something by someone else'])assert(!singerRequest(text),text);
for(const text of ['one more','play another song','ek aur','एक और','something else'])assert(continuing(text));
for(const text of ['play something else outside my library','play another song by Rafi','do not play another'])assert(!continuing(text));
assert(!allowVersion('no remix','Demo remix'));
assert(allowVersion('play a remix','Demo remix'));
for(let i=1;i<=35;i++){
  const next={...track,id:String(i),title:'Song '+i};
  assert(!session.seen(next,true));
  session.started(next);
  assert(session.seen(next,true));
}
assert(!session.seen(track,true));
assert(!session.active(track));
const now=Date.now;
Date.now=()=>now()+1800001;
assert(!session.seen({...track,id:'35'},true));
Date.now=now;
for(const word of ['ह','a','😊']){
  const json=compactContext({turns:Array.from({length:15},(_,i)=>({question:word.repeat(220),answer:String(i)})),heard:[word.repeat(160)],player:{state:'playing'}});
  assert(Buffer.byteLength(json)<=9600&&json.length<=5800);
  assert.equal(JSON.parse(json).turns.at(-1).answer,'14');
}
for(const [reference,expected] of [['singer','artist:Singer'],['movie','play:Soundtrack Film']]){
  const input={text:'play one more',context:JSON.stringify({player:{musicReferences:true},metadata:session.snapshot(track)})};
  const body=gptRequest(modelRequest(input).body);
  assert.equal(body.store,false);
  assert(body.prompt_cache_key);
  const reply=await reason(input,async()=>gptResult({status:'completed',output:[{type:'function_call',name:'continueMusic',arguments:JSON.stringify({reference,reply:'Playing {song}.'})}]},body));
  assert.deepEqual(reply.actions,[expected]);
}
console.log('Music memory, playback confirmation, language, version exclusions, tool scopes and context limits passed');

// Across a duet, retain only a singer selected and heard. A new manual track releases it.
const duet={...track,id:'duet',artist:'Second, Singer',vocalists:['Second','Singer']};
session.expect(duet.id,'Singer');
session.started(duet);
assert.deepEqual(session.singers(duet),['Singer']);
session.started({...track,id:'manual'});
assert.equal(session.active(duet),undefined);
assert.deepEqual(session.singers(duet),['Second','Singer']);
for(const [metadata,expected] of [[session.snapshot(duet),'Which singer'],[undefined,'Which song'],[{},'Which singer']]){
  const input={text:'another by that singer',context:JSON.stringify({player:{musicReferences:true},metadata})};
  const answer=await reason(input,async()=>({candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:'continueMusic',args:{reference:'singer',reply:'{song}'}}}]}}]}));
  assert.deepEqual(answer.actions,[]);
  assert(answer.reply.startsWith(expected));
}
const old=gptRequest(modelRequest({text:'Play music',context:'{"player":{}}'}).body);
assert(!old.tools.some(t=>t.name==='continueMusic'));
console.log('Duet focus, manual switches, missing credits and older client compatibility passed');
session.clear();
assert.equal(session.continuation(duet,[track,{...track,id:'another'}]),'Singer');
assert.equal(session.continuation(duet,[]),undefined);
assert.equal(session.continuation(track,[]),'Singer');
session.started(duet);
session.tagQueue([duet],'Singer');
assert.equal(session.continuation(duet,[]),'Singer');
session.clear();
assert.equal(session.continuation(duet,[]),undefined);
