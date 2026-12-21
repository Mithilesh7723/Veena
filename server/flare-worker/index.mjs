import {DurableObject} from 'cloudflare:workers';
import {reserve,serve} from './service.mjs';

export class Quota extends DurableObject {
  async take(provider,client,units){
    // Serialize global reservations before making any billable provider call.
    return this.ctx.storage.transaction(async tx=>{
      const next=reserve(await tx.get('usage'),this.env,provider,client,units,new Date());
      if(!next)return false;
      await tx.put('usage',next);
      return true;
    });
  }
}

export default {fetch:(request,env)=>serve(request,env)};
