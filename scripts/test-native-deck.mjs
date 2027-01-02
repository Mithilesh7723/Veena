import {build} from 'esbuild';
import assert from 'node:assert/strict';
const handlers={},commands=[];
globalThis.window=globalThis;
globalThis.localStorage={getItem:()=>null};
globalThis.mockDeck={
  addListener(name,fn){handlers[name]=fn;return Promise.resolve({});},
  async command(c){commands.push(c);}
};
const bundle=await build({entryPoints:['src/services/nativeDeck.ts'],format:'esm',write:false,bundle:true,plugins:[{
  name:'phone',
  setup(ctx){
    ctx.onResolve({filter:/^@capacitor\/core$/},()=>({path:'mock',namespace:'phone'}));
    ctx.onLoad({filter:/.*/,namespace:'phone'},()=>({contents:"export const registerPlugin=()=>globalThis.mockDeck,Capacitor={getPlatform:()=> 'android',isPluginAvailable:()=>true};"}));
  }
}]});
const {NativeDeck,canPlayNative}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const tick=()=>new Promise(resolve=>setImmediate(resolve));
const url='http://127.0.0.1:12345/innertube-stream?id=fixture';
assert(canPlayNative(url));
assert(!canPlayNative('blob:example'));
assert(!canPlayNative('https://example.org/live.m3u8'));
let fallback=0,ended=0;
const deck=new NativeDeck(()=>({karaoke:false,width:0,gains:[]}),()=>fallback++);
deck.addEventListener('ended',()=>ended++);
const first={key:'0:a',index:0,trackId:'a',url,title:'A',artist:'Test',album:''};
const second={...first,key:'1:b',index:1,trackId:'b',url:url+'2'};
deck.describe=()=>first;
deck.src=url;
deck.load();
const play=deck.play();
await tick();
const {id}=commands[0];
const ready={id,duration:200000,position:3000,playing:true,state:3,seq:0};
handlers.state(ready);
await play;
assert.equal(commands[0].item.key,first.key);
deck.queue([second],false);
deck.queue([second],false);
await tick();
assert.equal(commands.filter(c=>c.op==='queue').length,1);
let transitions=0;
deck.onTransition=item=>{transitions++;assert.equal(item.key,second.key);};
handlers.state({...ready,item:second});
handlers.state({...ready,item:second});
assert.equal(transitions,1);
assert.equal(deck.src,second.url);
handlers.state({...ready,control:'pause',playing:false});
assert(deck.paused);
handlers.state({...ready,control:'play'});
assert(!deck.paused);
deck.currentTime=60;
handlers.state(ready);
assert(deck.currentTime>=60);
handlers.state({...ready,seq:1,position:60000});
assert(!deck.seeking);
deck.muted=true;
deck.volume=.4;
await tick();
assert.equal(commands.at(-1).value,0);
deck.pause();
assert(deck.paused);
const old=deck.play();
deck.load();
await assert.rejects(old,{name:'AbortError'});
await tick();
handlers.state({...ready,error:true});
assert.equal(fallback,0);
const next=commands.at(-1).id;
assert.notEqual(next,id);
handlers.state({...ready,id:next,state:4,playing:false});
handlers.state({...ready,id:next,state:4,playing:false});
assert.equal(ended,1);
handlers.state({...ready,id:next,error:true});
handlers.lost();
assert.equal(fallback,1);
await tick();
assert.equal(commands.at(-1).op,'release');
console.log('YouTube routing, stale events, seeks, mute, cancellation, end and fallback passed');
