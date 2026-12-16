// =========================================================
// VEENA Catalog & Multi-Source Search Engine
// Direct JioSaavn v4 + InnerTube Music + Google Suggestions
// =========================================================

import { musicStyles, radioCompatibility } from '@/services/musicRelevance';
import { Capacitor } from '@capacitor/core';
import type { ArtistRef, Track, AudioQuality, LyricLine } from '@/types/music';
import { mediaNotificationService } from '@/services/mediaNotification';
import {
  getAllOfflineTracks,
  getOfflineAudioUrl,
  hasAnyOfflineTrackFast,
  hasOfflineTrackByIdFast,
} from '@/services/offlineStorage';
import {
  saavnSearchSongs,
  saavnSearchAlbums,
  saavnSearchPlaylists,
  saavnSearchArtists,
  saavnAutocomplete,
  saavnTopSearches,
  saavnGetAlbumDetails,
  saavnGetPlaylistDetails,
  saavnGetArtistDetails,
  saavnGetSongDetails,
  saavnGetRecommendations,
  saavnGetLaunchData,
  saavnRichAutocomplete,
  rerankSongsStudioFirst,
  type RichSuggestion,
  type SaavnCollectionItem,
  type SaavnCollectionDetails,
  type SaavnLaunchData,
} from '@/services/saavnApi';

export type { RichSuggestion, SaavnCollectionItem, SaavnCollectionDetails, SaavnLaunchData };

/**
 * When a Heavy Rotation / Personalized album resolves to a single or <4 tracks,
 * auto-expand with top tracks and recommendations by the same artist so the collection feels complete.
 */
export async function expandSparseCollectionDetails(
  details: SaavnCollectionDetails | null,
  col: { title?: string; subtitle?: string },
  quality: AudioQuality = 'high'
): Promise<SaavnCollectionDetails | null> {
  if (!details || details.tracks.length >= 4 || details.tracks.length === 0) {
    return details;
  }
  try {
    const seed = details.tracks[0];
    const primaryArtist = (seed.artist || col.subtitle || '')
      .split(',')[0]
      .replace(/feat\..*/i, '')
      .replace(/·.*/, '')
      .trim();
    const [reco, artistHits] = await Promise.all([
      seed.id ? saavnGetRecommendations(seed.id, quality).catch(() => []) : Promise.resolve([]),
      primaryArtist && !/veena editorial|album|various/i.test(primaryArtist)
        ? saavnSearchSongs(primaryArtist, quality, 12).catch(() => [])
        : Promise.resolve([]),
    ]);
    const seen = new Set(details.tracks.map((t) => t.id));
    const extras: SearchResult[] = [];
    const pool = [...artistHits, ...reco];
    for (const r of pool) {
      if (!r?.id || seen.has(r.id)) continue;
      if (r.duration && r.duration <= 45) continue;
      seen.add(r.id);
      extras.push(r);
      if (details.tracks.length + extras.length >= 15) break;
    }
    if (extras.length === 0) return details;
    return {
      ...details,
      subtitle: details.subtitle
        ? `${details.subtitle} · +${extras.length} Artist Picks`
        : `${details.tracks.length + extras.length} Songs · Artist Mix`,
      tracks: [...details.tracks, ...extras],
    };
  } catch {
    return details;
  }
}

