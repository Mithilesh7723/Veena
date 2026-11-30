// ============================================================
// VEENA — Progressive Web App Service Worker
// Enables offline app shell, lock screen controls, and
// rich media notifications for desktop and mobile web.
// ============================================================

const CACHE_NAME = 'veena-pwa-v1';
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
  '/veena-gold-logo.png'
];

const AUDIO_ORIGINS = ['audio-ssl.itunes.apple.com', 'ice2.somafm.com', 'radio-browser.info'];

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
  const url = new URL(event.request.url);

  // Audio streams pass through directly without caching
  const isAudioStream = AUDIO_ORIGINS.some((origin) => url.hostname.includes(origin));
  if (isAudioStream) {
    event.respondWith(
      fetch(event.request, {
        credentials: 'omit',
        mode: 'cors',
      }).catch(() => new Response('', { status: 503 }))
    );
    return;
  }

  // API calls: Network-first
  if (url.pathname.startsWith('/api') || url.hostname.includes('api.')) {
    event.respondWith(
      fetch(event.request).catch(() => caches.match(event.request))
    );
    return;
  }

  // App Shell & Navigation: Network-first with Cache fallback
  if (event.request.mode === 'navigate') {
    event.respondWith(
      fetch(event.request).catch(() => {
        return caches.match('/index.html') || caches.match('/');
      })
    );
    return;
  }

  // Static Assets: Cache-first with Network update
  event.respondWith(
    caches.match(event.request).then((cachedResponse) => {
      if (cachedResponse) {
        // Fetch in background to update cache
        fetch(event.request).then((networkResponse) => {
          if (networkResponse && networkResponse.status === 200) {
            caches.open(CACHE_NAME).then((cache) => cache.put(event.request, networkResponse));
          }
        }).catch(() => {});
        return cachedResponse;
      }
      return fetch(event.request);
    })
  );
});
