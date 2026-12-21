import {parseMix} from './mix';
import {artistTracks} from './artist';
import type {SearchResult} from '../musicApi';
import {musicStyles,rankDiscovery} from '../musicRelevance';

interface Catalog {
  lists:(q:string,signal?:AbortSignal)=>Promise<{id:string;title:string}[]>;
  tracks:(id:string,signal?:AbortSignal)=>Promise<SearchResult[]>;
  songs:(q:string,signal?:AbortSignal)=>Promise<SearchResult[]>;
  key:(track:SearchResult)=>string;
}

const variants:Record<string,string[]>={
  devotional:['Devotional','Bhakti'],bhajan:['Bhajan','Bhakti Bhajan'],
  ghazal:['Ghazals','Ghazal'],sufi:['Sufi','Sufiana'],qawwali:['Qawwali','Qawwali Hits'],
  classical:['Classical','Classical Music'],jazz:['Jazz','Jazz Classics'],lofi:['LoFi','Lo-Fi'],
  instrumental:['Instrumental','Instrumentals'],focus:['Study Focus','Instrumental Study','LoFi Study'],
  'calm acoustic':['Sukoon','Relaxing','Acoustic','Chill'],
  'sleep relaxing':['Sleep','Soft melodies','Peaceful'],
  'long drive':['Road Trip','Long Drive'],
  'rainy day':['Monsoon','Rainy Day'],
  upbeat:['Feel Good','Happy Hits'],
  romantic:['Romantic','Love Songs'],
  sad:['Sad Songs','Heartbreak'],
  '90s':['90s Bollywood','Hindi 90s Hits'],
  retro:['Retro','Classics'],
  workout:['Workout','Gym'],
  party:['Party','Dance Hits']
};

