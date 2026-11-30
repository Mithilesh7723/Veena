// =========================================================
// VEENA — Offline Image Cache (IndexedDB)
// Caches remote album artwork & visuals locally so they never disappear offline
// =========================================================

import { CURATED_TRACKS, CURATED_ALBUMS, APPLE_CATEGORIES } from '@/services/musicApi';

const DB_NAME = 'veena_img_cache_db';
const DB_VERSION = 1;
const STORE_NAME = 'images';

// In-memory memory-cache mapping URL -> blob object URL for zero-latency instant rendering
const memoryCache = new Map<string, string>();
const activeFetches = new Map<string, Promise<string>>();

let _dbPromise: Promise<IDBDatabase> | null = null;

function getDb(): Promise<IDBDatabase> {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      return reject(new Error('IndexedDB not supported'));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'url' });
      }
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
  return _dbPromise;
}

/**
 * Retrieve cached blob URL for a given remote image URL,
 * or fetch and cache it into IndexedDB.
 */
export async function getCachedImageUrl(url: string): Promise<string> {
  if (!url) return '';
  // Skip local relative assets or data URLs
  if (url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) {
    return url;
  }

  // 1. Fast in-memory hit
  if (memoryCache.has(url)) {
    return memoryCache.get(url)!;
  }

  // 2. Deduplicate in-flight fetch
  if (activeFetches.has(url)) {
    return activeFetches.get(url)!;
  }

  const fetchPromise = (async () => {
    try {
      const db = await getDb();

      // Check IndexedDB
      const cached = await new Promise<{ url: string; blob: Blob } | undefined>((resolve) => {
        try {
          const tx = db.transaction(STORE_NAME, 'readonly');
          const req = tx.objectStore(STORE_NAME).get(url);
          req.onsuccess = () => resolve(req.result);
          req.onerror = () => resolve(undefined);
        } catch {
          resolve(undefined);
        }
      });

      if (cached && cached.blob) {
        const objectUrl = URL.createObjectURL(cached.blob);
        memoryCache.set(url, objectUrl);
        return objectUrl;
      }

      // If not cached and offline, allow local LAN party server fetches (:8765 / local-art)
      const isLocalServer = url.includes(':8765') || url.includes('local-art') || url.includes('localhost') || url.includes('127.0.0.1');
      if (typeof navigator !== 'undefined' && !navigator.onLine && !isLocalServer) {
        return url; // Offline fallback to URL in case browser HTTP cache has it
      }

      const res = await fetch(url, { mode: 'cors' });
      if (!res.ok) return url;

      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      memoryCache.set(url, objectUrl);

      // Save to IndexedDB asynchronously
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        tx.objectStore(STORE_NAME).put({ url, blob, cachedAt: Date.now() });
      } catch {}

      return objectUrl;
    } catch {
      return url;
    } finally {
      activeFetches.delete(url);
    }
  })();

  activeFetches.set(url, fetchPromise);
  return fetchPromise;
}

/**
 * Pre-cache all curated images in the background so offline mode is instantly ready.
 */
export function precacheAppImages(): void {
  const urlsToCache = new Set<string>();

  CURATED_TRACKS.forEach((t) => {
    if (t.artworkUrl) urlsToCache.add(t.artworkUrl);
  });

  CURATED_ALBUMS.forEach((a) => {
    if (a.artworkUrl) urlsToCache.add(a.artworkUrl);
  });

  APPLE_CATEGORIES.forEach((c) => {
    if (c.imageUrl) urlsToCache.add(c.imageUrl);
  });

  // Fetch in background with modest concurrency
  const list = Array.from(urlsToCache);
  let index = 0;

  function next() {
    if (index >= list.length) return;
    const url = list[index++];
    getCachedImageUrl(url).finally(() => {
      // Small pause between fetches to prevent main thread congestion
      setTimeout(next, 100);
    });
  }

  // Run 3 parallel background cache workers
  next();
  next();
  next();
}
