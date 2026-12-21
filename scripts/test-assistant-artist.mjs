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