/** Upgrade thumbnail & cover artwork URLs to crisp high-resolution variants across sources. */
export function upgradeArtworkUrl(url?: string): string {
  if (!url) return '';
  let out = url.trim().replace(/^http:\/\//i, 'https://');
  if (!out) return '';
  if (out.includes('saavncdn.com')) {
    out = out.replace(/([_-])?(50x50|100x100|150x150|200x200|250x250)\b/gi, '$1500x500');
  } else if (out.includes('googleusercontent.com') || out.includes('ggpht.com')) {
    out = out.replace(/=[ws]\d+(-h\d+)?([^/?#]*)$/i, '=w1000-h1000-l90-rj');
  } else if (out.includes('mzstatic.com')) {
    out = out.replace(/\/\d+x\d+bb\./i, '/1000x1000bb.');
  } else if (out.includes('i.ytimg.com') && out.includes('/hqdefault.jpg')) {
    out = out.replace('/hqdefault.jpg', '/sddefault.jpg');
  } else if (out.includes('images.unsplash.com')) {
    out = out.replace(/([?&])q=\d+/i, '$1q=84');
  }
  return out;
}

export interface SearchResult {
  id: string;
  saavnId?: string;
  title: string;
  artist: string;
  album: string;
  artworkUrl: string;
  duration: number;
  source: 'apple' | 'lossless' | 'youtube' | 'local';
  isLossless?: boolean;
  streamUrl?: string;
  encryptedMediaUrl?: string;
  has320kbps?: boolean;
  ytVideoId?: string;
  isExplicit?: boolean;
  genre?: string;
  year?: number;
  albumId?: string;
  artistId?: string;
  artists?: ArtistRef[];
}

// ---- Fallback Catalog Seeds (Metadata Only — Full Streams Resolved Live On Demand) ----
export const CURATED_TRACKS: SearchResult[] = [
  {
    id: 'am_1',
    title: 'Blinding Lights',
    artist: 'The Weeknd',
    album: 'After Hours',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/6f/bc/e6/6fbce6c4-c38c-72d8-4fd0-66cfff32f679/20UMGIM12176.rgb.jpg/1000x1000bb.jpg',
    duration: 200,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'R&B / Soul',
    year: 2020,
  },
  {
    id: 'am_2',
    title: 'Cruel Summer',
    artist: 'Taylor Swift',
    album: 'Lover',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music125/v4/49/3d/ab/493dab54-f920-9043-6181-80993b8116c9/19UMGIM53909.rgb.jpg/1000x1000bb.jpg',
    duration: 178,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Pop',
    year: 2019,
  },
  {
    id: 'am_3',
    title: 'Not Like Us',
    artist: 'Kendrick Lamar',
    album: 'Not Like Us - Single',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/31/3a/3f/313a3fbc-bb8f-80c7-b5a2-e226869a38cd/24UMGIM51924.rgb.jpg/1000x1000bb.jpg',
    duration: 274,
    source: 'lossless',
    isLossless: true,
    isExplicit: true,
    genre: 'Hip-Hop / Rap',
    year: 2024,
  },
  {
    id: 'am_4',
    title: 'BIRDS OF A FEATHER',
    artist: 'Billie Eilish',
    album: 'HIT ME HARD AND SOFT',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/92/9f/69/929f69f1-9977-3a44-d674-11f70c852d1b/24UMGIM36186.rgb.jpg/1000x1000bb.jpg',
    duration: 210,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Alternative Pop',
    year: 2024,
  },
  {
    id: 'am_5',
    title: 'Starboy (feat. Daft Punk)',
    artist: 'The Weeknd',
    album: 'Starboy',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/b5/92/bb/b592bb72-52e3-e756-9b26-9f56d08f47ab/16UMGIM67864.rgb.jpg/1000x1000bb.jpg',
    duration: 230,
    source: 'lossless',
    isLossless: true,
    isExplicit: true,
    genre: 'R&B / Electronic',
    year: 2016,
  },
  {
    id: 'am_6',
    title: 'Levitating',
    artist: 'Dua Lipa',
    album: 'Future Nostalgia',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music116/v4/6c/11/d6/6c11d681-aa3a-d59e-4c2e-f77e181026ab/190295092665.jpg/1000x1000bb.jpg',
    duration: 204,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Dance / Pop',
    year: 2020,
  },
  {
    id: 'am_7',
    title: 'Get Lucky (feat. Pharrell Williams)',
    artist: 'Daft Punk',
    album: 'Random Access Memories',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music115/v4/e8/43/5f/e8435ffa-b6b9-b171-40ab-4ff3959ab661/886443919266.jpg/1000x1000bb.jpg',
    duration: 370,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Electronic / Funk',
    year: 2013,
  },
  {
    id: 'am_8',
    title: 'Kill Bill',
    artist: 'SZA',
    album: 'SOS',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music122/v4/bd/3b/a9/bd3ba9fb-9609-144f-bcfe-ead67b5f6ab3/196589564931.jpg/1000x1000bb.jpg',
    duration: 154,
    source: 'lossless',
    isLossless: true,
    isExplicit: true,
    genre: 'R&B',
    year: 2022,
  },
  {
    id: 'am_9',
    title: 'Fortnight (feat. Post Malone)',
    artist: 'Taylor Swift',
    album: 'The Tortured Poets Department',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music221/v4/6b/7d/61/6b7d61e4-e6f1-83bc-d645-463aa06b33c4/24UMGIM29563.rgb.jpg/1000x1000bb.jpg',
    duration: 228,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Pop / Synth-Pop',
    year: 2024,
  },
  {
    id: 'am_10',
    title: 'Espresso',
    artist: 'Sabrina Carpenter',
    album: 'Short n\' Sweet',
    artworkUrl: 'https://is1-ssl.mzstatic.com/image/thumb/Music211/v4/57/e8/7b/57e87ba0-5057-9bb9-c247-ce7dbe426e89/24UMGIM55213.rgb.jpg/1000x1000bb.jpg',
    duration: 175,
    source: 'lossless',
    isLossless: true,
    isExplicit: false,
    genre: 'Pop',
    year: 2024,
  },
];

// ---- Apple Music Curated Albums ------------------------------------------
export interface CuratedAlbum {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  year: number;
  tracksCount: number;
  quality: string;
  badge: 'APPLE DIGITAL MASTER' | 'HI-RES LOSSLESS' | 'DOLBY ATMOS';
  genre: string;
}

export const CURATED_ALBUMS: CuratedAlbum[] = [
  {
    id: 'alb_after_hours',
    title: 'After Hours',
    artist: 'The Weeknd',
    artworkUrl: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1200&h=1200&fit=crop&q=92',
    year: 2020,
    tracksCount: 14,
    quality: '24-bit · 192 kHz ALAC',
    badge: 'HI-RES LOSSLESS',
    genre: 'R&B / Soul',
  },
  {
    id: 'alb_tortured_poets',
    title: 'The Tortured Poets Department',
    artist: 'Taylor Swift',
    artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&h=1200&fit=crop&q=92',
    year: 2024,
    tracksCount: 16,
    quality: 'Spatial Audio · Dolby Atmos',
    badge: 'DOLBY ATMOS',
    genre: 'Pop',
  },
  {
    id: 'alb_gnx',
    title: 'GNX',
    artist: 'Kendrick Lamar',
    artworkUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=1200&h=1200&fit=crop&q=92',
    year: 2024,
    tracksCount: 12,
    quality: '24-bit · 96 kHz ALAC',
    badge: 'APPLE DIGITAL MASTER',
    genre: 'Hip-Hop / Rap',
  },
  {
    id: 'alb_hit_me_hard',
    title: 'HIT ME HARD AND SOFT',
    artist: 'Billie Eilish',
    artworkUrl: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=1200&h=1200&fit=crop&q=92',
    year: 2024,
    tracksCount: 10,
    quality: '24-bit · 192 kHz ALAC',
    badge: 'HI-RES LOSSLESS',
    genre: 'Alternative Pop',
  },
  {
    id: 'alb_ram',
    title: 'Random Access Memories (10th Anniv.)',
    artist: 'Daft Punk',
    artworkUrl: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=1200&h=1200&fit=crop&q=92',
    year: 2023,
    tracksCount: 13,
    quality: '24-bit · 192 kHz ALAC',
    badge: 'HI-RES LOSSLESS',
    genre: 'Electronic',
  },
  {
    id: 'alb_future_nostalgia',
    title: 'Future Nostalgia',
    artist: 'Dua Lipa',
    artworkUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=1200&h=1200&fit=crop&q=92',
    year: 2020,
    tracksCount: 11,
    quality: 'Spatial Audio · Dolby Atmos',
    badge: 'DOLBY ATMOS',
    genre: 'Dance / Pop',
  },
  {
    id: 'alb_sos',
    title: 'SOS',
    artist: 'SZA',
    artworkUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=1200&h=1200&fit=crop&q=92',
    year: 2022,
    tracksCount: 23,
    quality: '24-bit · 96 kHz ALAC',
    badge: 'APPLE DIGITAL MASTER',
    genre: 'R&B',
  },
];

// ---- Apple Music Categories / Moods ---------------------------------------
export interface AppleCategory {
  id: string;
  title: string;
  gradient: string;
  iconName: string;
  imageUrl: string;
}

export const APPLE_CATEGORIES: AppleCategory[] = [
  {
    id: 'cat_pop',
    title: 'Pop',
    gradient: 'from-[#FF2D55]/80 to-[#1C1C1E]',
    iconName: 'Music',
    imageUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_hiphop',
    title: 'Hip-Hop / Rap',
    gradient: 'from-[#FF9500]/80 to-[#1C1C1E]',
    iconName: 'Mic',
    imageUrl: 'https://images.unsplash.com/photo-1508700115892-45ecd05ae2ad?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_electronic',
    title: 'Dance / Electronic',
    gradient: 'from-[#00F0FF]/80 to-[#1C1C1E]',
    iconName: 'Zap',
    imageUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_rb',
    title: 'R&B / Soul',
    gradient: 'from-[#AF52DE]/80 to-[#1C1C1E]',
    iconName: 'Heart',
    imageUrl: 'https://images.unsplash.com/photo-1511671782779-c97d3d27a1d4?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_rock',
    title: 'Rock & Alt',
    gradient: 'from-[#FF3B30]/80 to-[#1C1C1E]',
    iconName: 'Flame',
    imageUrl: 'https://images.unsplash.com/photo-1498038432885-c6f3f1b912ee?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_chill',
    title: 'Chill & Ambient',
    gradient: 'from-[#34C759]/80 to-[#1C1C1E]',
    iconName: 'Coffee',
    imageUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_classical',
    title: 'Classical & Acoustic',
    gradient: 'from-[#A1824A]/80 to-[#1C1C1E]',
    iconName: 'Music',
    imageUrl: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=480&h=320&fit=crop&q=82',
  },
  {
    id: 'cat_workout',
    title: 'Fitness & Energy',
    gradient: 'from-[#FF5E3A]/80 to-[#1C1C1E]',
    iconName: 'Activity',
    imageUrl: 'https://images.unsplash.com/photo-1517838277536-f5f99be501cd?w=480&h=320&fit=crop&q=82',
  },
];

function getTimeoutSignal(ms: number, externalSignal?: AbortSignal): AbortSignal {
  const controller = new AbortController();
  const onExternal = () => {
    try { controller.abort(); } catch (_) {}
  };
  if (externalSignal) {
    if (externalSignal.aborted) {
      try { controller.abort(); } catch (_) {}
      return controller.signal;
    }
    externalSignal.addEventListener('abort', onExternal, { once: true });
  }
  const timer = setTimeout(() => {
    try { controller.abort(); } catch (_) {}
  }, ms);
  controller.signal.addEventListener(
    'abort',
    () => {
      clearTimeout(timer);
      if (externalSignal) externalSignal.removeEventListener('abort', onExternal);
    },
    { once: true }
  );
  return controller.signal;
}

const VARIANT_TAG_RE = /\b(live|remix|reverb|slowed|sped|lofi|lo-fi|acoustic|unplugged|cover|instrumental|karaoke|mashup|boiler\s*room|tiny\s*desk|session|extended|edit|bootleg|flip)\b/gi;

function extractVariantTags(s: string): string {
  const m = (s || '').toLowerCase().match(VARIANT_TAG_RE);
  return m ? Array.from(new Set(m.map((x) => x.replace(/\s+/g, ' ').trim()))).sort().join('|') : '';
}

export function buildSearchDedupKey(item: { title: string; artist: string }): string {
  const coreTitle = (item.title || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\b(feat\.?|ft\.?|official\s*(video|audio|music\s*video|lyric\s*video)|lyrics?|hd|4k)\b/gi, ' ')
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  const primaryArtist = (item.artist || '')
    .split(/,|&|\bfeat\.?\b|\bft\.?\b/i)[0]
    .toLowerCase()
    .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
    .trim();
  const variant = extractVariantTags(item.title);
  return `${coreTitle}::${primaryArtist}::${variant}`;
}

function words(value: string): string[] {
  return value.normalize('NFKC').toLowerCase().match(/[\p{L}\p{M}\p{N}]+/gu) || [];
}

function nearWord(a: string, b: string) {
  if (Math.min(a.length, b.length) < 3 || Math.abs(a.length - b.length) > 1) return false;
  let i = 0;
  while (i < a.length && a[i] === b[i]) i++;
  if (a.length === b.length) {
    return a.slice(i + 1) === b.slice(i + 1) ||
      (a[i] === b[i + 1] && a[i + 1] === b[i] && a.slice(i + 2) === b.slice(i + 2));
  }
  return a.length > b.length ? a.slice(i + 1) === b.slice(i) : a.slice(i) === b.slice(i + 1);
}

function relevance(query: string, title: string, artist: string) {
  const terms = words(query);
  const names = words(title);
  const tokens = [...names, ...words(artist)];
  const match = terms.reduce((total, term) => total + (tokens.includes(term) ? 1 :
    tokens.some(token => term.length >= 3 && token.startsWith(term)) ? 0.7 :
    tokens.some(token => nearWord(term, token)) ? 0.6 : 0), 0);
  return match / Math.max(terms.length, 1) + (names.join(' ') === terms.join(' ') ? 0.5 : 0);
}

async function youtubeRadio(videoId: string): Promise<SearchResult[]> {
  try {
    const signal = getTimeoutSignal(6000);
    if (!Capacitor.isNativePlatform()) {
      const res = await fetch('/api/innertube/radio?id=' + encodeURIComponent(videoId), { signal });
      return res.ok ? (await res.json()).results : [];
    }
    const res = await fetch('https://music.youtube.com/youtubei/v1/next?prettyPrint=false', {
      method: 'POST', signal, headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ videoId, playlistId: 'RDAMVM' + videoId,
        context: { client: { clientName: 'WEB_REMIX', clientVersion: '1.20251201.01.00', hl: 'en' } } }),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const tabs = data.contents?.singleColumnMusicWatchNextResultsRenderer?.tabbedRenderer?.watchNextTabbedResultsRenderer?.tabs;
    const rows = tabs?.[0]?.tabRenderer?.content?.musicQueueRenderer?.content?.playlistPanelRenderer?.contents || [];
    return rows.flatMap((row: any) => {
      const v = row.playlistPanelVideoRenderer;
      if (!v?.videoId || v.videoId === videoId || !v.title?.runs?.length) return [];
      return [{ id: 'yt_' + v.videoId, ytVideoId: v.videoId, source: 'youtube',
        title: v.title.runs[0].text, artist: v.shortBylineText?.runs?.[0]?.text || 'YouTube Music',
        album: 'YouTube Music', duration: parseInnerTubeDuration(v.lengthText?.runs?.[0]?.text || ''),
        artworkUrl: v.thumbnail?.thumbnails?.[0]?.url || '' }];
    });
  } catch {
    return [];
  }
}

export async function sessionRadio(seed: Track, current: Track, queue: Track[], quality: AudioQuality, query: string) {
  async function related(track: Track) {
    let id = track.id;
    if (track.source === 'youtube') {
      const radio = await youtubeRadio(track.ytVideoId || id.replace(/^yt_/, ''));
      if (radio.length) return radio;
    }
    if (!id.startsWith('js_')) {
      const hits = await saavnSearchSongs(track.title + ' ' + track.artist.split(',')[0], quality, 6);
      const match = hits.find(hit => relevance(track.title, hit.title, '') >= 1 &&
        relevance(track.artist.split(',')[0], '', hit.artist) >= 1 &&
        extractVariantTags(hit.title) === extractVariantTags(track.title));
      if (!match) return [];
      id = match.id;
    }
    const recommendations = await saavnGetRecommendations(id, quality);
    if (recommendations.length || track.source === 'youtube') return recommendations;
    const title = track.title.replace(/\s*\(From ["“].*?["”]\)/gi, '').trim();
    const artist = track.artist.split(',')[0];
    const videos = await searchInnerTube(title + ' ' + artist);
    const match = videos.find(hit => hit.ytVideoId && relevance(title, hit.title, '') >= 1 &&
      extractVariantTags(hit.title) === extractVariantTags(title) &&
      (relevance(artist, hit.title, hit.artist) >= 1 ||
        (track.duration > 0 && Math.abs(track.duration - hit.duration) <= 6)));
    return match?.ytVideoId ? youtubeRadio(match.ytVideoId) : [];
  }
  const contextStyles = musicStyles({ title: query });
  const [anchor, recent, contextual] = await Promise.all([
    related(seed), seed.id === current.id ? [] : related(current),
    contextStyles.length ? saavnSearchSongs(query, quality, 20).catch(() => []) : [],
  ]);
  const scores = new Map<string, { hit: SearchResult; score: number }>();
  [anchor, recent, contextual].forEach((pool, index) => {
    const weight = [1, 0.55, 0.7][index];
    pool.forEach((hit, rank) => {
      if (hit.duration > 0 && hit.duration < 45) return;
      const compatibility = radioCompatibility(seed, {
        ...hit, language: hit.saavnId ? hit.genre : undefined,
      }, query);
      if (!compatibility) return;
      const key = buildSearchDedupKey(hit);
      const score = compatibility * weight / (1 + rank / 12);
      const existing = scores.get(key);
      if (existing) existing.score += score;
      else scores.set(key, { hit, score });
    });
  });
  const seen = new Set(queue.map(buildSearchDedupKey));
  const ids = new Set(queue.map(track => track.id));
  return [...scores.values()].sort((a, b) => b.score - a.score)
    .map(item => item.hit).filter(hit => !ids.has(hit.id) && !seen.has(buildSearchDedupKey(hit)));
}

export async function searchAll(query: string, quality: AudioQuality, signal?: AbortSignal, onPartial?: (hits: SearchResult[]) => void): Promise<SearchResult[]> {
  const q = query.toLowerCase().trim();
  if (!q) {
    return fetchTrendingTracks(quality);
  }

  // Parallel Dual-API Search: JioSaavn 320k studio masters + YouTube InnerTube (live sets, remixes, deep cuts)
  const batches: SearchResult[][] = [[], []];
  function merged() {
    const seen = new Set<string>();
    return batches.flatMap(batch => batch.map((hit, index) => ({
      hit, score: relevance(query, hit.title, hit.artist) + 0.35 / (1 + index),
    }))).sort((a, b) => b.score - a.score).filter(({ hit }) => {
      const key = buildSearchDedupKey(hit);
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    }).map(({ hit }) => hit);
  }
  const providers = [
    saavnSearchSongs(query, quality, 25, signal).then(items => rerankSongsStudioFirst(items, query)),
    searchInnerTube(query, getTimeoutSignal(6500, signal)),
  ];
  await Promise.allSettled(providers.map(async (provider, index) => {
    batches[index] = await provider;
    if (!signal?.aborted && batches[index].length) onPartial?.(merged());
  }));
  if (signal?.aborted) return [];
  let hits = merged();
  if (!hits.some(hit => relevance(query, hit.title, hit.artist) >= 0.65)) {
    const alternatives = await fetchSearchSuggestions(query, signal);
    const suggestion = alternatives.find(value => value.toLowerCase() !== q &&
      words(value).some(word => words(q).includes(word)));
    if (suggestion && !signal?.aborted) {
      const extra = await saavnSearchSongs(suggestion, quality, 8, signal).catch(() => []);
      batches[0].push(...extra);
      hits = merged();
    }
  }
  if (signal?.aborted) return [];
  if (hits.length) {
    warmInnerTubeSearchResults(batches[1].slice(0, 8), quality);
    return hits;
  }
  // Offline / Last-resort local catalog match
  const localMatches = CURATED_TRACKS.filter((t) =>
    t.title.toLowerCase().includes(q) ||
    t.artist.toLowerCase().includes(q) ||
    t.album.toLowerCase().includes(q)
  );
  return localMatches;
}

export async function fetchTrendingTracks(quality: AudioQuality = 'high'): Promise<SearchResult[]> {
  try {
    const launch = await saavnGetLaunchData(quality);
    if (launch) {
      if (launch.trendingSongs.length >= 6) return launch.trendingSongs;
      const firstPlaylist = launch.charts[0] || launch.playlists[0] || launch.trending[0];
      if (firstPlaylist) {
        const details = firstPlaylist.type === 'album'
          ? await saavnGetAlbumDetails(firstPlaylist.id, quality)
          : await saavnGetPlaylistDetails(firstPlaylist.id, quality);
        if (details && details.tracks.length > 0) {
          return details.tracks;
        }
      }
    }
  } catch (err) {
    console.warn('[VEENA] Live trending fetch failed, falling back to curated:', err);
  }
  return CURATED_TRACKS;
}

export async function buildTrack(
  result: SearchResult,
  quality: AudioQuality
): Promise<Track> {
  // Fast non-blocking track construction; missing or YouTube streams resolve lazily when played (never 30s previews)
  const rawStream = result.streamUrl || '';
  const cleanStream = rawStream.includes('audio-ssl.itunes.apple.com') ? '' : rawStream;

  return {
    id: result.id,
    language: result.saavnId ? result.genre : undefined,
    title: result.title,
    artist: result.artist,
    artistId: result.artistId,
    artists: result.artists,
    album: result.album,
    duration: result.duration,
    artworkUrl: upgradeArtworkUrl(result.artworkUrl),
    streamUrl: cleanStream || undefined,
    has320kbps: result.has320kbps,
    ytVideoId: result.ytVideoId,
    source: result.source === 'apple' ? 'lossless' : result.source,
    quality,
    isLossless: quality === 'lossless',
  };
}

export interface ResolvedStreamVariant {
  streamUrl: string;
  offlineBlob?: string;
  source?: Track['source'];
  isTrueLossless: boolean;
  formatBadge: string;
}

/**
 * Resolve exact bitrate/format variant for a track and quality tier.
 * When quality === 'lossless', checks local/offline lossless (FLAC/WAV/ALAC) files first,
 * otherwise fetches max-bitrate 320k studio master stream.
 */
export async function resolveTrackQualityVariant(
  track: { id: string; title: string; artist: string; ytVideoId?: string; streamUrl?: string; source?: Track['source']; formatBadge?: string },
  quality: AudioQuality = 'lossless'
): Promise<ResolvedStreamVariant> {
  const badgeForQuality = (q: AudioQuality, isLosslessFile = false, badgeHint?: string): string => {
    if (isLosslessFile) return badgeHint || 'LOSSLESS';
    if (q === 'low') return '96k AAC';
    if (q === 'medium') return '160k AAC';
    if (q === 'high') return '320k AAC';
    return '320k MASTER';
  };

  // 1. If user already is playing a local lossless file, preserve it directly
  if (track.source === 'local' && track.streamUrl) {
    const isLosslessLocal = /flac|wav|alac|aiff/i.test(track.formatBadge || track.streamUrl);
    return {
      streamUrl: track.streamUrl,
      source: 'local',
      isTrueLossless: isLosslessLocal,
      formatBadge: track.formatBadge || (isLosslessLocal ? 'LOSSLESS' : 'LOCAL'),
    };
  }

  const normalizeCoreTitle = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();

  const isCloseTitleMatch = (reqTitle: string, candTitle: string) => {
    const a = normalizeCoreTitle(reqTitle);
    const b = normalizeCoreTitle(candTitle);
    if (!a || !b) return false;
    if (a === b || b.includes(a) || a.includes(b)) return true;
    const wordsA = a.split(' ').filter((w) => w.length > 2);
    const wordsB = new Set(b.split(' ').filter((w) => w.length > 2));
    if (wordsA.length === 0) return false;
    const overlap = wordsA.filter((w) => wordsB.has(w)).length;
    return overlap / wordsA.length >= 0.6;
  };

  // 1b. Direct offline IndexedDB Blob hydration by exact track ID (0ms skip when not cached offline)
  if (!track.id.startsWith('local_') && (await hasOfflineTrackByIdFast(track.id))) {
    const liveBlobUrl = await getOfflineAudioUrl(track.id);
    if (liveBlobUrl) {
      const offlineMeta = await getAllOfflineTracks().catch(() => []);
      const meta = offlineMeta.find((o) => o.id === track.id);
      const isLosslessMeta = !!(meta?.isLossless || /flac|wav|alac|aiff/i.test(meta?.formatBadge || ''));
      return {
        streamUrl: liveBlobUrl,
        offlineBlob: liveBlobUrl,
        source: meta?.source || track.source,
        isTrueLossless: isLosslessMeta,
        formatBadge: meta?.formatBadge || (isLosslessMeta ? 'LOSSLESS' : badgeForQuality(quality)),
      };
    }
  }

  // 2. When Lossless is selected, try to locate a matching downloaded/offline lossless file first (0ms skip when empty)
  if (quality === 'lossless' && (await hasAnyOfflineTrackFast())) {
    try {
      const offlineTracks = await getAllOfflineTracks();
      const normTitle = track.title.toLowerCase().trim();
      const normArtist = track.artist.split(',')[0].toLowerCase().trim();
      const match = offlineTracks.find((ot) => {
        const sameId = ot.id === track.id;
        const sameMeta =
          ot.title.toLowerCase().trim() === normTitle &&
          (!normArtist || ot.artist.toLowerCase().includes(normArtist));
        const hasBlob = !!(ot.offlineBlob || ot.streamUrl);
        return (sameId || sameMeta) && hasBlob && (ot.isLossless || /flac|wav|alac|aiff/i.test(ot.formatBadge || ''));
      });
      if (match) {
        const rehydrated = await getOfflineAudioUrl(match.id);
        const finalOfflineUrl = rehydrated || match.streamUrl || '';
        if (finalOfflineUrl) {
          return {
            streamUrl: finalOfflineUrl,
            offlineBlob: rehydrated || undefined,
            source: match.source,
            isTrueLossless: true,
            formatBadge: match.formatBadge || 'LOSSLESS',
          };
        }
      }
    } catch {}
  }

  // 3. Fast path for existing JioSaavn CDN signed URLs when switching bitrate (96 / 160 / 320 kbps)
  if (track.streamUrl && track.streamUrl.includes('saavncdn.com') && /_(96|160|320)\.mp4/.test(track.streamUrl)) {
    const has320 = (track as { has320kbps?: boolean }).has320kbps;
    const effectiveQuality = (quality === 'high' || quality === 'lossless') && has320 === false ? 'medium' : quality;
    const suffix = effectiveQuality === 'low' ? '_96.mp4' : effectiveQuality === 'medium' ? '_160.mp4' : '_320.mp4';
    const nextUrl = track.streamUrl.replace(/_(96|160|320)\.mp4/, suffix);
    return {
      streamUrl: nextUrl,
      isTrueLossless: false,
      formatBadge: badgeForQuality(effectiveQuality),
    };
  }

  // 4. YouTube / InnerTube exact quality tier selection
  if (track.ytVideoId) {
    const ytVar = await resolveBestInnerTubeStream(track.ytVideoId, quality);
    if (ytVar) {
      return ytVar;
    }
    const ytFallback = await resolveFallbackStreamForTrack(track, quality);
    if (ytFallback?.streamUrl) {
      return ytFallback;
    }
  }

  // 5. Direct JioSaavn song details decryption at exact quality tier
  if (track.id.startsWith('js_') || (!track.id.startsWith('yt_') && !track.id.startsWith('am_') && !track.id.startsWith('local_'))) {
    const details = await saavnGetSongDetails(track.id, quality);
    if (details?.streamUrl && !details.streamUrl.includes('itunes.apple.com')) {
      const actual320 = details.streamUrl.includes('_320.mp4');
      const actual160 = details.streamUrl.includes('_160.mp4');
      const resolvedBadge = actual320
        ? badgeForQuality(quality)
        : actual160
          ? '160k AAC'
          : '96k AAC';
      return {
        streamUrl: details.streamUrl,
        isTrueLossless: false,
        formatBadge: resolvedBadge,
      };
    }
  }

  // 6. Search full-length match by title + artist (strict title verification so we never play a different track)
  const q = `${track.title} ${track.artist.split(',')[0]}`.trim();
  const jsMatches = await saavnSearchSongs(q, quality, 5);
  const bestJs = jsMatches.find(
    (m) => m.streamUrl && !m.streamUrl.includes('itunes.apple.com') && isCloseTitleMatch(track.title, m.title)
  );
  if (bestJs?.streamUrl) {
    return {
      streamUrl: bestJs.streamUrl,
      isTrueLossless: false,
      formatBadge: badgeForQuality(quality),
    };
  }

  const ytMatches = await searchInnerTube(q);
  for (const yt of ytMatches.slice(0, 3)) {
    if (yt.ytVideoId && isCloseTitleMatch(track.title, yt.title)) {
      const ytVar = await resolveBestInnerTubeStream(yt.ytVideoId, quality);
      if (ytVar) return ytVar;
    }
  }

  return {
    streamUrl: '',
    isTrueLossless: false,
    formatBadge: badgeForQuality(quality),
  };
}

/**
 * Resolve a full-length audio stream URL lazily for any track (JioSaavn -> YouTube InnerTube).
 * Never returns 30-second iTunes preview clips.
 */
export async function resolveFullTrackStream(
  track: { id: string; title: string; artist: string; ytVideoId?: string; streamUrl?: string; source?: Track['source']; formatBadge?: string },
  quality: AudioQuality = 'lossless'
): Promise<string> {
  const variant = await resolveTrackQualityVariant(track, quality);
  return variant.streamUrl;
}

/**
 * Multi-tier automatic stream recovery when the primary CDN URL 403s, 404s, or stalls:
 *   1. Downgrade JioSaavn CDN bitrate tier (_320 -> _160 -> _96) skipping failed URLs
 *   2. Freshly re-decrypt JioSaavn song.getDetails (bypassing stale URL cache)
 *   3. Search alternate JioSaavn upload matching title + artist
 *   4. Cross-provider fallback to YouTube Audio (IOS InnerTube on Android / proxy on Web)
 */
export async function resolveFallbackStreamForTrack(
  track: { id: string; title: string; artist: string; ytVideoId?: string; streamUrl?: string; source?: Track['source']; formatBadge?: string },
  preferredQuality: AudioQuality = 'high',
  failedUrls: ReadonlySet<string> = new Set()
): Promise<ResolvedStreamVariant | null> {
  const normalizedFailedPaths = new Set<string>();
  const failedYtIds = new Set<string>();
  let failedGooglevideoCount = 0;
  for (const raw of failedUrls) {
    if (raw.includes('googlevideo.com')) {
      failedGooglevideoCount += 1;
    }
    try {
      const parsed = new URL(raw, 'http://localhost');
      normalizedFailedPaths.add(parsed.pathname + parsed.search);
      if (parsed.pathname.includes('/api/innertube/stream') || parsed.pathname.includes('/innertube-stream')) {
        const vid = parsed.searchParams.get('id');
        if (vid) failedYtIds.add(vid);
      }
    } catch {}
  }
  if (track.ytVideoId && failedGooglevideoCount >= 2) {
    failedYtIds.add(track.ytVideoId);
  }

  const isFresh = (url?: string): url is string => {
    if (!url || failedUrls.has(url) || url.includes('audio-ssl.itunes.apple.com') || url.includes('/preview/')) return false;
    try {
      const parsed = new URL(url, 'http://localhost');
      if (normalizedFailedPaths.has(parsed.pathname + parsed.search)) return false;
    } catch {}
    return true;
  };

  const normCore = (s: string) =>
    (s || '')
      .toLowerCase()
      .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
      .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ')
      .trim();

  const matchesTitle = (aTitle: string, bTitle: string) => {
    const a = normCore(aTitle);
    const b = normCore(bTitle);
    if (!a || !b) return false;
    if (a === b || b.includes(a) || a.includes(b)) return true;
    const wordsA = a.split(' ').filter((w) => w.length > 2);
    const wordsB = new Set(b.split(' ').filter((w) => w.length > 2));
    if (!wordsA.length) return false;
    return wordsA.filter((w) => wordsB.has(w)).length / wordsA.length >= 0.55;
  };

  // Step 0: Offline IndexedDB recovery if network fails or offline mode hit mid-session
  if (!track.id.startsWith('local_') && (await hasOfflineTrackByIdFast(track.id))) {
    const offlineUrl = await getOfflineAudioUrl(track.id).catch(() => null);
    if (isFresh(offlineUrl || undefined)) {
      return {
        streamUrl: offlineUrl!,
        offlineBlob: offlineUrl!,
        source: track.source,
        isTrueLossless: false,
        formatBadge: track.formatBadge || 'OFFLINE',
      };
    }
  }

  // Step 1: Instant CDN bitrate cascade (_320 -> _160 -> _96) on existing JioSaavn URL
  const baseUrl = track.streamUrl || '';
  if (baseUrl.includes('saavncdn.com') && /_(96|160|320)\.mp4/.test(baseUrl)) {
    const suffixes: Array<{ suffix: string; badge: string }> = [
      { suffix: '_160.mp4', badge: '160k AAC' },
      { suffix: '_96.mp4', badge: '96k AAC' },
      { suffix: '_320.mp4', badge: '320k AAC' },
    ];
    for (const tier of suffixes) {
      const candidate = baseUrl.replace(/_(96|160|320)\.mp4/, tier.suffix);
      if (isFresh(candidate)) {
        return { streamUrl: candidate, isTrueLossless: false, formatBadge: tier.badge };
      }
    }
  }

  // Step 2: Re-decrypt fresh signed URL bypassing details cache across quality tiers
  if (!track.id.startsWith('yt_') && !track.id.startsWith('am_') && !track.id.startsWith('local_')) {
    const tiers: AudioQuality[] =
      preferredQuality === 'low' ? ['low', 'medium'] : [preferredQuality, 'medium', 'low'];
    for (const q of tiers) {
      const fresh = await saavnGetSongDetails(track.id, q, true);
      if (isFresh(fresh?.streamUrl)) {
        const b = fresh!.streamUrl!.includes('_320.mp4')
          ? '320k AAC'
          : fresh!.streamUrl!.includes('_160.mp4')
            ? '160k AAC'
            : '96k AAC';
        return { streamUrl: fresh!.streamUrl!, isTrueLossless: false, formatBadge: b };
      }
    }
  }

  // Step 3: Search alternative JioSaavn upload or mirror (skip slow JioSaavn searches first if this is already a YouTube-origin track)
  const isYtOrigin = !!(track.ytVideoId && (track.id.startsWith('yt_') || track.source === 'youtube'));
  const cleanTitle = track.title.replace(/\([^)]*\)|\[[^\]]*\]/g, ' ').replace(/\s+/g, ' ').trim();
  const titleSegments = cleanTitle.split(/\s*[|–—]\s*/).map((s) => s.trim()).filter(Boolean);
  const primaryTitle = titleSegments[0] || cleanTitle;
  const secondaryTitle = titleSegments[1] || '';
  const cleanArtist = track.artist.split(',')[0].replace(/feat\..*/i, '').trim();
  const skipArtistInQuery = /official|vevo|records|music|t-series|tips|sony|zee|saregama|speed|yrf/i.test(cleanArtist);

  if (!isYtOrigin) {
    const searchQueries: string[] = [];
    if (!cleanTitle.includes('|') && cleanTitle.length <= 48) {
      searchQueries.push(skipArtistInQuery ? cleanTitle : `${cleanTitle} ${cleanArtist}`.trim());
    }
    if (secondaryTitle) {
      searchQueries.push(`${primaryTitle} ${secondaryTitle}`.trim());
    }
    searchQueries.push(primaryTitle);
    if (!skipArtistInQuery && cleanArtist && primaryTitle !== cleanTitle) {
      searchQueries.push(`${primaryTitle} ${cleanArtist}`.trim());
    }

    const targetMatchTitle = primaryTitle.length >= 3 ? primaryTitle : track.title;
    const saavnQ = preferredQuality === 'low' ? 'low' : 'medium';
    for (const q of Array.from(new Set(searchQueries)).filter(Boolean)) {
      const altSongs = await saavnSearchSongs(q, saavnQ, 6);
      for (const cand of altSongs) {
        if (cand.duration && cand.duration <= 45) continue;
        if ((matchesTitle(targetMatchTitle, cand.title) || matchesTitle(track.title, cand.title)) && isFresh(cand.streamUrl)) {
          return { streamUrl: cand.streamUrl, isTrueLossless: false, formatBadge: saavnQ === 'low' ? '96k AAC' : '160k AAC' };
        }
      }
    }
  }

  // Step 4: Cross-provider YouTube Audio fallback (skipping videoIds/URLs that already failed)
  if (track.ytVideoId && !failedYtIds.has(track.ytVideoId)) {
    const ytVar = await resolveBestInnerTubeStream(track.ytVideoId, preferredQuality, failedUrls);
    if (ytVar && isFresh(ytVar.streamUrl)) {
      return ytVar;
    }
  }

  if (failedGooglevideoCount >= 2) {
    return null;
  }

  const targetMatchTitle = primaryTitle.length >= 3 ? primaryTitle : track.title;
  const ytQuery = (skipArtistInQuery ? primaryTitle : `${primaryTitle} ${cleanArtist}`).trim() || track.title;
  const ytHits = await searchInnerTube(ytQuery);
  for (const yt of ytHits.slice(0, 2)) {
    if (!yt.ytVideoId || failedYtIds.has(yt.ytVideoId)) continue;
    if (!matchesTitle(targetMatchTitle, yt.title) && !matchesTitle(track.title, yt.title)) continue;
    const ytVar = await resolveBestInnerTubeStream(yt.ytVideoId, preferredQuality, failedUrls);
    if (ytVar && isFresh(ytVar.streamUrl)) {
      return ytVar;
    }
  }

  if (isYtOrigin) {
    const saavnQ = preferredQuality === 'low' ? 'low' : 'medium';
    const altSongs = await saavnSearchSongs(primaryTitle, saavnQ, 5);
    for (const cand of altSongs) {
      if (cand.duration && cand.duration <= 45) continue;
      if ((matchesTitle(targetMatchTitle, cand.title) || matchesTitle(track.title, cand.title)) && isFresh(cand.streamUrl)) {
        return { streamUrl: cand.streamUrl, isTrueLossless: false, formatBadge: saavnQ === 'low' ? '96k AAC' : '160k AAC' };
      }
    }
  }

  return null;
}

function extractLyricLinesFromRecord(record: any, duration?: number): LyricLine[] {
  if (!record) return [];
  if (record.syncedLyrics) {
    const parsed = parseLrc(record.syncedLyrics);
    if (parsed.length > 0) return parsed;
  }
  if (record.plainLyrics) {
    const lines = String(record.plainLyrics)
      .split('\n')
      .map((t: string) => t.trim())
      .filter(Boolean);
    if (lines.length > 0) {
      const span = Math.max(lines.length * 4, duration || 180);
      const step = span / lines.length;
      return lines.map((text: string, idx: number) => ({
        time: Math.round(idx * step * 10) / 10,
        text,
      }));
    }
  }
  return [];
}

export interface LyricCandidate {
  id: string;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  isSynced: boolean;
  lines: LyricLine[];
}

export async function searchLyricsCandidates(
  query: string,
  duration?: number, signal?: AbortSignal
): Promise<LyricCandidate[]> {
  const q = query.trim();
  if (q.length < 2) return [];
  try {
    const lookup = async (term: string) => {
    const searchRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(term)}`, {
      signal: getTimeoutSignal(4500, signal),
    });
    if (!searchRes.ok) return [];
    return await searchRes.json();
    };
    let items = await lookup(q);
    const shorter = words(q.replace(/\([^)]*\)|\[[^\]]*\]/g, " ")).sort((a,b) => b.length - a.length)[0];
    if (!items?.length && shorter && shorter !== q && !signal?.aborted) items = await lookup(shorter);
    if (!Array.isArray(items) || items.length === 0) return [];

    const ranked = [...items].sort((a: any, b: any) => {
      const difference = relevance(q, b.trackName || '', b.artistName || '') - relevance(q, a.trackName || '', a.artistName || '');
      if (difference) return difference;
      const aSynced = a?.syncedLyrics ? 1 : 0;
      const bSynced = b?.syncedLyrics ? 1 : 0;
      if (aSynced !== bSynced) return bSynced - aSynced;
      if (duration && a?.duration && b?.duration) {
        return Math.abs(Number(a.duration) - duration) - Math.abs(Number(b.duration) - duration);
      }
      return 0;
    });

    const seen = new Set<string>();
    const results: LyricCandidate[] = [];
    for (const item of ranked) {
      const lines = extractLyricLinesFromRecord(item, duration);
      if (lines.length === 0) continue;
      const trackName = String(item?.trackName || item?.name || 'Unknown Track').trim();
      const artistName = String(item?.artistName || 'Unknown Artist').trim();
      const isSynced = Boolean(item?.syncedLyrics);
      const dedupeKey = `${trackName.toLowerCase()}|${artistName.toLowerCase()}|${isSynced}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);
      results.push({
        id: String(item?.id ?? `${dedupeKey}_${results.length}`),
        trackName,
        artistName,
        albumName: item?.albumName ? String(item.albumName).trim() : undefined,
        duration: Number(item?.duration) || 0,
        isSynced,
        lines,
      });
      if (results.length >= 8) break;
    }
    return results;
  } catch (_) {
    return [];
  }
}

