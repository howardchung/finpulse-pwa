const CACHE_NAME = 'finpulse-pwa-v3';
const APP_SHELL = [
  '/',
  '/index.html',
  '/manifest.webmanifest',
  '/icon.svg',
  '/caseys-budget/',
  '/caseys-budget/index.html',
  '/caseys-budget.webmanifest',
  '/caseys-budget-icon.svg',
  '/caseys-budget-icon-192.png',
  '/caseys-budget-icon-512.png',
  '/caseys-budget-apple-touch-icon.png',
];

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches
      .open(CACHE_NAME)
      .then((cache) => cache.addAll(APP_SHELL))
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
  const { request } = event;
  if (request.method !== 'GET') return;

  const url = new URL(request.url);

  // Never cache SimpleFIN API calls
  if (url.pathname.startsWith('/api/')) {
    return;
  }

  // Navigation requests: network-first with cached entry-point HTML fallback
  if (request.mode === 'navigate') {
    const shellPath = url.pathname.startsWith('/caseys-budget')
      ? '/caseys-budget/index.html'
      : '/index.html';
    event.respondWith(
      fetch(request)
        .then((res) => {
          const clone = res.clone();
          caches.open(CACHE_NAME).then((cache) => cache.put(shellPath, clone));
          return res;
        })
        .catch(() => caches.match(shellPath).then((hit) => hit || caches.match('/index.html')))
    );
    return;
  }

  // Static assets: stale-while-revalidate
  event.respondWith(
    caches.match(request).then((cached) => {
      const networkFetch = fetch(request)
        .then((res) => {
          if (res.ok && url.origin === self.location.origin) {
            const clone = res.clone();
            caches.open(CACHE_NAME).then((cache) => cache.put(request, clone));
          }
          return res;
        })
        .catch(() => cached);

      return cached || networkFetch;
    })
  );
});
