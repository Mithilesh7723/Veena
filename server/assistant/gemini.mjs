import {reason} from '../../src/services/assistant/reasoning.mjs';
import {cloudVoice} from './cloudVoice.mjs';
const base='https://generativelanguage.googleapis.com/v1beta/';
async function call(key,path,body,timeout){
  const res=await fetch(base+path,{method:'POST',headers:{'x-goog-api-key':key,'content-type':'application/json'},body:JSON.stringify(body),signal:AbortSignal.timeout(timeout)});
  if(!res.ok){
    const details=await res.json().catch(()=>({}));
    const code=details.error?.status;
    throw new Error('Google '+res.status+' '+(/^[A-Z_]+$/.test(code)?code:'error'));
  }
  return res.json();
}
export function gemini(key){
  return {
    async answer(input){
      return reason(input,body=>call(key,'models/gemini-3.1-flash-lite:generateContent',body,10000));
    },
    async *speak(text){
      yield* cloudVoice(text);
    }
  }
}
