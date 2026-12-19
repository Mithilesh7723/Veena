import type { ListeningSession, Track } from '@/types/music';
import type { SearchResult } from './musicApi';
import { buildListeningTaste, musicStyles, normalizeMusicLabel, radioCompatibility } from './musicRelevance';
import { sameRecording } from './recordingIdentity';

type Song = Pick<Track, 'title' | 'artist' | 'album' | 'genre'>;
const lead = (song: Song) => normalizeMusicLabel(song.artist.split(',')[0]);

// Keep radio-specific mood clues separate from home-page classification.
function describe(song: Song) {
  const text = [song.title, song.album, song.genre].join(' ');
  const mood = /\b(sad|heartbroken|heartbreak|break[ -]?up|melancholy|dard|tanhai|tanhaai|bewafa|judai|judaai|adhuri|adhoori)\b|दर्द|जुदाई|बेवफ़ा|तन्हाई/i.test(text)
    ? 'sad songs' : /\b(party|dancefloor|bhangra|workout)\b/i.test(text) ? 'dance' : '';
  return { ...song, genre: [song.genre, mood].join(' ') };
}

export function radioIntent(seed: Track, query: string) {
  const explicit = musicStyles(describe({ title: query, artist: '', album: '' }));
  const tags = musicStyles(describe(seed));
  const mood = ['sad', 'dance', 'romantic'].find(tag => explicit.some(s => s === tag))
    ?? ['sad', 'dance', 'romantic'].find(tag => tags.some(s => s === tag));
  const style = tags.find(s => ['devotional', 'ghazal', 'qawwali', 'classical', 'jazz', 'lofi'].includes(s));
  const context = [query, mood && mood + ' songs'].filter(Boolean).join(' ');
  const discovery = style || mood || explicit[0] || tags[0];
  return { context, search: discovery && discovery !== 'spoken'
    ? [seed.language, discovery, 'songs'].filter(Boolean).join(' ') : '' };
}

export function selectRadio(
  seed: Track, query: string, pools: SearchResult[][], history: ListeningSession[], liked: Track[],
  queue: Track[], slots: number, eligible: (hit: SearchResult) => boolean,
) {
  const { context } = radioIntent(seed, query);
  const anchor = describe(seed);
  anchor.genre += " " + context;
  const intent = musicStyles(anchor);
  const taste = buildListeningTaste(history, liked, []);
  const favorites = new Set(liked.map(track => track.id));
  // A previously enjoyed neighbour is useful even when both songs lack tags.
  const neighbours = new Set<string>();
  history.forEach((entry, i) => {
    if (entry.trackId !== seed.id || entry.durationPlayed < 30) return;
    for (const other of [history[i - 1], history[i + 1]]) {
      if (other && Math.abs(other.startedAt - entry.startedAt) < 600000 && other.completionRatio >= .65)
        neighbours.add(other.trackId);
    }
  });
  const candidates = new Map<string, { hit: SearchResult; score: number; artist: string }>();
  pools.forEach((pool, source) => {
    const seen = new Set<string>();
    pool.forEach((hit, rank) => {
      if (seen.has(hit.id) || (hit.duration > 0 && hit.duration < 45)) return;
      // Video searches also return entire compilations and looping ambience.
      if (hit.source === 'youtube' && (
        (hit.duration > Math.max(720, seed.duration * 1.75)) ||
        /\b(?:playlist|non[ -]?stop|jukebox|full album|best of|top \d+|\d+ hours?|compilation|back to back|monsoon vibes|songs collection|romantic hits|songs mix)\b/i.test(hit.title)
      )) return;
      seen.add(hit.id);
      const existing = candidates.get(hit.id);
      if (existing) { existing.score += .16; return; }
      const song = { ...describe(hit), language: hit.saavnId ? hit.genre : undefined };
      if (source === 2 && hit.source === 'youtube' && !hit.duration) return;
      if (!radioCompatibility(anchor, song, context) || !eligible(hit)) return;
      const tags = musicStyles(song);
      const matches = tags.filter(tag => intent.includes(tag));
      const affinity = tags.reduce((sum, tag) => sum + (taste.weights.get('style:' + tag) ?? 0), 0);
      const artist = lead(hit);
      const familiar = taste.weights.get('artist:' + artist) ?? 0;
      const genre = normalizeMusicLabel(seed.genre);
      const genreMatch = genre && genre !== normalizeMusicLabel(seed.language) && genre === normalizeMusicLabel(hit.genre);
      const score = [1, .88, .76][source] / (1 + rank / 55)
        + (matches.length ? .85 + .2 * (matches.length - 1) : 0)
        + (genreMatch ? .35 : 0) + .22 * Math.tanh(affinity / 4) + .08 * Math.tanh(familiar / 5)
        + (favorites.has(hit.id) ? .12 : 0) + (neighbours.has(hit.id) ? .30 : 0);
      candidates.set(hit.id, { hit, score, artist });
    });
  });
  const selected: SearchResult[] = [];
  const recent = queue.slice(-4).map(lead);
  while (selected.length < slots && candidates.size) {
    let best = -Infinity;
    let winner: SearchResult | undefined;
    for (const { hit, artist, score } of candidates.values()) {
      const repeats = artist ? recent.filter(a => a === artist).length : 0;
      const adjusted = score - .08 * repeats - (repeats && artist === recent.at(-1) ? .09 : 0);
      if (adjusted > best) { best = adjusted; winner = hit; }
    }
    if (!winner) break;
    candidates.delete(winner.id);
    const choice = winner;
    if (selected.some(track => sameRecording(track, choice))) continue;
    selected.push(winner);
    recent.push(lead(winner));
    if (recent.length > 4) recent.shift();
  }
  return selected;
}
