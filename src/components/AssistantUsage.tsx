import {useEffect,useState} from 'react';
import {assistantUsage} from '../services/assistant/flare';

export default function AssistantUsage(){
  const [left,setLeft]=useState<number>();
  useEffect(()=>{
    let controller:AbortController|undefined;
    const refresh=()=>{
      if(document.hidden)return;
      controller?.abort();
      const request=controller=new AbortController();
      assistantUsage(request.signal).then(n=>{
        if(!request.signal.aborted)setLeft(n);
      }).catch(()=>{if(!request.signal.aborted)setLeft(undefined);});
    };
    refresh();
    document.addEventListener('visibilitychange',refresh);
    const timer=window.setInterval(refresh,60000);
    return ()=>{
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener('visibilitychange',refresh);
    };
  },[]);
  return left===undefined?null:<p role="status" className="tabular-nums text-sm">
    {left===0?'Daily limit reached':left===1?'1 request left today':left+' requests left today'}
  </p>;
}
