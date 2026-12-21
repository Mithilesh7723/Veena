import {createServer} from 'node:http';
import {randomBytes,randomInt} from 'node:crypto';
import {readFileSync,writeFileSync} from 'node:fs';
import {homedir} from 'node:os';
import {pathToFileURL} from 'node:url';
import {gemini} from './gemini.mjs';

// Local development only. Access from the test phone through adb reverse.
export function gateway(provider,pin){
  const token=randomBytes(32).toString('hex');
  let remaining=5, calls=[],busy=false;
  const pending=new Map();
  return createServer(async(req,res)=>{
    const send=(status,data={})=>{
      res.writeHead(status,{'Content-Type':'application/json','Cache-Control':'no-store'});
      res.end(JSON.stringify(data));
    };
    if(req.method!=='POST'||req.headers.origin||!req.headers['content-type']?.startsWith('application/json'))return send(403);
    let body='';
    try{
      req.setEncoding('utf8');
      for await(const chunk of req){
        body+=chunk;
        if(body.length>4096)return send(413);
      }
      const input=JSON.parse(body);
      if(req.url==='/pair'){
        if(!pin||remaining--<=0||input.pin!==pin)return send(403);
        pin=null;
        return send(200,{token});
      }
      if(req.headers.authorization!=='Bearer '+token)return send(403);
      const now=Date.now();
      for(const [id,item] of pending)if(item.expires<now){pending.delete(id);void item.stream?.return();}
      calls=calls.filter(t=>now-t<60000);
      if(busy)return send(429);
      if(req.url==='/announce'){
        const item=pending.get(input.id);
        if(!item?.template||typeof input.title!=='string'||!input.title.trim()||input.title.length>110)return send(400);
        pending.delete(input.id);
        const reply=item.template.replaceAll('{song}',()=>input.title.trim()).slice(0,350);
        if(item.voice){
          const stream=provider.speak(reply);
          pending.set(input.id,{stream,first:stream.next().catch(()=>null),expires:Date.now()+20000});
        }
        return send(200,{reply});
      }
      if(req.url==='/voice'){
        const item=pending.get(input.id);
        if(!item?.stream)return send(404);
        pending.delete(input.id);
        const stream=item.stream;
        const part=await (item.first??stream.next());
        if(!part)return send(502);
        if(part.done)return send(200,{done:true});
        const next=randomBytes(16).toString('hex');
        pending.set(next,{stream,expires:Date.now()+20000});
        return send(200,{audio:part.value,next});
      }
      if(req.url!=='/ask'||typeof input.text!=='string'||!input.text.trim()||input.text.length>360)return send(400);
      if(calls.length>=12)return send(429);
      calls.push(now);
      const {text,context}=input;
      busy=true;
      try{
        const result=await provider.answer({text,context:typeof context==='string'?context.slice(0,2900):''});
        if(typeof result.reply!=='string'||result.reply.length>350||!Array.isArray(result.actions)||result.actions.length>3||
           result.actions.some(a=>typeof a!=='string'||a.length>130))return send(502);
        const id=randomBytes(16).toString('hex');
        if(result.actions.some(a=>/^(play|artist|mood):/.test(a))){
          const template=result.reply.includes('{song}')?result.reply:result.reply+' {song}';
          pending.set(id,{template,voice:input.voice===true&&input.voiceProvider==='sarvam-elevenlabs',expires:Date.now()+45000});
        }else if(input.voice===true&&input.voiceProvider==='sarvam-elevenlabs'&&result.reply){
          const stream=provider.speak(result.reply);
          // Overlap synthesis with the phone validating and dispatching actions.
          const first=stream.next().catch(()=>null);
          pending.set(id,{first,stream,expires:Date.now()+20000});
        }
        send(200,{id,reply:result.reply,actions:result.actions,related:result.related===true});
      }finally{busy=false}
    }catch(e){
      console.warn(req.url==='/voice'?'Speech':'Assistant',/^Google \d+ [A-Z_]+$/.test(e.message)?e.message:'request failed');
      send(502);
    }
  });
}
if(import.meta.url===pathToFileURL(process.argv[1]).href){
  const dir=homedir()+'/.config/veena/';
  const key=readFileSync(dir+'gemini.key','utf8').trim();
  if(!/^(AIza|AQ\.)[a-zA-Z0-9_.-]{29,}$/.test(key))throw Error('Missing or invalid key format');
  const pin=String(randomInt(100000,1000000));
  gateway(gemini(key),pin).listen(8796,'127.0.0.1',()=>{
    writeFileSync(dir+'pair.pin',pin,{mode:0o600});
    console.log('Flare test gateway ready on loopback');
  });
}
