import assert from 'node:assert/strict';
import {build} from 'esbuild';
const result=await build({stdin:{contents:`
export * from './src/services/assistant/routing';
export * from './src/services/assistant/mix';
export * from './src/services/assistant/mood';
export * from './src/services/assistant/flare';
export * from './src/services/musicRelevance';
`,resolveDir:process.cwd()},plugins:[{name:'phone',setup(b){
  b.onResolve({filter:/^@capacitor\/core$/},()=>({path:'phone',namespace:'fake'}));
  b.onLoad({filter:/.*/,namespace:'fake'},()=>({contents:'export const registerPlugin=()=>globalThis.phone'}));
}}],bundle:true,format:'esm',write:false});
let started,cancelled;
globalThis.phone={request:({id})=>new Promise((_,reject)=>{started=id;globalThis.stop=reject}),cancel:async({id})=>{cancelled=id;globalThis.stop(Error('Cancelled'))}};
const {directControl:fast,wantsTaste,staleActions,findMood,parseMix,validateReply,buildListeningTaste,askFlare}=await import('data:text/javascript;base64,'+Buffer.from(result.outputFiles[0].contents).toString('base64'));
for(const q of ['pause','next','volume 40','open dock mode','दस सेकंड पीछे करो','गाना रोक दो','open lyrics','previous song'])assert(fast(q),q);
for(const q of ['What does pause mean?','next song by Arijit','play Kishore Kumar','play','continue','next and pause','never pause','open lyrics and play something','play something like this','aaj kuch accha sunao','go back'])assert(!fast(q),q);
assert(!fast('volume 40',['volume 14']));
assert(!fast('next',['do not skip']));
assert(!wantsTaste('What is a sitar?'));
assert(wantsTaste('Play relaxing music'));
assert(!staleActions([],true,true));
assert(!staleActions([{type:'mood'}],true,false));
assert(staleActions([{type:'mood'}],true,true));
assert(staleActions([{type:'like'}],true,false));
assert(staleActions([{type:'seek'}],true,false));
assert(!staleActions([{type:'open',name:'dock'}],true,true));
const controller=new AbortController();
const pending=askFlare({text:'How are you?',context:''},controller.signal);
controller.abort();
await assert.rejects(pending,/Cancelled/);assert.equal(cancelled,started);assert(started);
for(const bad of ['ghazal|artist=http://test','bhajan|energy=99','jazz|language=hindi|language=urdu','calm|style=sad','lofi|__proto__=x'])assert.throws(()=>parseMix(bad));
const query='ghazal|artist=Jagjit Singh|language=hindi|era=90s|mood=sad|energy=low|occasion=night';
assert.equal(validateReply({id:'a'.repeat(32),reply:'{song}',actions:['mood:'+query]}).actions[0].mood,query);
const taste=buildListeningTaste([],[],['hindi']);
const tracks=['Ghazal','Party Ghazal','Bhajan','Hanuman Bhajan','Lo-Fi','Qawwali','Classical','Jazz','Instrumental','Sufi','Ghazal wrong singer','Ghazal wrong era','Ghazal foreign'].map((title,i)=>({title,artist:i===10?'Someone Else':'Jagjit Singh',year:i===11?2002:1994,genre:i===12?'english':'hindi',saavnId:String(i),id:String(i),duration:180}));
const catalog={lists:async()=>[],tracks:async()=>[],songs:async()=>tracks,key:x=>x.id};
const run=async q=>(await findMood(q,undefined,taste,catalog)).results.map(x=>x.title);
assert.deepEqual(await run(query),['Ghazal']);
assert.deepEqual(await run('bhajan|subject=Hanuman'),['Hanuman Bhajan']);
for(const style of ['lofi','qawwali','classical','jazz','instrumental','sufi'])assert.equal((await run(style)).length,1,style);
assert(!(await run('romantic')).some(x=>x.includes('Bhajan')));
let aborted=false;
const slow=(_,signal)=>new Promise(resolve=>signal.addEventListener('abort',()=>{aborted=true;resolve([])}));
await findMood('ghazal',undefined,taste,{...catalog,lists:slow});
assert(aborted);
const stop=new AbortController();
const queryJob=findMood('ghazal',undefined,taste,{...catalog,lists:slow,songs:slow},stop.signal);
stop.abort();assert.equal(await queryJob,null);
console.log('Routing, conflicting transcripts, track changes, cancellation, validated mixes, genre and artist checks passed');

