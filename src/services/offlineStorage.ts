import { files, nativeFiles, readPrivateFile, savePrivateFile } from './offlineFiles';
// =========================================================
// VEENA — Offline Storage (IndexedDB)
// Download tracks and playlists for offline playback
// =========================================================

import type { Track, Playlist, AetheriaLibrary, AetheriaSettings, PersonaVector, ListeningSession } from '@/types/music';
import { VEENA_DEFAULT_ARTWORK } from '@/services/saavnApi';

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
let _dbPromise: Promise<IDBDatabase> | null = null;

function openDb(): Promise<IDBDatabase> {
  if (_db) return Promise.resolve(_db);
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      for (const store of Object.values(STORES)) {
        if (!db.objectStoreNames.contains(store)) {
          db.createObjectStore(store, { keyPath: 'id' });
        }
      }
    };
    req.onblocked = () => {
      _dbPromise = null;
      reject(new Error('IndexedDB open blocked'));
    };
    req.onsuccess = () => {
      _db = req.result;
      _db.onclose = () => { _db = null; _dbPromise = null; };
      _db.onversionchange = () => {
        try { _db?.close(); } catch {}
        _db = null;
        _dbPromise = null;
      };
      resolve(_db);
    };
    req.onerror = () => {
      _dbPromise = null;
      reject(req.error);
    };
  });
  return _dbPromise;
}

