import { Capacitor, registerPlugin, type Plugin } from '@capacitor/core';

export type NativeItem = { key:string; trackId:string; title:string; artist:string; album:string; url:string; index:number };
type Effects = { karaoke:boolean; width:number; gains:number[] };
type State = { sentAt?:number; id:string; seq:number; state:number; position:number; duration:number; playing:boolean; error:boolean; item?:NativeItem; control?:string; bins?:number[]; wave?:number[] };
const bridge=registerPlugin<Plugin & { command(args:Record<string,unknown>):Promise<void> }>('NativeDeck');
const decks=new Map<string,NativeDeck>();
let serial=0;
let listeners:Promise<unknown>|undefined;

export function canPlayNative(url:string) {
  return Capacitor.getPlatform()==='android' && Capacitor.isPluginAvailable('NativeDeck') &&
    localStorage.getItem('veena_disable_media3')!=='1' &&
    /^(veena-offline:|https:\/\/|http:\/\/127\.0\.0\.1:\d+\/)/i.test(url) && !/\.m3u8(?:$|\?)/i.test(url);
}

// Only the media operations used by AudioEngine. Never connect this to a Web Audio source node.
export class NativeDeck extends EventTarget {
  private deckId='';
  private stamp=0;
  private position=0;
  private rate=1;
  private gain=1;
  private silent=false;
  private seq=0;
  private moving=false;
  private timer?:number;
  private playTimer?:number;
  private lastEffects='';
  private lastQueue='';
  private item?:NativeItem;
  private readonly bins=new Uint8Array(64);
  private readonly wave=new Uint8Array(64).fill(128);
  readonly meter={
    frequencyBinCount:256, fftSize:512,
    getByteFrequencyData:(out:Uint8Array)=>{for(let i=0;i<out.length;i++)out[i]=this.bins[i>>2]||0;},
    getByteTimeDomainData:(out:Uint8Array)=>{for(let i=0;i<out.length;i++)out[i]=this.wave[i>>3]??128;},
  } as unknown as AnalyserNode;
  onTransition?:(item:NativeItem)=>void;
  describe?:()=>NativeItem;
  hasQueue=false;
  queue(items:NativeItem[],repeat:boolean){
    this.hasQueue=items.length>0 || repeat;
    const args={key:this.item?.key,items,repeat};
    const key=JSON.stringify(args);
    if(this.lastQueue===key)return;
    this.lastQueue=key;
    this.send('queue',args);
  }
  private pending?:{resolve:()=>void;reject:(error:Error)=>void};
  src='';
  duration=0;
  paused=true;
  ended=false;
  seeking=false;
  readyState=0;
  error: {code:number}|null=null;
  readonly buffered={length:0};

  constructor(private settings:()=>Effects,private fallback:(deck:NativeDeck)=>void){
    super();
    listeners??=Promise.all([
      bridge.addListener('spectrum',(s:State)=>{
        const deck=decks.get(s.id);
        if(deck && s.bins)deck.bins.set(s.bins);
      }),
      bridge.addListener('state',(s:State)=>decks.get(s.id)?.update(s)),
      bridge.addListener('lost',()=>{for(const deck of [...decks.values()])deck.fail();}),
    ]);
  }

