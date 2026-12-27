// =========================================================
// VEENA — Direct JioSaavn v4 Catalog Engine & DES Decryptor
// Zero external dependencies · Hybrid Android / Web Transport
// =========================================================

import { Capacitor } from '@capacitor/core';
import type { AudioQuality } from '@/types/music';
import type { SearchResult } from '@/services/musicApi';

const SAAVN_BASE = 'https://www.jiosaavn.com/api.php';
const LANG_STORAGE_KEY = 'veena_music_languages';

export interface MusicLanguageOption {
  id: string;
  label: string;
  saavnParam: string;
}

export const MUSIC_LANGUAGE_OPTIONS: MusicLanguageOption[] = [
  { id: 'hindi', label: 'Hindi', saavnParam: 'hindi' },
  { id: 'english', label: 'English', saavnParam: 'english' },
  { id: 'punjabi', label: 'Punjabi', saavnParam: 'punjabi' },
  { id: 'bhojpuri', label: 'Bhojpuri', saavnParam: 'bhojpuri' },
  { id: 'haryanvi', label: 'Haryanvi', saavnParam: 'haryanvi' },
  { id: 'others', label: 'Others', saavnParam: 'tamil,telugu,marathi,bengali,malayalam,kannada,gujarati,rajasthani' },
];

export function getSelectedMusicLanguages(): string[] {
  try {
    const raw = localStorage.getItem(LANG_STORAGE_KEY);
    if (raw) {
      const parsed = JSON.parse(raw);
      if (Array.isArray(parsed) && parsed.length > 0) return parsed;
    }
  } catch (_) {}
  return ['hindi'];
}

export function setSelectedMusicLanguages(ids: string[]): void {
  const clean = ids.length > 0 ? ids : ['hindi'];
  try {
    localStorage.setItem(LANG_STORAGE_KEY, JSON.stringify(clean));
    window.dispatchEvent(new CustomEvent('veena_languages_changed', { detail: { languages: clean } }));
  } catch (_) {}
}

export function getSaavnLanguageCookieHeader(): string {
  const selected = getSelectedMusicLanguages();
  const expanded = new Set<string>();
  for (const id of selected) {
    const opt = MUSIC_LANGUAGE_OPTIONS.find((o) => o.id === id);
    if (opt) {
      opt.saavnParam.split(',').forEach((l) => expanded.add(l));
    } else {
      expanded.add(id);
    }
  }
  return Array.from(expanded).join(',') || 'hindi';
}

// =========================================================
// Pure TypeScript DES-ECB Decryptor for encrypted_media_url
// Public key: "38346591" (8 ASCII bytes = 64-bit DES key)
// =========================================================

const DES_IP = [
  58,50,42,34,26,18,10,2,60,52,44,36,28,20,12,4,
  62,54,46,38,30,22,14,6,64,56,48,40,32,24,16,8,
  57,49,41,33,25,17,9,1,59,51,43,35,27,19,11,3,
  61,53,45,37,29,21,13,5,63,55,47,39,31,23,15,7,
];
const DES_FP = [
  40,8,48,16,56,24,64,32,39,7,47,15,55,23,63,31,
  38,6,46,14,54,22,62,30,37,5,45,13,53,21,61,29,
  36,4,44,12,52,20,60,28,35,3,43,11,51,19,59,27,
  34,2,42,10,50,18,58,26,33,1,41,9,49,17,57,25,
];
const DES_E = [
  32,1,2,3,4,5,4,5,6,7,8,9,8,9,10,11,12,13,12,13,14,15,16,17,
  16,17,18,19,20,21,20,21,22,23,24,25,24,25,26,27,28,29,28,29,30,31,32,1,
];
const DES_P = [
  16,7,20,21,29,12,28,17,1,15,23,26,5,18,31,10,
  2,8,24,14,32,27,3,9,19,13,30,6,22,11,4,25,
];
const DES_PC1 = [
  57,49,41,33,25,17,9,1,58,50,42,34,26,18,
  10,2,59,51,43,35,27,19,11,3,60,52,44,36,
  63,55,47,39,31,23,15,7,62,54,46,38,30,22,
  14,6,61,53,45,37,29,21,13,5,28,20,12,4,
];
const DES_PC2 = [
  14,17,11,24,1,5,3,28,15,6,21,10,23,19,12,4,
  26,8,16,7,27,20,13,2,41,52,31,37,47,55,30,40,
  51,45,33,48,44,49,39,56,34,53,46,42,50,36,29,32,
];
const DES_SHIFTS = [1,1,2,2,2,2,2,2,1,2,2,2,2,2,2,1];
const DES_S = [
  [
    [14,4,13,1,2,15,11,8,3,10,6,12,5,9,0,7],[0,15,7,4,14,2,13,1,10,6,12,11,9,5,3,8],
    [4,1,14,8,13,6,2,11,15,12,9,7,3,10,5,0],[15,12,8,2,4,9,1,7,5,11,3,14,10,0,6,13],
  ],[
    [15,1,8,14,6,11,3,4,9,7,2,13,12,0,5,10],[3,13,4,7,15,2,8,14,12,0,1,10,6,9,11,5],
    [0,14,7,11,10,4,13,1,5,8,12,6,9,3,2,15],[13,8,10,1,3,15,4,2,11,6,7,12,0,5,14,9],
  ],[
    [10,0,9,14,6,3,15,5,1,13,12,7,11,4,2,8],[13,7,0,9,3,4,6,10,2,8,5,14,12,11,15,1],
    [13,6,4,9,8,15,3,0,11,1,2,12,5,10,14,7],[1,10,13,0,6,9,8,7,4,15,14,3,11,5,2,12],
  ],[
    [7,13,14,3,0,6,9,10,1,2,8,5,11,12,4,15],[13,8,11,5,6,15,0,3,4,7,2,12,1,10,14,9],
    [10,6,9,0,12,11,7,13,15,1,3,14,5,2,8,4],[3,15,0,6,10,1,13,8,9,4,5,11,12,7,2,14],
  ],[
    [2,12,4,1,7,10,11,6,8,5,3,15,13,0,14,9],[14,11,2,12,4,7,13,1,5,0,15,10,3,9,8,6],
    [4,2,1,11,10,13,7,8,15,9,12,5,6,3,0,14],[11,8,12,7,1,14,2,13,6,15,0,9,10,4,5,3],
  ],[
    [12,1,10,15,9,2,6,8,0,13,3,4,14,7,5,11],[10,15,4,2,7,12,9,5,6,1,13,14,0,11,3,8],
    [9,14,15,5,2,8,12,3,7,0,4,10,1,13,11,6],[4,3,2,12,9,5,15,10,11,14,1,7,6,0,8,13],
  ],[
    [4,11,2,14,15,0,8,13,3,12,9,7,5,10,6,1],[13,0,11,7,4,9,1,10,14,3,5,12,2,15,8,6],
    [1,4,11,13,12,3,7,14,10,15,6,8,0,5,9,2],[6,11,13,8,1,4,10,7,9,5,0,15,14,2,3,12],
  ],[
    [13,2,8,4,6,15,11,1,10,9,3,14,5,0,12,7],[1,15,13,8,10,3,7,4,12,5,6,11,0,14,9,2],
    [7,11,4,1,9,12,14,2,0,6,10,13,15,3,5,8],[2,1,14,7,4,10,8,13,15,12,9,0,3,5,6,11],
  ],
];

