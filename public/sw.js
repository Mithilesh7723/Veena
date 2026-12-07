// ============================================================
// VEENA — Progressive Web App Service Worker
// Enables offline app shell, lock screen controls, and
// rich media notifications for desktop and mobile web.
// ============================================================

const CACHE_NAME = 'veena-pwa-v2';
const STATIC_ASSETS = [
  '/',
  '/index.html',
  '/manifest.json',
  '/favicon.svg',
  '/favicon-32x32.png',
  '/favicon-16x16.png',
  '/apple-touch-icon.png',
  '/icon-192.png',
  '/icon-512.png',
  '/veena-gold-logo.png',
  '/veena-default-artwork.jpg'
];

const AUDIO_ORIGINS = [
  'audio-ssl.itunes.apple.com',
  'ice2.somafm.com',
  'radio-browser.info',
  'saavncdn.com',
  'googlevideo.com'
];

self.addEventListener('install', (event) => {
  self.skipWaiting();
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => {
      return cache.addAll(STATIC_ASSETS).catch((err) => {
        console.warn('[VEENA SW] Static asset caching notice:', err);
      });
    })
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys().then((keys) => {
      return Promise.all(
        keys.map((key) => {
          if (key !== CACHE_NAME) {
            return caches.delete(key);
          }
        })
      );
    }).then(() => self.clients.claim())
  );
});

// ---- Handle messages from the main thread -----
self.addEventListener('message', (event) => {
  const { type, track } = event.data || {};

  if (type === 'TRACK_UPDATE' && track) {
    self.clients.matchAll().then((clients) => {
      clients.forEach((client) => {
        if (client.id !== event.source?.id) {
          client.postMessage({ type: 'TRACK_UPDATE', track });
        }
      });
    });
  }

  if (type === 'PING') {
    event.source?.postMessage({ type: 'PONG', timestamp: Date.now() });
  }
});

// ---- Fetch: Handle audio streams vs static cache -----
self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);

  // Audio streams and range requests pass through directly without caching
  const isAudioStream =
    event.request.destination === 'audio' ||
    event.request.headers.has('range') ||
    AUDIO_ORIGINS.some((origin) => url.hostname.includes(origin));
  if (isAudioStream) {
    return;
  }

  // API calls: Network-first
  if (url.pathname.startsWith('/api') || url.hostname.includes('api.') || url.hostname.includes('jiosaavn.com')) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    );
    return;
  }

  // App Shell & Navigation: Network-first with Cache fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(async () => {
        return (await caches.match('/index.html')) || (await caches.match('/'));
      })
    );
    return;
  }

  // Static Assets: Cache-first with Network update (only cache same-origin HTTP(S) GET)
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin) {
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, networkResponse));
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request).then((networkResponse) => {
        if (networkResponse && networkResponse.status === 200 && url.origin === self.location.origin && url.pathname.startsWith('/assets/')) {
          const clone = networkResponse.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return networkResponse;
      });
    })
  );
});
