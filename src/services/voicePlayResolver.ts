import { artistName, artistTracks } from './assistant/artist';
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

export async function resolveVoiceSearchResults(
  request: VoicePlayRequest,
  quality: AudioQuality,signal?:AbortSignal,
): Promise<VoiceSearchResolution | null> {
  const focus = (request.focus || '').toLowerCase();
  const cleaned = cleanVoiceQuery(request.query);
  const title = cleanVoiceQuery(request.title || '');
  const artist = cleanVoiceQuery(request.artist || '');
  const album = cleanVoiceQuery(request.album || '');

  if (focus==='artistmix' && artist) {
    const candidates=await saavnSearchArtists(artist,6,signal).catch(()=>[]);
    const exact=candidates.find(item=>artistName(item.title)===artistName(artist));
    if(signal?.aborted)return null;
    if(exact){
      const details=await loadCatalogArtistDetails(exact,quality).catch(()=>null);
      const results=artistTracks(details?.tracks??[],exact.title,exact.id);
      if(results.length)return {results,resolvedQuery:exact.title};
    }
    const hits=await searchAll(artist,quality,signal).catch(()=>[]);
    const results=artistTracks(hits,artist,exact?.id);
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
