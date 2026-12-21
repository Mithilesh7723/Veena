import assert from 'node:assert/strict';
import { build } from 'esbuild';
const bundle = await build({
  entryPoints: ['src/services/assistantCommand.ts'],
  bundle: true,
  format: 'esm',
  write: false,
});
const { assistantCommand: parse, assistantPlan: plan, dockTranscript, recognizedPlan } = await import(
  'data:text/javascript;base64,' + Buffer.from(bundle.outputFiles[0].contents).toString('base64')
);
for (const [command, type] of Object.entries({
  'Hey Veena, next song': 'next',
  'Hello Veena pause': 'pause',
  stop: 'pause',
  resume: 'resume',
  'gaana rok do': 'pause',
  'अगला गाना बजाओ': 'next',
  'पिछला गाना': 'previous',
  'आवाज कम करो': 'volume',
  'volume 40 percent': 'volume',
  'Play On Repeat': 'repeatList',
  'kuch achha sunao': 'suggest',
  'कुछ अच्छा सुनाओ': 'suggest',
  'play something romantic': 'mood',
  'तुम ही हो बजाओ': 'search',
  'Arijit Singh ke gaane bajao': 'namedArtist',
}))
  assert.equal(parse(command)?.type, type, command);
assert.equal(parse('hello there'), null);
assert.equal(parse('Play Tum Hi Ho').term, 'tum hi ho');
const cases = {
  'open it in full screen': 'open',
  'go to library': 'open',
  'switch to dock mode': 'open',
  'open playlists': 'open',
  'yaar gaana full screen mein kholo': 'open',
  'लिरिक्स दिखाओ': 'open',
  'डॉक मोड खोलो': 'open',
  'open queue': 'open',
  'open settings': 'open',
  'show equalizer': 'open',
  'hide lyrics': 'hideLyrics',
  'restart song': 'seek',
  'skip 30 seconds': 'seek',
  'दस सेकंड पीछे करो': 'seek',
  'go to 2 minutes': 'seek',
  शफ़ल: '',
  'shuffle on': 'toggle',
  'turn off auto queue': 'toggle',
  'karaoke chalu karo': 'toggle',
  'repeat this song': 'repeat',
  mute: 'mute',
  'like this song': 'like',
  'add this to a playlist': 'playlist',
  'download this song': 'download',
  'play my favourites': 'liked',
  'play recently played': 'recent',
  'play vividh bharati': 'station',
  पंजाबी: '',
  'punjabi radio lagao': 'station',
  '30 minute baad band kar dena': 'timer',
  'आधे घंटे बाद बंद कर देना': 'timer',
  'cancel timer': 'timer',
  'stop after this song': 'timer',
  'volume ४० प्रतिशत': 'volume',
  'awaz thodi kam karo': 'volume',
  'play Tum Hi Ho and open fullscreen': 'search open',
  'volume 30 percent karo aur 20 minute ka timer lagao': 'volume timer',
  'play love and war': 'search',
  'play something for a long drive': 'mood',
  '90s ke romantic gaane': 'mood',
  'kuch sukoon wala sunao': 'mood',
  'is singer ke aur gaane bajao': 'artist',
  'thode upbeat wale': 'mood',
  'play party in the usa': 'search',
  'play love story': 'search',
  'play and pause': '',
  'pause and resume': '',
  'do not pause': '',
  'volume 110': '',
  'timer 0 minutes': '',
  'timer 181 minutes': '',
  'play x then delete downloads': '',
  'stop and play something romantic': '',
  'play Tum Hi Ho and like this song': '',
  'play something and then pause': '',
};
for (const [input, expected] of Object.entries(cases))
  assert.equal(
    plan(input)
      .map((a) => a.type)
      .join(' '),
    expected,
    input,
  );
assert.equal(parse('दस सेकंड पीछे करो').seconds, -10);
assert.equal(parse('आधे घंटे बाद बंद कर देना').minutes, 30);
assert.equal(parse('open it in full screen').name, 'fullscreen');
assert.equal(plan('play love and war')[0].term, 'love and war');
for(const input of ['Go back ten seconds','go back by 10 seconds','rewind 10s','दस सेकंड पीछे करो','10 सेकेंड पीछे कर दो','dus second piche karo','10 second peeche le jao','गो बैक टेन सेकंड','Go back 10 secs.']){
  assert.equal(plan(input)[0]?.seconds,-10,input);
}
assert.equal(recognizedPlan('go back 10 second please now',['go back 10 seconds'])[0]?.seconds,-10);
assert.deepEqual(recognizedPlan('go back 10 second please now',['go back 20 seconds']),[]);
assert.deepEqual(recognizedPlan('do not go back 10 seconds',['go back 10 seconds']),[]);
assert.deepEqual(recognizedPlan('go back 10 second please now',['forward 10 seconds']),[]);
console.log('Assistant regression, routing and seek checks passed');
for (const phrase of ['open dog mode','switch to doc mode','डॉग मोड खोलो','dog mode kholo','could you open dock mode for me','open the duck mode'])assert.equal(plan(phrase)[0]?.name,'dock',phrase);
assert.equal(recognizedPlan('open docking moat',['open dock mode'])[0]?.name,'dock');
assert.equal(parse('play dog mode').term,'dog mode');
for(const q of ['what is dog mode','open dark mode','do not open dog mode'])assert.deepEqual(recognizedPlan(q,['open dock mode']),[]);
for (const input of ['kishor kumar ke koi acche se gane chalao','Kishore Kumar ke kuch achhe gaane suna do','किशोर कुमार के कोई अच्छे से गाने चलाओ','play some good songs by Kishore Kumar','play Kishore Kumar hits']){
  assert.deepEqual(plan(input),[{type:'namedArtist',name:'kishore kumar'}],input);
}
assert.deepEqual(plan('Lata Mangeshkar ke gaane bajao')[0],{type:'namedArtist',name:'lata mangeshkar'});
assert.equal(parse('Kishore Kumar ka Pal Pal Dil Ke Paas bajao').type,'search');
assert.equal(parse('play bhojpuri songs').type,'search');
assert.equal(parse('play romantic songs').type,'mood');

for(const q of ['Open dog mode.', 'ओपन डॉग मोड','डॉक मोड खोलो','please open doc mode','dog mode kholo']){
  assert.equal(dockTranscript(q),'Open Dock Mode');
  assert.equal(recognizedPlan(dockTranscript(q))[0]?.name,'dock');
}
assert.equal(dockTranscript('open document',['open dog mode']),'Open Dock Mode');
assert.equal(dockTranscript('open document'),'Open Dock Mode');
assert.equal(dockTranscript('open document',['open document from downloads']),'open document');
for(const q of ['open dark mode','open document from Downloads','play dog mode','what is dog mode','do not open dog mode','open documents']){
  assert.equal(dockTranscript(q,['open dock mode']),q);
}
assert.equal(dockTranscript('open document',['open dark mode','open dock mode']),'open document');
console.log('Dock transcript corrections and ambiguous commands passed');
