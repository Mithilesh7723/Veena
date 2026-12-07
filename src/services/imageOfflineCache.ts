// =========================================================
// VEENA — Offline Image Cache (IndexedDB)
// Caches remote album artwork & visuals locally so they never disappear offline
// =========================================================

import { CURATED_TRACKS, CURATED_ALBUMS, APPLE_CATEGORIES } from '@/services/musicApi';

const DB_NAME = 'veena_img_cache_db';
const DB_VERSION = 1;
const STORE_NAME = 'images';
const MAX_MEM_CACHE = 100;
const MAX_IDB_IMAGES = 250;

// Bounded LRU memory cache mapping URL -> blob object URL for zero-latency rendering
const memoryCache = new Map<string, string>();
const activeFetches = new Map<string, Promise<string>>();

let _dbPromise: Promise<IDBDatabase> | null = null;

function setMemCache(url: string, objectUrl: string): void {
  if (memoryCache.has(url)) {
    const old = memoryCache.get(url)!;
    if (old !== objectUrl && old.startsWith('blob:')) {
      try { URL.revokeObjectURL(old); } catch {}
    }
    memoryCache.delete(url);
  }
  memoryCache.set(url, objectUrl);
  while (memoryCache.size > MAX_MEM_CACHE) {
    const oldestKey = memoryCache.keys().next().value;
    if (oldestKey === undefined) break;
    const oldestUrl = memoryCache.get(oldestKey);
    memoryCache.delete(oldestKey);
    if (oldestUrl && oldestUrl.startsWith('blob:')) {
      setTimeout(() => {
        try { URL.revokeObjectURL(oldestUrl); } catch {}
      }, 4000);
    }
  }
}

function getDb(): Promise<IDBDatabase> {
  if (_dbPromise) return _dbPromise;
  _dbPromise = new Promise((resolve, reject) => {
    if (typeof indexedDB === 'undefined') {
      _dbPromise = null;
      return reject(new Error('IndexedDB not supported'));
    }
    const req = indexedDB.open(DB_NAME, DB_VERSION);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(STORE_NAME)) {
        db.createObjectStore(STORE_NAME, { keyPath: 'url' });
      }
    };
    req.onblocked = () => {
      _dbPromise = null;
      reject(new Error('IndexedDB open blocked'));
    };
    req.onsuccess = () => {
      const db = req.result;
      db.onclose = () => { _dbPromise = null; };
      db.onversionchange = () => {
        try { db.close(); } catch {}
        _dbPromise = null;
      };
      resolve(db);
    };
    req.onerror = () => {
      _dbPromise = null;
      reject(req.error);
    };
  });
  return _dbPromise;
}

/**
 * Synchronous in-memory cache lookup (returns already-hydrated blob URL without JS fetch).
 */
export function getMemoryCachedImageUrl(url: string): string | null {
  if (!url) return null;
  return memoryCache.get(url) || null;
}

/**
 * Look up an artwork URL strictly in IndexedDB (no network fetch) for offline fallback.
 */
export async function getIndexedDbCachedImageUrl(url: string): Promise<string | null> {
  if (!url || url.startsWith('/') || url.startsWith('data:') || url.startsWith('blob:')) {
    return null;
  }
  const mem = memoryCache.get(url);
  if (mem) return mem;
  try {
    const db = await getDb();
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
      setMemCache(url, objectUrl);
      return objectUrl;
    }
  } catch {
    // ignore IDB read failures
  }
  return null;
}

/**
 * Retrieve cached blob URL for a given remote image URL,
 * or fetch and cache it into IndexedDB (used for offline downloads).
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
        setMemCache(url, objectUrl);
        return objectUrl;
      }

      // If not cached and offline, allow local LAN party server fetches (:8765 / local-art)
      const isLocalServer = url.includes(':8765') || url.includes('local-art') || url.includes('localhost') || url.includes('127.0.0.1');
      if (typeof navigator !== 'undefined' && !navigator.onLine && !isLocalServer) {
        return url; // Offline fallback to URL in case browser HTTP cache has it
      }

      const abortCtrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
      const timer = abortCtrl ? setTimeout(() => abortCtrl.abort(), 8000) : null;
      let res: Response;
      try {
        res = await fetch(url, { mode: 'cors', signal: abortCtrl?.signal });
      } finally {
        if (timer) clearTimeout(timer);
      }
      if (!res.ok) return url;

      const blob = await res.blob();
      const objectUrl = URL.createObjectURL(blob);
      setMemCache(url, objectUrl);

      // Save to IndexedDB asynchronously with entry-cap pruning & quota safety
      try {
        const tx = db.transaction(STORE_NAME, 'readwrite');
        const store = tx.objectStore(STORE_NAME);
        store.put({ url, blob, cachedAt: Date.now() });
        const countReq = store.count();
        countReq.onsuccess = () => {
          if (countReq.result > MAX_IDB_IMAGES) {
            const toDelete = countReq.result - MAX_IDB_IMAGES;
            const entries: Array<{ url: string; cachedAt: number }> = [];
            const cursorReq = store.openCursor();
            cursorReq.onsuccess = () => {
              const cur = cursorReq.result;
              if (cur) {
                entries.push({ url: cur.value.url, cachedAt: cur.value.cachedAt || 0 });
                cur.continue();
              } else {
                entries.sort((a, b) => a.cachedAt - b.cachedAt);
                for (let i = 0; i < Math.min(toDelete, entries.length); i++) {
                  try { store.delete(entries[i].url); } catch {}
                }
              }
            };
          }
        };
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