function getBit(bytes: Uint8Array, pos1Based: number): number {
  const idx = pos1Based - 1;
  return (bytes[idx >> 3] >> (7 - (idx & 7))) & 1;
}

function setBit(bytes: Uint8Array, pos1Based: number, val: number): void {
  const idx = pos1Based - 1;
  if (val) bytes[idx >> 3] |= 1 << (7 - (idx & 7));
  else bytes[idx >> 3] &= ~(1 << (7 - (idx & 7)));
}

function permute(src: Uint8Array, table: number[], outLenBytes: number): Uint8Array {
  const out = new Uint8Array(outLenBytes);
  for (let i = 0; i < table.length; i++) {
    setBit(out, i + 1, getBit(src, table[i]));
  }
  return out;
}

function buildDesSubkeys(keyStr = '38346591'): Uint8Array[] {
  const keyBytes = new Uint8Array(8);
  for (let i = 0; i < 8; i++) keyBytes[i] = keyStr.charCodeAt(i);
  const pc1 = permute(keyBytes, DES_PC1, 7);

  // Extract C0 (28 bits) and D0 (28 bits) as bit arrays
  const c = new Array<number>(28);
  const d = new Array<number>(28);
  for (let i = 0; i < 28; i++) {
    c[i] = getBit(pc1, i + 1);
    d[i] = getBit(pc1, i + 29);
  }

  const subkeys: Uint8Array[] = [];
  for (let round = 0; round < 16; round++) {
    const shift = DES_SHIFTS[round];
    for (let s = 0; s < shift; s++) {
      c.push(c.shift()!);
      d.push(d.shift()!);
    }
    const cd = new Uint8Array(7);
    for (let i = 0; i < 28; i++) {
      setBit(cd, i + 1, c[i]);
      setBit(cd, i + 29, d[i]);
    }
    subkeys.push(permute(cd, DES_PC2, 6));
  }
  return subkeys;
}

const SAAVN_DES_SUBKEYS = buildDesSubkeys('38346591');

function desFeistel(r: Uint8Array, subkey: Uint8Array): Uint8Array {
  const er = permute(r, DES_E, 6);
  for (let i = 0; i < 6; i++) er[i] ^= subkey[i];

  const sOut = new Uint8Array(4);
  for (let box = 0; box < 8; box++) {
    const offset = box * 6;
    const row = (getBit(er, offset + 1) << 1) | getBit(er, offset + 6);
    const col =
      (getBit(er, offset + 2) << 3) |
      (getBit(er, offset + 3) << 2) |
      (getBit(er, offset + 4) << 1) |
      getBit(er, offset + 5);
    const val = DES_S[box][row][col];
    for (let b = 0; b < 4; b++) {
      setBit(sOut, box * 4 + b + 1, (val >> (3 - b)) & 1);
    }
  }
  return permute(sOut, DES_P, 4);
}

export function decryptSaavnMediaUrl(encryptedBase64: string, quality: AudioQuality = 'high'): string {
  if (!encryptedBase64) return '';
  try {
    const bin = atob(encryptedBase64.trim());
    const data = new Uint8Array(bin.length);
    for (let i = 0; i < bin.length; i++) data[i] = bin.charCodeAt(i);
    if (data.length === 0 || data.length % 8 !== 0) return '';

    const out = new Uint8Array(data.length);
    for (let off = 0; off < data.length; off += 8) {
      const block = data.subarray(off, off + 8);
      const ip = permute(block, DES_IP, 8);
      let l = ip.slice(0, 4);
      let r = ip.slice(4, 8);

      // Decrypt uses subkeys in reverse order: 15..0
      for (let round = 15; round >= 0; round--) {
        const f = desFeistel(r, SAAVN_DES_SUBKEYS[round]);
        const nextR = new Uint8Array(4);
        for (let i = 0; i < 4; i++) nextR[i] = l[i] ^ f[i];
        l = r;
        r = nextR;
      }

      const rl = new Uint8Array(8);
      rl.set(r, 0);
      rl.set(l, 4);
      const dec = permute(rl, DES_FP, 8);
      out.set(dec, off);
    }

    // Remove PKCS5/PKCS7 padding
    const pad = out[out.length - 1];
    const end = pad >= 1 && pad <= 8 ? out.length - pad : out.length;
    let url = '';
    for (let i = 0; i < end; i++) url += String.fromCharCode(out[i]);

    if (!url.startsWith('http')) return '';
    // Map bitrate quality cleanly
    const bitrateSuffix = quality === 'low' ? '_96.mp4' : quality === 'medium' ? '_160.mp4' : '_320.mp4';
    return url
      .replace('http://', 'https://')
      .replace(/_(96|160|320)\.mp4/, bitrateSuffix);
  } catch {
    return '';
  }
}

