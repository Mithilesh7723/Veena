export function assistantCommand(raw: string) {
  const q = raw.toLowerCase().replace(/[!?,।.]/g,' ').trim()
    .replace(/^(?:(?:hey|hello) (?:veena|vina|vena)|(?:हे|हेलो) वीना)\s*/, '')
    .replace(/^(?:please|bhai|भाई)\s+/, '').replace(/\s+/g,' ');
  if (/^(?:pause|stop|pause music|stop music|(?:gaana |gana |music )?(?:rok do|band karo|roko)|(?:गाना |म्यूजिक )?(?:रोक दो|रोको|बंद करो|बन्द करो))$/.test(q)) return {type:'pause'} as const;
  if (/^(?:play|resume|continue|play music|resume music|(?:gaana |gana )?chalao|गाना चलाओ|फिर से चलाओ|चालू करो)$/.test(q)) return {type:'resume'} as const;
  if (/^(?:next|skip|agla|dusra|doosra|अगला|दूसरा)(?: song| track| gaana| gana| गाना)?(?: bajao| chalao| बजाओ| चलाओ)?$/.test(q)) return {type:'next'} as const;
  if (/^(?:previous|go back|pichla|pichhla|पिछला)(?: song| track| gaana| gana| गाना)?(?: bajao| chalao| बजाओ| चलाओ)?$/.test(q)) return {type:'previous'} as const;
  if (/^(?:suggest (?:a |any )?(?:good )?song|surprise me|play something(?: good)?|kuch (?:accha|achha|acha) (?:sunao|bajao)|कुछ अच्छा (?:सुनाओ|बजाओ))$/.test(q)) return {type:'suggest'} as const;
  if (/^(?:play )?(?:my )?on repeat$/.test(q)) return {type:'repeatList'} as const;
  const volume = q.match(/^(?:set )?(?:volume|awaz|awaaz|आवाज|आवाज़|वॉल्यूम)(?: to)? (\d{1,3}|up|down|kam|badha|कम|बढ़ा)(?: percent|%| karo| do| करो| दो)?$/);
  if (volume) return {type:'volume',value:volume[1]} as const;
  const term = q.replace(/^(?:play|listen to|bajao|चलाओ|बजाओ) /,'').replace(/ (?:baja do|chala do|bajao|chalao|sunao|बजा दो|बजाओ|चलाओ|सुनाओ)$/,'').trim();
  return term && term!==q ? {type:'search',term} as const : null;
}
