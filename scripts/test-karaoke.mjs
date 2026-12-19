import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';
import assert from 'node:assert/strict';
function processor(file,sampleRate) {
  let C;
  runInNewContext(readFileSync('public/worklets/karaoke-'+file+'.js','utf8'),{
    sampleRate, Float32Array, AudioWorkletProcessor:class { port={postMessage(){}}; },
    registerProcessor:(_,type)=>C=type
  });
  return new C();
}
for (const sr of [44100,48000]) {
  const dsp=processor('dsp-processor',sr);
  const stereo=()=>[new Float32Array(128),new Float32Array(128)];
  const input=stereo(),out=stereo();
  let peak=0, jump=0, prev=0;
  for(let b=0;b<600;b++){
    for(let i=0;i<128;i++)input[0][i]=input[1][i]=.99*Math.sin(2*Math.PI*85*(128*b+i)/sr);
    dsp.process([input],[out],{karaokeMix:[1]});
    for(const x of out[0]){
      peak=Math.max(peak,Math.abs(x));jump=Math.max(jump,Math.abs(x-prev));prev=x;
    }
  }
  assert(peak<.97 && jump<.03);
  const m=processor('stem-mixer',sr);
  const send=data=>m.port.onmessage({data});
  send({type:'sync',playing:true,sampleOffset:0});
  send({type:'mode',aiEnabled:true});
  const n=8192;
  for(let k=0;k<2;k++){
    const audio=new Float32Array(n+Math.round(.04*sr)).fill(k===0?.4:-.2);
    send({type:'chunk',startSample:k*n,coreEnd:(k+1)*n,left:audio,right:audio});
  }
  input.forEach(a=>a.fill(.05));
  prev=.05;
  let change=0;
  for(let b=0;b<140;b++){
    m.process([input],[out]);
    for(const x of out[0]){change=Math.max(change,Math.abs(x-prev));prev=x;}
  }
  assert(change<.001 && Math.abs(prev-.05)<.00001);
  console.log({sr,peak,jump,change});
}
for (const sr of [44100,48000]) {
  const m=processor('stem-mixer',sr);
  const sync=(sampleOffset,seek=false)=>m.port.onmessage({data:{type:'sync',playing:true,sampleOffset,seek}});
  sync(0,true);
  m.port.onmessage({data:{type:'mode',aiEnabled:true}});
  const audio=new Float32Array(sr*8).fill(.3);
  m.port.onmessage({data:{type:'chunk',startSample:0,left:audio,right:audio}});
  const silent=[new Float32Array(128),new Float32Array(128)], out=silent.map(x=>x.slice());
  for(let i=0;i<2000;i++){
    const before=m.headSample;
    if(i%64===0) sync(Math.round(before+(i<1000?.19:-.14)*sr));
    assert.equal(m.headSample,before);
    m.process([silent],[out]);
    assert(Math.abs(m.headSample-before-128)<.8);
    if(i>20) assert(out[0].every(v=>Math.abs(v-.3)<.0001));
  }
  sync(sr,true);
  assert.equal(m.headSample,sr);
  console.log('Drift, continuity and seek passed',sr);
}
// Start with only half a second remaining in the first available window.
// The next result is late. No brief AI -> DSP -> AI transition is allowed.
for (const sr of [44100,48000]) {
  const m=processor('stem-mixer',sr), changes=[];
  m.port.postMessage=msg=>{if(msg.type==='state')changes.push(msg.usingAi)};
  const send=data=>m.port.onmessage({data});
  const add=n=>{const x=new Float32Array(sr*3).fill(.25);send({type:'chunk',startSample:n*sr*3,left:x,right:x})};
  const input=[new Float32Array(128).fill(.12),new Float32Array(128).fill(.12)],out=input.map(x=>x.slice());
  const run=seconds=>{for(let i=0;i<sr*seconds;i+=128){m.process([input],[out]);assert(out[0].every(x=>x>.11&&x<.26))}};
  send({type:'mode',aiEnabled:true,trackEnd:sr*12});
  send({type:'sync',playing:true,sampleOffset:sr*2.5,seek:true});
  add(0);run(1);add(1);run(.2);assert.deepEqual(changes,[]);
  add(2);run(2);add(3);run(5);assert.deepEqual(changes,[true]);
  console.log('Late window startup and continuous AI passed',sr);
}
{
  const m=processor('stem-mixer',44100),changes=[];
  m.port.postMessage=msg=>{if(msg.type==='state')changes.push(msg.usingAi)};
  const send=data=>m.port.onmessage({data});
  send({type:'sync',playing:false,sampleOffset:44100,seek:true});
  send({type:'mode',aiEnabled:true,trackEnd:44100*6});
  const audio=new Float32Array(44100*3);
  send({type:'chunk',startSample:0,left:audio,right:audio});
  assert.deepEqual(changes,[]);
  send({type:'chunk',startSample:audio.length,left:audio,right:audio});
  assert.deepEqual(changes,[true]);
  console.log('Paused AI readiness passed');
}
for (const sr of [44100,48000]) {
  const mixer=processor('stem-mixer',sr);
  const send=data=>mixer.port.onmessage({data});
  const input=[new Float32Array(128).fill(.1),new Float32Array(128).fill(.1)];
  const out=input.map(a=>a.slice());
  const ai=new Float32Array(sr*4).fill(.6);
  for(let pass=0;pass<10;pass++) {
    send({type:'sync',playing:true,sampleOffset:0,seek:true});
    send({type:'mode',aiEnabled:true,trackEnd:ai.length});
    send({type:'chunk',startSample:0,coreEnd:ai.length,left:ai,right:ai});
    for(let i=0;i<30;i++)mixer.process([input],[out]);
    let last=out[0].at(-1);
    assert(last>.59);
    send({type:'reset',aiEnabled:false});
    for(let i=0;i<25;i++){
      mixer.process([input],[out]);
      for(const x of out[0]){assert(Math.abs(x-last)<.001);last=x;}
    }
    assert.deepEqual(out,input);
    assert.equal(mixer.segments.length,0);
  }
  console.log('10 smooth PureVoice exits and exact dry signal',sr);
}