// =========================================================
// Utilities & Normalization
// =========================================================

export function decodeHtml(input?: string): string {
  if (!input) return '';
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;/g, "'")
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>');
}

export const VEENA_DEFAULT_ARTWORK = '/veena-default-artwork.jpg';

export function isSaavnPlaceholderImage(url?: string | null): boolean {
  if (!url) return false;
  return /\/_i\/|artist-default|default-(?:film|music|album|playlist|artist)|share-image/i.test(url);
}

export function upgradeSaavnImage(
  url?: string | Array<{ link?: string; url?: string }>,
  size: 'thumb' | 'high' = 'high'
): string {
  if (!url) return '';
  let raw = '';
  if (Array.isArray(url)) {
    const best = url[url.length - 1] || url[0];
    raw = best?.link || best?.url || '';
  } else {
    raw = String(url);
  }
  if (!raw || isSaavnPlaceholderImage(raw)) return '';
  const targetDim = size === 'thumb' ? '150x150' : '500x500';
  return raw
    .replace('http://', 'https://')
    .replace(/([_-])?(50x50|100x100|150x150|200x200|250x250|500x500)\b/gi, `$1${targetDim}`);
}

export interface SaavnCollectionItem {
  year?: number;
  id: string;
  type: 'album' | 'playlist' | 'artist' | 'chart';
  title: string;
  subtitle: string;
  artworkUrl: string;
  language?: string;
  songCount?: number;
}

export interface SaavnLaunchData {
  trending: SaavnCollectionItem[];
  trendingSongs: SearchResult[];
  albums: SaavnCollectionItem[];
  playlists: SaavnCollectionItem[];
  charts: SaavnCollectionItem[];
}

export interface SaavnCollectionDetails {
  id: string;
  type: 'album' | 'playlist' | 'artist';
  title: string;
  subtitle: string;
  artworkUrl: string;
  tracks: SearchResult[];
  artistImageUrl?: string;
  topAlbums?: SaavnCollectionItem[];
}

export interface RichSuggestion {
  id: string;
  type: 'artist' | 'song' | 'album' | 'playlist' | 'query';
  title: string;
  subtitle: string;
  artworkUrl?: string;
  collection?: SaavnCollectionItem;
}

const SEARCH_CACHE_TTL_MS = 4 * 60 * 1000;
const MAX_SEARCH_CACHE_ENTRIES = 80;
const SONG_SEARCH_CACHE = new Map<string, { data: SearchResult[]; ts: number }>();
const COLL_SEARCH_CACHE = new Map<string, { data: SaavnCollectionItem[]; ts: number }>();
const AUTOCOMPLETE_CACHE = new Map<string, { data: RichSuggestion[]; ts: number }>();

function setBoundedCache<T>(map: Map<string, { data: T; ts: number }>, key: string, data: T, ttlMs: number, maxEntries = MAX_SEARCH_CACHE_ENTRIES): void {
  const now = Date.now();
  map.delete(key);
  map.set(key, { data, ts: now });
  if (map.size > maxEntries) {
    for (const [k, v] of map) {
      if (now - v.ts > ttlMs) map.delete(k);
    }
    while (map.size > maxEntries) {
      const oldest = map.keys().next().value;
      if (oldest === undefined) break;
      map.delete(oldest);
    }
  }
}

const VARIANT_PENALTY_RE = /\b(mashup|lofi|lo-fi|slowed|reverb|8d audio|8d|dj mix|non[- ]?stop|jukebox|ringtone|karaoke|instrumental|cover version|female version|sped up|nightcore|tiktok|reels|chillhop|bass boosted)\b/i;
const REMIX_PENALTY_RE = /\b(remix|rework|bootleg|club mix|extended mix)\b/i;
const LIVE_UNPLUGGED_RE = /\b(unplugged|live at|live from)\b/i;

export function scoreSongStudioMatch(track: SearchResult, query: string, originalIndex = 0): number {
  const q = query.toLowerCase().trim();
  if (!q) return 0;
  const title = (track.title || '').toLowerCase();
  const cleanTitle = title.replace(/\s*\([^)]*\)/g, '').replace(/\s*\[[^\]]*\]/g, '').trim();
  const artist = (track.artist || '').toLowerCase();
  const album = (track.album || '').toLowerCase();

  let score = Math.max(0, 20 - originalIndex * 0.7);

  if (cleanTitle === q || title === q) score += 130;
  else if (cleanTitle.startsWith(q) || title.startsWith(q)) score += 80;
  else if (cleanTitle.includes(q)) score += 45;

  const qTokens = q.split(/\s+/).filter((t) => t.length >= 2);
  if (qTokens.length > 0) {
    const matchedTitleTokens = qTokens.filter((t) => title.includes(t)).length;
    const matchedArtistTokens = qTokens.filter((t) => artist.includes(t)).length;
    score += (matchedTitleTokens / qTokens.length) * 35;
    score += (matchedArtistTokens / qTokens.length) * 45;
  }

  // Exact or leading artist match (great when user searches an artist name)
  const firstArtist = artist.split(',')[0]?.trim() || '';
  if (firstArtist === q || artist === q) score += 95;
  else if (firstArtist.startsWith(q) || artist.includes(q)) score += 55;

  // Prefer canonical studio duration (75s..480s); penalize ringtones (<60s) & medleys (>600s)
  if (track.duration >= 75 && track.duration <= 480) score += 20;
  else if (track.duration > 0 && track.duration < 60) score -= 75;
  else if (track.duration > 600) score -= 85;

  // Penalize unofficial/derivative variants unless user explicitly searched for them
  const userAskedVariant = VARIANT_PENALTY_RE.test(q);
  const userAskedRemix = REMIX_PENALTY_RE.test(q);
  const userAskedAcoustic = LIVE_UNPLUGGED_RE.test(q);
  const haystack = `${title} ${album}`;

  if (!userAskedVariant && VARIANT_PENALTY_RE.test(haystack)) score -= 115;
  if (!userAskedRemix && REMIX_PENALTY_RE.test(haystack)) score -= 75;
  if (!userAskedAcoustic && LIVE_UNPLUGGED_RE.test(haystack)) score -= 28;

  // Boost authentic studio catalog entries over unofficial YouTube re-uploads
  if (track.source !== 'youtube') score += 22;

  return score;
}

