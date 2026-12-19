import { localAction, normalize } from './assistant/local';
export function assistantCommand(raw: string) {
  const q = normalize(raw);
  if (!q || /^(?:don't|do not|never|dont|मत|नहीं) | (?:mat|मत|नहीं|nahi) /.test(q)) return null;
  const action = localAction(q);
  if (action) return action;
  if (/^(?:play )?(?:recently played|my recent songs)$/.test(q)) return { type: 'recent' } as const;
  if (/^(?:download (?:this|this song|it)|ये गाना डाउनलोड करो)$/.test(q)) return { type: 'download' } as const;
  const station = q.replace(/^play /, '').replace(/ (?:lagao|bajao|लगाओ|बजाओ)$/, '');
  if (/^(vividh bharati|विविध भारती|radio maharani|radio rimjhim|punjabi radio|classic fm)$/.test(station))
    return { type: 'station', name: station === 'विविध भारती' ? 'vividh bharati' : station } as const;
  if (
    /^(?:pause|stop|pause music|stop music|(?:gaana |gana |music )?(?:rok do|band karo|roko)|(?:गाना |म्यूजिक )?(?:रोक दो|रोको|बंद करो|बन्द करो))$/.test(
      q,
    )
  )
    return { type: 'pause' } as const;
  if (
    /^(?:play|resume|continue|play music|resume music|(?:gaana |gana )?chalao|गाना चलाओ|फिर से चलाओ|चालू करो)$/.test(
      q,
    )
  )
    return { type: 'resume' } as const;
  if (
    /^(?:next|skip|agla|dusra|doosra|अगला|दूसरा)(?: song| track| gaana| gana| गाना)?(?: bajao| chalao| बजाओ| चलाओ)?$/.test(
      q,
    )
  )
    return { type: 'next' } as const;
  if (
    /^(?:previous|go back|pichla|pichhla|पिछला)(?: song| track| gaana| gana| गाना)?(?: bajao| chalao| बजाओ| चलाओ)?$/.test(
      q,
    )
  )
    return { type: 'previous' } as const;
  if (
    /^(?:suggest (?:a |any )?(?:good )?song|surprise me|play something(?: good)?|kuch (?:accha|achha|acha) (?:sunao|bajao)|कुछ अच्छा (?:सुनाओ|बजाओ))$/.test(
      q,
    )
  )
    return { type: 'suggest' } as const;
  if (/^(?:play )?(?:my )?on repeat$/.test(q)) return { type: 'repeatList' } as const;
  const term = q
    .replace(/^(?:play|listen to|bajao|चलाओ|बजाओ) /, '')
    .replace(/ (?:baja do|chala do|bajao|chalao|sunao|बजा दो|बजाओ|चलाओ|सुनाओ)$/, '')
    .trim();
  return term && term !== q ? ({ type: 'search', term } as const) : null;
}

export type AssistantAction = NonNullable<ReturnType<typeof assistantCommand>>;

// Only split when every clause is understood. Preserve titles like Love and War.
export function assistantPlan(raw: string): AssistantAction[] {
  const text = normalize(raw);
  if (/^(?:do not|never|dont|don't|मत) | (?:mat|मत|नहीं|nahi) /.test(text)) return [];
  const parts = text.split(/ (?:and then|and|aur phir|aur|और फिर|और|then|फिर) /);
  const single = assistantCommand(text);
  if (parts.length === 1 || single?.type === 'artist') return single ? [single] : [];
  const actions = parts.map(assistantCommand);
  if (actions.some((a) => !a)) {
    if (
      actions.some((a, i) => i > 0 && a && a.type !== 'search') ||
      parts.slice(1).some((p) => /^(open|volume|timer|play|stop|pause|set|turn|skip|download) /.test(p))
    )
      return [];
    if (/ (?:and then|aur phir|और फिर|then) /.test(text)) return [];
    return single ? [single] : [];
  }
  if (actions.length > 3) return [];
  const plan = actions.filter((a): a is AssistantAction => !!a);
  const groups = plan.map((a) => {
    switch (a.type) {
      case 'search':
      case 'mood':
      case 'station':
      case 'artist':
      case 'recent':
      case 'liked':
      case 'pause':
      case 'resume':
      case 'previous':
      case 'next':
      case 'repeatList':
      case 'suggest':
        return 'playback';
      case 'find':
      case 'open':
      case 'minimize':
      case 'hideLyrics':
      case 'playlist':
        return 'screen';
      case 'toggle':
        return a.feature;
      default:
        return a.type;
    }
  });
  if (new Set(groups).size !== groups.length) return [];
  // Never apply a command meant for a new song to the old one.
  if (
    groups.includes('playback') &&
    plan.some(
      (a) => !['volume', 'timer', 'mute', 'open'].includes(a.type) && a !== plan[groups.indexOf('playback')],
    )
  )
    return [];
  return plan;
}

// Android may transcribe “back” or a time unit incorrectly. Only accept
// an alternate seek when the first transcript carries the same direction.
export function recognizedPlan(text:string,alternatives:string[]=[]){
  const plan=assistantPlan(text);
  if(plan.length)return plan;
  const q=normalize(text);
  if(/(?:not|never|don't|dont|मत|नहीं|nahi|and|और|aur|then)/.test(q))return [];
  const back=/(?:back|rewind|peeche|piche|पीछे|पिछे|बैक)/.test(q);
  const forward=/(?:forward|ahead|aage|आगे)/.test(q);
  if(back===forward || !/(?:second|sec|सेक|minute|मिनट|\d)/.test(q))return [];
  const matches=alternatives.slice(0,4).map(assistantCommand).filter(a=>a?.type==='seek' && a.seconds!==undefined && !a.absolute && (a.seconds<0)===back);
  const first=matches[0];
  if(first?.type!=='seek' || first.seconds===undefined || Math.abs(first.seconds)>120)return [];
  if(matches.some(a=>a?.type==='seek' && a.seconds!==first.seconds))return [];
  const count=q.match(/\d+/)?.[0];
  if(count && Number(count)*(/minute|मिनट/.test(q)?60:1)!==Math.abs(first.seconds))return [];
  return [first];
}
