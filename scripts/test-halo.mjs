import {build} from 'esbuild';
import assert from 'node:assert/strict';
const bundle=await build({entryPoints:['src/services/assistant/pronunciation.ts'],bundle:true,format:'esm',write:false});
const {prepareSpeech}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
for(const [input,expected] of [
  ['Chaliye aaj kuch Kishore Kumar ke gaane sunte hain','चलिए, आज कुछ किशोर कुमार के गाने सुनते हैं'],
  ['चलिए Tum Hi Ho सुनते हैं।','चलिए, तुम ही हो सुनते हैं।'],
  ['सुनिए Dil और Geet','सुनिए दिल और गीत'],
  ['ठीक है playlist शुरू करती हूँ।','ठीक है, playlist शुरू करती हूँ।'],
  ['चलिए Dheere Dheere सुनते हैं','चलिए, धीरे धीरे सुनते हैं'],
  ['The sitar is a string instrument.','The sitar is a string instrument.'],
  ['Hi, how are you?','Hi, how are you?'],
  ['I will play The Weeknd.','I will play The Weeknd.']
])assert.equal(prepareSpeech(input).text,expected);
assert.equal(prepareSpeech('A sitar is a musical instrument.').hindi,false);
assert.equal(prepareSpeech('Chaliye aaj kuch sunte hain').hindi,true);
console.log('Speech normalization checks passed');

const client=await build({entryPoints:['src/services/assistant/flare.ts'],bundle:true,format:'esm',write:false,
  plugins:[{name:'mock-device',setup(builder){
    builder.onResolve({filter:/^@capacitor\/core$/},()=>({path:'device',namespace:'mock'}));
    builder.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const registerPlugin=()=>globalThis.mockPhone'}));
  }}]});
const requests=[];
let denied='';
globalThis.mockPhone={request:async({provider,body})=>{
  requests.push({provider,...JSON.parse(body)});
  if(provider===denied)return {status:403};
  return {status:200,data:provider==='sarvam'?JSON.stringify({audios:['AA==']}):'AA=='};
}};
const {playReply}=await import('data:text/javascript;base64,'+Buffer.from(client.outputFiles[0].contents).toString('base64'));
const node={connect(n){return n;},gain:{},start(){this.onended();}};
const ctx={state:'running',createBufferSource:()=>node,createAnalyser:()=>node,createGain:()=>node,decodeAudioData:async()=>({})};
globalThis.localStorage={getItem:key=>key==='flare.cloudSpeech'?'1':null};
const say=text=>playReply(ctx,text,.5,()=>{});
// Follow-up listening must wait for the audio device, even after synthesis finishes.
const instantStart=node.start;
let started=false,finished=false;
node.start=()=>{started=true;};
const reply=say('How are you?').then(()=>{finished=true;});
await new Promise(resolve=>setImmediate(resolve));
assert.equal(started,true);
assert.equal(finished,false,'A reply is still playing');
node.onended();
await reply;
assert.equal(finished,true);
node.start=instantStart;
await say('चलिए Tum Hi Ho सुनते हैं।');
assert.deepEqual(requests.map(r=>r.provider),['voice','voice']);
assert.equal(prepareSpeech('Mera gaana bajao').text,'मेरा गाना बजाओ');
assert.equal(prepareSpeech('Thoda aur chalao').text,'थोड़ा aur चलाओ');
const cancel=new AbortController();
let stopped=0;
node.start=()=>queueMicrotask(()=>cancel.abort());
node.stop=()=>{stopped++};
await playReply(ctx,'Hello',.5,()=>{},cancel.signal);
assert.equal(stopped,1);
console.log('Mid-speech cancellation passed');

denied='voice';
await assert.rejects(say('आप कैसे हैं?'));
await assert.rejects(say('Try again'));
assert.deepEqual(requests.map(r=>r.provider),['voice','voice','voice','voice']);
