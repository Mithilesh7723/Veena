// Keep only short decoded replies in memory. Never persist a transcript or microphone audio.
const clips=new Map<string,{audio:AudioBuffer;expires:number}>();
const lifetime=10*60*1000;
let generation=0;
export function clearReplyCache(){generation++;clips.clear();}
export function cachedReply(text:string){
  const hit=clips.get(text);
  if(hit&&hit.expires>Date.now())return hit.audio;
  clips.delete(text);
}
export async function rememberReply(text:string,load:()=>Promise<AudioBuffer>,signal?:AbortSignal){
  const epoch=generation;
  const audio=await load();
  if(epoch===generation&&!signal?.aborted&&audio.length*audio.numberOfChannels*4<=1024*1024){
    if(clips.size>=8)clips.delete(clips.keys().next().value!);
    const entry={audio,expires:Date.now()+lifetime};
    clips.set(text,entry);
    // A single timer does not retain evicted entries.
    scheduleExpiry();
  }
  return audio;
}
let timer:ReturnType<typeof setTimeout>|undefined;
function scheduleExpiry(){
  if(timer!==undefined)return;
  const first=clips.values().next().value;
  if(!first)return;
  timer=setTimeout(()=>{
    timer=undefined;
    for(const [key,v] of clips)if(v.expires<=Date.now())clips.delete(key);
    scheduleExpiry();
  },Math.max(1,first.expires-Date.now()));
}
