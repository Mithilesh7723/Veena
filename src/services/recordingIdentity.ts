type Recording = {
  id: string;
  isrc?: string;
  title: string;
  artist: string;
  duration?: number;
  artists?: { name: string }[];
};

const variantPatterns = {
  live: /\blive\b/u,
  remix: /\b(remix|extended mix|club mix|radio edit)\b/u,
  cover: /\bcover\b/u,
  acoustic: /\b(acoustic|unplugged)\b/u,
  lofi: /\b(lo fi|lofi|slowed|reverb|sped up)\b/u,
  instrumental: /\binstrumental\b/u,
  karaoke: /\bkaraoke\b/u,
  mashup: /\bmash\s?up\b/u,
  alternate: /\b(reprise|male version|female version|alternate version)\b/u,
};

const normalize = (value: string) => value.normalize('NFKC').toLowerCase()
  .replace(/[^\p{L}\p{M}\p{N}]+/gu, ' ').trim();

function identity(recording: Recording) {
  const title = normalize(recording.title
    .replace(/\s*[([]\s*(?:from\b|original (?:motion picture )?soundtrack\b|ost\b|remaster(?:ed)?\b|\d{4} remaster\b|official\b|lyrics?\b|audio\b|video\b)[^\])]*[\])]/gi, ' ')
    .replace(/\s*[-–—|]\s*(?:from\b|remaster(?:ed)?\b|\d{4} remaster\b|official\b|lyrics?\b|audio\b|video\b).*$/gi, '')
    .replace(/\s+(?:official (?:music )?video|official audio|lyrics? video|lyric video|full song)$/gi, ''));
  const markers = Object.entries(variantPatterns).filter(([, pattern]) => pattern.test(title))
    .map(([variant]) => variant).join(',');
  const credits = [...(recording.artists ?? []).map(credit => credit.name), ...recording.artist.split(/,|\s+&\s+|\s+feat\.?\s+|\s+ft\.?\s+/i)]
    .map(normalize).filter(Boolean);
  return { title, markers, credits };
}

/** Saved aliases preserve session exclusions when a provider changes the release or credit order. */
export function recordingAliases(recording: Recording): string[] {
  const { title, markers, credits } = identity(recording);
  const aliases = title ? [...new Set(credits)].map(credit => `recording:${title}:${markers}:${credit}`) : [];
  if (recording.isrc) aliases.push(`isrc:${recording.isrc}`);
  return aliases;
}

export function sameRecording(a: Recording, b: Recording) {
  if (a.id === b.id || (a.isrc && a.isrc === b.isrc)) return true;
  if ((a.duration ?? 0) > 0 && (b.duration ?? 0) > 0 && Math.abs(a.duration! - b.duration!) > 14) return false;
  const aliases = recordingAliases(a);
  return aliases.length > 0 && recordingAliases(b).some(alias => aliases.includes(alias));
}

export function distinctRecordings<T extends Recording>(tracks: readonly T[]): T[] {
  const result: T[] = [];
  for (const track of tracks) {
    if (!result.some(existing => sameRecording(track, existing))) result.push(track);
  }
  return result;
}
