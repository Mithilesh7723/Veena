import {build} from 'esbuild';
import assert from 'node:assert/strict';
globalThis.localStorage={getItem:()=>null,setItem(){}};
globalThis.window=globalThis;
const bundle=await build({entryPoints:['src/services/audioEngine.ts'],bundle:true,write:false,format:'esm',plugins:[{
  name:'mock-phone',setup(ctx){
    ctx.onResolve({filter:/.*/},args=>args.kind==='entry-point'?null:{path:args.path,namespace:'phone'});
    ctx.onLoad({filter:/.*/,namespace:'phone'},()=>({loader:'js',contents:`
      module.exports={
        NativeDeck:globalThis.Deck,canPlayNative:url=>/^(https:|http:\\/\\/127|veena-offline:)/.test(url),
        isLiveRadioTrack:t=>t?.live, registerActiveBlobUrlsProvider(){},
        files:{file:async ({key})=>({size:key==='song:b'?99:0})},
        mediaNotificationService:{getLocalMediaPort:async()=>9000},
        sleepTimerService:{getOption:()=>globalThis.timer,subscribe(){}}
      }`}));
  }
}]});
globalThis.Deck=class {
  nominal(){}
  queue(items,repeat){this.items=items;this.repeat=repeat;}
};
const {engine}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const deck=engine.audioEl=new Deck();
const song=id=>({id,title:id,artist:'fixture',streamUrl:'https://example.org/'+id});
engine.queue=[song('a'),song('b'),{...song('c'),ytVideoId:'fixture'},song('d')];
engine._currentTrack=engine.queue[0];
engine._repeat='none';
await engine.syncNativeQueue();
assert.deepEqual(deck.items.map(t=>t.trackId),['b','c','d']);
assert.equal(deck.items[0].url,'veena-offline:b');
assert.match(deck.items[1].url,/127.0.0.1:9000\/innertube-stream/);
const stale=engine.syncNativeQueue();
engine.queue.splice(1,1);
await Promise.all([stale,engine.syncNativeQueue()]);
assert.deepEqual(deck.items.map(t=>t.trackId),['c','d']);
engine._repeat='one';
await engine.syncNativeQueue();
assert(deck.repeat && !deck.items.length);
globalThis.timer='end_of_track';
await engine.syncNativeQueue();
assert(!deck.repeat && !deck.items.length);
globalThis.timer=null;
engine._repeat='all';
engine.queueIndex=2;
engine._currentTrack=engine.queue[2];
await engine.syncNativeQueue();
assert.equal(deck.items[0].trackId,'a');
engine._shuffle=true;
await engine.syncNativeQueue();
assert.equal(deck.items.length,1);
assert.equal(deck.items[0].index,engine.peekNextTrackIndex());
engine.setCrossfadeSeconds(3);
assert(!deck.items.length);
console.log('Native queue, offline, YouTube, stale edits, sleep, repeat, shuffle and crossfade passed');