export function rerankSongsStudioFirst(list: SearchResult[], query: string): SearchResult[] {
  if (!query.trim() || list.length <= 1) return list;
  return list
    .map((item, idx) => ({ item, score: scoreSongStudioMatch(item, query, idx) }))
    .sort((a, b) => b.score - a.score)
    .map((x) => x.item);
}

function rerankArtistsByRelevance(list: SaavnCollectionItem[], query: string): SaavnCollectionItem[] {
  const q = query.toLowerCase().trim();
  if (!q || list.length <= 1) return list;
  return list
    .map((a, idx) => {
      const name = a.title.toLowerCase().trim();
      let s = Math.max(0, 15 - idx);
      if (name === q) s += 150;
      else if (name.startsWith(q)) s += 90;
      else if (name.includes(q)) s += 45;
      if (a.artworkUrl && !/share-image|default/i.test(a.artworkUrl)) s += 25;
      return { a, s };
    })
    .sort((x, y) => y.s - x.s)
    .map((x) => x.a);
}

// =========================================================
// Core Transport (Native Android direct vs Web built-in /api/saavn)
// =========================================================

async function callSaavnRaw(
  params: Record<string, string>,
  options: { legacyVersion?: boolean; timeoutMs?: number; signal?: AbortSignal; languages?: string; forceRefresh?: boolean } = {}
): Promise<any> {
  const lang = options.languages || getSaavnLanguageCookieHeader();
  const qs = new URLSearchParams(params);
  if (!options.legacyVersion) {
    qs.set('api_version', '4');
    qs.set('ctx', 'web6dot0');
  }
  qs.set('_format', 'json');
  qs.set('_marker', '0');

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  if (options.signal) {
    options.signal.addEventListener('abort', onExternalAbort, { once: true });
  }
  const timer = setTimeout(() => controller.abort(), options.timeoutMs ?? 5000);

  try {
    if (Capacitor.isNativePlatform()) {
      const res = await fetch(`${SAAVN_BASE}?${qs.toString()}`, {
        headers: {
          Accept: 'application/json, text/plain, */*',
          Referer: 'https://www.jiosaavn.com/',
          Cookie: `L=${encodeURIComponent(lang)}; DL=english`,
        },
        signal: controller.signal,
        cache: options.forceRefresh ? 'reload' : undefined,
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      return await res.json();
    }

    qs.set('lang', lang);
    const res = await fetch(`/api/saavn?${qs.toString()}`, {
      signal: controller.signal,
      cache: options.forceRefresh ? 'reload' : undefined,
    });
    if (!res.ok) throw new Error(`HTTP ${res.status}`);
    return await res.json();
  } finally {
    clearTimeout(timer);
    if (options.signal) {
      options.signal.removeEventListener('abort', onExternalAbort);
    }
  }
}

export function normalizeSaavnSong(item: any, quality: AudioQuality = 'high'): SearchResult | null {
  if (!item || typeof item !== 'object') return null;
  const mi = item.more_info || {};
  const isrc = String(mi.isrc || item.isrc || '').replace(/[^a-z0-9]/gi, '').toUpperCase();
  const enc = mi.encrypted_media_url || item.encrypted_media_url || '';
  const has320 = mi['320kbps'] === 'true' || mi['320kbps'] === true || item['320kbps'] === 'true';
  const targetQuality: AudioQuality = quality === 'low' ? 'low' : quality === 'medium' ? 'medium' : has320 ? 'high' : 'medium';

  const streamUrl = enc
    ? decryptSaavnMediaUrl(enc, targetQuality)
    : (item.media_preview_url || '').replace('http://', 'https://');

  if (!streamUrl) return null;

  const roleNames=(role:RegExp,raw:unknown)=>{
    const people=Array.isArray(mi.artistMap?.artists)?mi.artistMap.artists:[];
    const names:string[]=people.filter((a:any)=>role.test(a?.role||'')).map((a:any)=>decodeHtml(a.name||'').trim()).filter(Boolean);
    if(!names.length&&typeof raw==='string')names.push(...decodeHtml(raw).split(/[,;]/).map(s=>s.trim()).filter(Boolean));
    return names.length?[...new Set(names)]:undefined;
  };
  const artistRefs = Array.isArray(mi.artistMap?.primary_artists) && mi.artistMap.primary_artists.length > 0
    ? mi.artistMap.primary_artists
        .map((a: any) => ({
          id: a?.id ? String(a.id) : undefined,
          name: decodeHtml(a?.name || '').trim(),
          image: a?.image ? upgradeSaavnImage(a.image) : undefined,
        }))
        .filter((a: { name: string }) => !!a.name)
    : undefined;

  const primaryArtists =
    artistRefs && artistRefs.length > 0
      ? artistRefs.map((a: { name: string }) => a.name).join(', ')
      : decodeHtml(item.primary_artists || mi.music || mi.singers || item.subtitle?.split(' - ')?.[0] || 'Unknown Artist');

  return {
    id: `js_${item.id}`,
    saavnId: String(item.id),
    isrc: /^[A-Z]{2}[A-Z0-9]{3}\d{7}$/.test(isrc) ? isrc : undefined,
    title: decodeHtml(item.title || item.song || 'Unknown Title'),
    artist: primaryArtists || 'Unknown Artist',
    album: decodeHtml(mi.album || item.album || 'Single'),
    artworkUrl: upgradeSaavnImage(item.image),
    duration: Number(mi.duration || item.duration || 210),
    source: 'lossless',
    isLossless: quality === 'lossless',
    streamUrl,
    encryptedMediaUrl: enc,
    has320kbps: has320,
    isExplicit: item.explicit_content === '1' || item.explicit_content === 1,
    genre: decodeHtml(item.language || ''),
    year: item.year ? Number(item.year) : undefined,
    albumId: mi.album_id || item.albumid || undefined,
    artistId: artistRefs?.[0]?.id || undefined,
    artists: artistRefs,
    vocalists:roleNames(/^(?:playback[ _-]?)?(?:singer|vocalist)$/i,mi.singers),
    composers:roleNames(/^(?:music|composer|music director)$/i,mi.music),
  };
}

// =========================================================
// Public Catalog Operations
// =========================================================

export async function saavnGetLyrics(songId: string, signal?: AbortSignal): Promise<string> {
  if (!/^[A-Za-z\d_-]+$/.test(songId) || signal?.aborted) return '';
  try {
    const data = await callSaavnRaw({ __call: 'lyrics.getLyrics', lyrics_id: songId }, { timeoutMs: 5500, signal });
    if (typeof data?.lyrics !== 'string') return '';
    // The catalog uses HTML line breaks to separate verses.
    return decodeHtml(data.lyrics.replace(/<br\s*\/?\s*>/gi, '\n').replace(/<\/p\s*>/gi, '\n').replace(/<[^>]*>/g, ' '));
  } catch {
    return '';
  }
}

export async function saavnSearchSongs(
  query: string,
  quality: AudioQuality = 'high',
  limit = 25,
  signal?: AbortSignal
): Promise<SearchResult[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const langKey = getSaavnLanguageCookieHeader();
  const cacheKey = `songs:${langKey}:${cleanQ.toLowerCase()}:${quality}:${limit}`;
  const cached = SONG_SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({
      __call: 'search.getResults',
      q: cleanQ,
      p: '1',
      n: String(limit),
    }, { timeoutMs: 3200, signal });
    const list = Array.isArray(data?.results) ? data.results : [];
    const normalized = list
      .map((it: any) => {
        const mapped = normalizeSaavnSong(it, quality);
        if (mapped) mapped.artworkUrl = upgradeSaavnImage(it.image, 'thumb');
        return mapped;
      })
      .filter(Boolean) as SearchResult[];
    const ranked = rerankSongsStudioFirst(normalized, cleanQ);
    if (ranked.length > 0) setBoundedCache(SONG_SEARCH_CACHE, cacheKey, ranked, SEARCH_CACHE_TTL_MS);
    return ranked;
  } catch (e: any) {
    if (e?.name !== 'AbortError') {
      console.warn('[VEENA Saavn] Song search failed:', e);
    }
    return [];
  }
}

export async function saavnSearchAlbums(query: string, limit = 15, signal?: AbortSignal): Promise<SaavnCollectionItem[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const langKey = getSaavnLanguageCookieHeader();
  const cacheKey = `albums:${langKey}:${cleanQ.toLowerCase()}:${limit}`;
  const cached = COLL_SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({ __call: 'search.getAlbumResults', q: cleanQ, p: '1', n: String(limit) }, { timeoutMs: 3200, signal });
    const list = Array.isArray(data?.results) ? data.results : [];
    const out: SaavnCollectionItem[] = list.map((a: any) => ({
      id: String(a.id),
      type: 'album' as const,
      title: decodeHtml(a.title || a.name),
      subtitle: decodeHtml(a.more_info?.music || a.subtitle || a.year || 'Album'),
      artworkUrl: upgradeSaavnImage(a.image),
      language: a.language,
      year: Number(a.year) || undefined,
      songCount: Number(a.more_info?.song_count || 0) || undefined,
    }));
    // Prioritize multi-track albums over 1-song singles while keeping artist results intact
    out.sort((a, b) => ((b.songCount || 0) >= 2 ? 1 : 0) - ((a.songCount || 0) >= 2 ? 1 : 0));
    if (out.length > 0) setBoundedCache(COLL_SEARCH_CACHE, cacheKey, out, SEARCH_CACHE_TTL_MS);
    return out;
  } catch {
    return [];
  }
}

