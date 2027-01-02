import { Capacitor, registerPlugin, type Plugin } from '@capacitor/core';

type Effects = { karaoke:boolean; width:number; gains:number[] };
type State = { id:string; seq:number; state:number; position:number; duration:number; playing:boolean; error:boolean };
const bridge=registerPlugin<Plugin & { command(args:Record<string,unknown>):Promise<void> }>('NativeDeck');
const decks=new Map<string,NativeDeck>();
let serial=0;
let listeners:Promise<unknown>|undefined;

export function canPlayNative(url:string) {
  return Capacitor.getPlatform()==='android' && Capacitor.isPluginAvailable('NativeDeck') &&
    localStorage.getItem('veena_disable_media3')!=='1' &&
    /^(https:\/\/|http:\/\/127\.0\.0\.1:\d+\/)/i.test(url) && !/\.m3u8(?:$|\?)/i.test(url);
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
    this.send('load',{url:this.src,value:this.silent?0:this.gain,...this.settings()});
    this.timer=window.setTimeout(()=>this.fail(),12500);
  }
  effects(){this.send('effects',this.settings());}
  play():Promise<void>{
    if(!this.deckId)return Promise.reject(new DOMException('Source replaced','AbortError'));
    if(this.moving && !this.paused)return Promise.resolve();
    this.paused=false;
    this.abortPlay();
    return new Promise((resolve,reject)=>{
      this.pending={resolve,reject};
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
    if(s.error){this.fail();return;}
    if(s.seq<this.seq)return;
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
        this.pending?.resolve();
        this.pending=undefined;
        if(!wasMoving)this.dispatchEvent(new Event('playing'));
      }
    }
    if(s.state===4 && !this.ended){
      this.ended=this.paused=true;
      this.abortPlay();
      this.dispatchEvent(new Event('ended'));
    }else if(this.moving)this.dispatchEvent(new Event('timeupdate'));
  }
}
