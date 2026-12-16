import type { ListeningSession } from '@/types/music';

type MusicMetadata = {
  title: string;
  artist?: string;
  album?: string;
  language?: string;
  genre?: string;
};

const styles = {
  devotional: /\b(bhajans?|bhakti|devotional|aarti|arti|chalisa|mantras?|kirtan|stotram|gospel|sukhmani|gurbani|shabad|jaikara|maiya ke|chhath|jai shree|jai shri|bol bam|hanuman chalisa|kanwar geet|mata ki bhetein|shiv tandav|hare krishna|krishna naam|jai (?:jai )?(?:shri |shree )?ram|ram siya ram|ram dhun|durga puja)\b|भजन|आरती|चालीसा|मंत्र|छठ/i,
  ghazal: /\bghazals?\b|ग़ज़ल|गजल/i,
  qawwali: /\bqaww?alis?\b|कव्वाली/i,
  romantic: /\b(romantic|romance|love songs?|love ballads?)\b|प्रेम गीत/i,
  sad: /\b(sad songs?|sad version|heartbreak|breakup songs?)\b/i,
  dance: /\b(dance|party songs?|party mix|workout|club mix|edm)\b/i,
  hiphop: /\b(hip[ -]?hop|desi rap|punjabi rap|rap songs?|trap music)\b/i,
  classical: /\b(classical|hindustani raag|carnatic|raga)\b/i,
  jazz: /\bjazz\b/i,
  lofi: /\b(lo[ -]?fi|slowed\s*(?:and|\+|&)\s*reverb)\b/i,
  spoken: /\b(podcast|audiobook|stand[- ]up comedy|karaoke|nursery rhymes?)\b/i,
  remix: /\b(remix|mash[ -]?up|megamix)\b/i,
};

type Style = keyof typeof styles;

export const normalizeMusicLabel = (text = '') => text.normalize('NFKC').toLowerCase().trim();

export function musicStyles(track: MusicMetadata, context = ''): Style[] {
  const title = track.title.replace(/\s*\(From [^)]+\)/gi, '');
  const text = [title, track.album, track.genre, context].filter(Boolean).join(' ');
  return (Object.keys(styles) as Style[]).filter(style => styles[style].test(text));
}

const languageHint = /\b(hindi|english|bhojpuri|punjabi|haryanvi|tamil|telugu|marathi|bengali|malayalam|kannada|gujarati|rajasthani|urdu|odia|assamese)\s+(?:songs?|music|bhajans?|ghazals?|rap|hip hop|hits|dance)\b/i;

function musicLanguage(track: MusicMetadata) {
  return normalizeMusicLabel(track.language || [track.title, track.album].join(' ').match(languageHint)?.[1]);
}

const protectedStyles: Style[] = ['devotional', 'ghazal', 'qawwali', 'classical', 'jazz', 'lofi', 'spoken', 'remix'];

export function radioCompatibility(seed: MusicMetadata, candidate: MusicMetadata, context = '') {
  const anchorLanguage = musicLanguage(seed);
  const candidateLanguage = musicLanguage(candidate);
  if (anchorLanguage && candidateLanguage && anchorLanguage !== candidateLanguage) return 0;

  const anchor = musicStyles(seed);
  const fromQuery = musicStyles({ title: context });
  if (!anchor.length) anchor.push(...fromQuery);
  const next = musicStyles(candidate);
  if (protectedStyles.some(style => next.includes(style) && !anchor.includes(style))) return 0;
  if (anchor.some(style => protectedStyles.includes(style) && style !== 'remix' && !next.includes(style))) return 0;
  if ((anchor.includes('dance') && (next.includes('sad') || next.includes('romantic'))) ||
      (anchor.some(style => style === 'romantic' || style === 'sad') && next.includes('dance'))) return 0;
  if (anchor.length && next.length && !next.some(style => anchor.includes(style))) return 0;

  const sharedAlbum = seed.album && candidate.album && normalizeMusicLabel(seed.album) === normalizeMusicLabel(candidate.album)
    && !/^(youtube music|unknown album|single)$/i.test(seed.album);
  if (next.some(style => anchor.includes(style))) return 1.8;
  if (sharedAlbum) return 1.6;
  return anchor.length ? 0.65 : 1;
}

export const FEED_ROTATION_MS = 4 * 60 * 60 * 1000;
export const recommendationWindow = (now = Date.now()) => Math.floor(now / FEED_ROTATION_MS);

type Taste = ReturnType<typeof buildListeningTaste>;