// Synced lyrics generator with LRCLib exact lookup + fuzzy /api/search fallback
export async function fetchLyrics(
  title: string,
  artist: string,
  duration?: number,
  customQuery?: string
): Promise<LyricLine[]> {
  const cleanTitle = (customQuery || title).replace(/\(.*?\)|\[.*?\]/g, '').trim();
  const cleanArtist = artist.split(',')[0].replace(/feat\..*/i, '').trim();

  if (!customQuery) {
    try {
      const params = new URLSearchParams({ track_name: cleanTitle, artist_name: cleanArtist });
      if (duration && Number.isFinite(duration) && duration > 0) {
        params.set('duration', String(Math.round(duration)));
      }
      const res = await fetch(`https://lrclib.net/api/get?${params}`, { signal: getTimeoutSignal(3500) });
      if (res.ok) {
        const json = await res.json();
        const extracted = extractLyricLinesFromRecord(json, duration);
        if (extracted.length > 0) return extracted;
      }
    } catch (_) {}
  }

  // Fuzzy search fallback
  try {
    const q = customQuery ? cleanTitle : `${cleanTitle} ${cleanArtist}`.trim();
    if (!q) return [];
    const searchRes = await fetch(`https://lrclib.net/api/search?q=${encodeURIComponent(q)}`, {
      signal: getTimeoutSignal(4000),
    });
    if (searchRes.ok) {
      const items = await searchRes.json();
      if (Array.isArray(items) && items.length > 0) {
        const ranked = [...items].sort((a: any, b: any) => {
          const aSynced = a?.syncedLyrics ? 1 : 0;
          const bSynced = b?.syncedLyrics ? 1 : 0;
          if (aSynced !== bSynced) return bSynced - aSynced;
          if (duration && a?.duration && b?.duration) {
            return Math.abs(Number(a.duration) - duration) - Math.abs(Number(b.duration) - duration);
          }
          return 0;
        });
        for (const candidate of ranked) {
          const extracted = extractLyricLinesFromRecord(candidate, duration);
          if (extracted.length > 0) return extracted;
        }
      }
    }
  } catch (_) {}

  return [];
}

