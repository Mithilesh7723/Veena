import { Capacitor } from '@capacitor/core';
import type { AudioQuality, Playlist, Track } from '@/types/music';
import { mediaNotificationService } from '@/services/mediaNotification';
import { buildTrack, searchInnerTube } from '@/services/musicApi';
import { saavnSearchSongs, VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';
import { savePlaylist } from '@/services/offlineStorage';

export interface ImportedPlaylistItem {
  title: string;
  artist: string;
  videoId?: string;
  durationSec?: number;
  artworkUrl?: string;
}

export interface ImportedPlaylistMeta {
  ok: boolean;
  source: 'spotify' | 'youtube';
  title: string;
  artworkUrl: string;
  tracks: ImportedPlaylistItem[];
  error?: string;
}

export interface ImportProgress {
  processed: number;
  matched: number;
  total: number;
  currentTitle: string;
}

export async function fetchExternalPlaylistMeta(rawUrl: string): Promise<ImportedPlaylistMeta> {
  const url = rawUrl.trim();
  if (!url) throw new Error('Please paste a Spotify or YouTube Music playlist URL');

  if (Capacitor.isNativePlatform()) {
    const port = await mediaNotificationService.getLocalMediaPort();
    if (!port) throw new Error('Local media service unavailable');
    const res = await fetch(`http://127.0.0.1:${port}/import-playlist?url=${encodeURIComponent(url)}`);
    const data = await res.json();
    if (!res.ok || !data?.ok) {
      throw new Error(data?.error || 'Could not read playlist from URL');
    }
    return data as ImportedPlaylistMeta;
  }

  // Web / preview path via dev/party server proxy
  const res = await fetch(`/api/import-playlist?url=${encodeURIComponent(url)}`);
  const data = await res.json().catch(() => null);
  if (!res.ok || !data?.ok) {
    throw new Error(data?.error || 'Playlist import requires a public Spotify or YouTube link');
  }
  return data as ImportedPlaylistMeta;
}

const normTitle = (s: string) =>
  (s || '')
    .toLowerCase()
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/[^a-z0-9\u0900-\u097f]+/g, ' ')
    .trim();

const isCloseMatch = (wantTitle: string, gotTitle: string) => {
  const a = normTitle(wantTitle);
  const b = normTitle(gotTitle);
  if (!a || !b) return false;
  if (a === b || b.includes(a) || a.includes(b)) return true;
  const wordsA = a.split(' ').filter((w) => w.length > 2);
  const wordsB = new Set(b.split(' ').filter((w) => w.length > 2));
  if (!wordsA.length) return false;
  return wordsA.filter((w) => wordsB.has(w)).length / wordsA.length >= 0.55;
};

async function matchSingleImportedTrack(
  item: ImportedPlaylistItem,
  quality: AudioQuality
): Promise<Track | null> {
  const cleanTitle = item.title
    .replace(/\([^)]*\)|\[[^\]]*\]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  const primaryArtist = (item.artist || '')
    .split(',')[0]
    .replace(/feat\..*/i, '')
    .trim();
  const query = `${cleanTitle || item.title} ${primaryArtist}`.trim();

  // 1. Prefer high-res studio JioSaavn full-song match (> 45s, never 30s previews)
  try {
    const hits = await saavnSearchSongs(query, quality, 5);
    const hit = hits.find(
      (cand) =>
        (!cand.duration || cand.duration > 45) &&
        (isCloseMatch(cleanTitle || item.title, cand.title) || isCloseMatch(item.title, cand.title))
    );
    if (hit) {
      return await buildTrack(hit, quality);
    }
  } catch {}

  // 2. Fallback to known YouTube Music videoId from imported playlist
  if (item.videoId) {
    return await buildTrack(
      {
        id: `yt_${item.videoId}`,
        title: item.title,
        artist: item.artist || 'YouTube Music',
        album: 'Imported Playlist',
        artworkUrl: item.artworkUrl || `https://i.ytimg.com/vi/${item.videoId}/sddefault.jpg`,
        duration: item.durationSec || 210,
        source: 'youtube',
        ytVideoId: item.videoId,
      },
      quality
    );
  }

  // 3. Fallback search on YouTube Music for Spotify-only tracks
  try {
    const ytHits = await searchInnerTube(query);
    const yt = ytHits.find((cand) => cand.ytVideoId) || ytHits[0];
    if (yt) {
      return await buildTrack(yt, quality);
    }
  } catch {}

  return null;
}

export async function importExternalPlaylist(
  meta: ImportedPlaylistMeta,
  customTitle: string,
  quality: AudioQuality = 'lossless',
  onProgress?: (p: ImportProgress) => void
): Promise<Playlist> {
  const sourceItems = meta.tracks.slice(0, 60);
  const resolvedTracks: Track[] = [];
  let processed = 0;

  // Resolve in batches of 4 so UI updates smoothly without throttling APIs
  const batchSize = 4;
  for (let i = 0; i < sourceItems.length; i += batchSize) {
    const slice = sourceItems.slice(i, i + batchSize);
    const results = await Promise.all(slice.map((item) => matchSingleImportedTrack(item, quality)));
    for (let j = 0; j < slice.length; j++) {
      processed += 1;
      const tr = results[j];
      if (tr) resolvedTracks.push(tr);
      onProgress?.({
        processed,
        matched: resolvedTracks.length,
        total: sourceItems.length,
        currentTitle: slice[j].title,
      });
    }
  }

  const finalTitle = customTitle.trim() || meta.title || 'Imported Playlist';
  const sourceLabel = meta.source === 'spotify' ? 'Spotify' : 'YouTube Music';
  const playlist: Playlist = {
    id: `pl_imp_${Date.now()}`,
    title: finalTitle,
    description: `Imported from ${sourceLabel} (${resolvedTracks.length} songs)`,
    artworkUrl: meta.artworkUrl || resolvedTracks[0]?.artworkUrl || VEENA_DEFAULT_ARTWORK,
    tracks: resolvedTracks,
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };

  await savePlaylist(playlist);
  return playlist;
}
