import { build } from 'esbuild';
import assert from 'node:assert/strict';
const storage=new Map();
globalThis.localStorage={getItem:k=>storage.get(k),setItem:(k,v)=>storage.set(k,v),removeItem:k=>storage.delete(k)};
const bundle=await build({
  stdin:{contents:"export * from './src/services/lyricDisplay';export * from './src/services/lyricsApi'",resolveDir:process.cwd()},
  plugins:[{name:'offline',setup(b){
    b.onResolve({filter:/^@\/services\/(musicApi|saavnApi)$/},args=>({path:args.path,namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:'export const saavnSearchSongs=async()=>[],saavnGetLyrics=async()=>"",fetchSearchSuggestions=async()=>[];'}));
  }}],platform:'node',bundle:true,write:false,format:'cjs'
});
const mod={exports:{}};
new Function('module','exports',bundle.outputFiles[0].text)(mod,mod.exports);
const {readingLabel,displayOptions,displayLines,scriptOf,saveChoice,lyricChoice,preferredScript,saveDisplay,fetchLyricsForTrack,searchLyricsCandidates}=mod.exports;
const lines=[{text:'ਤੂੰ ਮੇਰੀ ਜ਼ਿੰਦਗੀ',time:2.51,words:[{text:'ਤੂੰ',time:2.55}]},{text:'दिल है मेरा · stay 123',time:4.7}];
assert.deepEqual(displayOptions.map(readingLabel),['Auto','Hindi','English','Punjabi','Original']);
assert.equal(displayLines([{text:'मेरी',time:2}],'Gurmukhi')[0].text,'ਮੇਰੀ');
const original=structuredClone(lines);
const roman=displayLines(lines,'Auto');
assert.equal(roman[0].text,'tun meri zindagi');
assert.equal(roman[0].words[0].time,2.55);
assert.equal(roman[1].time,4.7);
assert(roman[1].text.endsWith('stay 123'));
assert.equal(scriptOf(displayLines(lines,'Devanagari')),'Devanagari');
assert.deepEqual(lines,original);
assert.equal(displayLines([{text:'चाँद झाँसी चालूँ',time:0}],'Romanized')[0].text,'chaand jhaansi chaalun');
assert.equal(displayLines([{text:'ਪਿਆਰ',time:0}],'Romanized')[0].text,'pyaar');
assert.equal(displayLines(lines,'Original'),lines);
assert.equal(displayLines([{text:'Hello مرحبا 🎶',unsynced:true,time:0}],'Romanized')[0].text,'Hello مرحبا 🎶');
for(let i=1;i<=3;i++)saveChoice('song'+i,{lines:[lines[1]],offset:-.5},true);
assert.equal(preferredScript(),'Devanagari');
assert.equal(lyricChoice('song1').offset,-.5);
assert.deepEqual(lyricChoice('song1').lines,[lines[1]]);
assert.equal(lyricChoice('different').lines,undefined);
saveChoice('song1',null);assert.equal(lyricChoice('song1').lines,undefined);
const track={id:'s1',title:'My Song',artist:'Singer',album:'Album',duration:200};
const record={id:1,trackName:track.title,artistName:track.artist,albumName:track.album,duration:200,syncedLyrics:'[00:01.00]ਮੇਰੀ ਜ਼ਿੰਦਗੀ\n[00:03.00]ਮੇਰੀ ਜ਼ਿੰਦਗੀ'};
const alternate={...record,id:2,syncedLyrics:'[00:01.00]meri zindagi\n[00:03.00]meri zindagi'};
globalThis.fetch=async url=>Response.json(String(url).includes('/get?')?record:[record,alternate,{...alternate,id:3}]);
saveDisplay('Romanized');
assert.equal(scriptOf(await fetchLyricsForTrack(track)),'Romanized');
const results=await searchLyricsCandidates('My Song',track);
assert.equal(results.length,2);assert(results[0].bestMatch);
assert.deepEqual(results.map(r=>scriptOf(r.lines)),['Romanized','Gurmukhi']);
saveDisplay('Original');assert.equal(scriptOf(await fetchLyricsForTrack(track)),'Gurmukhi');
console.log('Script selection, variants, original text, timestamps, saved choices, offsets and reset passed');
