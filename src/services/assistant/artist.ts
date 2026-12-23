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
    const matched=credits.some(c=>(id&&c.id&&c.id.replace(/^art_/,'')===id.replace(/^art_/,''))||artistName(c.name)===wanted)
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
  if(!year||!/(?:\b(?:movie|film|soundtrack)\b|मूवी|फिल्म|फ़िल्म)/iu.test(text))return;
  const clean=text.replace(year,' ').replace(/\s+/g,' ').trim()
    .replace(/^(?:(?:please |can you )?play (?:me )?)?(?:(?:any|some|the|a|one|good) )*(?:(?:songs?|music|tracks?|soundtrack) (?:from|of) )?(?:the )?/i,'')
    .replace(/^(?:mujhe |मुझे |(?:mein|me|में) (?:aayi|aai|आई) (?:thi |थी )?|ki |की )+/i,'');
  const [before,after]=clean.split(/(?:\b(?:movie|film|soundtrack)\b|मूवी|फिल्म|फ़िल्म)/iu);
  const name=(before.trim()||after?.trim().replace(/\s+(?:ke|ka|ki|के|का|की|songs?|tracks?|released|jo|जो)\s*.*$/i,'')||'')
    .replace(/\s+(?:ki|की|from|in)$/i,'').trim();
  return {name,year:Number(year)};
}
