import type { Track } from '../../types/music';
import type { SearchResult } from '../musicApi';
import {artistName,otherBySinger} from './artist';
import {songName} from './songName';
import {sameRecording} from '../recordingIdentity';

type Recording = Track | SearchResult;
const version=/\b(?:remix|reprise|lo[ -]?fi|slowed|sped up|live version|remaster(?:ed)?|karaoke|cover version)\b/i;
export function titleKey(t:Recording){
  return songName(t.title,t.artist).normalize('NFKC').toLowerCase().split(version)[0].replace(/[^\p{L}\p{M}\p{N}]/gu,'');
}
export function oneMore(text:string){
  const q=text.normalize('NFKC').replace(/[.,!?।]+$/u,'').trim().replace(/\s+/gu,' ');
  return /^(?:(?:please |play )?one more(?: song| track)?|ek aur(?: gaana)?|एक और(?: गाना)?|वन मोर)(?: please| chalao| चला दो)?$/iu.test(q);
}
export function continuing(text:string){
  if(oneMore(text))return true;
  return /^(?:(?:please|play|give me|put on) )?(?:one more|another(?: one| song| track)?|something else|ek aur(?: gaana)?|एक और(?: गाना)?|कुछ और)(?: please| chalao| चला दो)?[.!?।]*$/iu.test(text.trim());
}
export function singerRequest(text:string){
  return otherBySinger(text)&&!/(?:\b(?:never|not|don't|dont|stop|instead|except|without|mat|nahi|why|what|who|tell|list|show|find)\b|मत |नहीं|बताओ|कौन)/iu.test(text)
    && /^(?:(?:please|can you|could you) )?(?:play|put on|another|one more)|chala|baja|sunao|चलाओ|चला दो|सुनाओ|बजाओ/iu.test(text.trim());
}
export function allowVersion(text:string,title:string){
  return !version.test(title)||!/(?:\b(?:no|without|avoid|original only|not a|exclude)\b|नहीं|nahi|मत)/iu.test(text);
}
export class MusicSession {
  private records:Recording[]=[];
  private queueArtist=new WeakMap<Recording,string>();
  tagQueue(tracks:Recording[],name:string){
    for(const t of tracks)this.queueArtist.set(t,name);
  }
  continuation(t:Recording,queue:Recording[]){
    const active=this.active(t);
    if(active)return active;
    const credits=this.singers(t);
    if(credits.length===1)return credits[0];
    const others=queue.filter(r=>r.id!==t.id).slice(0,4);
    if(others.length<2)return;
    const common=credits.filter(n=>others.every(r=>this.singers(r).some(c=>artistName(c)===artistName(n))));
    return common.length===1?common[0]:undefined;
  }
  private until=0;
  private focus?:{id:string;name:string};
  private pending?:{id:string;name?:string;until:number};
  clear(){this.queueArtist=new WeakMap();this.records=[];this.focus=this.pending=undefined;this.until=0;}
  private expire(){if(this.until<=Date.now())this.clear();}
  expect(id:string,name?:string){
    this.expire();
    this.until=Date.now()+1800000;
    this.pending={id,name,until:Date.now()+30000};
  }
  started(t:Recording){
    this.expire();
    if(this.pending?.id===t.id&&this.pending.until>Date.now()){
      this.focus=this.pending.name?{id:t.id,name:this.pending.name}:undefined;
      this.pending=undefined;
    }else if(this.focus?.id!==t.id){
      this.focus=undefined;
      if(this.pending&&this.pending.id!==t.id)this.pending=undefined;
    }
    this.records=[t,...this.records.filter(r=>r.id!==t.id)].slice(0,32);
    this.until=Date.now()+1800000;
  }
  active(t?:Recording|null){
    this.expire();
    return t&&this.focus?.id===t.id?this.focus.name:t?this.queueArtist.get(t):undefined;
  }
  singers(t:Recording){
    const active=this.active(t);
    const names=t.vocalists?.length?t.vocalists:t.source==='youtube'?[]:t.artist.split(/[,;&]/).map(s=>s.trim()).filter(n=>n&&!/^unknown/i.test(n)&&!t.composers?.some(c=>artistName(c)===artistName(n)));
    return active&&(!t.vocalists?.length||names.some(n=>artistName(n)===artistName(active)))?[active]:names;
  }
  seen(t:Recording,artist=false){
    this.expire();
    return this.records.some(r=>sameRecording(r,t)||r.id===t.id||(artist&&titleKey(t)&&titleKey(t)===titleKey(r)));
  }
  snapshot(t:Track){
    this.expire();
    return {song:songName(t.title,t.artist),credits:t.artist.slice(0,110),singers:this.singers(t).slice(0,4),composers:t.composers?.slice(0,3),
      album:t.album?.slice(0,70),language:t.language,genre:t.genre,activeArtist:this.singers(t).length===1?this.active(t):undefined,source:t.source,
      avoid:this.records.slice(0,6).map(r=>songName(r.title,r.artist))};
  }
}
export const musicSession=new MusicSession();

// Keep intact JSON within both the Worker character limit and the Android byte limit.
export function compactContext(input:{turns:unknown[];heard:string[];[key:string]:unknown}){
  const data={...input,turns:input.turns.slice(-10),heard:input.heard.slice()};
  const encoder=new TextEncoder();
  for(;;){
    const json=JSON.stringify(data);
    if(json.length<=5800&&encoder.encode(json).length<=9600)return json;
    if(data.turns.length>1)data.turns.shift();
    else if(data.heard.length)data.heard.pop();
    else if('preferences' in data)delete data.preferences;
    else if(data.turns.length)data.turns.pop();
    else if('metadata' in data)delete data.metadata;
    else return '{}';
  }
}