function parseLrcTimeToSec(minStr: string, secStr: string, fracStr?: string): number {
  const frac = fracStr ? Number(`0.${fracStr}`) : 0;
  return parseInt(minStr, 10) * 60 + parseInt(secStr, 10) + frac;
}

function parseLrc(lrc: string): LyricLine[] {
  const lines: LyricLine[] = [];
  for (const rawLine of lrc.split('\n')) {
    const lineTagRegex = /\[(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?\]/g;
    const wordTagRegex = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>/g;
    const contentAfterLineTags = rawLine.replace(lineTagRegex, '').trim();
    const cleanText = contentAfterLineTags.replace(wordTagRegex, '').replace(/\s+/g, ' ').trim();
    if (!cleanText) continue;

    // Parse optional enhanced word-level timestamps (<mm:ss.xx>word)
    let words: Array<{ time: number; text: string }> | undefined;
    if (/<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>/.test(contentAfterLineTags)) {
      const parsedWords: Array<{ time: number; text: string }> = [];
      const tokenRe = /<(\d{1,2}):(\d{2})(?:\.(\d{1,3}))?>([^<]*)/g;
      let wm: RegExpExecArray | null;
      while ((wm = tokenRe.exec(contentAfterLineTags)) !== null) {
        const wordText = wm[4].replace(/\s+/g, ' ').trim();
        if (wordText) {
          parsedWords.push({
            time: parseLrcTimeToSec(wm[1], wm[2], wm[3]),
            text: wordText,
          });
        }
      }
      if (parsedWords.length > 0) {
        words = parsedWords;
      }
    }

    let m: RegExpExecArray | null;
    while ((m = lineTagRegex.exec(rawLine)) !== null) {
      const time = parseLrcTimeToSec(m[1], m[2], m[3]);
      lines.push(words ? { time, text: cleanText, words } : { time, text: cleanText });
    }
  }
  return lines.sort((a, b) => a.time - b.time);
}

// ---- Live Radio Station Streams (Free 24/7 Internet Radio) ----------------
export interface RadioStation {
  id: string;
  name: string;
  description: string;
  artworkUrl: string;
  streamUrl: string;
  genre: string;
  isLive: boolean;
  bitrate?: number;
}

export const LIVE_RADIO_STATIONS: RadioStation[] = [
  {
    id: 'soma_groovesalad',
    name: 'Veena Chillout Lounge · Groove Salad',
    description: 'A nicely chilled plate of ambient beats, downtempo & electronic grooves.',
    artworkUrl: 'https://images.unsplash.com/photo-1518609878373-06d740f60d8b?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/groovesalad-128-mp3',
    genre: 'Ambient / Chillout',
    isLive: true,
    bitrate: 128,
  },
  {
    id: 'soma_defcon',
    name: 'Veena Live · Midnight Broadcast',
    description: 'Music for hacking, coding, and nocturnal electronic exploration.',
    artworkUrl: 'https://images.unsplash.com/photo-1470225620780-dba8ba36b745?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/defcon-128-mp3',
    genre: 'Electronic / Synthwave',
    isLive: true,
    bitrate: 128,
  },
  {
    id: 'soma_indiepop',
    name: 'Veena Top Hits · Indie Pop',
    description: 'New and classic favorite indie pop tracks with guitars and punchy hooks.',
    artworkUrl: 'https://images.unsplash.com/photo-1493225457124-a3eb161ffa5f?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/indiepop-128-mp3',
    genre: 'Indie Pop / Rock',
    isLive: true,
    bitrate: 128,
  },
  {
    id: 'soma_secretagent',
    name: 'Secret Agent 007 Lounge',
    description: 'The soundtrack for your stylish, mysterious double life.',
    artworkUrl: 'https://images.unsplash.com/photo-1507838153414-b4b713384a76?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/secretagent-128-mp3',
    genre: 'Spy / Cinematic',
    isLive: true,
    bitrate: 128,
  },
  {
    id: 'soma_lush',
    name: 'Veena Vocal · Lush',
    description: 'Sensuous, mellow vocals with an ambient electronic influence.',
    artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/lush-128-mp3',
    genre: 'Vocal / Chill',
    isLive: true,
    bitrate: 128,
  },
  {
    id: 'soma_dronezone',
    name: 'Deep Space Drone Zone',
    description: 'Atmospheric ambient space music and cosmic texture soundscapes.',
    artworkUrl: 'https://images.unsplash.com/photo-1614613535308-eb5fbd3d2c17?w=1200&h=1200&fit=crop&q=92',
    streamUrl: 'https://ice2.somafm.com/dronezone-128-mp3',
    genre: 'Ambient / Space',
    isLive: true,
    bitrate: 128,
  },
];

export async function fetchRadioStations(): Promise<RadioStation[]> {
  try {
    const res = await fetch('https://de1.api.radio-browser.info/json/stations/topclick/8', {
      signal: getTimeoutSignal(3500),
    });
    if (res.ok) {
      const stations = await res.json();
      if (Array.isArray(stations) && stations.length > 0) {
        const mapped: RadioStation[] = stations
          .filter(s => s.url_resolved && s.name)
          .slice(0, 6)
          .map((s, idx) => ({
            id: `rb_${s.stationuuid || idx}`,
            name: s.name.trim(),
            description: `${s.tags || 'Live Broadcast'} · ${s.country || 'Global'}`,
            artworkUrl: s.favicon || LIVE_RADIO_STATIONS[idx % LIVE_RADIO_STATIONS.length].artworkUrl,
            streamUrl: s.url_resolved,
            genre: s.tags?.split(',')[0] || 'Radio',
            isLive: true,
            bitrate: s.bitrate || 128,
          }));
        if (mapped.length > 0) {
          return [...LIVE_RADIO_STATIONS.slice(0, 2), ...mapped];
        }
      }
    }
  } catch (_) {}
  return LIVE_RADIO_STATIONS;
}

// =========================================================
// Unified Search Suggestions, Artist Essentials & InnerTube Fallback
// Zero extra server required on Android (CapacitorHttp) & built-in on Web
// =========================================================

export {
  saavnSearchAlbums,
  saavnSearchPlaylists,
  saavnSearchArtists,
  saavnTopSearches,
  saavnGetSongDetails,
  saavnGetAlbumDetails,
  saavnGetPlaylistDetails,
  saavnGetArtistDetails,
  saavnGetRecommendations,
  saavnGetLaunchData,
  saavnRichAutocomplete,
};

export async function fetchRichSuggestions(query: string, signal?: AbortSignal): Promise<RichSuggestion[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];

  const richHits = await saavnRichAutocomplete(cleanQ, signal);
  if (signal?.aborted) return [];
  if (richHits.length >= 3) {
    return richHits.slice(0, 8);
  }

  let ytText: string[] = [];
  try {
    const target = Capacitor.isNativePlatform()
      ? `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(cleanQ)}`
      : `/api/suggest?q=${encodeURIComponent(cleanQ)}`;
    const res = await fetch(target, { signal: getTimeoutSignal(1300, signal) });
    if (res.ok) {
      const arr = await res.json();
      ytText = Array.isArray(arr?.[1]) ? arr[1].slice(0, 4) : [];
    }
  } catch {}
  const out: RichSuggestion[] = [...richHits];
  const seenTitles = new Set(out.map((x) => x.title.toLowerCase()));

  for (const text of ytText) {
    const cleanText = String(text || '').trim();
    if (!cleanText || seenTitles.has(cleanText.toLowerCase())) continue;
    seenTitles.add(cleanText.toLowerCase());
    out.push({
      id: `q_${cleanText.toLowerCase()}`,
      type: 'query',
      title: cleanText,
      subtitle: 'Search query',
    });
  }
  return out.slice(0, 8);
}