// Simulate Gemini responses through the same bridge used on Android.
const input={text:'Play Tum Hi Ho',context:'{"player":{"state":"paused"}}'};
const response=args=>({status:200,data:JSON.stringify({candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:'respond',args}}]}}]})});
for(const first of [{status:503},{status:200,data:'{'},response({intent:'execute',actions:['invalid'],reply:''})]){
  let count=0;
  globalThis.phone.request=async()=>++count===1?first:response({intent:'execute',actions:['play: Tum Hi Ho'],reply:'Playing {song}'});
  assert.deepEqual((await askFlare(input)).actions,[{type:'search',term:'Tum Hi Ho'}]);
  assert.equal(count,2);
}
for(const code of [401,429,503]){
  let count=0;
  globalThis.phone.request=async()=>{count++;return {status:code}};
  await assert.rejects(askFlare(input),e=>e.status===code);
  assert.equal(count,code===503?2:1);
}
globalThis.phone.request=async()=>response({intent:'answer',reply:'A string instrument.'});
assert.equal((await askFlare({text:'What is a sitar?',context:''})).reply,'A string instrument.');
const names=await build({entryPoints:['src/services/assistant/songName.ts'],bundle:true,format:'esm',write:false});
const {songName}=await import('data:text/javascript;base64,'+Buffer.from(names.outputFiles[0].contents).toString('base64'));
for(const [raw,artist,expected] of [
 ['Tum Hi Ho (From "Aashiqui 2") | Full Video','Arijit Singh','Tum Hi Ho'],
 ['#VIDEO #Khesari Lal #Aamrapali Dubey | टूट जाई पलंग राजा जी - Tut Jai Palang Raja Ji | Bhojpuri','PBR MUSIC','टूट जाई पलंग राजा जी'],
 ['Kishore Kumar - O Mere Dil Ke Chain (Official Video)','Kishore Kumar','O Mere Dil Ke Chain'],
 ['80 Lakh [4K Video] | D Naveen','D Naveen','80 Lakh'],
 ['Mera Dil Bhi Kitna Pagal Hai (From "Saajan")','','Mera Dil Bhi Kitna Pagal Hai'],
 ['रात बाकी बात बाकी','','रात बाकी बात बाकी'],
 ['Love You Zindagi (Official Audio)','','Love You Zindagi'],
 ['Shape of You feat. Someone','','Shape of You']
]) assert.equal(songName(raw,artist),expected);
console.log('Assistant recovery, quota handling and short song names passed');

const realNow=Date.now;
try {
  let time=realNow(), attempts=0;
  Date.now=()=>time;
  globalThis.phone.request=async()=>{
    if(++attempts===1){time+=13000;throw Object.assign(Error('Timeout'),{code:'TIMEOUT'})}
    return response({intent:'answer',reply:'A string instrument.',actions:[]});
  };
  const answer=await askFlare({text:'What is a sitar?',context:''});
  assert.equal(answer.reply,'A string instrument.');
  assert.equal(attempts,2);
} finally {Date.now=realNow}
console.log('Slow Android read timeout recovered on the second attempt');
for(const action of ['Play: "Soundtrack Kaalo (2010)"','play： Soundtrack Kaalo (2010)']){
  globalThis.phone.request=async()=>response({intent:'execute',actions:action,reply:'Playing {song}'});
  assert.deepEqual((await askFlare(input)).actions,[{type:'search',term:'Soundtrack Kaalo (2010)'}]);
}
globalThis.phone.request=async()=>response({intent:'answer',actions:'next',reply:'A sitar is a string instrument.'});
assert.deepEqual((await askFlare(input)).actions,[]);
globalThis.phone.request=async()=>({status:200,data:JSON.stringify({candidates:[{finishReason:'SAFETY'}]})});
await assert.rejects(askFlare(input),e=>e.status===422&&!e.malformed);
globalThis.phone.request=async()=>({status:200,data:'{'});
await assert.rejects(askFlare(input),e=>e.status===422&&e.malformed);
console.log('Quoted film titles, plain answers, malformed and blocked replies passed');