export async function saavnSearchPlaylists(query: string, limit = 15, signal?: AbortSignal): Promise<SaavnCollectionItem[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const langKey = getSaavnLanguageCookieHeader();
  const cacheKey = `playlists:${langKey}:${cleanQ.toLowerCase()}:${limit}`;
  const cached = COLL_SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({ __call: 'search.getPlaylistResults', q: cleanQ, p: '1', n: String(limit) }, { timeoutMs: 3200, signal });
    const list = Array.isArray(data?.results) ? data.results : [];
    const out = list
      .map((p: any) => ({
        id: String(p.id),
        type: 'playlist' as const,
        title: decodeHtml(p.title || p.name),
        subtitle: decodeHtml(p.subtitle || (p.more_info?.song_count ? `${p.more_info.song_count} Songs` : 'Playlist')),
        artworkUrl: upgradeSaavnImage(p.image),
        songCount: Number(p.more_info?.song_count || p.list_count || 0),
      }))
      .filter((p: SaavnCollectionItem) => p.songCount === undefined || p.songCount > 0);
    if (out.length > 0) setBoundedCache(COLL_SEARCH_CACHE, cacheKey, out, SEARCH_CACHE_TTL_MS);
    return out;
  } catch {
    return [];
  }
}

export async function saavnSearchArtists(query: string, limit = 10, signal?: AbortSignal): Promise<SaavnCollectionItem[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const langKey = getSaavnLanguageCookieHeader();
  const cacheKey = `artists:${langKey}:${cleanQ.toLowerCase()}:${limit}`;
  const cached = COLL_SEARCH_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({ __call: 'search.getArtistResults', q: cleanQ, p: '1', n: String(limit) }, { timeoutMs: 3200, signal });
    const list = Array.isArray(data?.results) ? data.results : [];
    const mapped: SaavnCollectionItem[] = list.map((a: any) => ({
      id: String(a.id),
      type: 'artist' as const,
      title: decodeHtml(a.name || a.title),
      subtitle: decodeHtml(a.role || 'Artist'),
      artworkUrl: upgradeSaavnImage(a.image),
    }));
    const ranked = rerankArtistsByRelevance(mapped, cleanQ);
    if (ranked.length > 0) setBoundedCache(COLL_SEARCH_CACHE, cacheKey, ranked, SEARCH_CACHE_TTL_MS);
    return ranked;
  } catch {
    return [];
  }
}

