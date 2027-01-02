import assert from 'node:assert/strict';
import {readFileSync} from 'node:fs';
import {transformSync} from 'esbuild';

// Run the actual engine watchdogs with a deterministic clock and no media network.
const source=readFileSync('src/services/audioEngine.ts','utf8');
const methods=source.slice(source.indexOf('  private youtubeDeadline'),source.indexOf('  private bindAudioListeners'));
const timers=new Map();
let serial=0;
const clock={
  setTimeout(fn,ms){timers.set(++serial,{fn,ms});return serial;},
  clearTimeout(id){timers.delete(id);}
};
const code=transformSync('class Engine {'+methods+'}',{loader:'ts'}).code;
const Engine=Function('window','clearTimeout','NativeDeck','isLiveRadioTrack','HTMLMediaElement',code+';return Engine')(clock,clock.clearTimeout,class {},()=>false,{NETWORK_LOADING:2});
const run=ms=>{
  const entry=[...timers.entries()].find(([,v])=>v.ms===ms);
  assert(entry,'missing timer '+ms);
  timers.delete(entry[0]);entry[1].fn();
};
const calls=[];
const e=Object.assign(new Engine(),{
  _loadRequestId:1,_currentTrack:{id:'a',title:'fixture'},_resolvingFallbackReqId:1,
  clearAudioElement(el){calls.push('clear');el.src='';},
  onBuffering(v){calls.push(v);},emitPlayState(v){calls.push(v);},
  syncMediaSessionState(){},onError(){calls.push('retry');},
  handleStreamError(){calls.push('recover');}
});
function arm(){
  e.audioEl={src:'http://127.0.0.1:1234/innertube-stream?id=fixture',paused:false,readyState:1,networkState:2,buffered:{length:1}};
  e.armStreamLoadWatchdog(e._loadRequestId,e.audioEl);
}
arm();
const deadline=e.youtubeDeadline;
run(8500);
assert.deepEqual(calls,['recover']);
arm();arm();
assert.equal(e.youtubeDeadline,deadline);
run(20000);
assert.equal(timers.size,0);
assert.equal(e._loadRequestId,2);
assert.equal(e._resolvingFallbackReqId,0);
assert.deepEqual(calls,['recover','clear',false,false,'retry']);
arm();e.cancelYoutubeDeadline();e.clearStreamLoadWatchdog();
assert.equal(timers.size,0);
arm();e._loadRequestId++;run(20000);run(8500);
assert.equal(calls.length,5);
console.log('Stale buffers, repeated retries, cancellation and track replacement passed');
