const CACHE_PREFIX = 'expresion-';
const CACHE_NAME = 'expresion-v11';

const ASSETS = [
  './',
  './index.html',
  './styles.css',
  './app.js',
  './manifest.json',
  './icon.svg',
  './apple-touch-icon.png',
  './icon-192.png',
  './icon-512.png',
  '../shared/firebase.js',
  '../shared/recortables.js',
  '../shared/apps-registry.js',
  '../shared/core-store.js',
  '../shared/core-bridge.js',
  '../shared/app-switcher.js',
  '../shared/app-switcher.css',
  '../shared/rubric-matrix.css',
  '../shared/rubric-matrix.js',
  '../shared/charts-theme.js',
  '../shared/charts-theme.css',
  '../shared/theme.js',
  '../shared/theme.css',
  '../favicon.svg'
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE_NAME)
      .then((cache) => Promise.all(ASSETS.map((url) => cache.add(url).catch(() => null))))
      .then(() => self.skipWaiting())
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) =>
        Promise.all(
          keys
            .filter((k) => k.startsWith(CACHE_PREFIX) && k !== CACHE_NAME)
            .map((k) => caches.delete(k))
        )
      )
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', (event) => {
  if (event.request.method !== 'GET') return;

  const scopeUrl = self.registration.scope;
  const sharedUrl = new URL('../shared/', scopeUrl).href;
  const rootIconUrl = new URL('../favicon.svg', scopeUrl).href;
  const reqUrl = event.request.url;

  if (!reqUrl.startsWith(scopeUrl) && !reqUrl.startsWith(sharedUrl) && reqUrl !== rootIconUrl) return;

  event.respondWith(
    fetch(event.request)
      .then((response) => {
        if (response && response.ok && response.type === 'basic') {
          const clone = response.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(event.request, clone));
        }
        return response;
      })
      .catch(() =>
        caches.match(event.request).then((cached) => {
          if (cached) return cached;
          if (event.request.mode === 'navigate') {
            return caches.match('./index.html');
          }
          return undefined;
        })
      )
  );
});
