// Sandy Shades — service worker (offline-first, chemins relatifs pour /sandyshades/).
const CACHE = 'sandyshades-v26';
const PRECACHE = [
  './',
  './index.html',
  './manifest.webmanifest',
  './css/style.css',
  './js/polyominoes.js',
  './js/palette.js',
  './js/sand.js',
  './js/sand-shapes.js',
  './js/map-codec.js',
  './js/levels.js',
  './js/game.js',
  './js/cleaner.js',
  './js/cleaner-worker.js',
  './js/silhouette.js',
  './js/magnifier.js',
  './js/update.js',
  './js/score.js',
  './js/hud.js',
  './js/history.js',
  './js/custom-levels.js',
  './js/emoji.js',
  './js/editor.js',
  './js/editor-ui.js',
  './js/share.js',
  './js/main.js',
  './icons/icon-192.png',
  './icons/icon-512.png',
  './icons/maskable-512.png',
  './icons/apple-touch-icon.png',
  './icons/logo-128.png',
  './icons/splash-logo-512.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(PRECACHE)).then(() => self.skipWaiting())
  );
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  // Le manifeste de version doit toujours venir du réseau : une réponse en
  // cache afficherait indéfiniment « à jour » après une nouvelle publication.
  if (url.pathname.endsWith('/version.json')) {
    event.respondWith(fetch(req));
    return;
  }
  // cache-first pour les ressources same-origin (y compris les icônes générées)
  event.respondWith(
    caches.match(req, { ignoreSearch: true }).then((hit) => {
      if (hit) return hit;
      return fetch(req)
        .then((res) => {
          if (res && res.ok) {
            const copy = res.clone();
            caches.open(CACHE).then((c) => c.put(req, copy));
          }
          return res;
        })
        .catch(() => caches.match('./index.html'));
    })
  );
});