function tx(storeName: string, mode: IDBTransactionMode = 'readonly') {
  return openDb().then(db => {
    const transaction = db.transaction(storeName, mode);
    return transaction.objectStore(storeName);
  });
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

const inFlightDownloads = new Map<string, Promise<void>>();
const inFlightControllers = new Map<string, AbortController>();

export function cancelDownload(trackId: string): void {
  const ac = inFlightControllers.get(trackId);
  if (ac) {
    try { ac.abort(); } catch {}
  }
}

export async function downloadTrack(
  track: Track,
  onProgress?: ProgressCallback
): Promise<void> {
  const existing = inFlightDownloads.get(track.id);
  if (existing) return existing;

  const job = (async () => {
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

    const ac = typeof AbortController !== 'undefined' ? new AbortController() : null;
    if (ac) inFlightControllers.set(track.id, ac);
    let stallTimer: ReturnType<typeof setTimeout> | null = null;
    const armTimeout = () => {
      if (!ac) return;
      if (stallTimer) clearTimeout(stallTimer);
      stallTimer = setTimeout(() => ac.abort(), 30000);
    };
    armTimeout();

    try {
      const response = await fetch(track.streamUrl, { signal: ac?.signal });
      if (!response.ok) throw new Error('Fetch failed: ' + response.status);

      const contentType = response.headers.get('content-type') || 'audio/mp4';
      const total = Number(response.headers.get('content-length') ?? 0);
      const reader = response.body?.getReader();
      if (!reader) throw new Error('Stream unavailable');

      const chunks: Uint8Array[] = [];
      let loaded = 0;

      while (true) {
        armTimeout();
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

      if (stallTimer) {
        clearTimeout(stallTimer);
        stallTimer = null;
      }

      const blob = new Blob(chunks, { type: contentType });
      if (nativeFiles) {
        await migrations.get(track.id);
        await savePrivateFile('song:' + track.id, await blob.arrayBuffer());
      }

      // Atomic multi-store transaction (do not store ephemeral session blob URL in persistent metadata)
      const db = await openDb();
      await new Promise<void>((resolve, reject) => {
        const t = db.transaction([STORES.TRACKS, STORES.BLOBS], 'readwrite');
        const now = Date.now();
        const { offlineBlob: _omit, ...cleanTrack } = track as Track & { offlineBlob?: string };
        t.objectStore(STORES.TRACKS).put({ ...cleanTrack, downloadedAt: now });
        if (nativeFiles) t.objectStore(STORES.BLOBS).put({ id: track.id, mime: blob.type, downloadedAt: now });
        else t.objectStore(STORES.BLOBS).put({ id: track.id, blob, downloadedAt: now });
        t.oncomplete = () => {
          invalidateOfflineIndexCache();
          resolve();
        };
        t.onerror = () => reject(t.error);
        t.onabort = () => reject(t.error);
      });

      setOfflineBlobCache(track.id, URL.createObjectURL(blob));
      onProgress?.({ trackId: track.id, trackTitle: track.title, loaded, total, percent: 100, done: true });
    } finally {
      if (stallTimer) clearTimeout(stallTimer);
      inFlightControllers.delete(track.id);
      activeDownloadsMap.delete(track.id);
      notifyDownloads();
      inFlightDownloads.delete(track.id);
    }
  })();

  inFlightDownloads.set(track.id, job);
  return job;
}

export async function downloadPlaylist(
  playlist: Playlist,
  onProgress?: (trackProgress: DownloadProgress, overall: number) => void
): Promise<void> {
  let done = 0;
  let failed = 0;
  for (const track of playlist.tracks) {
    await downloadTrack(track, (p) => {
      onProgress?.(p, Math.round((done + p.percent / 100) / Math.max(1, playlist.tracks.length) * 100));
    }).catch(() => { failed++; });
    done++;
  }
  await savePlaylist({ ...playlist, isOfflineReady: failed === 0 && playlist.tracks.length > 0 });
}

export async function isTrackDownloaded(trackId: string): Promise<boolean> {
  const t = await idbGet<Track>(STORES.TRACKS, trackId);
  return !!t && !!(t as Track & { downloadedAt?: number }).downloadedAt;
}

export async function getOfflineTrack(trackId: string): Promise<Track | undefined> {
  return idbGet<Track>(STORES.TRACKS, trackId);
}

const MAX_OFFLINE_BLOB_URLS = 40;
const offlineBlobUrlCache = new Map<string, string>();
const pendingRevokeBlobUrls = new Set<string>();
let activeBlobUrlsProvider: (() => string[]) | null = null;
let knownOfflineCount: number | null = null;
let knownOfflineIds: Set<string> | null = null;

export function registerActiveBlobUrlsProvider(provider: () => string[]): void {
  activeBlobUrlsProvider = provider;
}

function isBlobUrlActive(url: string): boolean {
  if (!url || !activeBlobUrlsProvider) return false;
  try {
    return activeBlobUrlsProvider().includes(url);
  } catch {
    return false;
  }
}

export function releaseUnusedBlobUrl(url?: string): void {
  if (!url || !url.startsWith('blob:')) return;
  if (!pendingRevokeBlobUrls.has(url)) return;
  if (isBlobUrlActive(url)) return;
  pendingRevokeBlobUrls.delete(url);
  try { URL.revokeObjectURL(url); } catch {}
}

function safeRevokeOrDefer(url?: string, activeAudioSrc?: string): void {
  if (!url || !url.startsWith('blob:')) return;
  if ((activeAudioSrc && activeAudioSrc === url) || isBlobUrlActive(url)) {
    pendingRevokeBlobUrls.add(url);
    return;
  }
  pendingRevokeBlobUrls.delete(url);
  try { URL.revokeObjectURL(url); } catch {}
}

function setOfflineBlobCache(trackId: string, objectUrl: string): void {
  const prev = offlineBlobUrlCache.get(trackId);
  if (prev && prev !== objectUrl) {
    safeRevokeOrDefer(prev);
  }
  pendingRevokeBlobUrls.delete(objectUrl);
  offlineBlobUrlCache.delete(trackId);
  offlineBlobUrlCache.set(trackId, objectUrl);
  if (offlineBlobUrlCache.size > MAX_OFFLINE_BLOB_URLS) {
    for (const [oldestKey, oldestUrl] of Array.from(offlineBlobUrlCache.entries())) {
      if (offlineBlobUrlCache.size <= MAX_OFFLINE_BLOB_URLS) break;
      if (isBlobUrlActive(oldestUrl)) continue;
      offlineBlobUrlCache.delete(oldestKey);
      safeRevokeOrDefer(oldestUrl);
    }
  }
}

export async function hasAnyOfflineTrackFast(): Promise<boolean> {
  if (knownOfflineCount !== null) return knownOfflineCount > 0;
  try {
    const all = await getAllOfflineTracks();
    knownOfflineIds = new Set(all.map((t) => t.id));
    knownOfflineCount = all.length;
    return knownOfflineCount > 0;
  } catch {
    return false;
  }
}

export async function hasOfflineTrackByIdFast(trackId: string): Promise<boolean> {
  if (!trackId) return false;
  if (offlineBlobUrlCache.has(trackId)) return true;
  if (knownOfflineIds === null) {
    await hasAnyOfflineTrackFast();
  }
  const idSet = knownOfflineIds as Set<string> | null;
  return idSet ? idSet.has(trackId) : false;
}

export function invalidateOfflineIndexCache() {
  knownOfflineCount = null;
  knownOfflineIds = null;
}

export async function getOfflineAudioUrl(trackId: string): Promise<string | null> {
  if (!trackId) return null;
  const cached = offlineBlobUrlCache.get(trackId);
  if (cached) return cached;
  if (knownOfflineIds !== null && !knownOfflineIds.has(trackId)) return null;
  try {
    const rec = await idbGet<{ id: string; blob?: Blob; mime?: string }>(STORES.BLOBS, trackId);
    if (nativeFiles && rec && !rec.blob) {
      const buffer = await readPrivateFile('song:' + trackId);
      if (buffer) rec.blob = new Blob([buffer], { type: rec.mime || 'audio/mpeg' });
    }
    if (rec?.blob instanceof Blob && rec.blob.size > 0) {
      const url = URL.createObjectURL(rec.blob);
      setOfflineBlobCache(trackId, url);
      if (knownOfflineIds) knownOfflineIds.add(trackId);
      return url;
    }
  } catch {}
  return null;
}

const migrations = new Map<string, Promise<void>>();
let scanned = false;
async function migrateDownloads(rows: Track[]) {
  for (const { id } of rows) {
    if (inFlightDownloads.has(id)) continue;
    const job = (async () => {
      const rec = await idbGet<{ id: string; blob?: Blob; downloadedAt?: number }>(STORES.BLOBS, id);
      if (!rec?.blob?.size) return;
      const key = 'song:' + id;
      await savePrivateFile(key, await rec.blob.arrayBuffer());
      if ((await readPrivateFile(key))?.byteLength === rec.blob.size) {
        await idbPut(STORES.BLOBS, { id, mime: rec.blob.type, downloadedAt: rec.downloadedAt });
      }
    })();
    migrations.set(id, job);
    try { await job; } catch { /* Keep the original blob and retry next launch. */ }
    finally { migrations.delete(id); }
  }
}

export async function getAllOfflineTracks(): Promise<Track[]> {
  const rows = await idbGetAll<Track>(STORES.TRACKS);
  if (nativeFiles && !scanned) { scanned = true; void migrateDownloads(rows); }
  knownOfflineIds = new Set(rows.map((t) => t.id));
  knownOfflineCount = rows.length;
  return rows;
}

export function evictOfflineBlobUrl(trackId: string, activeAudioSrc?: string): void {
  const cached = offlineBlobUrlCache.get(trackId);
  if (!cached) return;
  offlineBlobUrlCache.delete(trackId);
  safeRevokeOrDefer(cached, activeAudioSrc);
}

export async function deleteOfflineTrack(trackId: string, activeAudioSrc?: string): Promise<void> {
  await migrations.get(trackId)?.catch(() => {});
  if (nativeFiles) await files.file({ key: 'song:' + trackId, op: 'delete' });
  evictOfflineBlobUrl(trackId, activeAudioSrc);
  await idbDelete(STORES.TRACKS, trackId);
  await idbDelete(STORES.BLOBS, trackId);
  invalidateOfflineIndexCache();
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

const RESERVED_PLAYLIST_NAMES = new Set(['liked songs', 'on this device']);

export class DuplicatePlaylistNameError extends Error {
  constructor(name: string) {
    super(`A playlist named "${name.trim()}" already exists`);
    this.name = 'DuplicatePlaylistNameError';
  }
}

export function normalizePlaylistName(title: string): string {
  return (title || '').trim().replace(/\s+/g, ' ').toLowerCase();
}

export function findConflictingPlaylist(
  playlists: Playlist[],
  title: string,
  excludeId?: string
): { conflict: boolean; reason?: 'reserved' | 'duplicate' } {
  const norm = normalizePlaylistName(title);
  if (!norm) return { conflict: false };
  if (RESERVED_PLAYLIST_NAMES.has(norm) && excludeId !== LIKED_PLAYLIST_ID) {
    return { conflict: true, reason: 'reserved' };
  }
  const dup = playlists.some((p) => p.id !== excludeId && normalizePlaylistName(p.title) === norm);
  return dup ? { conflict: true, reason: 'duplicate' } : { conflict: false };
}

export function getPlaylistNameError(
  playlists: Playlist[],
  title: string,
  excludeId?: string
): string | null {
  const res = findConflictingPlaylist(playlists, title, excludeId);
  if (!res.conflict) return null;
  return res.reason === 'reserved'
    ? 'This name is reserved for a built-in library section'
    : 'A playlist with this name already exists';
}

export async function isPlaylistNameTaken(title: string, excludeId?: string): Promise<boolean> {
  const pls = await getAllPlaylists();
  return findConflictingPlaylist(pls, title, excludeId).conflict;
}

export async function generateUniquePlaylistName(baseTitle: string, excludeId?: string): Promise<string> {
  const clean = (baseTitle || '').trim().replace(/\s+/g, ' ') || 'Playlist';
  const pls = await getAllPlaylists();
  if (!findConflictingPlaylist(pls, clean, excludeId).conflict) return clean;
  let suffix = 2;
  while (suffix < 1000) {
    const candidate = `${clean} (${suffix})`;
    if (!findConflictingPlaylist(pls, candidate, excludeId).conflict) return candidate;
    suffix++;
  }
  return `${clean} (${Date.now()})`;
}

export function emitPlaylistsUpdated() {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new Event('veena_playlists_updated'));
  }
}

export async function savePlaylist(
  playlist: Playlist,
  options?: { allowAutoSuffix?: boolean }
): Promise<Playlist> {
  const trimmedTitle = (playlist.title || '').trim().replace(/\s+/g, ' ') || 'Playlist';
  const all = await getAllPlaylists();
  const conflict = findConflictingPlaylist(all, trimmedTitle, playlist.id);
  let finalTitle = trimmedTitle;
  if (conflict.conflict) {
    if (options?.allowAutoSuffix) {
      finalTitle = await generateUniquePlaylistName(trimmedTitle, playlist.id);
    } else {
      throw new DuplicatePlaylistNameError(trimmedTitle);
    }
  }
  const saved: Playlist = { ...playlist, title: finalTitle, updatedAt: Date.now() };
  await idbPut(STORES.PLAYLISTS, saved);
  emitPlaylistsUpdated();
  return saved;
}

export async function getPlaylist(id: string): Promise<Playlist | undefined> {
  return idbGet<Playlist>(STORES.PLAYLISTS, id);
}

export async function getAllPlaylists(): Promise<Playlist[]> {
  return idbGetAll<Playlist>(STORES.PLAYLISTS);
}

export async function deletePlaylist(id: string): Promise<void> {
  await idbDelete(STORES.PLAYLISTS, id);
  emitPlaylistsUpdated();
}

export async function renamePlaylist(id: string, newTitle: string): Promise<Playlist | undefined> {
  const trimmed = newTitle.trim().replace(/\s+/g, ' ');
  if (!trimmed || id === LIKED_PLAYLIST_ID) return undefined;
  const existing = await getPlaylist(id);
  if (!existing) return undefined;
  const all = await getAllPlaylists();
  if (findConflictingPlaylist(all, trimmed, id).conflict) {
    throw new DuplicatePlaylistNameError(trimmed);
  }
  const updated: Playlist = { ...existing, title: trimmed, updatedAt: Date.now() };
  await idbPut(STORES.PLAYLISTS, updated);
  emitPlaylistsUpdated();
  return updated;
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
    artworkUrl: VEENA_DEFAULT_ARTWORK,
    tracks: [],
    createdAt: Date.now(),
    updatedAt: Date.now(),
  };
  await savePlaylist(initial);
  return initial;
}

