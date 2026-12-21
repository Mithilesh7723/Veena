import {catalogIntent,requestedSource,asksAnother,choose,localPick,isResume,validPick,constrainPick} from '../src/services/assistant/collection';
import {directControl,staleActions} from '../src/services/assistant/routing';
import {reason} from '../src/services/assistant/reasoning.mjs';
import {validateReply} from '../src/services/assistant/flare';
import type {Track,Playlist,ListeningSession} from '../src/types/music';

export async function run(){
  let count=0;
  function check(value:unknown,name:string){if(!value)throw Error(name);count++}
  for(const phrase of ['play','play the song','resume','play this track','gaana chalao','गाना चलाओ','गाना चला दो','continue'])check(isResume(phrase),phrase);
  for(const phrase of ['play a song','play something','do not play','play my favourites','play the song Tum Hi Ho'])check(!isResume(phrase),phrase);
  for(const [phrase,source] of Object.entries({'play my favorite song':'liked','play my favourites':'liked','play my liked songs':'liked','mere pasandida gaane chalao':'liked','मेरे पसंदीदा गाने बजाओ':'liked','play my playlist':'playlist','play my drive playlist':'playlist','play something from my library playlist':'playlists','play something from my playlist':'playlists','play something from my library':'library','play downloaded songs':'downloads','मेरे डाउनलोड गाने बजाओ':'downloads'}))check(localPick(phrase)?.source===source,phrase);
  for(const phrase of ['do not play my playlist','open my library','मेरे पसंदीदा गाने मत चलाओ','who sang my favourite song'])check(!localPick(phrase),phrase);
  check(constrainPick(localPick('play something from my library playlist'),{source:'library'})?.source==='playlists','narrow');
  check(!validPick({source:'network'}),'bad source');
  check(!validPick({source:'liked',url:'x'}),'bad key');
  check(!validPick({source:'liked',name:'Drive'}),'invalid cross source');
  const song=(id:string,genre:string)=>({id,title:id,artist:'Singer',genre} as Track);
  const a=song('A','dance'),b=song('B','ghazal');
  const lists=[{title:'Drive',tracks:[a]},{title:'Night',tracks:[b]}] as Playlist[];
  const history=[{trackId:'A',durationPlayed:120,completionRatio:.9,startedAt:Date.now()-20*86400000},{trackId:'B',durationPlayed:3,completionRatio:.02,startedAt:Date.now()}] as ListeningSession[];
  for(const [pick,expected] of [[{source:'playlist',name:'Night'},'B'],[{source:'playlist',name:'unknown'},'none'],[{source:'playlist'},'none'],[{source:'liked',order:'favorite'},'A'],[{source:'liked',order:'forgotten'},'A'],[{source:'liked',filter:'ghazal'},'B'],[{source:'liked',filter:'dance'},'A'],[{source:'liked',filter:'jazz'},'none']] as const){
    const out=choose(pick,[b,a],lists,history);
    check(('tracks'in out?out.tracks[0].id:'none')===expected,JSON.stringify(pick));
  }
  check('message'in choose({source:'liked'},[],lists,history),'empty liked');
  const another=choose({source:'liked'},[a,b,b],lists,history,['A']);
  check('tracks'in another&&another.tracks.length===1&&another.tracks[0].id==='B','another');
  check(staleActions([{type:'collection',pick:{source:'liked'}}],true,true),'stale');
  check(!directControl('play my favourites'),'let Gemini decide');
  check(directControl('pause')?.type==='pause','pause');
  const answer=await reason({text:'play my liked songs',context:JSON.stringify({player:{state:'paused'}})},async(body:any)=>{
    check(body.tools[0].functionDeclarations.length===2,'functions');
    return {candidates:[{finishReason:'STOP',content:{parts:[{functionCall:{name:'playCollection',args:{source:'liked',reply:'Playing {song}',related:false}}}]}}]};
  });
  check(validateReply({...answer,id:'f'.repeat(32)}).actions[0].type==='collection','function result');
  for(const q of ['something else','play another song','kuch aur chalao','कुछ और चलाओ'])check(asksAnother(q),q);
  check(!asksAnother('play something else from another playlist'),'new request');
  const only=choose({source:'playlists'},[],[{title:'Liked Songs',tracks:[a]} as Playlist],[]);
  check('tracks'in only&&only.tracks[0]===a,'visible playlist');
  check('message'in choose({source:'liked',order:'another'},[a],[],[],['A']),'no other liked songs');
  for(const q of ['play something else outside my library','play music outside of my playlists','play something not in my library','library ke bahar kuch chalao','लाइब्रेरी के बाहर कुछ चलाओ']){
    check(catalogIntent(q)==='outside'&&!requestedSource(q)&&!localPick(q),q);
  }
  for(const q of ['play another song','play something else','play a different song','दूसरा गाना चलाओ','koi aur gaana chalao'])check(catalogIntent(q)==='different',q);
  for(const q of ['play another song from my library','play my favourites','something else','do not play outside my library','what is outside my library'])check(!catalogIntent(q),q);
  return count;
}
