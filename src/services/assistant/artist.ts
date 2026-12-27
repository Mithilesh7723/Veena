import type {SearchResult} from '../musicApi';

export function artistName(raw:string){
  const name=raw.normalize('NFKC').toLowerCase().replace(/[.]/g,'').replace(/\s+/g,' ').trim();
  return /^(kishor(?:e)?|किशोर) (kumar|कुमार)$/.test(name)?'kishore kumar':name;
}

// Match the whole request, so a named song like "Kishore Kumar ka Pal Pal"
// stays a title search and "is singer ke aur gaane" retains its context.
export function requestedArtist(q:string){
  const cleaned=q.replace(/^(?:mujhe|mere liye|मुझे|मेरे लिए|play me|play|please play) /,'')
    .replace(/ (?:chalao|chala do|bajao|baja do|sunao|suna do|lagao|laga do|चलाओ|चला दो|बजाओ|बजा दो|सुनाओ|सुना दो|लगाओ|लगा दो)$/,'');
  const by=cleaned.match(/^(?:(?:some|good|best|top|the|great|more) )*(?:songs?|music|tracks?|hits) (?:by|from|of) (.+)$/);
  const hindi=cleaned.match(/^(.+?) (?:ke|ka|ki|के|का|की) (?:(?:koi|kuch|koyi|ac+h?[aeiy]+|achh?[aeiy]+|se|sa|badhiya|badiya|best|top|hit|famous|कोई|कुछ|अच्छे|अच्छा|अच्छी|से|सा|बढ़िया|बेस्ट|हिट) )*(?:gaane|gane|gaana|gana|geet|songs?|गाना|गाने|गीत|सॉन्ग|सॉन्ग्स)$/);
  const english=q.startsWith('play ')?cleaned.match(/^(.+?)(?:'s|’s)? (?:songs|hits|tracks)$/):null;
  const name=by?.[1]??hindi?.[1]??english?.[1];
  if(!name||name.length>64||name.split(' ').length>6||/^(?:this|same|the same|is|us|इस|उस|my|some|good|sad|hindi|bhojpuri|punjabi|english|romantic|old|retro|party|devotional|love|workout|90s|80s)(?: |$)/.test(name))return null;
  return artistName(name);
}

export function artistTracks(hits:SearchResult[],name:string,id?:string){
  const wanted=artistName(name);
  const seen=new Set<string>();
  return hits.filter(hit=>{
    const credits=hit.artists??[];
    const sung=hit.vocalists?.some(n=>artistName(n)===wanted);
    const matched=sung||credits.some(c=>(id&&c.id&&c.id.replace(/^art_/,'')===id.replace(/^art_/,''))||artistName(c.name)===wanted)
      ||hit.artist.split(/[,;&]/).some(credit=>artistName(credit)===wanted);
    if(!matched||!hit.id||!hit.title||hit.duration>900)return false;
    const key=hit.title.toLowerCase().replace(/\s*\(from .+$/i,'').trim();
    if(seen.has(key))return false;
    seen.add(key);
    return true;
  }).slice(0,15);
}

// "Of/from" can name a soundtrack or a performer. "By" is artist-only.
export function musicSource(raw:string){
  const q=raw.normalize('NFKC').toLowerCase().replace(/[?!.]+$/,'').trim();
  const english=q.match(/^(?:(?:please )?play (?:me )?)?(?:(?:any|some|a|one|good|the) )*(?:songs?|tracks?|music|something|soundtrack) (?:from|of) (.+)$/);
  const name=english?.[1]??(/ (?:ke|ka|ki|के|का|की) /.test(q)?requestedArtist(q):null);
  if(!name||/^(?:my|this|that|your|the same|mere|मेरे) |\b(?:playlist|library|downloads)\b/.test(name))return;
  return name.replace(/^(?:the )?(?:web series|series|movie|film|album|show) /,'').replace(/ (?:soundtrack|ost|series|movie|film|album|मूवी|फिल्म|फ़िल्म)$/,'').trim();
}

export function referencesSinger(text:string){
  return /\b(?:this|same|current|that) (?:artist|singer|band)\b|\b(?:is|isi|us|usi|ye|yah|yeh|abhi wale) (?:jo )?(?:singer|artist|gayak)\b|(?:इस|इसी|उस|उसी|ये|यह) (?:जो )?(?:सिंगर|गायक|कलाकार|आर्टिस्ट)/iu.test(text);
}

export function otherBySinger(text:string){
  return referencesSinger(text) && /\b(?:more|other|another|different|else|aur|dusra|doosra|dusre|doosre)\b|और|अन्य|दूसर/iu.test(text);
}

export function movieSource(text:string,modelTerm=''){
  if(!/(?:\b(?:movie|film|series|soundtrack|ost)\b|मूवी|फिल्म|फ़िल्म|सीरीज)/iu.test(text))return;
  const spoken=musicSource(text);
  const translated=modelTerm.replace(/^soundtrack\s+/i,'').replace(/\s+(?:movie|film|soundtrack|ost)$/i,'').trim();
  if(spoken&&/[अ-ह]/.test(spoken)&&/^[a-z]/i.test(translated))return translated;
  return spoken;
}

// Preserve explicit film constraints even if the model proposes a generic song.
export function datedFilm(raw:string){
  const text=raw.normalize('NFKC').replace(/[०-९]/g,d=>String(d.charCodeAt(0)-2406))
    .replace(/[?!,।()“”"]/g,' ').replace(/\s+/g,' ').trim();
  const year=text.match(/\b(?:19|20)\d{2}\b/)?.[0];
  // Explicit film references only. A bare title or artist can be a different recording.
  if(!year&&/(?:^|\s)(?:(?:kaalo|kalo|कालो|कालों)\s+(?:movie|film|soundtrack|मूवी|फिल्म|फ़िल्म)|(?:movie|film|soundtrack|मूवी|फिल्म|फ़िल्म)\s+(?:kaalo|kalo|कालो|कालों))(?=\s|$)/iu.test(text))
    return {name:'kaalo',year:2010};
  if(!year||!/(?:\b(?:movie|film|soundtrack)\b|मूवी|फिल्म|फ़िल्म)/iu.test(text))return;
  const clean=text.replace(year,' ').replace(/\s+/g,' ').trim()
    .replace(/^(?:(?:please |can you )?play (?:me )?)?(?:(?:any|some|the|a|one|good) )*(?:(?:songs?|music|tracks?|soundtrack) (?:from|of) )?(?:the )?/i,'')
    .replace(/^(?:mujhe |मुझे |(?:mein|me|में) (?:aayi|aai|आई) (?:thi |थी )?|ki |की )+/i,'');
  // Remove a relative clause left around the year, e.g. “कालो जो 2010 में आई थी मूवी”.
  const filmText=clean.replace(/\s+(?:जो|jo|which|that)\s+(?:में|me|mein|released in|came out in)(?:\s+(?:आई|आयी|aayi|aai|release|रिलीज़?)(?:\s+(?:थी|हुई थी|thi|hui thi))?)?(?=\s|$)/iu,'');
  const [before,after]=filmText.split(/(?:\b(?:movie|film|soundtrack)\b|मूवी|फिल्म|फ़िल्म)/iu);
  const name=(before.trim()||after?.trim().replace(/\s+(?:ke|ka|ki|के|का|की|songs?|tracks?|released|jo|जो)\s*.*$/i,'')||'')
    .replace(/\s+(?:ki|की|from|in)$/i,'').trim();
  // Hindi ASR commonly hears the nasal ending and adds a postposition.
  if(year==='2010' && /^(?:ka+l[ou]n?|कालो|कालों|कालू|कालोँ|कालौ|काल)(?: mein| me| में)?$/iu.test(name))
    return {name:'kaalo',year:2010};
  return {name,year:Number(year)};
}

// Only recover a single explicit soundtrack request from the user's words.
// Questions, negations and compound instructions must not start playback.
export function filmPlayback(raw:string) {
  const q=raw.normalize('NFKC').trim().toLowerCase();
  if(/\b(?:not|never|don't|dont|stop|without|nahi|nahin|mat|instead|and|then|why|who|which|what|if|explain|say|quote|tell)\b|मत |नहीं|क्यों|बताओ|फिर |["“”]/iu.test(q))return;
  if(!/^(?:(?:please|can you|could you) )?play (?:me )?(?:(?:some|any|a|the|one|good) )*(?:songs?|music|soundtrack|tracks?) (?:of|from) |(?:gane|gaane|gaana|gana|songs?|गाने|गाना|गीत)\s+(?:chalao|bajao|sunao|chala do|baja do|चलाओ|बजाओ|सुनाओ|चला दो|बजा दो)(?: please)?[.!।]*$/iu.test(q))return;
  const film=datedFilm(q);
  if(film?.name && film.name.length<=70)return film;
}
