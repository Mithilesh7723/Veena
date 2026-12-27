import {DurableObject} from 'cloudflare:workers';
import {reserve,serve} from './service.mjs';
import {summary,hold} from './budget.mjs';

export class Quota extends DurableObject {
  async snapshot(client,device){
    return summary(await this.ctx.storage.get('usage'),this.env,new Date(),client,device);
  }
  async take(provider,client,units,device,turn){
    return this.ctx.storage.transaction(async tx=>{
      const now=new Date();
      const next=reserve(await tx.get('usage'),this.env,provider,client,units,now,device,turn);
      if(!next)return false;
      await tx.put('usage',next);
      if(provider==='transcribe'||hold(provider,units)===0)return true;
      const id='hold:'+crypto.randomUUID();
      await tx.put(id,{month:next.month,amount:hold(provider,units)});
      return id;
    });
  }
  async settle(id,cost){
    return this.ctx.storage.transaction(async tx=>{
      const ticket=await tx.get(id);
      if(!ticket)return;
      await tx.delete(id);
      const state=await tx.get('usage');
      if(state?.month!==ticket.month||!Number.isSafeInteger(cost)||cost<0)return;
      state.monthly.inr+=cost-ticket.amount;
      await tx.put('usage',state);
    });
  }
}
export default {fetch:(request,env)=>serve(request,env)};
