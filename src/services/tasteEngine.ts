// =========================================================
// VEENA — Listening Persona & Smart Playlist Engine
// Taste Vector from listening history → audiophile archetype
// =========================================================

import type { PersonaVector, SmartPlaylistType, ListeningSession, Playlist, Track } from '@/types/music';

// ---- Archetype definitions -----------------------------------------------

interface Archetype {
  name: string;
  description: string;
  match: (v: PersonaVector) => number; // 0–1 confidence
}

const ARCHETYPES: Archetype[] = [
  {
    name: 'Cosmic Melodic Voyager',
    description: 'You drift between genres like planets, drawn to texture and emotion over rhythm. Atmospheric, genre-fluid, deeply introspective.',
    match: (v) => blend([high(v.acousticness), high(v.valence), mid(v.energy), high(v.variety)]),
  },
  {
    name: 'Midnight Lo-Fi Dreamer',
    description: 'Your playlist after midnight: lo-fi beats, dusty samples, and blurred city lights. Low-tempo, warm, deeply consistent taste.',
    match: (v) => blend([low(v.energy), low(v.tempo), high(v.valence), low(v.variety)]),
  },
  {
    name: 'Bass Architecture Theorist',
    description: 'You feel music structurally. Sub-bass frequencies are your grammar; a perfect drop is a solved equation.',
    match: (v) => blend([high(v.energy), high(v.danceability), low(v.acousticness), high(v.tempo)]),
  },
  {
    name: 'Velvet Acoustic Purist',
    description: 'Lossless or nothing. You hear the room, the breath, the string vibration. Acoustic perfection is your religion.',
    match: (v) => blend([high(v.acousticness), low(v.danceability), mid(v.valence), low(v.variety)]),
  },
  {
    name: 'Kinetic Euphoria Engine',
    description: 'Everything in your library makes you move. High BPM, festival energy, and unstoppable momentum from first beat to last.',
    match: (v) => blend([high(v.energy), high(v.danceability), high(v.tempo), low(v.acousticness)]),
  },
  {
    name: 'Eclectic Genre Archaeologist',
    description: 'Your library spans six decades and twelve countries. You celebrate contrast. Every playlist is a curated exhibition.',
    match: (v) => blend([high(v.variety), mid(v.energy), mid(v.valence), mid(v.acousticness)]),
  },
  {
    name: 'Ambient Light Sculptor',
    description: 'You sculpt your environment with sound. Drones, ambient textures, and slow-moving harmonics are your palette.',
    match: (v) => blend([low(v.energy), low(v.danceability), low(v.tempo), mid(v.valence)]),
  },
];

// ---- Math helpers ---------------------------------------------------------

const high = (v: number) => v / 100;
const low = (v: number) => (100 - v) / 100;
const mid = (v: number) => 1 - Math.abs(v - 50) / 50;
const blend = (scores: number[]) => scores.reduce((s, v) => s + v, 0) / scores.length;

// ---- Persona computation --------------------------------------------------

export function computePersona(history: ListeningSession[]): PersonaVector {
  if (!history.length) {
    return {
      energy: 50, acousticness: 50, tempo: 50, valence: 50,
      danceability: 50, variety: 50,
      archetypeName: 'Undefined Listener',
      archetypeDescription: 'Play more music to discover your audiophile persona.',
    };
  }

  // Weight sessions by completion ratio (guard against zero totalWeight when all entries are 0)
  const rawTotalWeight = history.reduce((s, h) => s + (Number.isFinite(h.completionRatio) ? Math.max(0, h.completionRatio) : 0), 0);
  const useUniform = rawTotalWeight <= 0;
  const totalWeight = useUniform ? history.length : rawTotalWeight;
  const w = (n: number) => (useUniform ? 1 / totalWeight : Math.max(0, n) / totalWeight);

  // Simulate feature extraction from track metadata signals
  // (In production these come from audio analysis APIs; here we derive from duration + source)
  let energy = 0, acousticness = 0, tempo = 0, valence = 0, danceability = 0;
  const artistSet = new Set<string>();
  let genreVariety = 0;

  for (const session of history) {
    const weight = w(session.completionRatio);
    // Heuristic: longer track → more acoustic; lossless → energy
    const dur = session.durationPlayed;
    energy       += weight * (dur < 180 ? 70 : 50);
    acousticness += weight * (session.quality === 'lossless' ? 75 : 45);
    tempo        += weight * (dur < 150 ? 72 : 50);
    valence      += weight * 65; // neutral positive
    danceability += weight * (dur < 200 ? 68 : 50);
    artistSet.add(session.artist ?? '');
  }

  // Variety score from unique artists
  genreVariety = Math.min(100, (artistSet.size / Math.max(history.length, 1)) * 150);

  const v: Omit<PersonaVector, 'archetypeName' | 'archetypeDescription'> = {
    energy: clamp(energy),
    acousticness: clamp(acousticness),
    tempo: clamp(tempo),
    valence: clamp(valence),
    danceability: clamp(danceability),
    variety: clamp(genreVariety),
  };

  // Find best archetype
  let best = ARCHETYPES[0];
  let bestScore = 0;
  for (const a of ARCHETYPES) {
    const score = a.match(v as PersonaVector);
    if (score > bestScore) { bestScore = score; best = a; }
  }

  return {
    ...v,
    archetypeName: best.name,
    archetypeDescription: best.description,
  };
}

function clamp(v: number) {
  return Math.max(0, Math.min(100, Math.round(v)));
}

// ---- Smart Playlist generation -------------------------------------------

export function generateSmartPlaylist(
  type: SmartPlaylistType,
  history: ListeningSession[],
  allTracks: Track[]
): Playlist {
  const now = Date.now();
  const baseId = `smart_${type}_${now}`;

  // Get recently played track IDs for exclusion / seed
  const recentIds = history.slice(0, 20).map(h => h.trackId);

  let tracks: Track[] = [];
  const configs: Record<SmartPlaylistType, { title: string; desc: string; filter: (t: Track) => boolean }> = {
    daily_discovery: {
      title: 'Daily Discovery',
      desc: 'Handpicked for your taste today.',
      filter: (t) => !recentIds.includes(t.id),
    },
    midnight_flow: {
      title: 'Midnight Flow',
      desc: 'Slow, deep, and introspective.',
      filter: (t) => t.duration > 240,
    },
    high_energy: {
      title: 'High Energy',
      desc: 'Maximum kinetic output.',
      filter: (t) => t.duration < 240,
    },
    acoustic_sessions: {
      title: 'Acoustic Sessions',
      desc: 'Stripped back and pure.',
      filter: (t) => t.isLossless === true,
    },
    throwbacks: {
      title: 'Throwbacks',
      desc: 'Your favourite recurring tracks.',
      filter: (t) => recentIds.includes(t.id),
    },
  };

  const cfg = configs[type];
  tracks = allTracks.filter(cfg.filter).slice(0, 25);

  return {
    id: baseId,
    title: cfg.title,
    description: cfg.desc,
    tracks,
    createdAt: now,
    updatedAt: now,
    isSmartPlaylist: true,
    smartType: type,
  };
}

// ---- Persona dimensions label map ----------------------------------------

export const PERSONA_DIMENSIONS: Array<{ key: keyof Omit<PersonaVector, 'archetypeName' | 'archetypeDescription'>; label: string }> = [
  { key: 'energy',       label: 'Energy' },
  { key: 'acousticness', label: 'Acoustics' },
  { key: 'tempo',        label: 'Tempo' },
  { key: 'valence',      label: 'Positivity' },
  { key: 'danceability', label: 'Groove' },
  { key: 'variety',      label: 'Variety' },
];
