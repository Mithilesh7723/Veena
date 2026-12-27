import {sameRecording} from './recordingIdentity';
import {songName} from './assistant/songName';
import type {Track} from '@/types/music';
import { artistName, artistTracks, musicSource } from './assistant/artist';
import {
  fetchTrendingTracks,
  loadCatalogArtistDetails,
  relevance,
  saavnGetAlbumDetails,
  saavnSearchAlbums,
  saavnSearchArtists,
  searchAll,
  type SearchResult,
} from '@/services/musicApi';
import type { AudioQuality } from '@/types/music';

export interface VoicePlayRequest {
  action: 'playFromSearch' | 'prepareFromSearch' | 'searchOnly';
  query: string;
  focus?: string;
  filmYear?: number;
  albumFirst?: boolean;
  artist?: string;
  album?: string;
  title?: string;
  autoplay: boolean;
  openFullscreen: boolean;
  actionSeq?: number;
}

export interface VoiceSearchResolution {
  results: SearchResult[];
  resolvedQuery: string;
}

export function cleanVoiceQuery(raw: string): string {
  return String(raw || '')
    .trim()
    .replace(/^(?:hey\s+google|ok\s+google|gemini|veena)[,\s]+/i, '')
    .replace(/^(?:please\s+)?(?:play|search\s+for|listen\s+to)\s+/i, '')
    .replace(/\s+(?:on|in|using|via|with)\s+veena(?:\s+music)?$/i, '')
    .replace(/\s+/g, ' ')
    .trim();
}

export function normalizeVoiceSearchPayload(raw: any): VoicePlayRequest | null {
  if (!raw || typeof raw !== 'object') return null;
  const action = raw.action;
  if (action !== 'playFromSearch' && action !== 'prepareFromSearch' && action !== 'searchOnly') {
    return null;
  }
  return {
    action,
    query: typeof raw.query === 'string' ? raw.query.trim() : '',
    focus: typeof raw.focus === 'string' ? raw.focus.trim() : '',
    artist: typeof raw.artist === 'string' ? raw.artist.trim() : '',
    album: typeof raw.album === 'string' ? raw.album.trim() : '',
    title: typeof raw.title === 'string' ? raw.title.trim() : '',
    autoplay: raw.autoplay !== false && action === 'playFromSearch',
    openFullscreen: raw.openFullscreen !== false && action === 'playFromSearch',
    actionSeq: typeof raw.actionSeq === 'number' && Number.isFinite(raw.actionSeq) ? raw.actionSeq : undefined,
  };
}

