// Service worker: makes the app work offline.
// App files are served from the cache first and refreshed in the background,
// so a new version shows up the next time the app is opened.
// Bump VERSION on every deploy so old caches are cleaned up.
const VERSION = 'v1';
const APP_CACHE = `kartei-app-${VERSION}`;
const FONT_CACHE = 'kartei-fonts';

const APP_FILES = [
  './',
  'index.html',
  'style.css',
  'manifest.webmanifest',
  'app.js',
  'backup.js',
  'card-view.js',
  'db.js',
  'importer.js',
  'practice.js',
  'srs.js',
  'stats.js',
  'study.js',
  'ui.js',
  'vendor/jszip.min.js',
  'vendor/sql-wasm.js',
  'vendor/sql-wasm.wasm',
  'icons/icon-192.png',
  'icons/icon-512.png',
  'icons/apple-touch-icon.png',
  'icons/favicon-32.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(caches.open(APP_CACHE).then((cache) => cache.addAll(APP_FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k.startsWith('kartei-app-') && k !== APP_CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

async function staleWhileRevalidate(request, cacheName) {
  const cache = await caches.open(cacheName);
  const cached = await cache.match(request, { ignoreSearch: request.mode === 'navigate' });
  const network = fetch(request)
    .then((response) => {
      if (response.ok || response.type === 'opaque') cache.put(request, response.clone());
      return response;
    })
    .catch(() => cached);
  return cached ?? network;
}

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);

  if (url.origin === self.location.origin) {
    // All pages are the same single page; routes live in the #hash.
    const req = request.mode === 'navigate' ? new Request(new URL('./', self.location).href) : request;
    event.respondWith(staleWhileRevalidate(req, APP_CACHE));
  } else if (url.hostname === 'fonts.googleapis.com' || url.hostname === 'fonts.gstatic.com') {
    event.respondWith(staleWhileRevalidate(request, FONT_CACHE));
  }
});
