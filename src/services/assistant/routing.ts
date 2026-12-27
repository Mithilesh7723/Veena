import {soundAction} from './sound';
import {assistantPlan,type AssistantAction} from '../assistantCommand';
import {normalize} from './local';

// Only complete standalone controls qualify. Never select music from partial speech.
export function directControl(text:string, alternatives:string[]=[]){
  const q=normalize(text);
  if(/[?？"“”]/.test(text)||/^(?:play|continue|go back|more|again|skip it|दूसरा|dusra|doosra)$/.test(q))return;
  if(!soundAction(q)&&!/^(?:pause|पॉज़|पॉज|stop|resume|next|skip|previous|volume|set volume|turn (?:the )?volume|mute|unmute|open|show|switch to|go to|seek|rewind|forward|go back|jump|agla|pichla|rok do|gaana rok|गाना रोक|रोक दो|अगला|पिछला|आवाज़|आवाज|वॉल्यूम|डॉक मोड|ओपन|dock mode|\d+|दस|बीस|तीस|पाँच|पांच)(?: |$)/u.test(q))return;
  const plan=assistantPlan(text);
  const action=plan[0];
  if(plan.length!==1||!['pause','resume','next','previous','volume','tone','mute','open','seek'].includes(action.type))return;
  for(const alt of alternatives.slice(0,5)){
    if(/\b(?:never|not|dont|don't|nahi|mat|instead|then|and|aur)\b|मत |नहीं| और /i.test(alt))return;
    const other=assistantPlan(alt);
    if(other.length && JSON.stringify(other)!==JSON.stringify(plan))return;
  }
  return action;
}
export function wantsTaste(text:string,previous?:string){
  const music=/\b(?:songs?|music|play|recommend|suggest|artist|playlist|listen|mood|feeling|feel|hits|mix|surprise|gaane?|gane?|gaana|suno|sunna|sunte|sunao|chalao|bajao|pasand|sukoon|udaas|din|thak|retro|\d0s)\b|गान|सुन|संगीत|मूड|बजाओ|चलाओ|उदास|पसंद/i;
  if(/^(?:what (?:is|are)|who (?:is|was)|explain|define|tell me about|how (?:do|does)|कौन है)/i.test(text))return false;
  return music.test(text)||!!(previous&&music.test(previous)&&/^(?:yes|sure|first|second|that|those|something|haan|wahi|हाँ|वही|कुछ)\b/i.test(text));
}
export function staleActions(actions:AssistantAction[],changed:boolean,manual:boolean){
  return actions.some(a=>{
    if(manual&&['collection','search','namedArtist','artist','mood','suggest','station','recent','liked','repeatList','resume','pause','next','previous'].includes(a.type))return true;
    return changed&&(['like','playlist','download','seek','next','previous','artist'].includes(a.type)||
      (a.type==='toggle'&&a.feature==='karaoke')||(a.type==='open'&&a.name==='lyrics'));
  });
}