export async function fetchSearchSuggestions(query: string, signal?: AbortSignal): Promise<string[]> {
  if (!query.trim()) return [];
  const suggestPromise = (async (): Promise<string[]> => {
    try {
      const target = Capacitor.isNativePlatform()
        ? `https://suggestqueries.google.com/complete/search?client=firefox&ds=yt&q=${encodeURIComponent(query)}`
        : `/api/suggest?q=${encodeURIComponent(query)}`;
      const res = await fetch(target, { signal: getTimeoutSignal(2500, signal) });
      if (!res.ok) return [];
      const arr = await res.json();
      return Array.isArray(arr?.[1]) ? arr[1].slice(0, 6) : [];
    } catch {
      return [];
    }
  })();

  const [saavnSug, ytSug] = await Promise.all([saavnAutocomplete(query), suggestPromise]);
  if (signal?.aborted) return [];
  const merged = new Map<string, string>();
  for (const s of [...ytSug, ...saavnSug]) {
    const clean = String(s || '').trim();
    const key = clean.toLowerCase();
    if (clean && !merged.has(key)) merged.set(key, clean);
  }
  return Array.from(merged.values()).slice(0, 6);
}

export async function buildArtistMixTracks(artistId: string, quality: AudioQuality = 'high'): Promise<SearchResult[]> {
  const details = await saavnGetArtistDetails(artistId, quality);
  if (!details || details.tracks.length === 0) return [];
  const seedTrack = details.tracks[0];
  const reco = seedTrack?.id ? await saavnGetRecommendations(seedTrack.id, quality) : [];
  const combined = [...details.tracks];
  const seen = new Set(combined.map((t) => t.id));
  for (const r of reco) {
    if (!seen.has(r.id)) {
      seen.add(r.id);
      combined.push(r);
    }
  }
  return combined.slice(0, 30);
}

