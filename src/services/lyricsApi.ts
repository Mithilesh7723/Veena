import { preferredScript, scriptOf } from './lyricDisplay';
import { fetchSearchSuggestions } from '@/services/musicApi';
import { saavnGetLyrics, saavnSearchSongs } from '@/services/saavnApi';
import type { LyricLine, Track } from '@/types/music';

export interface LyricCandidate {
  bestMatch?: boolean;
  id: string;
  trackName: string;
  artistName: string;
  albumName?: string;
  duration: number;
  isSynced: boolean;
  lines: LyricLine[];
}

interface LyricRecord {
  id?: number | string;
  trackName?: string;
  name?: string;
  artistName?: string;
  albumName?: string;
  duration?: number;
  instrumental?: boolean;
  plainLyrics?: string | null;
  syncedLyrics?: string | null;
}

type SongIdentity = Pick<Track, 'id' | 'title' | 'artist' | 'artists' | 'album' | 'duration' | 'lyrics'>;

const versionPattern = /\b(live|acoustic|unplugged|cover|remix|reprise|reverb|slowed|sped up|lo-?fi|karaoke|instrumental)\b/gi;
const packageTag = /\s*(?:\(|\[)\s*(?:from\s+|feat\.?\s+|ft\.?\s+|official\s+|music video\b|lyrics?\b)[^\])]*(?:\)|\])/gi;
const versionSuffix = /\s*(?:\(([^()]*)\)|\[([^\[\]]*)\]|\s[-–—|]\s([^\n]+))\s*$/;

export function lyricsSearchTitle(title: string) {
  return title.replace(packageTag, ' ')
    .replace(/^([^([|]+?)\s+\|\s+.*$/, '$1')
    .replace(/\s*[(\[]\s*(?:full (?:video|audio)|lyrical(?: video)?|video song|audio song|4k video)\b[^)\]]*[)\]]/gi, ' ')
    .replace(/\s*[-–—|]\s*(?:official\s+(?:music\s+)?(?:video|audio)|lyrics?|lyric video|visualizer)\b.*$/i, '')
    .replace(/\s+/g, ' ').trim();
}