export async function toggleLikeTrack(track: Track): Promise<boolean> {
  const db = await openDb();
  const isNowLiked = await new Promise<boolean>((resolve, reject) => {
    const t = db.transaction(STORES.PLAYLISTS, 'readwrite');
    const store = t.objectStore(STORES.PLAYLISTS);
    const req = store.get(LIKED_PLAYLIST_ID);
    let liked = false;
    req.onsuccess = () => {
      const now = Date.now();
      const pl: Playlist = (req.result as Playlist) || {
        id: LIKED_PLAYLIST_ID,
        title: 'Liked Songs',
        description: 'Favorite saved tracks',
        artworkUrl: VEENA_DEFAULT_ARTWORK,
        tracks: [],
        createdAt: now,
        updatedAt: now,
      };
      const exists = pl.tracks.some(x => x.id === track.id);
      const updatedTracks = exists ? pl.tracks.filter(x => x.id !== track.id) : [track, ...pl.tracks];
      liked = !exists;
      const isFallbackArt = !pl.artworkUrl || pl.artworkUrl.includes('images.unsplash.com') || pl.artworkUrl === VEENA_DEFAULT_ARTWORK;
      const nextArt = (liked && track.artworkUrl)
        ? track.artworkUrl
        : (isFallbackArt ? (updatedTracks.find(tr => tr.artworkUrl)?.artworkUrl || VEENA_DEFAULT_ARTWORK) : pl.artworkUrl);
      store.put({
        ...pl,
        tracks: updatedTracks,
        artworkUrl: nextArt,
        updatedAt: now,
      });
    };
    t.oncomplete = () => resolve(liked);
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('veena_taste_updated'));
    }
  } catch {}
  return isNowLiked;
}