export async function findMood(mood:string,artist:string|undefined,taste:Parameters<typeof rankDiscovery>[1],catalog:Catalog,parent?:AbortSignal){
  const legacy=mood.match(/^(70s|80s|90s|2000s) (sad|romantic|party)$/);
  const mix=parseMix(legacy?legacy[2]+'|era='+legacy[1]:mood);
  mood=mix.style;
  artist=mix.artist||artist;
  const devotional=mood==='devotional'||mood==='bhajan';
  const era=mix.era??(mood==='90s'?'90s':undefined);
  const decade=era?(era.length===3?1900:0)+parseInt(era):0;
  if(mix.language)taste={...taste,allowed:new Set([mix.language])};
  const jobs=new AbortController(),signal=jobs.signal;
  let timer:ReturnType<typeof setTimeout>|undefined;
  if(parent?.aborted)return null;
  const stop=()=>jobs.abort();
  parent?.addEventListener('abort',stop,{once:true});
  try{
  const terms=variants[mood]??[mood];
  const languages=[...taste.allowed].sort((a,b)=>(taste.weights.get('language:'+b)??0)-(taste.weights.get('language:'+a)??0));
  const language=languages[0]??'';
  const calm=mood==='calm acoustic'||mood==='sleep relaxing';
  const highEnergy=/\b(?:wake[ -]?up|workout|gym|power ?boost|party|dance|club|edm|bass boosted|hype|pump up|dj mix|running hits|morning energy)\b/i;
  const gentle=/\b(?:acoustic|unplugged|calm|relax(?:ing)?|peaceful|sukoon|soft|soothing|chill|sleep|mellow|lullaby|lo[ -]?fi|slow)\b|सुकून/i;
  const label=terms[0]==='Sukoon'&&!languages.includes('hindi')?'Relaxing':terms[0];
  const queryFor=(term:string,wide=false)=>[artist,mix.subject,mix.language||(!wide&&!artist?language:''),mix.era,
    mix.mood,mix.energy==='low'?'soft':mix.energy==='high'?'energetic':'',mix.occasion,term].filter(Boolean).join(' ');
  const queries=queryFor(label);
  const styleCheck:Record<string,RegExp>={
    bhajan:/bhajan|भजन/i,ghazal:/ghazal|gazal|ग़?ज़?ल/i,lofi:/lo[ -]?fi|slowed/i,
    sufi:/sufi|sufiana|सूफी/i,qawwali:/qaww?ali|कव्वाली/i,jazz:/jazz/i,
    classical:/classical|raag|raga|शास्त्रीय/i,instrumental:/instrumental/i,focus:/focus|study|instrumental|lo[ -]?fi/i
  };
  const fresh=(songs:SearchResult[],collectionTitle="")=>{
    const seen=new Set<string>();
    const eligible=songs.filter(song=>{
      if(!song.id||!song.title||song.duration>900||(song.duration>0&&song.duration<45))return false;
      const description=[song.title,song.album,song.genre].join(' ');
      const evidence=description+' '+collectionTitle;
      if(era && !(song.year?song.year>=decade&&song.year<decade+10:evidence.toLowerCase().replaceAll("'","").includes(era)))return false;
      if(mix.subject&&!evidence.toLowerCase().includes(mix.subject.toLowerCase()))return false;
      if(mix.energy==='low'&&highEnergy.test(description))return false;
      if(mix.energy==='high'&&gentle.test(description))return false;
      if(styleCheck[mood]&&!styleCheck[mood].test(evidence))return false;
      if(mix.familiarity==='discovery'&&taste.recentlyPlayed.has(song.title.toLowerCase().trim()))return false;
      if(calm&&(highEnergy.test(description)||!gentle.test(description+' '+collectionTitle)))return false;
      const styles=musicStyles(song,collectionTitle);
      if(devotional&&!styles.includes('devotional'))return false;
      return !styles.some(s=>s==='spoken'||(!devotional&&s==='devotional')||(calm&&['dance','hiphop','remix'].includes(s)));
    });
    const ranked=rankDiscovery(artist?artistTracks(eligible,artist):eligible,taste);
    if(mix.familiarity==='favourite')ranked.sort((a,b)=>Number(taste.recentlyPlayed.has(b.title.toLowerCase()))-Number(taste.recentlyPlayed.has(a.title.toLowerCase())));
    return ranked.filter(song=>{
      const key=catalog.key(song);
      if(seen.has(key))return false;
      seen.add(key);return true;
    }).slice(0,12);
  };
  async function playlist(q:string){
    const matches=await catalog.lists(q,signal).catch(()=>[]);
    const candidates=matches.filter(item=>(!calm||!highEnergy.test(item.title))&&!musicStyles(item).some(s=>s==='spoken'||(!devotional&&s==='devotional')||(calm&&s==='dance')));
    for(const item of candidates.slice(0,2)){
      if(signal.aborted)break;
      const result=fresh(await catalog.tracks(item.id,signal).catch(()=>[]),item.title);
      if(result.length)return result;
    }
    throw Error('No matching playlist');
  }
  // A language preference is a ranking signal, not part of every query.
  const broad=queryFor(terms[1]??terms[0],true);
  const rankedLists=Promise.any([...new Set([queries,broad])].map(playlist)).catch(()=>[]);
  const songs=(async()=>{
    const query=queryFor(terms[2]??terms[0])+' songs';
    const direct=fresh(await catalog.songs(query,signal).catch(()=>[]));
    if(direct.length||signal.aborted)return direct;
    return fresh(await catalog.songs(broad+' songs',signal).catch(()=>[]));
  })();
  // Prefer curated matches, but don't block an available song on a stalled provider.
  const fallback=songs.then(async tracks=>{
    if(!tracks.length)return rankedLists;
    if(signal.aborted)return [];
    await Promise.race([rankedLists,new Promise<void>(resolve=>{
      timer=setTimeout(resolve,650);
      signal.addEventListener('abort',()=>resolve(),{once:true});
    })]);
    return tracks;
  });
  const results=await Promise.race([rankedLists.then(list=>list.length?list:fallback),fallback]);
  return !signal.aborted&&results.length?{results,resolvedQuery:queries}:null;
  }finally{
    parent?.removeEventListener('abort',stop);
    clearTimeout(timer);jobs.abort();
  }
}