export async function saavnTopSearches(): Promise<string[]> {
  try {
    const data = await callSaavnRaw({ __call: 'content.getTopSearches' });
    if (!Array.isArray(data)) return [];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of data) {
      const title = decodeHtml(item?.title || '').trim();
      if (title && !seen.has(title.toLowerCase())) {
        seen.add(title.toLowerCase());
        out.push(title);
      }
      if (out.length >= 10) break;
    }
    return out;
  } catch {
    return [];
  }
}

export async function saavnRichAutocomplete(query: string, signal?: AbortSignal): Promise<RichSuggestion[]> {
  const cleanQ = query.trim();
  if (!cleanQ) return [];
  const cacheKey = `${getSaavnLanguageCookieHeader()}:${cleanQ.toLowerCase()}`;
  const cached = AUTOCOMPLETE_CACHE.get(cacheKey);
  if (cached && Date.now() - cached.ts < SEARCH_CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({ __call: 'autocomplete.get', query: cleanQ }, { timeoutMs: 2000, signal });
    const out: RichSuggestion[] = [];
    const qLower = cleanQ.toLowerCase();
    const userAskedVariant = VARIANT_PENALTY_RE.test(qLower) || REMIX_PENALTY_RE.test(qLower);

    // 1. Prioritize Artists matching query cleanly (with circular portraits & Mix action)
    const rawArtists = Array.isArray(data?.artists?.data) ? data.artists.data : [];
    const sortedArtists = [...rawArtists].sort((a: any, b: any) => {
      const na = decodeHtml(a?.title || a?.name || '').toLowerCase();
      const nb = decodeHtml(b?.title || b?.name || '').toLowerCase();
      const scoreA = (na === qLower ? 3 : na.startsWith(qLower) ? 2 : 0);
      const scoreB = (nb === qLower ? 3 : nb.startsWith(qLower) ? 2 : 0);
      return scoreB - scoreA;
    });
    for (const a of sortedArtists.slice(0, 2)) {
      const name = decodeHtml(a?.title || a?.name || '').replace(/\|/g, ', ').trim();
      const id = String(a?.id || '');
      if (!name || !id) continue;
      const rawImg = String(a?.image || '');
      const isPlaceholder = !rawImg || /artist-default|\/_i\/|default-/i.test(rawImg);
      const art = isPlaceholder ? '' : rawImg.replace('http://', 'https://');
      out.push({
        id: `art_${id}`,
        type: 'artist',
        title: name,
        subtitle: 'Artist · Mix & Top Hits',
        artworkUrl: art,
        collection: { id, type: 'artist', title: name, subtitle: 'Artist', artworkUrl: art },
      });
    }

    // 2. Original Studio Songs first (push remixes/lofi/mashups down)
    const rawSongs = Array.isArray(data?.songs?.data) ? data.songs.data : [];
    const sortedSongs = [...rawSongs].sort((a: any, b: any) => {
      const ta = decodeHtml(a?.title || '').toLowerCase();
      const tb = decodeHtml(b?.title || '').toLowerCase();
      const penA = !userAskedVariant && (VARIANT_PENALTY_RE.test(ta) || REMIX_PENALTY_RE.test(ta)) ? -10 : 0;
      const penB = !userAskedVariant && (VARIANT_PENALTY_RE.test(tb) || REMIX_PENALTY_RE.test(tb)) ? -10 : 0;
      const exA = (ta === qLower ? 4 : ta.startsWith(qLower) ? 2 : 0) + penA;
      const exB = (tb === qLower ? 4 : tb.startsWith(qLower) ? 2 : 0) + penB;
      return exB - exA;
    });
    for (const s of sortedSongs.slice(0, 4)) {
      const title = decodeHtml(s?.title || '').trim();
      const id = String(s?.id || '');
      if (!title || !id) continue;
      const singer = decodeHtml(s?.more_info?.primary_artists || s?.more_info?.singers || s?.description || '');
      const rawImg = String(s?.image || '');
      const thumb = rawImg && !/default-|\/_i\//i.test(rawImg) ? rawImg.replace('http://', 'https://') : '';
      out.push({
        id: `song_${id}`,
        type: 'song',
        title,
        subtitle: singer ? `Song · ${singer}` : 'Song',
        artworkUrl: thumb,
      });
    }

    // 3. Top Album match
    const rawAlbums = Array.isArray(data?.albums?.data) ? data.albums.data : [];
    for (const al of rawAlbums.slice(0, 2)) {
      const title = decodeHtml(al?.title || '').trim();
      const id = String(al?.id || '');
      if (!title || !id) continue;
      const rawImg = String(al?.image || '');
      const art = rawImg && !/default-|\/_i\//i.test(rawImg) ? rawImg.replace('http://', 'https://') : '';
      out.push({
        id: `alb_${id}`,
        type: 'album',
        title,
        subtitle: decodeHtml(al?.more_info?.music || al?.description || 'Album'),
        artworkUrl: art,
        collection: { id, type: 'album', title, subtitle: decodeHtml(al?.description || 'Album'), artworkUrl: upgradeSaavnImage(rawImg) },
      });
    }

    if (out.length > 0) setBoundedCache(AUTOCOMPLETE_CACHE, cacheKey, out, SEARCH_CACHE_TTL_MS);
    return out;
  } catch {
    return [];
  }
}