export async function getAllLikedTracks(): Promise<Track[]> {
  const pl = await getLikedPlaylist();
  return pl.tracks || [];
}

export async function getAllLikedTrackIds(): Promise<Set<string>> {
  const pl = await getLikedPlaylist();
  return new Set(pl.tracks.map(t => t.id));
}

export async function addTrackToPlaylist(playlistId: string, track: Track): Promise<void> {
  await addTracksToPlaylist(playlistId, [track]);
}

export async function addTracksToPlaylist(playlistId: string, tracks: Track[]): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES.PLAYLISTS, 'readwrite');
    const store = t.objectStore(STORES.PLAYLISTS);
    const req = store.get(playlistId);
    req.onsuccess = () => {
      const pl = req.result as Playlist | undefined;
      if (!pl) return;
      const ids = new Set(pl.tracks.map((track) => track.id));
      const newTracks = tracks.filter((track) => {
        if (ids.has(track.id)) return false;
        ids.add(track.id);
        return true;
      });
      if (!newTracks.length) return;
      store.put({
        ...pl,
        tracks: [...pl.tracks, ...newTracks],
        updatedAt: Date.now(),
      });
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
  });
}

export async function removeTrackFromPlaylist(playlistId: string, trackId: string): Promise<void> {
  const db = await openDb();
  await new Promise<void>((resolve, reject) => {
    const t = db.transaction(STORES.PLAYLISTS, 'readwrite');
    const store = t.objectStore(STORES.PLAYLISTS);
    const req = store.get(playlistId);
    req.onsuccess = () => {
      const pl = req.result as Playlist | undefined;
      if (!pl) return;
      store.put({
        ...pl,
        tracks: pl.tracks.filter(x => x.id !== trackId),
        updatedAt: Date.now(),
      });
    };
    t.oncomplete = () => resolve();
    t.onerror = () => reject(t.error);
    t.onabort = () => reject(t.error);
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
  try {
    if (typeof window !== 'undefined') {
      window.dispatchEvent(new CustomEvent('veena_taste_updated', {
        detail: { provisional: session.durationPlayed < 10 },
      }));
    }
  } catch {}
}

export async function getHistory(limit = 500): Promise<ListeningSession[]> {
  const all = await idbGetAll<ListeningSession & { id: string }>(STORES.HISTORY);
  return all
    .sort((a, b) => b.startedAt - a.startedAt)
    .slice(0, limit)
    .map(({ id: _id, ...rest }) => rest as ListeningSession);
}
