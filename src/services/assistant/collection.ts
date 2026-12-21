import type {Track,Playlist,ListeningSession} from '../../types/music';
import {musicStyles} from '../musicRelevance';

export type Source='liked'|'downloads'|'library'|'playlist'|'playlists'|'recent'|'repeat';
export type PickMusic={source:Source;name?:string;filter?:string;order?:'favorite'|'forgotten'|'another'|'mix'};
export type Choice={tracks:Track[];label:string;pick:PickMusic};
export type LibraryResult=Choice|{message:string;options?:string[]};
const norm=(s='')=>s.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
export function validPick(p:unknown):p is PickMusic{
  if(!p||typeof p!=='object')return false;
  const a=p as PickMusic;
  return Object.keys(a).every(k=>['source','name','filter','order'].includes(k)) &&
    ['liked','downloads','library','playlist','playlists','recent','repeat'].includes(a.source)&&
    [a.name,a.filter].every(v=>v===undefined||typeof v==='string'&&v.length<=100&&!/[\x00-\x1f]/.test(v))&&
    (!a.name||a.source==='playlist')&&(a.order===undefined||['favorite','forgotten','another','mix'].includes(a.order));
}
export function requestedSource(raw:string):Source|undefined{
  if(catalogIntent(raw))return;
  const q=norm(raw);
  if(/\b(?:liked|favourites?|favorites?|favs?|pasandida)\b|पसंदीद|लाइक किए|लाइक्ड|फेवरेट|फ़ेवरेट/.test(q))return 'liked';
  if(/\b(?:downloads?|downloaded|offline)\b|डाउनलोड|ऑफ़लाइन/.test(q))return 'downloads';
  if(/play ?lists?|प्ले ?लिस्ट/.test(q))return /\b(?:something|anything|random|any|kuch|koi|playlists)\b|कुछ|कोई/.test(q)?'playlists':'playlist';
  if(/library|लाइब्रेरी/.test(q))return 'library';
  if(/haven t heard|not heard|long time since|बहुत दिन/.test(q))return 'library';
}
export function localPick(raw:string):PickMusic|undefined{
  const q=norm(raw);
  if(/\b(?:never|not|don t|dont|mat|nahi|add|open|show|remove|delete|what|who|why|how|like this|and)\b|मत|नहीं|खोल|हटाओ|जोड़|क्या/.test(q))return;
  if(!/^(?:please )?(?:play|shuffle|start|put on) |\b(?:bajao|chalao|sunao)\b|चलाओ|बजाओ|सुनाओ/.test(q))return;
  const source=requestedSource(q);
  if(!source)return;
  if(source==='playlist'&&/^(?:play|shuffle) (?:my )?playlist$/.test(q))return {source};
  const name=q.match(/^(?:please )?play (?:my )?(.+?) playlist$/)?.[1]||q.match(/^play (?:my )?playlist (?:called )?(.+)$/)?.[1];
  if(name&&!name.includes(' from ')&&!/^(?:something|anything|a song) from (?:my )?(?:library|saved)$|^(?:library|a|any|some|random)$/.test(name)&&source.startsWith('playlist'))return {source:'playlist',name};
  const filter=q.match(/(?:play |shuffle )(.+?) from (?:my )?/)?.[1];
  return {source,filter:filter&&!/^(?:something|anything|a song|songs|music|a random song)$/.test(filter)?filter:undefined,
    order:/favourites? song$|favorites? song$|पसंदीदा गाना|pasandida gana/.test(q)?'favorite':/haven t heard|long time|बहुत दिन/.test(q)?'forgotten':'mix'};
}
export function isResume(raw:string){
  return /^(?:please )?(?:play|resume|continue|play (?:the |this |current |the current |that )?(?:song|track|music)|resume (?:the )?(?:song|music)|(?:gaana|gana) (?:chalao|bajao|chala do)|गाना (?:चलाओ|बजाओ|चला दो))$/.test(norm(raw));
}
export function choose(p:PickMusic,tracks:Track[],lists:Playlist[],history:ListeningSession[],exclude:string[]=[],now=Date.now()):LibraryResult{
  let label=({liked:'Liked Songs',downloads:'Downloads',library:'Library',playlist:'Playlist',playlists:'Playlists',recent:'Recently Played',repeat:'On Repeat'})[p.source];
  const available=lists.filter(l=>l.tracks.length);
  if(p.source==='playlist'){
    const key=norm(p.name);
    const exact=key?lists.filter(l=>norm(l.title)===key):available;
    const matches=exact.length?exact:available.filter(l=>norm(l.title).includes(key));
    if(matches.length!==1){
      const options=(matches.length?matches:available).slice(0,3).map(l=>l.title.slice(0,70));
      return options.length?{message:(matches.length?'Which playlist? ':'I couldn’t find that playlist. Try ')+options.join(' or ')+'?',options}:{message:'You don’t have a playlist with songs yet.'};
    }
    tracks=matches[0].tracks;label=matches[0].title;
    p={...p,name:label};
  }else if(p.source==='playlists'||p.source==='library')tracks=[...tracks,...available.flatMap(l=>l.tracks)];
  const filter=norm(p.filter);
  const seen=new Set(exclude);
  const scores=new Map<string,number>(),last=new Map<string,number>();
  for(const s of history){
    const age=Math.max(0,(now-s.startedAt)/86400000);
    const hour=Math.abs(new Date(now).getHours()-new Date(s.startedAt).getHours());
    const strength=s.completionRatio>=.6||s.durationPlayed>=30?1+s.completionRatio:s.durationPlayed<10?-.5:0;
    scores.set(s.trackId,(scores.get(s.trackId)||0)+strength*Math.exp(-age/45)*(Math.min(hour,24-hour)<=2?1.25:1)*(s.track?.queueOrigin==='autoplay'?.4:1));
    last.set(s.trackId,Math.max(last.get(s.trackId)||0,s.startedAt));
  }
  const result=tracks.filter(t=>{
    if(!t.id||seen.has(t.id))return false;
    seen.add(t.id);
    if(p.order==='forgotten'&&(!last.has(t.id)||now-last.get(t.id)!<14*86400000))return false;
    const meta=norm([t.title,t.artist,t.album,t.genre,t.language,...musicStyles(t)].join(' '));
    return !filter||filter.split(' ').every(word=>meta.split(' ').includes(word));
  });
  if(!result.length)return {message:filter?'I couldn’t find a match in '+label+'.':p.order==='forgotten'?'I couldn’t find an older listen there.':exclude.length?'No more matching songs in '+label+'.':label+' has no songs yet.'};
  const score=(t:Track)=>(scores.get(t.id)||0)-(p.order!=='favorite'&&now-(last.get(t.id)||0)<86400000?3:0);
  if(!['recent','repeat'].includes(p.source)&&(!p.name||p.order))result.sort((a,b)=>score(b)-score(a));
  if(p.order==='mix'||p.order==='another'){
    const index=Math.floor(Math.random()*Math.min(result.length,5));
    result.unshift(...result.splice(index,1));
  }
  return {tracks:result,label,pick:p};
}

