// =========================================================
// VEENA — Music types & interfaces
// =========================================================

export type AudioQuality = 'low' | 'medium' | 'high' | 'lossless';

export interface AudioQualitySpec {
  id: AudioQuality;
  label: string;
  bitrate: string;
  sampleRate: string;
  bitDepth: string;
  badge: string;
  badgeColor: string;
  description: string;
}

export const AUDIO_QUALITY_SPECS: Record<AudioQuality, AudioQualitySpec> = {
  low: {
    id: 'low',
    label: 'Low',
    bitrate: '96 kbps',
    sampleRate: '44.1 kHz',
    bitDepth: '16-bit',
    badge: '96k',
    badgeColor: 'text-zinc-400',
    description: 'Saves data. Good for background listening.',
  },
  medium: {
    id: 'medium',
    label: 'Medium',
    bitrate: '160 kbps',
    sampleRate: '44.1 kHz',
    bitDepth: '16-bit',
    badge: '160k',
    badgeColor: 'text-zinc-300',
    description: 'Balanced quality and data usage.',
  },
  high: {
    id: 'high',
    label: 'High',
    bitrate: '320 kbps AAC',
    sampleRate: '44.1 / 48 kHz',
    bitDepth: '16-bit',
    badge: '320k AAC',
    badgeColor: 'text-white/70',
    description: 'High Quality AAC/M4A. Crisp full-spectrum streaming.',
  },
  lossless: {
    id: 'lossless',
    label: 'Lossless & Studio Master',
    bitrate: '24-bit Lossless / 320k Master',
    sampleRate: '48 / 96 / 192 kHz',
    bitDepth: '24-bit',
    badge: 'LOSSLESS',
    badgeColor: 'text-[#FA2D48]',
    description: 'Uses native lossless files when available & 320k Studio Master + Flare DSP.',
  },
};

export function getQualityPillLabel(quality: AudioQuality, formatBadge?: string): string {
  if (formatBadge) {
    if (/live/i.test(formatBadge)) return 'LIVE';
    if (/flac|wav|alac|aiff/i.test(formatBadge)) {
      return formatBadge.toUpperCase();
    }
    if (/opus|m4a|131k|128k/i.test(formatBadge)) {
      return formatBadge.toUpperCase();
    }
  }
  if (quality === 'low') return 'LOW';
  if (quality === 'medium') return 'MED';
  if (quality === 'high') return 'HIGH';
  if (formatBadge && /(96k|160k)/i.test(formatBadge)) {
    return formatBadge.toUpperCase();
  }
  return 'LOSSLESS';
}

export interface LosslessSpec {
  sampleRate: 48000 | 96000 | 192000;
  label: '48 kHz' | '96 kHz' | '192 kHz';
  bitDepth: 24;
}

export type RepeatMode = 'none' | 'one' | 'all';

export interface ArtistRef {
  id?: string;
  name: string;
  image?: string;
}

export interface Track {
  assistantSource?: string;
  genre?: string;
  language?: string;
  id: string;
  isrc?: string;
  title: string;
  artist: string;
  artistId?: string;
  artists?: ArtistRef[];
  vocalists?: string[];
  composers?: string[];
  album: string;
  duration: number; // seconds
  artworkUrl: string;
  streamUrl?: string;
  backupStreamUrls?: string[];
  offlineBlob?: string; // IndexedDB key
  isLossless?: boolean;
  losslessSpec?: LosslessSpec;
  quality?: AudioQuality;
  lyrics?: LyricLine[];
  ytVideoId?: string;
  source: 'youtube' | 'lossless' | 'local';
  formatBadge?: string;
  has320kbps?: boolean;
  fileSize?: number;
  dateAdded?: number;
  queueOrigin?: 'context' | 'play_next' | 'added' | 'autoplay';
}

export function isLiveRadioTrack(track?: Pick<Track, 'formatBadge' | 'duration' | 'source' | 'ytVideoId'> | null) {
  return !!track && (/\blive\b/i.test(track.formatBadge || '') ||
    (track.duration === 0 && track.source !== 'local' && !track.ytVideoId));
}

export interface LyricWord {
  time: number; // seconds
  text: string;
}

export interface LyricLine {
  time: number; // seconds
  text: string;
  words?: LyricWord[];
  unsynced?: true;
}

export interface Album {
  id: string;
  title: string;
  artist: string;
  artworkUrl: string;
  year: number;
  tracks: Track[];
  isLossless?: boolean;
  losslessSpec?: LosslessSpec;
  genre?: string;
  label?: string;
}

export interface Playlist {
  id: string;
  title: string;
  description?: string;
  artworkUrl?: string;
  tracks: Track[];
  createdAt: number;
  updatedAt: number;
  isOfflineReady?: boolean;
  isSmartPlaylist?: boolean;
  smartType?: SmartPlaylistType;
}

export type SmartPlaylistType =
  | 'daily_discovery'
  | 'midnight_flow'
  | 'high_energy'
  | 'acoustic_sessions'
  | 'throwbacks';

export interface PlayerState {
  currentTrack: Track | null;
  queue: Track[];
  queueIndex: number;
  isPlaying: boolean;
  progress: number; // 0–1
  volume: number; // 0–1
  isMuted: boolean;
  shuffle: boolean;
  repeat: RepeatMode;
  quality: AudioQuality;
  losslessHz: 48000 | 96000 | 192000;
  isBuffering: boolean;
}

export interface PersonaVector {
  energy: number; // 0–100
  acousticness: number;
  tempo: number;
  valence: number;
  danceability: number;
  variety: number;
  archetypeName: string;
  archetypeDescription: string;
}

export interface ListeningSession {
  track?: Track;
  trackId: string;
  trackTitle: string;
  artist: string;
  startedAt: number;
  durationPlayed: number; // seconds
  completionRatio: number; // 0–1
  quality: AudioQuality;
}

export interface PartyRoom {
  code: string; // 6-digit
  hostId: string;
  hostName: string;
  peers: PartyPeer[];
  currentTrack: Track | null;
  isPlaying: boolean;
  position: number;
  serverTime: number;
  djDemocracy?: boolean;
  queue?: Track[];
  currentTrackIndex?: number;
  playback?: {
    isPlaying: boolean;
    position: number;
    anchorServerTime: number;
  };
}

export interface PartyPeer {
  id: string;
  name: string;
  lagMs: number;
  driftMs: number;
  connected: boolean;
  isHost?: boolean;
}

export interface AetheriaLibrary {
  playlists: Playlist[];
  likedTracks: Track[];
  listeningHistory: ListeningSession[];
  persona: PersonaVector | null;
  settings: AetheriaSettings;
  audiophileId: string;
  createdAt: number;
  updatedAt: number;
}

export interface AetheriaSettings {
  quality: AudioQuality;
  losslessHz: 48000 | 96000 | 192000;
  crossfade: number; // 0–12 seconds
  gapless: boolean;
  eqEnabled: boolean;
  eqBands: number[]; // 6 values, -12 to +12 dB
  eqPreset: EqPreset;
  partyName: string;
  visualizerMode: 'wave' | 'spectrum' | 'orb';
}

export type EqPreset = 'flat' | 'bass_boost' | 'acoustic' | 'vocal' | 'electronic' | 'rock' | 'jazz' | 'custom';
