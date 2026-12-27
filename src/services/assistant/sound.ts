const bands = {bass:0, mids:2, treble:4};
export type Tone = {type:'tone', band:keyof typeof bands, direction:'up'|'down'|'reset'};

export function soundAction(text:string):Tone | {type:'volume',value:string} | undefined {
  const q=text.replace(/(?:आवाज़?|awaa?z|वॉल्यूम|वॉल्युम)/g,'volume')
    .replace(/बेस|बैस/g,'bass').replace(/ट्रेबल/g,'treble')
    .replace(/\b(?:highs|high frequencies)\b/g,'treble').replace(/\blows\b/g,'bass')
    .replace(/\bmid(?:range|s)?\b|मिड(?:्स)?/g,'mids')
    .replace(/^(?:add |give me )?(more|less) /,'$1 ')
    .replace(/^(increase|decrease|reduce)d /,'$1 ')
    .replace(/^(?:turn it up|make it louder)$/,'volume up')
    .replace(/^(?:turn it down|make it quieter|make it softer)$/,'volume down')
    .replace(/ (?:a little|a bit|slightly)$/,'')
    .replace(/^(?:a little |slightly )/,'')
    .replace(/ (?:a little|slightly|a bit) /,' ')
    .replace(/^(?:turn |set )?(?:the |my )?/,'')
    .replace(/ (?:कर दो|करो|दो|kar do|karo|do)$/,'')
    .replace(/(?:थोड़ा |थोड़ी |thoda |thodi |थोड़ा )/g,'')
    .replace(/^(?:add |give me )?(more|less) /,'$1 ')
    .replace(/^(increase|decrease|raise|lower|reduce|boost|more|less|reset|up|down) (?:the |my )?(volume|bass|treble|mids)$/,'$2 $1');
  const m=q.match(/^(volume|bass|treble|mids) (up|increase|raise|boost|more|badha(?:o)?|badhaao|बढ़ा(?:ओ)?|बढा(?:ओ)?|तेज|down|decrease|lower|reduce|less|kam|कम|घटाओ|reset)$/);
  if(!m)return;
  const direction=m[2]==='reset'?'reset':/^(down|decrease|lower|reduce|less|kam|कम|घटाओ)$/.test(m[2])?'down':'up';
  if(m[1]==='volume')return direction==='reset'?undefined:{type:'volume',value:direction};
  return {type:'tone',band:m[1] as Tone['band'],direction};
}

// Preserve manual settings outside the voice range. Never boost them further.
export function tune(gains:number[],cmd:Tone){
  const start=bands[cmd.band];
  return gains.map((g,i)=>{
    if(i<start||i>start+1)return g;
    if(cmd.direction==='reset')return 0;
    return cmd.direction==='up'?Math.max(g,Math.min(4,g+1)):Math.max(-12,g-1);
  });
}