const warmedYtKeys = new Map<string, number>();

export async function warmInnerTubeStream(videoId?: string, quality: AudioQuality = 'high'): Promise<void> {
  if (!videoId || !Capacitor.isNativePlatform()) return;
  const key = `${videoId}:${quality}`;
  const now = Date.now();
  const prevTs = warmedYtKeys.get(key) || 0;
  if (now - prevTs < 15 * 60_000) return;
  warmedYtKeys.set(key, now);
  if (warmedYtKeys.size > 80) warmedYtKeys.clear();
  try {
    const localPort = await mediaNotificationService.getLocalMediaPort();
    if (localPort > 0) {
      await fetch(
        `http://127.0.0.1:${localPort}/innertube-stream?id=${encodeURIComponent(videoId)}&warm=1&quality=${encodeURIComponent(quality)}`,
        { signal: getTimeoutSignal(6000) }
      ).catch(() => {});
    }
  } catch {}
}

export function warmInnerTubeSearchResults(results: SearchResult[], quality: AudioQuality = 'high'): void {
  if (!Capacitor.isNativePlatform() || !results.length) return;
  const ytTargets = results.filter((r) => r.ytVideoId).slice(0, 2);
  for (const r of ytTargets) {
    void warmInnerTubeStream(r.ytVideoId, quality);
  }
}