// A model may narrow a source, but must never silently expand a user’s collection.
export function constrainPick(explicit:PickMusic|undefined,model:PickMusic|undefined){
  if(!explicit)return model;
  if(!model)return explicit;
  if(model.source!==explicit.source&&!(explicit.source==='playlists'&&model.source==='playlist'&&model.name))
    return {...explicit,filter:model.filter||explicit.filter};
  return {...model,name:explicit.name||model.name,order:['favorite','forgotten'].includes(explicit.order||'')?explicit.order:model.order||explicit.order};
}

export function asksAnother(text:string){
  return /^(?:something else|another(?: one| song| track)?|something different|play another(?: one| song| track)?|play something else|kuch (?:aur|alag)|koi aur(?: gaana)?|कुछ और|कोई और(?: गाना)?|दूसरा गाना)(?: please| चलाओ| bajao| chalao)?$/.test(norm(text));
}

// Explicit exclusions take precedence over positive source words in the same sentence.
export function catalogIntent(text:string){
  const q=norm(text);
  if(/^(?:never|don t|dont|do not|stop|why|what|how|is there)\b|\b(?:mat|nahi) (?:bajao|chalao)|मत (?:चलाओ|बजाओ)/.test(q))return;
  if(/\b(?:outside(?: of)?|beyond|apart from|except|other than|not (?:in|from)|not saved in|excluding|away from) (?:my |the )?(?:library|playlists?|favourites?|favorites?|liked songs|downloads|saved songs)\b|(?:library|playlist|लाइब्रेरी|प्लेलिस्ट) (?:ke |se |के |से )?(?:bahar|baahar|alawa|बाहर|अलावा)/.test(q))return 'outside';
  if(/^(?:please )?(?:play (?:me )?(?:another(?: song| track| one)?|something (?:else|different|new)|a different song|a new song)|(?:koi |ek )?(?:aur|dusra|doosra) (?:gana|gaana) (?:chalao|bajao)|(?:कोई |एक )?(?:और|दूसरा) गाना (?:चलाओ|बजाओ))(?: please)?$/.test(q))return 'different';
}
