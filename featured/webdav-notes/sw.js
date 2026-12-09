const APP_VER = '20261209a';
const CACHE_NAME = `webdav-notes-shell-v${APP_VER}`;
const SW_SCOPE_PATH = new URL('./', self.location.href).pathname;
const APP_SHELL = [
  './',
  './index.html',
  `./styles.css?v=${APP_VER}`,
  `./theme-init.js?v=${APP_VER}`,
  `./app.mjs?v=${APP_VER}`,
  `./dav-client.mjs?v=${APP_VER}`,
  `./idb-store.mjs?v=${APP_VER}`,
  `./sync-store.mjs?v=${APP_VER}`,
  `./crypto-vault.mjs?v=${APP_VER}`,
  `./zip-util.mjs?v=${APP_VER}`,
  './manifest.json',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './vendor/katex/katex.min.css?v=0.19.1',
  './vendor/katex/katex.min.js?v=0.19.1',
  './vendor/katex/copy-tex.min.js?v=0.19.1',
  './vendor/katex/fonts/KaTeX_AMS-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Caligraphic-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Fraktur-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Main-Bold.woff2',
  './vendor/katex/fonts/KaTeX_Main-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Italic.woff2',
  './vendor/katex/fonts/KaTeX_Main-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Math-BoldItalic.woff2',
  './vendor/katex/fonts/KaTeX_Math-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Bold.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Italic.woff2',
  './vendor/katex/fonts/KaTeX_SansSerif-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Script-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size1-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size2-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size3-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Size4-Regular.woff2',
  './vendor/katex/fonts/KaTeX_Typewriter-Regular.woff2',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL.map((u) => new Request(u, { cache: 'reload' }))))
      .then(() => self.skipWaiting())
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
  if (req.headers.has('authorization')) return;

  const url = new URL(req.url);
  // Never intercept cross-origin requests, out-of-scope paths, or any WebDAV /dav/ endpoint
  if (
    url.origin !== self.location.origin ||
    !url.pathname.startsWith(SW_SCOPE_PATH) ||
    url.pathname.includes('/dav/')
  ) {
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