  asElement(){return this as unknown as HTMLAudioElement;}
  private send(op:string, args:Record<string,unknown>={}){
    const id=this.deckId;
    if(!id)return;
    void listeners!.then(()=>{
      if(id===this.deckId || op==='release')return bridge.command({id,op,...args});
    }).catch(()=>{if(id===this.deckId)this.fail();});
  }
  private fail(){
    if(!this.deckId)return;
    this.position=this.currentTime;
    this.moving=false;
    this.release();
    this.fallback(this);
  }
  recover(){this.fail();}
  private release(){
    clearTimeout(this.timer);
    decks.delete(this.deckId);
    this.send('release');
    this.deckId='';
    this.abortPlay();
  }
  private abortPlay(){
    clearTimeout(this.playTimer);
    this.pending?.reject(new DOMException('Playback cancelled','AbortError'));
    this.pending=undefined;
  }
  removeAttribute(name:string){if(name==='src')this.src='';}
  load(){
    this.release();
    this.paused=true;
    this.moving=this.ended=this.seeking=false;
    this.error=null;
    this.seq=this.position=this.duration=this.readyState=0;
    if(!this.src)return;
    this.deckId='deck-'+(++serial);
    decks.set(this.deckId,this);
    this.item=this.describe?.();
    this.lastQueue='';
    this.hasQueue=false;
    const effects=this.settings();
    this.lastEffects=JSON.stringify(effects);
    this.send('load',{url:this.src,item:this.item,value:this.silent?0:this.gain,...effects});
    this.timer=window.setTimeout(()=>this.fail(),12500);
  }
  effects(){
    const settings=this.settings(),key=JSON.stringify(settings);
    if(this.lastEffects===key)return;
    this.lastEffects=key;
    this.send('effects',settings);
  }
  karaokeFade(phase:'enter'|'exit'|'cancel'){this.send('karaokeFade',{phase});}
  nominal(value:number){this.send('nominal',{value});}
  play():Promise<void>{
    if(!this.deckId)return Promise.reject(new DOMException('Source replaced','AbortError'));
    if(this.moving && !this.paused)return Promise.resolve();
    this.paused=false;
    this.abortPlay();
    return new Promise((resolve,reject)=>{
      this.pending={resolve,reject};
      this.playTimer=window.setTimeout(()=>this.fail(),15000);
      this.send('play');
    });
  }
  pause(){
    if(this.paused)return;
    this.position=this.currentTime;
    this.paused=true;
    this.moving=false;
    this.abortPlay();
    this.send('pause');
    this.dispatchEvent(new Event('pause'));
  }
  resetClock(){
    this.position=this.duration=0;
    this.stamp=performance.now();
  }
  get currentTime(){
    const elapsed=this.moving?Math.min(.5,(performance.now()-this.stamp)/1000)*this.rate:0;
    return Math.min(this.duration||Infinity,this.position+elapsed);
  }
  set currentTime(seconds:number){
    this.position=Math.max(0,seconds);
    this.stamp=performance.now();
    this.ended=false;
    this.seeking=true;
    this.send('seek',{value:Math.round(this.position*1000),seq:++this.seq});
  }
  get playbackRate(){return this.rate;}
  set playbackRate(value:number){this.rate=value;this.send('rate',{value});}
  get muted(){return this.silent;}
  set muted(m:boolean){if(m!==this.silent){this.silent=m;this.send('volume',{value:m?0:this.gain});}}
  get volume(){return this.gain;}
  set volume(v:number){
    if(v===this.gain)return;
    this.gain=Math.max(0,Math.min(1,v));
    if(!this.silent)this.send('volume',{value:this.gain});
  }
  private update(s:State){
    if(s.seq<this.seq)return;
    // Drop only delayed progress ticks. A queued transport event still matters.
    if(s.sentAt && Date.now()-s.sentAt>750 && s.state===3 && s.playing &&
        this.moving && !this.seeking && !this.pending && !s.control && !s.item && !s.error)return;
    if(s.bins)this.bins.set(s.bins);
    if(s.wave)this.wave.set(s.wave);
    if(s.item && s.item.key!==this.item?.key){
      this.item=s.item;
      this.src=s.item.url;
      this.onTransition?.(s.item);
      this.duration=0;
      this.readyState=0;
      this.ended=false;
    }
    if(s.error){this.fail();return;}
    if(s.control==='pause'){
      this.paused=true;
      this.abortPlay();
      this.dispatchEvent(new Event('pause'));
    }else if(s.control==='play'){
      this.paused=false;
      this.ended=false;
    }
    const wasMoving=this.moving;
    this.position=s.position/1000;
    this.stamp=performance.now();
    this.moving=s.playing&&!this.paused;
    if(s.duration>0 && this.duration!==s.duration/1000){
      this.duration=s.duration/1000;
      this.readyState=Math.max(1,this.readyState);
      this.dispatchEvent(new Event('loadedmetadata'));
    }
    if(s.state===2 && this.readyState>=2){
      this.readyState=1;
      this.dispatchEvent(new Event('waiting'));
    }
    if(s.state===3){
      clearTimeout(this.timer);
      if(this.readyState<3){this.readyState=4;this.dispatchEvent(new Event('canplay'));}
      if(this.seeking){this.seeking=false;this.dispatchEvent(new Event('seeked'));}
      if(this.moving){
        clearTimeout(this.playTimer);
        this.pending?.resolve();
        this.pending=undefined;
        if(!wasMoving)this.dispatchEvent(new Event('playing'));
      }
    }
    if(s.state===4 && !this.ended){
      this.ended=this.paused=true;
      this.abortPlay();
      this.dispatchEvent(new Event('ended'));
    }else if(this.moving || s.control)this.dispatchEvent(new Event('timeupdate'));
  }
}
