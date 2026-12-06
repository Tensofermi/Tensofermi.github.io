const CACHE_NAME = 'webdav-notes-shell-v20261206d';
const APP_SHELL = [
  './',
  './index.html',
  './styles.css?v=20261206d',
  './theme-init.js',
  './app.mjs?v=20261206d',
  './dav-client.mjs',
  './sync-store.mjs',
  './crypto-vault.mjs',
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME).then((cache) => cache.addAll(APP_SHELL)).then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches
      .keys()
      .then((keys) =>
        Promise.all(keys.filter((k) => k !== CACHE_NAME).map((k) => caches.delete(k)))
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);
  // Never intercept cross-origin requests or any WebDAV /dav/ endpoint
  if (url.origin !== self.location.origin || url.pathname.includes('/dav/')) {
    return;
  }

  // Network-first with offline cache fallback so updates arrive promptly while still working offline
  event.respondWith(
    fetch(req)
      .then((res) => {
        if (res && res.ok) {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(req, clone)).catch(() => {});
        }
        return res;
      })
      .catch(async () => {
        const cached = await caches.match(req);
        if (cached) return cached;
        if (req.mode === 'navigate') {
          return caches.match('./index.html');
        }
        throw new Error('Offline and not cached');
      })
  );
});
