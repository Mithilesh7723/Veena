import {voiceOrder,voiceBody} from '../../src/services/assistant/voicePolicy.mjs';
import {readFileSync} from 'node:fs';
import {homedir} from 'node:os';

import {execFile} from 'node:child_process';

function credentials(provider){
  return readFileSync(homedir()+'/.config/veena/'+provider+'.key','utf8').trim();
}
export function pcm(wav){
  if(wav.length<44||wav.toString('ascii',0,4)!=='RIFF'||wav.toString('ascii',8,12)!=='WAVE'||
    wav.readUInt16LE(20)!==1||wav.readUInt16LE(22)!==1||wav.readUInt32LE(24)!==24000||wav.readUInt16LE(34)!==16)throw Error('Invalid WAV');
  for(let i=12;i+8<=wav.length;){
    const size=wav.readUInt32LE(i+4);
    if(wav.toString('ascii',i,i+4)==='data'){
      if(!size||size%2||size>1800000||i+8+size>wav.length)break;
      return wav.subarray(i+8,i+8+size);
    }
    i+=8+size+(size%2);
  }
  throw Error('Invalid PCM');
}
function decodeMp3(bytes){
  return new Promise((resolve,reject)=>{
    const proc=execFile('ffmpeg',['-loglevel','error','-protocol_whitelist','pipe','-f','mp3','-i','pipe:0','-ac','1','-ar','24000','-f','s16le','pipe:1'],
      {encoding:'buffer',timeout:2500,maxBuffer:1800000},(err,data)=>err?reject(Error('Invalid speech')):resolve(data));
    proc.stdin?.on('error',()=>{});
    proc.stdin?.end(bytes);
  });
}

export async function synthesize(provider,text,auth=credentials,post=fetch){
  if(!['sarvam','elevenlabs'].includes(provider)||!text.trim()||text.length>350)throw Error('Invalid request');
  const key=await auth(provider);
  if(!key||/\s/.test(key)||key.startsWith('http'))throw Error('Voice key missing');
  const indian=provider==='sarvam';
  const url=indian?'https://api.sarvam.ai/text-to-speech':
    'https://api.elevenlabs.io/v1/text-to-speech/EXAVITQu4vr4xnSDxMaL?output_format=mp3_44100_128';
  const body=voiceBody(provider,text);
  const response=await post(url,{method:'POST',redirect:'error',signal:AbortSignal.timeout(5500),
    headers:{'Content-Type':'application/json',[indian?'api-subscription-key':'xi-api-key']:key},body:JSON.stringify(body)});
  if(!response.ok){
    await response.body?.cancel().catch(()=>{});
    throw Object.assign(Error(provider+' HTTP '+response.status),{status:response.status});
  }
  const chunks=[];
  let size=0;
  for await(const chunk of response.body){
    size+=chunk.length;
    if(size>2500000)throw Error('Oversize speech');
    chunks.push(chunk);
  }
  const raw=Buffer.concat(chunks);
  const data=indian?pcm(Buffer.from(JSON.parse(raw.toString()).audios[0],'base64')):await decodeMp3(raw);
  if(!data.length||data.length>1800000||data.length%2)throw Error('Invalid speech');
  return data;
}
// One paired user per gateway. Never switch voices partway through a reply.
const retryAt=new Map();
export async function* cloudVoice(text,auth=credentials,post=fetch,cooldown=retryAt){
  for(const provider of voiceOrder(text)){
    if((cooldown.get(provider)??0)>Date.now())continue;
    let data;
    try{
      data=await synthesize(provider,text,auth,post);
      cooldown.delete(provider);
    }catch(error){
      // Avoid repeating slow or denied calls on every turn. Allow automatic recovery.
      const delay=[401,402,403].includes(error.status)?300000:error.status===429?60000:15000;
      cooldown.set(provider,Date.now()+delay);
      continue;
    }
    for(let i=0;i<data.length;i+=57600)yield data.subarray(i,i+57600).toString('base64');
    return;
  }
  throw Error('Speech unavailable');
}
