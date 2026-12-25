const CACHE_PREFIX = 'alumnado-';
const CACHE_NAME = 'alumnado-v5';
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
  '../shared/apps-registry.js',
  '../shared/core-store.js',
  '../shared/app-switcher.js',
  '../shared/app-switcher.css',
  '../shared/theme.js',
  '../shared/theme.css',
  '../favicon.svg'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(CACHE_NAME).then(cache => cache.addAll(ASSETS)).catch(() => {})
  );
  self.skipWaiting();
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(key => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
          .map(key => caches.delete(key))
      )
    )
  );
  self.clients.claim();
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const scopeUrl = self.registration.scope;
  const sharedUrl = new URL('../shared/', scopeUrl).href;
  const rootIconUrl = new URL('../favicon.svg', scopeUrl).href;
  const inScope = req.url.startsWith(scopeUrl) || req.url.startsWith(sharedUrl) || req.url === rootIconUrl;
  if (!inScope) return;

  event.respondWith(
    fetch(req)
      .then(res => {
        if (res && res.status === 200 && res.type === 'basic') {
          const copy = res.clone();
          caches.open(CACHE_NAME).then(cache => cache.put(req, copy)).catch(() => {});
        }
        return res;
      })
      .catch(() => caches.match(req))
  );
});