const pools=new Map<string,{expires:number;hits:SearchResult[]}>();
export async function resolveVoiceSearchResults(
  request: VoicePlayRequest,
  quality: AudioQuality,signal?:AbortSignal,exclude?:Track,accept?:(t:SearchResult)=>boolean,
): Promise<VoiceSearchResolution | null> {
  const focus = (request.focus || '').toLowerCase();
  const cleaned = cleanVoiceQuery(request.query);
  const title = cleanVoiceQuery(request.title || '');
  const artist = cleanVoiceQuery(request.artist || '');
  const album = cleanVoiceQuery(request.album || '');

  const dated=focus==='soundtrack'?cleaned.match(/^(.+?)\s+\(?((?:19|20)\d{2})\)?$/):null;
  const year=request.filmYear || (dated?Number(dated[2]):undefined);
  const source=focus==='source'||focus==='soundtrack'?dated?.[1]||cleaned:!focus?musicSource(cleaned):undefined;
  if(source){
    const key=(v:string)=>v.normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}\p{M}]+/gu,' ').trim();
    const name=key(source);
    if(!name||signal?.aborted)return null;
    // Catalogues often return the right movie with a different vowel spelling.
    // Restrict phonetic comparison to long Latin titles with matching consonants.
    const equivalent=(v:string)=>{
      const k=key(v);
      if(k===name)return true;
      if(!/^[a-z ]{8,}$/.test(name)||!/^[a-z ]{8,}$/.test(k))return false;
      const fold=(x:string)=>x.replace(/aa/g,'a').replace(/oo/g,'u').replace(/ee/g,'i');
      const a=fold(name),b=fold(k);
      return a===b || (a.length===b.length && a[0]===b[0] &&
        [...a].filter((c,i)=>c!==b[i]).length===1 &&
        a.replace(/[aeiou]/g,'')===b.replace(/[aeiou]/g,''));
    };
    const isWork=(v:string)=>equivalent(v.split(/[:：]|\s+[–—-]\s+/)[0]);
    const matches=(v:string)=>isWork(v)||(' '+key(v)+' ').includes(' '+name+' ');
    const musical=(v:string)=>!/\b(?:trailer|teaser|dialogues?|recap|review|interview|reaction|explained|full episode|web series download)\b/i.test(v);
    const lookup=year?source+' '+year:source;
    const albums=(await Promise.all((year?[lookup,source]:[lookup]).map(q=>
      saavnSearchAlbums(q,year?25:10,signal).catch(()=>[])))).flat();
    if(signal?.aborted)return null;
    const candidates=albums.filter(a=>(!year||a.year===year && (isWork(a.title)||/\b(?:soundtrack|film|movie|from|ost)\b/i.test(a.title)))&&matches(a.title)&&musical(a.title)&&
      (isWork(a.title)||/\b(?:soundtrack|series|season|ost|film|score|original)\b/i.test(a.title)));
    const albumMatch=candidates.find(a=>key(a.title)===name && (a.songCount??0)>1) ??
      candidates.find(a=>isWork(a.title)&&(a.songCount??0)>1) ??
      candidates.find(a=>key(a.title)===name) ?? candidates[0];
    const usable=(t:SearchResult)=>t.id&&t.title&&musical(t.title)&&!(t.duration>900);
    if(albumMatch){
      const detail=await saavnGetAlbumDetails(albumMatch.id,quality).catch(()=>null);
      if(signal?.aborted)return null;
      const tracks=detail?.tracks?.filter(t=>usable(t)&&(!year||(!t.year||t.year===year)&&
        (!t.album||key(t.album)===key(albumMatch.title)||isWork(t.album))));
      if(tracks?.length)return {results:tracks,resolvedQuery:albumMatch.title};
    }
    if(request.albumFirst)return null;
    if(year){
      // A matching song title, artist or upload date alone is not a film credit.
      const verified=(t:SearchResult)=>{
        if(!usable(t)||t.year&&t.year!==year)return false;
        if(t.source==='youtube'&&(t.unknownDuration||t.duration<120||t.duration>600||
          /\b(?:full (?:hindi )?(?:film|movie)|scenes?|shorts)\b/i.test(t.title)))return false;
        const info=(t.album||'')+' '+t.title;
        const label=key(info);
        const datedCredit=label.includes(name+' '+year)||label.includes(year+' '+name);
        const credit=isWork(t.album||'')||(' '+label+' ').includes(' from '+name+' ')||
          (datedCredit&&/\b(?:soundtrack|movie|film|ost)\b/i.test(info));
        return credit&&(t.year===year||datedCredit);
      };
      for(const q of [lookup+' movie songs',lookup+' soundtrack']){
        if(signal?.aborted)return null;
        const tracks=(await searchAll(q,quality,signal).catch(()=>[])).filter(verified);
        if(signal?.aborted)return null;
        if(tracks.length)return {results:tracks,resolvedQuery:lookup};
      }
      return null;
    }
    const hits=await searchAll(source,quality,signal).catch(()=>[]);
    if(signal?.aborted)return null;
    const select=(rows:SearchResult[])=>rows.filter(t=>usable(t)&&((matches(t.album||'')&&(isWork(t.album)||/\b(?:from|soundtrack|season|original|movie|series|ost)\b/i.test(t.album)))||
      (matches(t.title)&&/\b(?:song|soundtrack|ost|theme|from|music|audio|lyrics|bgm|score)\b/i.test(t.title))));
    let results=select(hits);
    if(!results.length&&focus!=='soundtrack')results=artistTracks(hits,source);
    if(!results.length)results=select(await searchAll(source+' soundtrack',quality,signal).catch(()=>[]));
    return !signal?.aborted&&results.length?{results,resolvedQuery:source}:null;
  }

  if (focus==='artistmix' && artist) {
    const key=JSON.stringify([quality,artistName(artist)]);
    const different=(t:SearchResult)=>(!accept||accept(t))&&(!exclude||(!sameRecording(exclude,t)&&
      artistName(songName(t.title,t.artist))!==artistName(songName(exclude.title,exclude.artist))));
    const cached=accept&&pools.get(key);
    if(cached&&cached.expires>Date.now()&&!signal?.aborted){
      const results=cached.hits.filter(different);
      if(results.length)return {results,resolvedQuery:artist};
    }
    const selectPool=(hits:SearchResult[])=>{
      if(accept&&hits.length&&!signal?.aborted){
        pools.delete(key);
        if(pools.size>=8)pools.delete(pools.keys().next().value!);
        pools.set(key,{expires:Date.now()+120000,hits});
      }
      return hits.filter(different);
    };
    const candidates=await saavnSearchArtists(artist,6,signal).catch(()=>[]);
    const exact=candidates.find(item=>artistName(item.title)===artistName(artist));
    if(signal?.aborted)return null;
    if(exact){
      const details=await loadCatalogArtistDetails(exact,quality).catch(()=>null);
      const results=selectPool(artistTracks(details?.tracks??[],exact.title,exact.id));
      if(results.length)return {results,resolvedQuery:exact.title};
    }
    const hits=await searchAll(artist,quality,signal).catch(()=>[]);
    const results=selectPool(artistTracks(hits,artist,exact?.id));
    return results.length?{results,resolvedQuery:artist}:null;
  }

  // Explicit artist focus: play top artist track & seed smart radio
  if ((focus.includes('artist') || (artist && !title && !album)) && (artist || cleaned)) {
    const artistQuery = artist || cleaned;
    const matchedArtists = await saavnSearchArtists(artistQuery, 5).catch(() => []);
    const primaryArtist = matchedArtists.find((item) => relevance(artistQuery, item.title, item.subtitle || '') >= 0.45);
    if (primaryArtist) {
      const details = await loadCatalogArtistDetails(primaryArtist, quality).catch(() => null);
      if (details?.tracks?.length) {
        return {
          results: details.tracks,
          resolvedQuery: primaryArtist.title || artistQuery,
        };
      }
    }
  }

  // Explicit album focus: play album lead track & seed queue
  if ((focus.includes('album') || (album && !title)) && (album || cleaned)) {
    const albumQuery = album || cleaned;
    const matchedAlbums = await saavnSearchAlbums(albumQuery, 5).catch(() => []);
    const primaryAlbum = matchedAlbums.find((item) => relevance(albumQuery, item.title, item.subtitle || '') >= 0.45);
    if (primaryAlbum) {
      const details = await saavnGetAlbumDetails(primaryAlbum.id, quality).catch(() => null);
      if (details?.tracks?.length) {
        return {
          results: details.tracks,
          resolvedQuery: primaryAlbum.title || albumQuery,
        };
      }
    }
  }

  const term = title && artist
    ? `${title} ${artist}`.trim()
    : cleaned || [title, artist, album].filter(Boolean).join(' ').trim();

  if (!term) {
    const trending = await fetchTrendingTracks(quality).catch(() => []);
    return trending.length ? { results: trending, resolvedQuery: '' } : null;
  }

  const hits = await searchAll(term, quality,signal).catch(() => []);
  const relevantHits = hits.filter((hit) => relevance(term, hit.title, `${hit.artist} ${hit.album || ''}`) >= 0.45);
  if (!relevantHits.length) return null;
  return {
    results: relevantHits,
    resolvedQuery: term,
  };
}
