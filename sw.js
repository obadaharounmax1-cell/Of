const APP_VERSION = '4.0';
const STATIC_CACHE = 'hot-anime-static-' + APP_VERSION;
const IMAGE_CACHE = 'hot-anime-images-' + APP_VERSION;
const MAX_IMAGES = 350;

const PRECACHE_URLS = [
  '/',
  '/index.html'
];

self.addEventListener('install', event => {
  event.waitUntil(
    caches.open(STATIC_CACHE)
      .then(cache => cache.addAll(PRECACHE_URLS).catch(() => {}))
  );
});

self.addEventListener('activate', event => {
  event.waitUntil(
    caches.keys().then(keys =>
      Promise.all(
        keys
          .filter(k => k !== STATIC_CACHE && k !== IMAGE_CACHE)
          .map(k => caches.delete(k))
      )
    ).then(() => self.clients.claim())
  );
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

async function trimImageCache() {
  const cache = await caches.open(IMAGE_CACHE);
  const keys = await cache.keys();
  if (keys.length <= MAX_IMAGES) return;
  const excess = keys.length - MAX_IMAGES;
  for (let i = 0; i < excess; i++) {
    await cache.delete(keys[i]);
  }
}

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  // عدم اعتراض طلبات GraphQL الخاصة بـ AniList
  if (url.hostname === 'graphql.anilist.co') return;

  // كاش صور الأغلفة بحد أقصى 350 صورة
  if (req.destination === 'image' || url.hostname.includes('anilist.co') || url.hostname.includes('ytimg.com')) {
    event.respondWith(
      caches.open(IMAGE_CACHE).then(async cache => {
        const cached = await cache.match(req);
        if (cached) return cached;
        try {
          const res = await fetch(req);
          if (res && (res.ok || res.type === 'opaque')) {
            cache.put(req, res.clone()).then(trimImageCache).catch(() => {});
          }
          return res;
        } catch {
          return cached || Response.error();
        }
      })
    );
    return;
  }

  // الملفات الثابتة و HTML: Network First مع الرجوع للكاش عند عدم الاتصال
  if (url.origin === self.location.origin) {
    event.respondWith(
      fetch(req).then(res => {
        if (res && res.ok) {
          const copy = res.clone();
          caches.open(STATIC_CACHE).then(c => c.put(req, copy)).catch(() => {});
        }
        return res;
      }).catch(() => caches.match(req).then(r => r || caches.match('/index.html')))
    );
  }
});