export function buildListeningTaste(
  history: ListeningSession[],
  liked: MusicMetadata[],
  languages: string[],
  now = Date.now(),
) {
  const allowed = new Set(languages.map(normalizeMusicLabel));
  const weights = new Map<string, number>();
  const recentlyPlayed = new Set<string>();
  const learned = new Map<string, number>();
  const currentHour = new Date(now).getHours();
  const add = (track: MusicMetadata, weight: number) => {
    const labels = [
      ...(track.artist ?? '').split(',').filter(Boolean).map(name => 'artist:' + normalizeMusicLabel(name)),
      ...musicStyles(track).map(style => 'style:' + style),
      ...(track.language ? ['language:' + normalizeMusicLabel(track.language)] : []),
    ];
    for (const label of labels) weights.set(label, (weights.get(label) ?? 0) + weight);
  };

  liked.forEach(track => add(track, 4));
  for (const session of history) {
    const track = session.track ?? { title: session.trackTitle, artist: session.artist };
    const ageDays = Math.max(0, now - session.startedAt) / 86_400_000;
    if (ageDays < 1 && session.durationPlayed >= 10) recentlyPlayed.add(normalizeMusicLabel(track.title));
    const hour = new Date(session.startedAt).getHours();
    const hourGap = Math.abs(hour - currentHour);
    const sameTime = Math.min(hourGap, 24 - hourGap) <= 2;
    const engaged = session.durationPlayed >= 30 || session.completionRatio >= 0.6;
    const isAutoplay = session.track?.queueOrigin === 'autoplay';
    const strength = engaged ? 0.8 + session.completionRatio : session.durationPlayed < 10 ? -0.35 : 0;
    add(track, strength * Math.exp(-ageDays / 28) * (sameTime ? 1.25 : 1) * (isAutoplay ? 0.35 : 1));
    const language = musicLanguage(track);
    if (language && engaged && !isAutoplay) learned.set(language, (learned.get(language) ?? 0) + 1);
  }
  for (const [language, count] of learned) {
    if (count >= 2) allowed.add(language);
  }
  return { allowed, weights, recentlyPlayed, window: recommendationWindow(now) };
}

type FeedItem = MusicMetadata & { id: string; subtitle?: string; saavnId?: string };

export function feedLanguageAllowed(item: FeedItem, taste: Taste) {
  const language = musicLanguage({ ...item, language: item.language ?? (item.saavnId ? item.genre : undefined) });
  return !language || !taste.allowed.size || taste.allowed.has(language);
}

function rotationScore(id: string, window: number) {
  let hash = 2166136261;
  for (const char of window + ':' + id) hash = Math.imul(hash ^ char.charCodeAt(0), 16777619);
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x45d9f3b);
  return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
}

export function rankDiscovery<T extends FeedItem>(
  items: T[], taste: Taste, recentExposure?: ReadonlyMap<string, number>,
): T[] {
  const ranked = items.filter(item => feedLanguageAllowed(item, taste)).map((item, index) => {
    const language = musicLanguage({ ...item, language: item.language ?? (item.saavnId ? item.genre : undefined) });
    const artists = (item.artist ?? item.subtitle ?? '').split(',').map(normalizeMusicLabel);
    const artistWeight = artists.reduce((best, name) => Math.max(best, taste.weights.get('artist:' + name) ?? 0), -2);
    const styleWeight = musicStyles(item).reduce((sum, style) => sum + (taste.weights.get('style:' + style) ?? 0), 0);
    const languageWeight = taste.weights.get('language:' + language) ?? 0;
    const affinity = Math.min(3, artistWeight * 0.25 + styleWeight * 0.12 + languageWeight * 0.08);
    const recencyPenalty = taste.recentlyPlayed.has(normalizeMusicLabel(item.title)) ? 1.4 : 0;
    const freshness = rotationScore(item.id, taste.window) + 0.35 / (1 + index / 5) -
      recencyPenalty - (recentExposure?.get(item.id) ?? 0);
    return { item, affinity, freshness };
  });
  ranked.sort((a, b) => (b.affinity + b.freshness) - (a.affinity + a.freshness));
  const discovery = ranked.filter(entry => entry.affinity < 0.65).sort((a, b) => b.freshness - a.freshness);
  const seen = new Set<string>();
  const result: T[] = [];
  let familiarIndex = 0;
  let discoveryIndex = 0;
  while (result.length < ranked.length) {
    let entry;
    if (result.length % 4 === 3) {
      while (discoveryIndex < discovery.length && seen.has(discovery[discoveryIndex].item.id)) discoveryIndex++;
      entry = discovery[discoveryIndex++];
    }
    if (!entry) {
      while (familiarIndex < ranked.length && seen.has(ranked[familiarIndex].item.id)) familiarIndex++;
      entry = ranked[familiarIndex++];
    }
    if (!entry) break;
    seen.add(entry.item.id);
    result.push(entry.item);
  }
  return result;
}