async function resolveBestInnerTubeStream(
  videoId: string,
  quality: AudioQuality,
  failedUrls?: ReadonlySet<string>
): Promise<ResolvedStreamVariant | null> {
  const badge = quality === 'low' ? '64k AAC' : quality === 'medium' ? '128k AAC' : '131k AAC';
  if (!Capacitor.isNativePlatform()) {
    const webUrl = `/api/innertube/stream?id=${encodeURIComponent(videoId)}&play=1&quality=${encodeURIComponent(quality)}`;
    if (!failedUrls?.has(webUrl)) {
      return { streamUrl: webUrl, source: 'youtube', isTrueLossless: false, formatBadge: badge };
    }
    return null;
  }

  const localPort = await mediaNotificationService.getLocalMediaPort();
  if (localPort > 0) {
    const proxyUrl = `http://127.0.0.1:${localPort}/innertube-stream?id=${encodeURIComponent(videoId)}&play=1&quality=${encodeURIComponent(quality)}`;
    if (!failedUrls?.has(proxyUrl)) {
      return { streamUrl: proxyUrl, source: 'youtube', isTrueLossless: false, formatBadge: badge };
    }
  }

  const ytVariant = await resolveNativeInnerTubeVariant(videoId, quality);
  if (ytVariant.url && !failedUrls?.has(ytVariant.url)) {
    return {
      streamUrl: ytVariant.url,
      source: 'youtube',
      isTrueLossless: false,
      formatBadge: ytVariant.formatBadge,
    };
  }
  return null;
}

