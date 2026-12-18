import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';
const source=readFileSync('src/services/karaokeAiSession.ts','utf8')
  .replace(/^import .*$/gm,'').replace("new URL('../workers/karaokeAi.worker.ts', import.meta.url)","'worker'")
  .replace('export class KaraokeAiSession','class KaraokeAiSession');
let worker;
class MockWorker extends EventTarget {
  requests=[];
  constructor(){super();worker=this;}
  postMessage(m){this.requests.push(m.type)}
  send(data){this.dispatchEvent(new MessageEvent('message',{data}))}
  terminate(){this.stopped=true}
}
const Session=new Function('Worker','getKaraokeAiModelBytes',
  transformSync(source,{loader:'ts',target:'es2022'}).code+';return KaraokeAiSession;')(MockWorker,async()=>new ArrayBuffer(1));
const audio=new Float32Array(44100*12);
const states=[];
const s=new Session({srcUrl:'data:audio/wav;base64,AA==',trackId:'test',getCurrentTimeSec:()=>4,
  ctx:{sampleRate:44100,decodeAudioData:async()=>({duration:12,sampleRate:44100,length:audio.length,numberOfChannels:2,getChannelData:()=>audio})},
  mixerNode:{port:{postMessage(){}}},onStatus:mode=>states.push(mode)});
const start=s.start();
await new Promise(resolve=>setImmediate(resolve));
s.refill();s.notifySeek(4);
assert.deepEqual(worker.requests,['init']);
worker.send({type:'ready'});await start;
assert.deepEqual(worker.requests,['init','separate']);
const chunk=new Float32Array(134064);
worker.send({type:'chunk',startSample:1,left:chunk,right:chunk,inferMs:150});
assert.equal(states.at(-1),'preparing-ai');
s.notifyMixerUsingAi(true);
assert.equal(states.at(-1),'ai');
assert.equal(worker.requests.length,3);
s.dispose();
assert(worker.stopped);
console.log('Delayed worker startup, seek, refill and AI activation passed');
