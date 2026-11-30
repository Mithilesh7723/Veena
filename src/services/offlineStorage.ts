// =========================================================
// VEENA — Offline Storage (IndexedDB)
// Download tracks and playlists for offline playback
// =========================================================

import type { Track, Playlist, AetheriaLibrary, AetheriaSettings, PersonaVector, ListeningSession } from '@/types/music';

const DB_NAME = 'veena_db';
const DB_VERSION = 1;

const STORES = {
  TRACKS: 'offline_tracks',
  BLOBS: 'audio_blobs',
  PLAYLISTS: 'playlists',
  LIBRARY: 'library',
  HISTORY: 'history',
  SETTINGS: 'settings',
} as const;

export interface DownloadProgress {
  trackId: string;
  trackTitle: string;
  loaded: number;
  total: number;
  percent: number;
  done: boolean;
  error?: string;
}

type ProgressCallback = (p: DownloadProgress) => void;

// ---- DB Init ---------------------------------------------------------------

let _db: IDBDatabase | null = null;

function openDb(): Promise<IDBDatabase> {
  if (_db) return Promise.resolve(_db);
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'id' });
        }
      }
    };
    req.onsuccess = () => { _db = req.result; resolve(_db); };
    req.onerror = () => reject(req.error);
  });
}

function tx(storeName: string, mode: IDBTransactionMode = 'readonly') {
  return openDb().then(db => db.transaction(storeName, mode).objectStore(storeName));
}

function idbGet<T>(store: string, key: string): Promise<T | undefined> {
  return tx(store).then(s => new Promise((res, rej) => {
    const r = s.get(key);
    r.onsuccess = () => res(r.result as T);
    r.onerror = () => rej(r.error);
  }));
}

function idbPut(store: string, value: object): Promise<void> {
  return tx(store, 'readwrite').then(s => new Promise((res, rej) => {
    const r = s.put(value);
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
  }));
}

function idbDelete(store: string, key: string): Promise<void> {
  return tx(store, 'readwrite').then(s => new Promise((res, rej) => {
    const r = s.delete(key);
    r.onsuccess = () => res();
    r.onerror = () => rej(r.error);
  }));
}

function idbGetAll<T>(store: string): Promise<T[]> {
  return tx(store).then(s => new Promise((res, rej) => {
    const r = s.getAll();
    r.onsuccess = () => res(r.result as T[]);
    r.onerror = () => rej(r.error);
  }));
}

// ---- Download Track & Progress System --------------------------------------

type DownloadListener = (progressMap: Map<string, DownloadProgress>) => void;
const downloadListeners = new Set<DownloadListener>();
const activeDownloadsMap = new Map<string, DownloadProgress>();

export function subscribeToDownloads(listener: DownloadListener): () => void {
  downloadListeners.add(listener);
  listener(new Map(activeDownloadsMap));
  return () => {
    downloadListeners.delete(listener);
  };
}

function notifyDownloads() {
  const snapshot = new Map(activeDownloadsMap);
  downloadListeners.forEach(cb => {
    try {
      cb(snapshot);
    } catch {}
  });
}

export async function downloadTrack(
  track: Track,
  onProgress?: ProgressCallback
): Promise<void> {
  if (!track.streamUrl) throw new Error('No stream URL');

  activeDownloadsMap.set(track.id, {
    trackId: track.id,
    trackTitle: track.title,
    loaded: 0,
    total: 0,
    percent: 0,
    done: false,
  });
  notifyDownloads();

  try {
    const response = await fetch(track.streamUrl);
    if (!response.ok) throw new Error('Fetch failed: ' + response.status);

    const total = Number(response.headers.get('content-length') ?? 0);
    const reader = response.body?.getReader();
    if (!reader) throw new Error('Stream unavailable');

    const chunks: Uint8Array[] = [];
    let loaded = 0;

    while (true) {
      const { done, value } = await reader.read();
      if (done) break;
      chunks.push(value);
      loaded += value.length;
      const percent = total ? Math.min(99, Math.round((loaded / total) * 100)) : Math.min(99, Math.round((loaded / (4 * 1024 * 1024)) * 100));
      const prog: DownloadProgress = {
        trackId: track.id,
        trackTitle: track.title,
        loaded,
        total,
        percent,
        done: false,
      };
      activeDownloadsMap.set(track.id, prog);
      notifyDownloads();
      onProgress?.(prog);
    }

    const blob = new Blob(chunks, { type: 'audio/mpeg' });
    const objectUrl = URL.createObjectURL(blob);

    // Store the blob reference and metadata
    await idbPut(STORES.TRACKS, { ...track, offlineBlob: objectUrl, downloadedAt: Date.now() });
    await idbPut(STORES.BLOBS, { id: track.id, blob, downloadedAt: Date.now() });

    onProgress?.({ trackId: track.id, trackTitle: track.title, loaded, total, percent: 100, done: true });
  } finally {
    activeDownloadsMap.delete(track.id);
    notifyDownloads();
  }
}

export async function downloadPlaylist(
  playlist: Playlist,
  onProgress?: (trackProgress: DownloadProgress, overall: number) => void
): Promise<void> {
  let done = 0;
  for (const track of playlist.tracks) {
    await downloadTrack(track, (p) => {
      onProgress?.(p, Math.round((done + p.percent / 100) / playlist.tracks.length * 100));
    }).catch(() => {});
    done++;
  }
  // Mark playlist as offline-ready
  await savePlaylist({ ...playlist, isOfflineReady: true });
}

export async function isTrackDownloaded(trackId: string): Promise<boolean> {
  const t = await idbGet<Track>(STORES.TRACKS, trackId);
  return !!t && !!(t as Track & { downloadedAt?: number }).downloadedAt;
}