export async function resolveNativeInnerTubeVariant(
  videoId: string,
  quality: AudioQuality = 'lossless'
): Promise<{ url: string; formatBadge: string }> {
  const formatLabelFrom = (fmt: any): string => {
    const bps = Number(fmt?.averageBitrate || fmt?.bitrate || 0);
    const kbps = bps > 0 ? Math.max(32, Math.round(bps / 1000)) : quality === 'low' ? 64 : quality === 'medium' ? 128 : 131;
    const mime = String(fmt?.mimeType || '').toLowerCase();
    const codec = mime.includes('opus') ? 'OPUS' : 'AAC';
    return `${kbps}k ${codec}`;
  };

  // Prefer IOS first for native HTMLAudioElement AAC MP4 compatibility (131k AAC),
  // falling back to ANDROID only if IOS yields no playable audio formats.
  const clientAttempts = [
    {
      ua: 'com.google.ios.youtube/20.10.4 (iPhone16,2; U; CPU iOS 18_3_2 like Mac OS X;)',
      headers: { 'X-YouTube-Client-Name': '5', 'X-YouTube-Client-Version': '20.10.4' },
      client: { clientName: 'IOS', clientVersion: '20.10.4', deviceModel: 'iPhone16,2', hl: 'en', gl: 'IN' },
    },
    {
      ua: 'com.google.android.apps.youtube.vr.oculus/1.60.19 (Linux; U; Android 12L; Quest 3 Build/SQ3A.220605.009.A1) gzip',
      headers: { 'X-YouTube-Client-Name': '28', 'X-YouTube-Client-Version': '1.60.19' },
      client: { clientName: 'ANDROID_VR', clientVersion: '1.60.19', deviceMake: 'Oculus', deviceModel: 'Quest 3', androidSdkVersion: 32, hl: 'en', gl: 'IN' },
    },
    {
      ua: 'com.google.android.youtube/20.10.38 (Linux; U; Android 14) gzip',
      headers: { 'X-YouTube-Client-Name': '3', 'X-YouTube-Client-Version': '20.10.38' },
      client: { clientName: 'ANDROID', clientVersion: '20.10.38', androidSdkVersion: 34, hl: 'en', gl: 'IN' },
    },
  ];

  for (const cfg of clientAttempts) {
    try {
      const res = await fetch('https://www.youtube.com/youtubei/v1/player?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': cfg.ua,
          ...cfg.headers,
        },
        body: JSON.stringify({
          videoId,
          contentCheckOk: true,
          racyCheckOk: true,
          context: { client: cfg.client },
        }),
        signal: getTimeoutSignal(3800),
      });
      if (!res.ok) continue;
      const json = await res.json();
      const formats = [
        ...(json?.streamingData?.adaptiveFormats || []),
        ...(json?.streamingData?.formats || []),
      ].filter((f: any) => (f.mimeType || '').includes('audio') && f.url);
      if (!formats.length) {
        const fallbackCombined = (json?.streamingData?.formats || []).find((f: any) => f?.url);
        if (fallbackCombined?.url) {
          return { url: fallbackCombined.url, formatBadge: formatLabelFrom(fallbackCombined) };
        }
        continue;
      }

      // Strongly prefer AAC (audio/mp4) over WebM OPUS on WebView <audio> to avoid cue-less stalls
      const mp4Audio = formats.filter((f: any) => (f.mimeType || '').toLowerCase().includes('mp4'));
      const pool = mp4Audio.length > 0 ? mp4Audio : formats;
      pool.sort((a: any, b: any) => (a.bitrate || 0) - (b.bitrate || 0));
      let chosen: any;
      if (quality === 'low') {
        chosen = pool[0];
      } else if (quality === 'medium') {
        chosen = pool.find((f: any) => (f.bitrate || 0) >= 95000) || pool[Math.floor(pool.length / 2)];
      } else {
        chosen = pool[pool.length - 1];
      }
      if (chosen?.url) {
        return {
          url: chosen.url,
          formatBadge: formatLabelFrom(chosen),
        };
      }
    } catch {}
  }
  return { url: '', formatBadge: '131k AAC' };
}

export async function resolveNativeInnerTubeStream(
  videoId: string,
  quality: AudioQuality = 'lossless'
): Promise<string> {
  const variant = await resolveNativeInnerTubeVariant(videoId, quality);
  return variant.url;
}

function parseInnerTubeDuration(text?: string): number {
  if (!text) return 0;
  const parts = text.split(':').map(Number);
  if (parts.some(isNaN)) return 0;
  if (parts.length === 2) return parts[0] * 60 + parts[1];
  if (parts.length === 3) return parts[0] * 3600 + parts[1] * 60 + parts[2];
  return 0;
}

export async function searchInnerTube(query: string, signal?: AbortSignal): Promise<SearchResult[]> {
  try {
    if (Capacitor.isNativePlatform()) {
      const res = await fetch('https://www.youtube.com/youtubei/v1/search?prettyPrint=false', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36',
        },
        body: JSON.stringify({
          query: `${query} song`,
          params: 'EgWKAQIIAWoMEAMQBBAJEAoQBRAV',
          context: {
            client: { clientName: 'WEB', clientVersion: '2.20241101.00.00', hl: 'en', gl: 'IN' },
          },
        }),
        signal: getTimeoutSignal(2800, signal),
      });
      if (!res.ok) return [];
      const data = await res.json();
      const contents =
        data?.contents?.twoColumnSearchResultsRenderer?.primaryContents?.sectionListRenderer?.contents?.[0]
          ?.itemSectionRenderer?.contents || [];
      const out: SearchResult[] = [];
      for (const entry of contents) {
        const vr = entry?.videoRenderer;
        if (!vr?.videoId) continue;
        const thumbs = vr.thumbnail?.thumbnails || [];
        const rawArt = thumbs[thumbs.length - 1]?.url || `https://i.ytimg.com/vi/${vr.videoId}/sddefault.jpg`;
        out.push({
          id: `yt_${vr.videoId}`,
          title: vr.title?.runs?.[0]?.text || 'Unknown Track',
          artist: vr.ownerText?.runs?.[0]?.text || 'YouTube Audio',
          album: 'YouTube Music',
          artworkUrl: upgradeArtworkUrl(rawArt),
          duration: parseInnerTubeDuration(vr.lengthText?.simpleText) || 210,
          source: 'youtube',
          ytVideoId: vr.videoId,
        });
        if (out.length >= 15) break;
      }
      return out;
    }

    const res = await fetch(`/api/innertube/search?q=${encodeURIComponent(query)}`, {
      signal: getTimeoutSignal(5000, signal),
    });
    if (!res.ok) return [];
    const data = await res.json();
    const items = data?.results ?? [];
    return items
      .filter((v: any) => Boolean(v?.video_id || v?.id))
      .slice(0, 15)
      .map((v: any, i: number) => {
        const videoId = v?.video_id || v?.id || `yt_${i}`;
        const title = (typeof v?.title === 'string' ? v.title : v?.title?.text) || 'Unknown';
        const artist = v?.author?.name || v?.author?.text || 'YouTube Audio';
        const art = upgradeArtworkUrl(v?.thumbnails?.[0]?.url || `https://i.ytimg.com/vi/${videoId}/sddefault.jpg`);
        const dur = v?.duration?.seconds || parseInnerTubeDuration(v?.length_text?.text || v?.length_text?.simpleText) || 210;
        return {
          id: `yt_${videoId}`,
          title,
          artist,
          album: 'YouTube Music',
          artworkUrl: art,
          duration: dur,
          source: 'youtube' as const,
          streamUrl: `/api/innertube/stream?id=${videoId}&play=1`,
          ytVideoId: videoId,
        };
      });
  } catch {
    return [];
  }
}
