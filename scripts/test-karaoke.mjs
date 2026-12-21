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
    dsp.process([input],[out]);
    for(const x of out[0]){
      peak=Math.max(peak,Math.abs(x));jump=Math.max(jump,Math.abs(x-prev));prev=x;
    }
  }
  assert(peak<.97 && jump<.03);
}

// A steady center tone must not pulse when an unrelated stereo accent enters.
for (const sr of [44100,48000]) {
  const dsp = processor('dsp-processor', sr);
  const pair = () => [new Float32Array(128), new Float32Array(128)];
  const input = pair(), out = pair(), levels = [];
  for (let block = 0; block < 1500; block++) {
    for (let i = 0; i < 128; i++) {
      const t = (block * 128 + i) / sr;
      const center = .35 * Math.sin(2 * Math.PI * 1400 * t);
      const side = (block % 160 < 80 ? .075 : 0) * Math.sin(2 * Math.PI * 400 * t);
      input[0][i] = center + side;
      input[1][i] = center - side;
    }
    dsp.process([input], [out]);
    if (block > 500) levels.push(Math.sqrt(out[0].reduce((sum,x,i) =>
      sum + ((x + out[1][i]) / 2) ** 2, 0) / 128));
  }
  const swing = 20 * Math.log10(Math.max(...levels) / Math.min(...levels));
  assert(swing < 2 && Math.max(...levels) < .03);
  console.log('Center variation in dB', sr, swing);
}

// Changing render quantum size must not lose, duplicate, or shift any samples.
for (const sr of [44100, 48000]) {
  const reference = processor('dsp-processor', sr);
  const variable = processor('dsp-processor', sr);
  const src = [1,-1].map(sign => Float32Array.from({length:sr * 2}, (_, i) =>
    .32 * Math.sin(2*Math.PI*930*i/sr) + sign * .16 * Math.sin(2*Math.PI*6400*i/sr)));
  function run(node, sizes) {
    const dst = src.map(a => new Float32Array(a.length).fill(NaN));
    for (let pos=0, k=0; pos<src[0].length; k++) {
      const end = pos + sizes[k % sizes.length];
      const slice = a => a.subarray(pos, end);
      node.process([src.map(slice)], [dst.map(slice)]);
      pos = end;
    }
    return dst;
  }
  const a = run(reference,[128]), b = run(variable,[64,256,128,32]);
  for (let i=0;i<a[0].length;i++) {
    for (const c of [0,1]) assert(Math.abs(a[c][i]-b[c][i])<.001);
  }
  console.log('Continuous stereo output across render sizes', sr);
}
const retired=processor('dsp-processor',48000);
retired.port.onmessage({data:'retire'});
assert.equal(retired.process([[]],[[]]),false);