export async function saavnAutocomplete(query: string): Promise<string[]> {
  const rich = await saavnRichAutocomplete(query);
  const seen = new Set<string>();
  const out: string[] = [];
  for (const item of rich) {
    if (item.title && !seen.has(item.title.toLowerCase())) {
      seen.add(item.title.toLowerCase());
      out.push(item.title);
    }
  }
  return out.slice(0, 8);
}

const DETAILS_CACHE = new Map<string, { data: SaavnCollectionDetails; ts: number }>();
const DETAILS_INFLIGHT = new Map<string, Promise<SaavnCollectionDetails | null>>();
const LAUNCH_CACHE = new Map<string, { data: SaavnLaunchData; ts: number }>();
const CACHE_TTL_MS = 10 * 60 * 1000; // 10 minutes

export async function saavnGetAlbumDetails(albumId: string, quality: AudioQuality = 'high'): Promise<SaavnCollectionDetails | null> {
  const cleanId = albumId.replace(/^alb_/, '').trim();
  const key = `album:${cleanId}:${quality}`;
  const cached = DETAILS_CACHE.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;
  const pending = DETAILS_INFLIGHT.get(key);
  if (pending) return pending;

  const job = (async (): Promise<SaavnCollectionDetails | null> => {
    try {
      const data = await callSaavnRaw({ __call: 'content.getAlbumDetails', albumid: cleanId });
      const list = Array.isArray(data?.list) ? data.list : [];
      const tracks = list.map((s: any) => normalizeSaavnSong(s, quality)).filter(Boolean) as SearchResult[];
      const result: SaavnCollectionDetails = {
        id: String(data?.id || cleanId),
        type: 'album',
        title: decodeHtml(data?.title || 'Album'),
        subtitle: decodeHtml(data?.subtitle || data?.more_info?.artistMap?.primary_artists?.[0]?.name || `${tracks.length} Songs`),
        artworkUrl: upgradeSaavnImage(data?.image),
        tracks,
      };
      if (tracks.length > 0) setBoundedCache(DETAILS_CACHE, key, result, CACHE_TTL_MS);
      return result;
    } catch {
      return null;
    } finally {
      DETAILS_INFLIGHT.delete(key);
    }
  })();
  DETAILS_INFLIGHT.set(key, job);
  return job;
}

export async function saavnGetPlaylistDetails(playlistId: string, quality: AudioQuality = 'high',signal?:AbortSignal): Promise<SaavnCollectionDetails | null> {
  const cleanId = playlistId.replace(/^pl_/, '').trim();
  const key = `playlist:${cleanId}:${quality}`;
  const cached = DETAILS_CACHE.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;
  const pending = DETAILS_INFLIGHT.get(key);
  if (!signal && pending) return pending;

  const job = (async (): Promise<SaavnCollectionDetails | null> => {
    try {
      const data = await callSaavnRaw({ __call: 'playlist.getDetails', listid: cleanId, p: '1', n: '60' },{signal});
      const list = Array.isArray(data?.list) ? data.list : [];
      const tracks = list.map((s: any) => normalizeSaavnSong(s, quality)).filter(Boolean) as SearchResult[];
      const result: SaavnCollectionDetails = {
        id: String(data?.id || cleanId),
        type: 'playlist',
        title: decodeHtml(data?.title || 'Playlist'),
        subtitle: decodeHtml(data?.subtitle || `${tracks.length} Songs`),
        artworkUrl: upgradeSaavnImage(data?.image),
        tracks,
      };
      if (tracks.length > 0) setBoundedCache(DETAILS_CACHE, key, result, CACHE_TTL_MS);
      return result;
    } catch {
      return null;
    } finally {
      if(!signal)DETAILS_INFLIGHT.delete(key);
    }
  })();
  if(!signal)DETAILS_INFLIGHT.set(key, job);
  return job;
}

