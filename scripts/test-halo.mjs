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
const say=text=>playReply(ctx,text,.5,()=>{});
await say('How are you?');
assert.equal(requests[0].provider,'elevenlabs');
assert.equal(requests[0].voice_settings.speed,.85);
await say('चलिए Tum Hi Ho सुनते हैं।');
assert.equal(requests[1].provider,'sarvam');
assert.equal(requests[1].text,'चलिए, तुम ही हो सुनते हैं।');
assert.equal(requests[1].pace,.85);
denied='sarvam';
await say('आप कैसे हैं?');
await say('आप कैसे हैं?');
assert.deepEqual(requests.slice(2).map(r=>r.provider),['sarvam','elevenlabs','elevenlabs']);
console.log('Android voice order, speed, denial fallback and cooldown passed');
assert.equal(prepareSpeech('Mera gaana bajao').text,'मेरा गाना बजाओ');
assert.equal(prepareSpeech('Thoda aur chalao').text,'थोड़ा aur चलाओ');
const cancel=new AbortController();
let stopped=0;
node.start=()=>queueMicrotask(()=>cancel.abort());
node.stop=()=>{stopped++};
await playReply(ctx,'Hello',.5,()=>{},cancel.signal);
assert.equal(stopped,1);
console.log('Mid-speech cancellation passed');
