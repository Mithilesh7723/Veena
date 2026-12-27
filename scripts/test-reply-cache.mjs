import {build} from 'esbuild';
import assert from 'node:assert/strict';
const code=await build({entryPoints:['src/services/assistant/replyCache.ts'],bundle:true,format:'esm',write:false});
const {rememberReply,cachedReply,clearReplyCache}=await import('data:text/javascript;base64,'+Buffer.from(code.outputFiles[0].contents).toString('base64'));
const audio={length:200,numberOfChannels:1};
const time=Date.now,delay=globalThis.setTimeout;
try{
  globalThis.setTimeout=()=>1;
  for(let i=0;i<9;i++)await rememberReply(String(i),async()=>audio);
  assert.equal(cachedReply('0'),undefined);
  assert.equal(cachedReply('8'),audio);
  await rememberReply('large',async()=>({...audio,length:2000000}));
  assert.equal(cachedReply('large'),undefined);
  Date.now=()=>time()+600001;
  assert.equal(cachedReply('8'),undefined);
  await rememberReply('cancel',async()=>audio,AbortSignal.abort());
  assert.equal(cachedReply('cancel'),undefined);
  await rememberReply('late',async()=>{clearReplyCache();return audio});
  assert.equal(cachedReply('late'),undefined);
}finally{Date.now=time;globalThis.setTimeout=delay}
console.log('Reply size, eviction, expiry, cancellation and clearing passed');