function words(text = '') {
  return text.toLowerCase().normalize('NFKD')
    .replace(/(\p{Script=Latin})\p{M}+/gu, '$1')
    .replace(/['’]/g, '')
    .match(/[\p{L}\p{M}\p{N}]+/gu) ?? [];
}

function key(text?: string) {
  return words(text).join(' ');
}

function versions(title: string) {
  return [...new Set((title.match(versionPattern) ?? []).map(key))].sort().join('|');
}

function titleWithoutVersion(title: string) {
  return lyricsSearchTitle(title).replace(versionSuffix, (suffix, round, square, appended) =>
    versions(round ?? square ?? appended ?? '') ? '' : suffix,
  ).trim();
}

function phoneticKey(w: string): string {
  return w
    .replace(/sh/g, 's')
    .replace(/ph/g, 'f')
    .replace(/bh/g, 'b')
    .replace(/dh/g, 'd')
    .replace(/th/g, 't')
    .replace(/kh/g, 'k')
    .replace(/gh/g, 'g')
    .replace(/chh?/g, 'c')
    .replace(/zh|z/g, 'j')
    .replace(/w/g, 'v')
    .replace(/ee|ei|ie|ey/g, 'i')
    .replace(/oo|ou|uu/g, 'u')
    .replace(/aa+/g, 'a')
    .replace(/ai|ae/g, 'e');
}

function wordScore(term: string, word: string) {
  if (term === word) return 1;
  if (term.length >= 3 && word.startsWith(term)) return .8;
  if (Math.min(term.length, word.length) >= 3) {
    const pTerm = phoneticKey(term);
    const pWord = phoneticKey(word);
    if (pTerm.length >= 3 && pTerm === pWord) return .9;
  }
  if (Math.min(term.length, word.length) < 3 || Math.abs(term.length - word.length) > 1) return 0;
  let i = 0;
  while (i < term.length && term[i] === word[i]) i++;
  const near = term.length === word.length
    ? term.slice(i + 1) === word.slice(i + 1) ||
      (term[i] === word[i + 1] && term[i + 1] === word[i] && term.slice(i + 2) === word.slice(i + 2))
    : term.length > word.length ? term.slice(i + 1) === word.slice(i) : term.slice(i) === word.slice(i + 1);
  return near ? .84 : 0;
}

function coverage(terms: string[], tokens: string[]) {
  if (!terms.length || !tokens.length) return 0;
  return terms.reduce((sum, term) => sum + Math.max(...tokens.map(word => wordScore(term, word))), 0) / terms.length;
}

function prefixContainmentScore(aWords: string[], bWords: string[]) {
  const shorter = aWords.length <= bWords.length ? aWords : bWords;
  const longer = aWords.length <= bWords.length ? bWords : aWords;
  if (shorter.length < 2 || shorter.length === longer.length) return 0;
  // Require at least 3 tokens, or >= 2 tokens totaling >= 9 chars to avoid short collisions like "Love".
  if (shorter.length === 2 && shorter.join('').length < 9) return 0;
  let scoreSum = 0;
  for (let i = 0; i < shorter.length; i++) {
    const s = Math.min(wordScore(shorter[i], longer[i]), wordScore(longer[i], shorter[i]));
    if (s < .8) return 0;
    scoreSum += s;
  }
  return (scoreSum / shorter.length) * .88;
}

function titleMatch(a: string, b: string) {
  const left = words(lyricsSearchTitle(a));
  const right = words(lyricsSearchTitle(b));
  if (!left.length || !right.length) return 0;
  if (left.join('') === right.join('')) return 1;
  if (left.length !== right.length) return prefixContainmentScore(left, right);
  // Repeated or reordered words can turn a familiar title into a different song.
  const scores = left.map((word, index) => Math.min(
    wordScore(word, right[index]), wordScore(right[index], word),
  ));
  return scores.includes(0) ? 0 : scores.reduce((total, score) => total + score, 0) / left.length;
}

function queryScore(query: string, title: string, artist: string, album = '') {
  const terms = words(lyricsSearchTitle(query));
  const names = words(lyricsSearchTitle(title));
  const titleSimilarity = titleMatch(query, title);
  if (titleSimilarity === 1) return 1.28;
  const credits = words(artist);
  const metadata = [...credits, ...words(album)];
  const match = terms.reduce((sum, term) => sum + Math.max(0,
    ...names.map(word => wordScore(term, word)),
    ...metadata.map(word => wordScore(term, word) * .92),
  ), 0) / Math.max(1, terms.length);
  const prefixScore = prefixContainmentScore(terms, names);
  const candCoverage = names.length >= 2 && names.every(w => terms.some(t => wordScore(t, w) >= .84)) ? .84 : 0;
  const effectiveMatch = Math.max(match, prefixScore, candCoverage);
  const otherTerms = terms.filter(term => !names.some(word => wordScore(term, word) >= .84));
  const creditMatch = coverage(otherTerms, credits) * coverage(names, terms);
  const uploadExtras = /\b(?:official (?:music )?video|lyrics? video|original version|lyrics)\b/i.test(title);
  return effectiveMatch + .28 * titleSimilarity + .24 * creditMatch - (uploadExtras ? .14 : 0);
}

function plainLines(text: string): LyricLine[] {
  return text.split(/\r?\n/).map(line => line.trim()).filter(Boolean)
    .map(line => ({ time: 0, text: line, unsynced: true }));
}

function asCandidate(record: LyricRecord, timingMatches = true): LyricCandidate | null {
  const trackName = record.trackName || record.name;
  if (!trackName || record.instrumental) return null;
  const synced = typeof record.syncedLyrics === 'string' ? parseLrc(record.syncedLyrics) : [];
  const isSynced = timingMatches && synced.length > 0;
  const lines = isSynced ? synced : plainLines(record.plainLyrics?.trim() || synced.map(line => line.text).join('\n'));
  if (!lines.length) return null;
  return {
    id: String(record.id ?? [trackName, record.artistName, record.albumName, record.duration].join('|')),
    trackName,
    artistName: record.artistName || 'Unknown Artist',
    albumName: record.albumName,
    duration: Number(record.duration) || 0,
    isSynced,
    lines,
  };
}

const lyricCache = new Map<string, { expires: number; records: LyricRecord[] }>();
let retryAfter = 0;

async function readLrc(endpoint: 'get' | 'search', params: Record<string, string>, signal?: AbortSignal) {
  const url = `https://lrclib.net/api/${endpoint}?${new URLSearchParams(params)}`;
  if (signal?.aborted) return [];
  const cached = lyricCache.get(url);
  if (cached && Date.now() < cached.expires) return cached.records;
  if (Date.now() < retryAfter) return [];
  const controller = new AbortController();
  const abort = () => controller.abort();
  const timer = setTimeout(abort, endpoint === 'search' ? 5000 : 3300);
  signal?.addEventListener('abort', abort, { once: true });
  try {
    const response = await fetch(url, { signal: controller.signal });
    if (response.status === 429) {
      const retry = Number(response.headers.get('Retry-After')) || 30;
      retryAfter = Date.now() + Math.min(retry, 120) * 1000;
    }
    if (!response.ok && response.status !== 404) return [];
    const data = response.ok ? await response.json() : [];
    const records: LyricRecord[] = (Array.isArray(data) ? data : [data])
      .filter(item => item && typeof (item.trackName || item.name) === 'string');
    if (lyricCache.size >= 160) {
      const oldest = lyricCache.keys().next().value;
      if (oldest) lyricCache.delete(oldest);
    }
    if (records.length) lyricCache.set(url, { records, expires: Date.now() + 600_000 });
    return records;
  } catch {
    return [];
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', abort);
  }
}

function distance(duration: number, other = 0) {
  return duration > 0 && other > 0 ? Math.abs(duration - other) : Infinity;
}

function artistMatch(track: SongIdentity, candidate = '') {
  const credits = [...(track.artists ?? []).map(artist => artist.name), ...track.artist.split(/,|&|\bfeat\.?\s|\bft\.?\s/i)];
  const names = candidate.replace(/\s[-–—|]\s(.+)$/, (suffix, appendedTitle) =>
    titleMatch(titleWithoutVersion(track.title), appendedTitle) === 1 ? '' : suffix,
  ).split(/,|&|\bfeat\.?\s|\bft\.?\s/i);
  return Math.max(0, ...credits.filter(credit => key(credit) && key(credit) !== 'unknown artist')
    .map(credit => Math.max(...names.map(name => titleMatch(credit.trim(), name.trim())))));
}

function recordingMatch(track: SongIdentity, record: LyricRecord) {
  const title = record.trackName || record.name || '';
  const matchedTitle = titleMatch(track.title, title);
  const credits = artistMatch(track, record.artistName);
  const sameAlbum = Boolean(key(track.album) && key(track.album) !== 'single' && key(track.album) === key(record.albumName));
  const difference = distance(track.duration, record.duration);
  const sameVersion = versions(track.title) === versions(title);
  if (matchedTitle < .84 || (credits < .84 && !(sameAlbum && matchedTitle === 1 && difference <= 3))) return null;
  // A different arrangement may share the lyrics, but its timestamps cannot drive playback.
  const timed = sameVersion && (difference <= Math.max(7, Math.min(12, track.duration * .035)) ||
    (difference === Infinity && sameAlbum && matchedTitle === 1 && credits === 1));
  return {
    timed,
    score: matchedTitle * 5 + credits * 2 + Number(sameAlbum) + Number(sameVersion) * .8 +
      Math.max(0, 1 - difference / 30),
  };
}

function trustedCandidate(track: SongIdentity, record: LyricRecord) {
  const match = recordingMatch(track, record);
  if (!match) return [];
  const candidate = asCandidate(record, match.timed);
  return candidate ? [{ candidate, score: match.score + Number(candidate.isSynced) * .7 }] : [];
}

async function catalogLyrics(track: Pick<SongIdentity, 'id' | 'title' | 'artist' | 'album' | 'duration'>, signal?: AbortSignal) {
  const songId = track.id.startsWith('js_') ? track.id.slice(3) : null;
  if (!songId) return null;
  const lines = plainLines(await saavnGetLyrics(songId, signal));
  return lines.length ? {
    id: track.id, trackName: track.title, artistName: track.artist, albumName: track.album,
    duration: track.duration, lines, isSynced: false,
  } : null;
}

async function searchLyricsByTitle(track: SongIdentity, signal?: AbortSignal): Promise<LyricLine[]> {
  const title = titleWithoutVersion(track.title);
  if (title.length < 2 || signal?.aborted || /\b(?:instrumental|karaoke)\b/i.test(versions(track.title))) return [];
  const results = await searchLyricsCandidates(title, { ...track, title }, signal);
  if (signal?.aborted) return [];
  const distinctiveTitle = new Set(words(title)).size >= 3;
  const unknownArtist = !key(track.artist) || /^(?:unknown(?: artist)?|various artists|n a)$/.test(key(track.artist));
  const fullTitle = lyricsSearchTitle(track.title);
  const alternateVersion = title !== fullTitle;
  const versionCredit = alternateVersion ? ` ${key(fullTitle.slice(title.length))} ` : '';
  const candidates = results.flatMap(candidate => {
    if (/\b(?:instrumental|karaoke)\b/i.test(versions(candidate.trackName))) return [];
    const titleScore = titleMatch(title, titleWithoutVersion(candidate.trackName));
    const creditedInTitle = candidate.artistName.split(/,|&|\bfeat\.?\s|\bft\.?\s/i).some(name => {
      const tokens = words(name);
      return tokens.length >= 2 && versionCredit.includes(` ${tokens.join(' ')} `);
    });
    const credits = creditedInTitle ? 1 : artistMatch(track, candidate.artistName);
    const durationDifference = distance(track.duration, candidate.duration);
    const closeDuration = durationDifference <= 12;
    const album = key(track.album);
    const sameAlbum = album !== '' && album !== 'single' && album === key(candidate.albumName);
    const record = {
      trackName: candidate.trackName, artistName: candidate.artistName,
      albumName: candidate.albumName, duration: candidate.duration,
    };
    const trusted = recordingMatch(track, record);
    const eligible = trusted || (titleScore >= .84 && (
      credits >= .84 || sameAlbum || (closeDuration && (unknownArtist || distinctiveTitle)) ||
      (alternateVersion && distinctiveTitle) ||
      (distinctiveTitle && !versions(candidate.trackName) && !candidate.isSynced)
    ));
    if (!eligible) return [];
    return [{
      candidate,
      timed: candidate.isSynced && trusted?.timed === true,
      score: titleScore * 5 + credits * 2 + Number(sameAlbum) + Math.max(0, 1 - durationDifference / 15) * .9 +
        Number(Boolean(trusted)) + Number(!versions(candidate.trackName)) * .15,
    }];
  }).sort((a, b) => b.score - a.score || Number(b.timed) - Number(a.timed));
  const best = candidates[0];
  if (!best) return [];
  return best.timed ? best.candidate.lines : best.candidate.lines.map(line => ({
    time: 0, text: line.text, unsynced: true,
  }));
}

export async function fetchLyricsForTrack(track: SongIdentity, signal?: AbortSignal): Promise<LyricLine[]> {
  if (track.lyrics?.length) return track.lyrics;
  const clean = lyricsSearchTitle(track.title) || track.title;
  const parts = clean.split(/\s+[-–—]\s+/);
  // Video titles often include the performer on either side of the song name.
  const title = parts.length === 2 && artistMatch(track, parts[0]) === 1 ? parts[1]
    : parts.length === 2 && artistMatch(track, parts[1]) === 1 ? parts[0] : clean;
  track = { ...track, title };
  const artist = track.artists?.[0]?.name || track.artist.split(',')[0]?.trim();
  const params: Record<string, string> = { track_name: title, artist_name: artist };
  if (track.album && key(track.album) !== 'single') params.album_name = track.album;
  if (track.duration > 0 && track.duration <= 3600) params.duration = String(Math.max(1, Math.round(track.duration)));
  const exact = artist ? await readLrc('get', params, signal) : [];
  const first = exact.flatMap(record => trustedCandidate(track, record))[0]?.candidate;
  const wanted = preferredScript();
  const fits = (item: LyricCandidate) => wanted === 'Original' || scriptOf(item.lines) === wanted;
  if ((first?.isSynced && fits(first)) || signal?.aborted) return signal?.aborted ? [] : first?.lines ?? [];
  const [broad, byTitle, byCredit, catalog] = await Promise.all([
    readLrc('search', { q: title }, signal),
    readLrc('search', { track_name: title }, signal),
    artist ? readLrc('search', { track_name: title, artist_name: artist }, signal) : [],
    catalogLyrics(track, signal),
  ]);
  if (signal?.aborted) return [];
  const ranked = [...broad, ...byTitle, ...byCredit].flatMap(record => trustedCandidate(track, record))
    .sort((a, b) => b.score - a.score);
  const options = [first, ...ranked.map(item => item.candidate), catalog].filter((item): item is LyricCandidate => !!item);
  const lines = options.find(item => item.isSynced && fits(item))?.lines ??
    options.find(item => item.isSynced)?.lines ??
    options.find(fits)?.lines ?? catalog?.lines ?? first?.lines ?? ranked[0]?.candidate.lines;
  if (lines?.length) return lines;
  if (!track.id.startsWith('js_') && artist) {
    // YouTube and local tracks can use JioSaavn text if the catalog has the same recording.
    const songs = await saavnSearchSongs(`${title} ${artist}`, 'medium', 6, signal);
    const matching = songs.flatMap(song => {
      const match = recordingMatch(track, {
        trackName: song.title, artistName: song.artist, albumName: song.album, duration: song.duration,
      });
      return match?.timed ? [{ song, score: match.score }] : [];
    }).sort((a, b) => b.score - a.score);
    if (matching[0]) {
      const catalogMatch = await catalogLyrics(matching[0].song, signal);
      if (signal?.aborted) return [];
      if (catalogMatch) return catalogMatch.lines;
    }
  }
  const linesByTitle = await searchLyricsByTitle(track, signal);
  if (linesByTitle.length || signal?.aborted || parts.length !== 2 || title !== clean || versions(clean)) return linesByTitle;
  // Uploaders often supply the channel as artist and put the real credits in the title.
  for (const [performer, song] of [parts, [...parts].reverse()]) {
    if (signal?.aborted) break;
    const hits = await readLrc('search', { track_name: song, artist_name: performer }, signal);
    const attributed = { ...track, title: song, artist: performer, artists: [] };
    const matches = hits.flatMap(record => trustedCandidate(attributed, record)).sort((a, b) => b.score - a.score);
    if (matches.length) return matches[0].candidate.lines;
  }
  return [];
}

export async function searchLyricsCandidates(
  query: string,
  track?: SongIdentity | null,
  signal?: AbortSignal,
  onPartial?: (results: LyricCandidate[]) => void,
): Promise<LyricCandidate[]> {
  const term = lyricsSearchTitle(query.trim())
    .replace(/(\p{Ll})(?=\p{Lu}\p{Ll})/gu, '$1 ')
    .replace(/\s+lyrics?$/i, '').trim();
  if (term.length < 2 || signal?.aborted) return [];
  const forCurrent = track && key(term) === key(lyricsSearchTitle(track.title));
  const terms = words(term);
  const lead = terms.length > 2 ? terms.slice(0, 2).join(' ') : '';
  const started = new Set<string>();
  const records: LyricRecord[] = [];
  const catalog: LyricCandidate[] = [];
  const collect = async (params: Record<string, string>) => {
    const id = new URLSearchParams(params).toString().toLowerCase();
    if (started.has(id) || signal?.aborted) return;
    started.add(id);
    records.push(...await readLrc('search', params, signal));
  };
  const relevance = (item: LyricCandidate) =>
    queryScore(term, item.trackName, item.artistName, item.albumName);
  const preferred = preferredScript();
  const rank = () => {
    const unique = new Map<string, LyricCandidate>();
    const candidates = [...records.flatMap(record => asCandidate(record) ?? []), ...catalog]
      .map(item => ({
        item,
        score: relevance(item) + (forCurrent && artistMatch(track, item.artistName) >= .84 ? .2 : 0),
      }))
      .filter(({ score }) => score >= .66)
      .sort((a, b) => b.score - a.score ||
        Number(b.item.isSynced) - Number(a.item.isSynced) ||
        (preferred === 'Original' ? 0 : Number(scriptOf(b.item.lines) === preferred) - Number(scriptOf(a.item.lines) === preferred)) ||
        (forCurrent ? distance(track.duration, a.item.duration) - distance(track.duration, b.item.duration) : 0));
    for (const { item } of candidates) {
      const artist = [...new Set(words(item.artistName))].sort().join(' ');
      // Group near-identical releases while preserving noticeably different versions.
      const recording = [key(item.trackName), artist, Math.round(item.duration / 10), scriptOf(item.lines), item.isSynced].join('|');
      if (!unique.has(recording)) unique.set(recording, item);
    }
    const matches = [...unique.values()].slice(0, 16);
    if (track && matches[0] && recordingMatch(track, matches[0])?.timed) {
      matches[0] = {...matches[0], bestMatch: true};
    }
    return matches;
  };

  const prefixes = [5, 4, 3].filter(n => n < terms.length).map(n => terms.slice(0, n).join(' '));
  const [ , , songsDirect, shorterPrefix, shorterLead ] = await Promise.all([
    collect({ q: term }),
    forCurrent ? collect({ track_name: lyricsSearchTitle(track.title) }) : Promise.resolve(),
    saavnSearchSongs(term, 'medium', 8, signal),
    prefixes[0] ? saavnSearchSongs(prefixes[0], 'medium', 6, signal) : Promise.resolve([]),
    lead ? saavnSearchSongs(lead, 'medium', 6, signal) : Promise.resolve([]),
  ]);
  const initial = rank();
  if (initial.length && !signal?.aborted) onPartial?.(initial);

  const matchingSongs = [...songsDirect, ...shorterPrefix, ...shorterLead]
    .filter(song => queryScore(term, song.title, song.artist, song.album) >= .71)
    .sort((a, b) => queryScore(term, b.title, b.artist, b.album) - queryScore(term, a.title, a.artist, a.album));

  if ((initial.length < 6 || matchingSongs.length > 0) && !signal?.aborted) {
    const anchors = [...new Set(lead ? terms.slice(0, 2) : terms)].filter(word => word.length >= 4)
      .sort((a, b) => b.length - a.length).slice(0, 2);
    const best = matchingSongs[0];
    const fromCurrent = forCurrent ? [track, ...matchingSongs] : matchingSongs;

    await Promise.all([
      ...prefixes.map(p => collect({ q: p })),
      lead ? collect({ track_name: lead }) : Promise.resolve(),
      ...anchors.filter(word => word !== term.toLowerCase()).map(word => collect({ track_name: word })),
      best ? collect({ track_name: lyricsSearchTitle(best.title) }) : Promise.resolve(),
      ...[...new Map(fromCurrent.map(song => [song.id, song])).values()].slice(0, 6)
        .map(async song => {
          const hit = await catalogLyrics({ ...song, album: song.album || '' }, signal);
          if (hit && !signal?.aborted) {
            catalog.push(hit);
            const live = rank();
            if (live.length) onPartial?.(live);
          }
        }),
    ]);
    const expanded = rank();
    if (expanded.length && !signal?.aborted) onPartial?.(expanded);
  }
  if (!rank().some(item => relevance(item) >= .88) && !signal?.aborted) {
    const [full, short] = await Promise.all([
      fetchSearchSuggestions(term, signal), lead ? fetchSearchSuggestions(lead, signal) : [],
    ]);
    const corrected = (suggestions: string[], source: string) => suggestions.map(lyricsSearchTitle)
      .find(value => key(value) !== key(source) && queryScore(source, value, '') >= .72);
    const next = corrected(full, term) || corrected(short, lead);
    if (next && !signal?.aborted) {
      const cleanNext = next.replace(/\s+lyrics?$/i, '');
      const [, sugSongs] = await Promise.all([
        collect({ q: cleanNext }),
        saavnSearchSongs(cleanNext, 'medium', 5, signal),
      ]);
      const matchingSug = sugSongs.filter(s => queryScore(term, s.title, s.artist, s.album) >= .71);
      await Promise.all(matchingSug.slice(0, 4).map(async song => {
        if (catalog.some(c => c.id === song.id)) return;
        const hit = await catalogLyrics({ ...song, album: song.album || '' }, signal);
        if (hit) catalog.push(hit);
      }));
    }
  }
  return signal?.aborted ? [] : rank();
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

