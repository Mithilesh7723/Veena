// Integer micro-rupees. Fixed, deliberately conservative planning conversion ₹100/USD.
// Prices in USD per million tokens. Reserve before dispatch, reconcile only trusted usage.
const fx=100;
export function hold(provider,units){
  switch(provider){
    case 'sarvam':case 'elevenlabs':return 0; // confirmed free accounts only
    case 'transcribe':return units*7500; // $0.0045/min, rounded up to seconds
    case 'openai':return 1000000; // bounded JSON input + 384 output tokens
    case 'voice':return 2500000; // bounded text + 1000 realtime output tokens
    case 'gemini':return 5000000;
    default:return Infinity; // no unpriced shared voices
  }
}
export function price(provider,u){
  if(!u)return;
  const input=u.input_tokens??u.promptTokenCount,output=u.output_tokens??(u.totalTokenCount-input);
  if(![input,output].every(n=>Number.isSafeInteger(n)&&n>=0))return;
  if(provider==='voice')return Math.ceil(fx*(input*.6+output*20));
  if(provider==='gemini')return Math.ceil(fx*(input*.25+output*1.5));
  const cached=u.input_tokens_details?.cached_tokens??0;
  if(!Number.isSafeInteger(cached)||cached<0||cached>input)return;
  return Math.ceil(fx*((input-cached)*.125+cached*.01+output*.5));
}
export function usage(old,env,now){
  const day=now.toISOString().slice(0,10),month=day.slice(0,7);
  const daily=old?.day===day?{...old.daily}:{};
  const monthly=old?.month===month?{...old.monthly}:{};
  // Pre-metering versions stored counts only. Carry a planning estimate once.
  if(monthly.inr===undefined){
    monthly.legacy=(monthly.OPENAI||0)*65000+(monthly.STT||0)*7500+(monthly.VOICE||0)*12000+(daily.GEMINI||0)*250000;
    monthly.inr=monthly.legacy;
  }
  return {day,month,daily,monthly};
}
export function summary(old,env,now,client,device){
  const {daily,monthly,day}=usage(old,env,now);
  const left=(max,n)=>Math.max(0,Number(max)-(n||0));
  return {day,spent:monthly.inr/1e6,legacy:monthly.legacy/1e6,limit:Number(env.MONTHLY_INR),
    device:left(env.DEVICE_DAILY_REQUESTS,daily['turn-'+device]),deviceLimit:Number(env.DEVICE_DAILY_REQUESTS),
    network:left(env.IP_DAILY_REQUESTS,daily['net-'+client]),
    answers:Math.min(left(env.OPENAI_DAILY,daily.OPENAI),left(env.OPENAI_MONTHLY,monthly.OPENAI)),
    seconds:Math.min(left(env.STT_DAILY,daily.STT),left(env.STT_MONTHLY,monthly.STT)),
    characters:Math.min(left(env.VOICE_DAILY,daily.VOICE),left(env.VOICE_MONTHLY,monthly.VOICE))};
}
