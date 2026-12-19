import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundle = await build({entryPoints:['src/services/radioRanking.ts'], platform:'node', format:'esm', bundle:true, write:false});
const { selectRadio, radioIntent } = await import('data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64'));
const song = (id, title, artist = 'A', language = 'Hindi') =>
  ({id, title, artist, album:'', duration:200, language, genre:language, saavnId:id});
const seed = song('s','Unmarked');
function rank(pool, query = '', history = [], liked = [], eligible = () => true) {
  return selectRadio(seed, query, [pool, [], []], history, liked, [seed], 8, eligible).map(x => x.id);
}
for (const lang of ['Hindi','English','Punjabi','Haryanvi','Bhojpuri']) {
  for (const style of ['sad','romantic','dance','ghazal','devotional','lofi','classical','jazz','qawwali','hip hop']) {
    const start = song('seed',style + ' songs', 'A',lang);
    const wrong = song('wrong',style === 'dance' ? 'Sad songs' : 'Dance', 'A',lang);
    const right = song('right',style + ' songs vol 2','A',lang);
    const other = song('other',style + ' songs vol 3','B','Tamil');
    const result = selectRadio(start,'',[[wrong,other,right],[],[]],[],[],[start],8,()=>true);
    assert.deepEqual(result.map(x=>x.id), ['right'],lang + ' ' + style);
  }
}
const a = song('a','Tanhai'), b = song('b','Unknown','B'), c = song('c','Unknown Two','C');
assert.equal(rank([b,a],'sad')[0],'a');
assert.equal(rank([a,song('d','Dard','D')],'sad')[0],'d');
assert.deepEqual(rank([a,song('x','Tanhai (From "Film")'),b],'sad'),['a','b']);
assert.deepEqual(rank([a,b],'sad',[],[],x=>x.id!=='a'),['b']);
assert.equal(rank([b,c],'',[],[c])[0],'c');
const played = (track, seconds) => ({track,trackId:track.id,startedAt:Date.now(),durationPlayed:seconds,completionRatio:seconds/200});
assert.equal(rank([b,c],'',[played(seed,150),played(c,160)])[0],'c');
assert.equal(rank([b,c],'',[played(seed,150),played(c,3)])[0],'b');
assert.equal(radioIntent(a,'').search,'Hindi sad songs');
assert.equal(rank(Array.from({length:12},(_,i)=>song(String(i),'Dard '+i)),'sad').length,8);
console.log('50 language/style fixtures and 9 ranking checks passed');
const video=(id,title,duration)=>({...song(id,title),source:'youtube',duration});
assert.deepEqual(rank([video('v','Monsoon Vibes Romantic Playlist',280),video('v2','Hits',3600),video('v3','A song',221)]),['v3']);
console.log('Video compilations and multi-hour mixes filtered');
