// For speech and assistant captions only. Keep catalogue metadata intact.
export function songName(raw:string, artist='') {
  const key=(s:string)=>s.toLowerCase().replace(/[^\p{L}\p{M}\p{N}]/gu,'');
  const credits=artist.split(/[,;&]| feat\.? /i).map(key).filter(Boolean);
  const text=raw.normalize('NFC').replace(/&amp;/gi,'&').replace(/&quot;/gi,'"')
    .replace(/&#0?39;|&apos;/gi,"'").replace(/\s+/g,' ').trim();
  const parts=text.split(/\s*[|｜•]\s*|\s+[-–—]\s+/u).map(part=>part
    .replace(/\s*[(\[][^)\]]*[)\]]/g,' ')
    .replace(/#(?:video|song|music|shorts|trending|viral|new|bhojpuri|official)\b/gi,' ')
    .replace(/(?:^|\s)(?:official (?:music )?(?:video|audio|lyric video)|full (?:video|audio|song)|lyrical video|video song|feat\.? |ft\.? |4k video|from ["“]).*$/i,'')
    .replace(/^(?:official|lyrics?|lyrical|audio|video|hd|4k|music video|bhojpuri song)$/i,'')
    .replace(/\s+/g,' ').trim()).filter(p=>key(p));
  const title=parts.find(p=>!p.includes('#')&&!credits.includes(key(p)))||parts[0]||text;
  const words=title.replace(/#/g,'').trim().split(' ');
  let short='';
  for(const word of words.slice(0,9)){
    if(short && short.length+word.length>=54) break;
    short=short?short+' '+word:word;
  }
  return Array.from(short).slice(0,54).join('').replace(/[.,!।:;–—-]+$/,'').trim()||'this song';
}