export async function saavnGetArtistDetails(artistId: string, quality: AudioQuality = 'high'): Promise<SaavnCollectionDetails | null> {
  const cleanId = artistId.replace(/^art_/, '').trim();
  const key = `artist:${cleanId}:${quality}`;
  const cached = DETAILS_CACHE.get(key);
  if (cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;
  const pending = DETAILS_INFLIGHT.get(key);
  if (pending) return pending;

  const job = (async (): Promise<SaavnCollectionDetails | null> => {
    try {
      const data = await callSaavnRaw({
        __call: 'artist.getArtistPageDetails',
        artistId: cleanId,
        n_song: '25',
        n_album: '12',
      });
      const topSongs = Array.isArray(data?.topSongs) ? data.topSongs : [];
      const tracks = topSongs.map((s: any) => normalizeSaavnSong(s, quality)).filter(Boolean) as SearchResult[];
      const rawAlbums = Array.isArray(data?.topAlbums) ? data.topAlbums : [];
      const topAlbums: SaavnCollectionItem[] = rawAlbums.map((a: any) => ({
        id: String(a.id),
        type: 'album' as const,
        title: decodeHtml(a.title || a.name),
        subtitle: decodeHtml(a.subtitle || a.year || 'Album'),
        artworkUrl: upgradeSaavnImage(a.image),
      }));

      const artistImageUrl = upgradeSaavnImage(data?.image);
      const result: SaavnCollectionDetails = {
        id: String(data?.artistId || cleanId),
        type: 'artist',
        title: decodeHtml(data?.name || 'Artist'),
        subtitle: decodeHtml(data?.subtitle || `${tracks.length} Top Tracks`),
        artworkUrl: artistImageUrl || tracks.find((t) => t.artworkUrl)?.artworkUrl || '',
        artistImageUrl,
        tracks,
        topAlbums,
      };
      if (tracks.length > 0) setBoundedCache(DETAILS_CACHE, key, result, CACHE_TTL_MS);
      return result;
    } catch {
      return null;
    } finally {
      DETAILS_INFLIGHT.delete(key);
    }
  })();
  DETAILS_INFLIGHT.set(key, job);
  return job;
}

export async function saavnGetSongDetails(
  songId: string,
  quality: AudioQuality = 'high',
  bypassCache = false
): Promise<SearchResult | null> {
  const cleanId = songId.replace(/^js_/, '').replace(/^song_/, '').trim();
  if (!cleanId || cleanId.startsWith('yt_') || cleanId.startsWith('am_') || cleanId.startsWith('track_')) {
    return null;
  }
  const key = `song:${cleanId}:${quality}`;
  const cached = !bypassCache ? DETAILS_CACHE.get(key) : undefined;
  if (cached?.data?.tracks?.[0] && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data.tracks[0];
  }
  try {
    const data = await callSaavnRaw({ __call: 'song.getDetails', pids: cleanId }, { legacyVersion: true, timeoutMs: 3200 });
    const rawList = Array.isArray(data?.songs)
      ? data.songs
      : Array.isArray(data)
        ? data
        : data?.[cleanId]
          ? [data[cleanId]]
          : [];
    const mapped = rawList.map((s: any) => normalizeSaavnSong(s, quality)).find(Boolean) || null;
    if (mapped) {
      setBoundedCache(DETAILS_CACHE, key, {
        id: cleanId,
        type: 'album',
        title: mapped.title,
        subtitle: mapped.artist,
        artworkUrl: mapped.artworkUrl,
        tracks: [mapped],
      }, CACHE_TTL_MS);
    }
    return mapped;
  } catch {
    return null;
  }
}

export async function saavnGetRecommendations(songId: string, quality: AudioQuality = 'high', signal?: AbortSignal): Promise<SearchResult[]> {
  const cleanId = songId.replace(/^js_/, '');
  if (!cleanId || cleanId.startsWith('yt_') || cleanId.startsWith('apple_') || cleanId.startsWith('track_')) {
    return [];
  }
  try {
    const data = await callSaavnRaw({ __call: 'reco.getreco', pid: cleanId }, { legacyVersion: true, signal });
    const rawList = Array.isArray(data?.[cleanId]) ? data[cleanId] : Array.isArray(data) ? data : [];
    return rawList.map((s: any) => normalizeSaavnSong(s, quality)).filter(Boolean) as SearchResult[];
  } catch {
    return [];
  }
}

function mapLaunchCollection(raw: any[], fallbackType: SaavnCollectionItem['type']): SaavnCollectionItem[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter((x) => {
      if (!x || !x.id) return false;
      // Only include real multi-track albums or playlists (never mislabel single songs/shows/empty promos!)
      if (x.type !== 'album' && x.type !== 'playlist') return false;
      const sc = x.more_info?.song_count;
      if (sc === '0' || sc === 0) return false;
      return true;
    })
    .map((x) => {
      const t: SaavnCollectionItem['type'] =
        x.type === 'album' ? 'album' : fallbackType === 'chart' ? 'chart' : 'playlist';
      const rawSub = decodeHtml(
        x.subtitle ||
          x.more_info?.firstname ||
          (x.more_info?.song_count ? `${x.more_info.song_count} Songs` : '')
      );
      const cleanSub = rawSub && !/^(jiosaavn|saavn)$/i.test(rawSub.trim())
        ? rawSub.replace(/\b(jiosaavn|saavn)\b/gi, 'Veena')
        : 'Veena Editorial';
      return {
        id: String(x.id),
        type: t,
        title: decodeHtml(x.title || x.name || ''),
        subtitle: cleanSub,
        artworkUrl: upgradeSaavnImage(x.image),
        language: x.language,
        songCount: Number(x.more_info?.song_count || 0) || undefined,
      };
    })
    .filter((x) => x.title && x.artworkUrl);
}

export async function saavnGetLaunchData(
  quality: AudioQuality = 'high', languages?: string, options: { forceRefresh?: boolean; signal?: AbortSignal } = {},
): Promise<SaavnLaunchData | null> {
  const langKey = languages || getSaavnLanguageCookieHeader();
  const cacheKey = `${langKey}:${quality}`;
  const cached = LAUNCH_CACHE.get(cacheKey);
  if (!options.forceRefresh && cached && Date.now() - cached.ts < CACHE_TTL_MS) return cached.data;

  try {
    const data = await callSaavnRaw({ __call: 'webapi.getLaunchData' }, {
      ...options, timeoutMs: 7000, languages: langKey,
    });
    if (!data || options.signal?.aborted) return null;

    const newTrendingRaw = Array.isArray(data.new_trending) ? data.new_trending : [];
    const newAlbumsRaw = Array.isArray(data.new_albums) ? data.new_albums : [];
    const songItems = [...newTrendingRaw, ...newAlbumsRaw].filter((x: any) => x?.type === 'song');
    const seenSongs = new Set<string>();
    const trendingSongs: SearchResult[] = [];
    for (const s of songItems) {
      const norm = normalizeSaavnSong(s, quality);
      if (norm && !seenSongs.has(norm.id)) {
        seenSongs.add(norm.id);
        trendingSongs.push(norm);
      }
    }

    const result: SaavnLaunchData = {
      trending: mapLaunchCollection(newTrendingRaw, 'playlist').slice(0, 30),
      trendingSongs,
      albums: mapLaunchCollection(newAlbumsRaw, 'album').slice(0, 36),
      playlists: mapLaunchCollection(data.top_playlists, 'playlist').slice(0, 36),
      charts: mapLaunchCollection(data.charts, 'chart').slice(0, 16),
    };
    LAUNCH_CACHE.set(cacheKey, { data: result, ts: Date.now() });
    return result;
  } catch (e) {
    if (!options.signal?.aborted) console.warn('[VEENA Saavn] Launch data failed:', e);
    return null;
  }
}
