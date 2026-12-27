import {voiceBody,voiceOrder} from '../../src/services/assistant/voicePolicy.mjs';

const providers={
  sarvam:['https://api.sarvam.ai/text-to-speech','api-subscription-key'],
  elevenlabs:['https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128','xi-api-key']
};
const cooldown=new Map();
export async function freeVoice(text,env,send,take,signal,blocked=cooldown){
  let exhausted=false;
  for(const name of voiceOrder(text)){
    if(signal.aborted)break;
    const key=name.toUpperCase(),secret=env[key+'_API_KEY']?.trim();
    if(!secret||env[key+'_FREE_ONLY']!=='true'||blocked.get(name)>Date.now())continue;
    const [url,header]=providers[name];
    const body=voiceBody(name,text);
    if(!await take(name,body.text.length)){exhausted=true;continue;}
    try{
      const r=await send(url,{method:'POST',redirect:'manual',signal:AbortSignal.timeout(6000),
        headers:{'Content-Type':'application/json',[header]:secret},body:JSON.stringify(body)});
      if(!r.ok){
        await r.body?.cancel();
        blocked.set(name,Date.now()+([401,402,403].includes(r.status)?300000:r.status===429?60000:5000));
        continue;
      }
      const wav=name==='sarvam';
      const bytes=wav?Uint8Array.from(atob((await r.json()).audios[0]),c=>c.charCodeAt(0)):new Uint8Array(await r.arrayBuffer());
      const tag=String.fromCharCode(...bytes.slice(0,4));
      if(bytes.length<44||bytes.length>2350000||(wav?tag!=='RIFF':!tag.startsWith('ID3')&&!(bytes[0]===255&&(bytes[1]&224)===224)))throw Error('Invalid audio');
      return new Response(bytes,{headers:{'Content-Type':wav?'audio/wav':'audio/mpeg','Cache-Control':'no-store','X-Flare-Provider':name}});
    }catch{blocked.set(name,Date.now()+5000);}
  }
  return new Response(null,{status:exhausted?429:503,headers:{'Cache-Control':'no-store'}});
}
