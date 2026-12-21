import type {AssistantAction} from '../assistantCommand';
export const changesMusic=(actions:AssistantAction[])=>actions.some(a=>['mood','search','artist','suggest','liked','recent','repeatList','station','resume','next','previous'].includes(a.type));

// Invalidate the pending action when the user stops the reply or changes track.
export async function afterIntroduction(speak:()=>Promise<void>,current:()=>boolean,commit:()=>boolean){
  let failed=false;
  try{await speak()}catch{failed=true}
  if(!current())return 'cancelled';
  if(!commit())return 'unavailable';
  return failed?'text-only':'done';
}
