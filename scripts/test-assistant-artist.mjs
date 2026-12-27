import {build} from 'esbuild';
import assert from 'node:assert/strict';

const bundle=await build({
  entryPoints:['src/services/voicePlayResolver.ts'],bundle:true,write:false,format:'esm',
  plugins:[{name:'music',setup(b){
    b.onResolve({filter:/^@\/services\/musicApi$/},()=>({path:'music',namespace:'mock'}));
    b.onLoad({filter:/.*/,namespace:'mock'},()=>({contents:`
      export const saavnSearchArtists=async()=>[{title:'Kumar Sanu',id:'other'},{title:'Kishore Kumar',id:'art_42'}];
      export const loadCatalogArtistDetails=async artist=>({tracks:globalThis.catalog[artist.id]});
      export const searchAll=async term=>{globalThis.term=term;return globalThis.hits};
      export const fetchTrendingTracks=null,relevance=null,saavnGetAlbumDetails=async id=>globalThis.details[id],saavnSearchAlbums=async()=>globalThis.albums;
    `}));
  }}]
});
const {resolveVoiceSearchResults:resolve}=await import('data:text/javascript;base64,'+Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const req={action:'playFromSearch',query:'kishore kumar',artist:'kishore kumar',focus:'artistMix',autoplay:true};
const rows=[
  {id:'1',title:'Different singer',artist:'Kumar Sanu'},
  {id:'2',title:'Song A',artist:'Kishore Kumar, Lata Mangeshkar'},
  {id:'3',title:'Song A (From "Movie")',artist:'Kishore Kumar'},
  {id:'4',title:'Song B',artist:'Another credit',artists:[{id:'42',name:'किशोर कुमार'}]},
];
globalThis.catalog={art_42:rows};
assert.deepEqual((await resolve(req,'high')).results.map(t=>t.id),['2','4']);
globalThis.catalog={};
globalThis.hits=rows;
assert.equal((await resolve(req,'high')).results.length,2);
assert.equal(globalThis.term,'kishore kumar');
globalThis.hits=[rows[0]];
assert.equal(await resolve(req,'high'),null);
console.log('Artist identity, duets, deduplication, fallback and unrelated results passed');

globalThis.albums=[{title:'Mirzapur',songCount:1,id:'single'},{title:'Mirzapur',songCount:12,id:'series'}];
const song={id:'v',title:'Vaaroon',album:'Mirzapur',artist:'Anand Bhaskar'};
globalThis.details={series:{tracks:[song]}};
const source={action:'playFromSearch',query:'Play any song of Mirzapur',autoplay:true};
assert.equal((await resolve(source,'high')).results[0].id,'v');
assert.equal((await resolve({...source,query:'Mirzapur',focus:'soundtrack'},'high')).results[0].id,'v');
globalThis.details={};
globalThis.hits=[{...song,title:'Mirzapur Trailer'}, {...song,album:'Mirzapur Ke Munna',title:'Mirzapur Ke Munna'},song];
assert.deepEqual((await resolve(source,'high')).results,[song]);
globalThis.hits=[];
assert.equal(await resolve(source,'high'),null);
assert.equal(globalThis.term,'mirzapur soundtrack');
assert.equal(await resolve(source,'high',AbortSignal.abort()),null);
console.log('Soundtrack album, singles, incomplete metadata, trailer and cancellation checks passed');

globalThis.albums=[{title:'Maatrubhumi (From "Maatrubhumi: May War Rest in Peace")',songCount:1,id:'single'},
  {title:'Maatrubhumi: May War Rest in Peace',songCount:13,id:'film'}];
globalThis.details={film:{tracks:[{...song,title:'Main Hoon',album:globalThis.albums[1].title}]}};
for(const query of ['matrabhoomi movie ke koi gane chalao','Matrubhoomi','Maatrubhumi']){
  const found=await resolve({...source,query,focus:query.includes('movie')?'':'soundtrack'},'high');
  assert.equal(found?.results[0].title,'Main Hoon');
}
assert.equal(await resolve({...source,query:'Maatrubhumi 2',focus:'soundtrack'},'high'),null);
globalThis.catalog={art_42:rows};
assert.deepEqual((await resolve(req,'high',undefined,rows[1])).results.map(t=>t.id),['4']);
globalThis.catalog={art_42:[rows[1]]};
globalThis.hits=[rows[2]];
assert.equal(await resolve(req,'high',undefined,rows[1]),null);
globalThis.hits.push(rows[3]);
assert.equal((await resolve(req,'high',undefined,rows[1])).results[0].id,'4');
console.log('Movie subtitles, vowel variants, sequels and current recording exclusion passed');

const dated={...source,query:'Kaalo',focus:'soundtrack',filmYear:2010};
globalThis.albums=[{id:'bad',title:'Kaalo',year:2016,songCount:1}];
globalThis.details={bad:{tracks:[{id:'bad',title:'Kaalo',artist:'Mithepa',album:'3x5'}]}};
globalThis.hits=[globalThis.details.bad.tracks[0],{...song,album:'Wazir',artist:'Gulshan Kumar',year:2010},
 {...song,title:'Kaalo Official Music Video',album:'3x5',year:2010},
 {...song,title:'Kaalo 2010 Movie Trailer',album:'Kaalo',year:2010}];
assert.equal(await resolve(dated,'high'),null);
assert.equal(await resolve({...dated,query:'Kaalo (2010)',filmYear:undefined},'high'),null);
globalThis.hits.push({...song,title:'Chal Rahi Hai Zindagi Raftaar Se',album:'Kaalo',year:2010});
assert.deepEqual((await resolve(dated,'high')).results.map(t=>t.title),['Chal Rahi Hai Zindagi Raftaar Se']);
const parser=await build({entryPoints:['src/services/assistantCommand.ts'],bundle:true,write:false,format:'esm'});
const {assistantCommand}=await import('data:text/javascript;base64,'+Buffer.from(parser.outputFiles[0].contents).toString('base64'));
for(const q of ['kaalo movie jo 2010 me aayi thi uske gane chalao','play songs from the 2010 movie Kaalo','play songs from Kaalo movie (2010)']){
  assert.deepEqual(assistantCommand(q),{type:'search',term:'Soundtrack kaalo (2010)'},q);
}
assert.equal(assistantCommand('कालो मूवी जो २०१० में आई थी उसके गाने चलाओ').term,'Soundtrack kaalo (2010)');
console.log('Year-specific films, Hindi and Hinglish requests and unrelated singles passed');

const audioModule=await build({entryPoints:['src/services/assistant/filmAudio.ts'],bundle:true,write:false,format:'esm'});
const {filmAudio}=await import('data:text/javascript;base64,'+Buffer.from(audioModule.outputFiles[0].contents).toString('base64'));
const clip={source:'youtube',id:'clip',ytVideoId:'clip',title:'Chal Rahi Hai Zindagi',videoDescription:'From Kaalo movie',duration:85,artist:'Uploader'};
const initial=[
 {...clip,title:'Kaalo Trailer 2010'}, {...clip,title:'Kaalo full Hindi movie'}, {...clip,title:'Kaalo movie 2024'},
 {...clip,title:'Kaalo',artist:'Mithepa',videoDescription:'3x5'},
 {...clip,title:'Chal Rahi hai jindagi raftar se song',videoDescription:'',duration:40}
];
const lookup=async q=>q.includes('jindagi')?[clip]:initial.map((t,i)=>({...t,id:String(i),ytVideoId:String(i)}));
const selected=await filmAudio('Kaalo',2010,lookup,async(question,metadata)=>{
  assert.equal(JSON.parse(metadata).length,1);
  assert.equal(JSON.parse(metadata)[0].seconds,85);
  return '1';
});
assert.equal(selected?.id,'clip');
for(const reply of ['0','play:Another song','9','1 or 2','']){
  assert.equal(await filmAudio('Kaalo',2010,lookup,async()=>reply),null);
}
assert.equal(await filmAudio('Kaalo',2010,lookup,async()=>'1',AbortSignal.abort()),null);
assert.equal(await filmAudio('Kaalo',2010,async()=>initial,async()=>'1'),null);
console.log('YouTube clip evidence, secondary title lookup, invalid model picks and cancellation passed');
const filmModule=await build({entryPoints:['src/services/assistant/artist.ts'],bundle:true,write:false,format:'esm'});
const {filmPlayback}=await import('data:text/javascript;base64,'+Buffer.from(filmModule.outputFiles[0].contents).toString('base64'));
for(const phrase of ['कालो जो 2010 में मूवी आई थी उसके गाने चलाओ','कालो जो 2010 में आई थी फिल्म उसके गाने चलाओ','Kalon mein movie jo 2010 mein aayi thi uske gane chalao','play songs from the 2010 movie Kaalo','कालो मूवी जो २०१० में आई थी उसके गाने चलाओ']){
  assert.deepEqual(filmPlayback(phrase),{name:'kaalo',year:2010});
}
for(const phrase of ['Do not play songs from the 2010 movie Kaalo','Which songs are from the 2010 movie Kaalo?','play songs from the 2010 movie Kaalo and skip it'])assert.equal(filmPlayback(phrase),undefined);
const confirmed={...clip,title:'CHAL RAHI HAI JINDGI RAFTAR SE || Hindi',videoDescription:'Kaalo movie'};
assert.equal((await filmAudio('kaalo',2010,async q=>q.includes('Jindgi')?[confirmed]:[],async()=>''))?.id,'clip');
console.log('Movie ASR variants and verified title discovery passed');

assert.deepEqual(filmPlayback('कालो मूवी के गाने चला दो।'),{name:'kaalo',year:2010});
assert.deepEqual(filmPlayback('Play songs from the movie Kaalo'),{name:'kaalo',year:2010});
assert.equal(filmPlayback('play Kaalo by Mithepa'),undefined);
assert.equal(filmPlayback('Play songs from the movie Kaalo 2024')?.year,2024);

// A cached pool must apply the current exclusions again, then widen on exhaustion.
globalThis.catalog={art_42:rows};
const first=await resolve(req,'high',undefined,undefined,()=>true);
globalThis.catalog={};
globalThis.hits=[{id:'5',title:'Song C',artist:'Kishore Kumar'}];
const next=await resolve(req,'high',undefined,undefined,t=>t.id!==first.results[0].id);
assert.equal(next.results[0].id,'4');
const wider=await resolve(req,'high',undefined,undefined,t=>t.id==='5');
assert.equal(wider.results[0].id,'5');