export async function getOfflineTrack(trackId: string): Promise<Track | undefined> {
  return idbGet<Track>(STORES.TRACKS, trackId);
}

export async function getAllOfflineTracks(): Promise<Track[]> {
  return idbGetAll<Track>(STORES.TRACKS);
}

export async function deleteOfflineTrack(trackId: string): Promise<void> {
  await idbDelete(STORES.TRACKS, trackId);
  await idbDelete(STORES.BLOBS, trackId);
}

export async function toggleDownloadTrack(
  track: Track,
  onProgress?: ProgressCallback
): Promise<boolean> {
  const downloaded = await isTrackDownloaded(track.id);
  if (downloaded) {
    await deleteOfflineTrack(track.id);
    return false;
  } else {
    await downloadTrack(track, onProgress);
    return true;
  }
}

// ---- Playlist CRUD ---------------------------------------------------------

export async function savePlaylist(playlist: Playlist): Promise<void> {
  await idbPut(STORES.PLAYLISTS, { ...playlist, updatedAt: Date.now() });
}

export async function getPlaylist(id: string): Promise<Playlist | undefined> {
  return idbGet<Playlist>(STORES.PLAYLISTS, id);
}

export async function getAllPlaylists(): Promise<Playlist[]> {
  return idbGetAll<Playlist>(STORES.PLAYLISTS);
}

export async function deletePlaylist(id: string): Promise<void> {
  await idbDelete(STORES.PLAYLISTS, id);
}

export async function deduplicateQueuePlaylists(): Promise<void> {
  const playlists = await getAllPlaylists();
  const queuePlaylists = playlists.filter(p => 
    p.title.startsWith('Queue (') || 
    p.id.startsWith('pl_queue_') || 
    (p.description && p.description.includes('saved from playback queue'))
  );
  if (queuePlaylists.length <= 1) return;

  // Sort by updatedAt descending, keep the most recent one and delete older duplicates
  queuePlaylists.sort((a, b) => (b.updatedAt || 0) - (a.updatedAt || 0));
  for (let i = 1; i < queuePlaylists.length; i++) {
    await deletePlaylist(queuePlaylists[i].id);
  }
}

// ---- Liked Songs & Track Association --------------------------------------

export const LIKED_PLAYLIST_ID = 'pl_liked_songs';

export async function getLikedPlaylist(): Promise<Playlist> {
  const existing = await getPlaylist(LIKED_PLAYLIST_ID);
  if (existing) return existing;
  const initial: Playlist = {
    id: LIKED_PLAYLIST_ID,
    title: 'Liked Songs',
    description: 'Favorite saved tracks',
    artworkUrl: 'https://images.unsplash.com/photo-1514525253161-7a46d19cd819?w=500&fit=crop&q=80',
    tracks: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await savePlaylist(initial);
  return initial;
}

export async function toggleLikeTrack(track: Track): Promise<boolean> {
  const pl = await getLikedPlaylist();
  const exists = pl.tracks.some(t => t.id === track.id);
  let updatedTracks: Track[];
  let isNowLiked: boolean;
  if (exists) {
    updatedTracks = pl.tracks.filter(t => t.id !== track.id);
    isNowLiked = false;
  } else {
    updatedTracks = [track, ...pl.tracks];
    isNowLiked = true;
  }
  await savePlaylist({
    ...pl,
    tracks: updatedTracks,
    artworkUrl: track.artworkUrl || pl.artworkUrl,
    updatedAt: Date.now(),
  });
  return isNowLiked;
}

export async function getAllLikedTrackIds(): Promise<Set<string>> {
  const pl = await getLikedPlaylist();
  return new Set(pl.tracks.map(t => t.id));
}

export async function addTrackToPlaylist(playlistId: string, track: Track): Promise<void> {
  const pl = await getPlaylist(playlistId);
  if (!pl) return;
  if (pl.tracks.some(t => t.id === track.id)) return;
  await savePlaylist({
    ...pl,
    tracks: [...pl.tracks, track],
    updatedAt: Date.now(),
  });
}

export async function removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
  const pl = await getPlaylist(playlistId);
  if (!pl) return;
  await savePlaylist({
    ...pl,
    tracks: pl.tracks.filter(t => t.id !== trackId),
    updatedAt: Date.now(),
  });
}

// ---- Library (Drive sync payload) -----------------------------------------

export async function getLibrary(): Promise<AetheriaLibrary | undefined> {
  const r = await idbGet<AetheriaLibrary>(STORES.LIBRARY, 'singleton');
  return r;
}

export async function saveLibrary(lib: AetheriaLibrary): Promise<void> {
  await idbPut(STORES.LIBRARY, { ...lib, id: 'singleton', updatedAt: Date.now() });
}

// ---- Settings ---------------------------------------------------------------

export async function getSettings(): Promise<AetheriaSettings | undefined> {
  return idbGet<AetheriaSettings>(STORES.SETTINGS, 'settings');
}

export async function saveSettings(s: AetheriaSettings): Promise<void> {
  await idbPut(STORES.SETTINGS, { ...s, id: 'settings' });
}

// ---- Listening history (for Persona) ----------------------------------------

export async function appendHistory(session: ListeningSession): Promise<void> {
  const id = session.trackId + '_' + session.startedAt;
  await idbPut(STORES.HISTORY, { ...session, id });
}

export async function getHistory(limit = 500): Promise<ListeningSession[]> {
  const all = await idbGetAll<ListeningSession & { id: string }>(STORES.HISTORY);
  return all
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit)
    .map(({ id: _id, ...rest }) => rest as ListeningSession);
}
