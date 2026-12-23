// غيّر APP_VERSION عند كل إصدار جديد
const APP_VERSION = '3.1';
const SHELL_CACHE = `ha-shell-${APP_VERSION}`;
const IMAGES_CACHE = 'ha-img-v1';
const FONTS_CACHE = 'ha-fonts-v1';
const MAX_IMAGES = 150;

const IMAGE_HOSTS = new Set(['s4.anilist.co', 'i.ytimg.com']);
const FONT_HOSTS = new Set(['fonts.googleapis.com', 'fonts.gstatic.com']);

function parseVersion(html) {
  const m = html.match(/name=["']app-version["'][^>]*content=["']([^"']+)["']/i);
  return m ? m[1].trim() : null;
}

async function validateAppResponse(res) {
  if (!res || !res.ok) return { ok: false, version: null };
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct && !ct.includes('text/html')) return { ok: false, version: null };
  const html = await res.clone().text();
  if (!html.includes('id="app"') || !html.includes('name="app-version"')) {
    return { ok: false, version: null };
  }
  return { ok: true, version: parseVersion(html) };
}

async function trimCache(cache, maxEntries) {
  const keys = await cache.keys();
  if (keys.length <= maxEntries) return;
  const excess = keys.length - maxEntries;
  await Promise.all(keys.slice(0, excess).map(k => cache.delete(k)));
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    const res = await fetch('./', { cache: 'reload' });
    const check = await validateAppResponse(res);
    if (!check.ok) {
      throw new Error('Incomplete or invalid app shell response');
    }
    await cache.put('./', res.clone());
    await cache.put('./index.html', res).catch(() => {});
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const shellCache = await caches.open(SHELL_CACHE);
    const hasShell = (await shellCache.match('./')) || (await shellCache.match('./index.html'));
    if (!hasShell) return; // لا تحذف النسخ السابقة إذا لم يكتمل كاش الإصدار الحالي

    const names = await caches.keys();
    const stale = names.filter(name =>
      (name.startsWith('ha-shell-') && name !== SHELL_CACHE) ||
      (name.startsWith('ha-img-') && name !== IMAGES_CACHE) ||
      (name.startsWith('ha-fonts-') && name !== FONTS_CACHE)
    );
    await Promise.all(stale.map(name => caches.delete(name)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', event => {
  if (event.data && event.data.type === 'SKIP_WAITING') {
    self.skipWaiting();
  }
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;

  const url = new URL(req.url);

  // 1. التنقل داخل التطبيق: Network First مع حماية من الاستجابات التالفة والعودة للكاش عند الفشل
  if (req.mode === 'navigate' && url.origin === self.location.origin) {
    event.respondWith((async () => {
      const cache = await caches.open(SHELL_CACHE);
      const fallback = (await cache.match('./')) || (await cache.match('./index.html'));
      try {
        const res = await fetch(req, { cache: 'no-store' });
        const check = await validateAppResponse(res);
        if (check.ok) {
          await cache.put('./', res.clone()).catch(() => {});
          return res;
        }
        return fallback || res;
      } catch {
        return fallback || new Response('غير متصل بالإنترنت', { status: 503, statusText: 'Offline' });
      }
    })());
    return;
  }

  // 2. أغلفة الأنمي: Cache First مع تحديث خلفي آمن وحد أقصى للكاش
  if (IMAGE_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(IMAGES_CACHE);
      const cached = await cache.match(req);

      const networkFetch = fetch(req).then(async res => {
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(req, res.clone()).catch(() => {});
          await trimCache(cache, MAX_IMAGES).catch(() => {});
        }
        return res;
      }).catch(() => null);

      if (cached) {
        event.waitUntil(networkFetch);
        return cached;
      }

      const fresh = await networkFetch;
      return fresh || new Response('', { status: 504, statusText: 'Image Unavailable Offline' });
    })());
    return;
  }

  // 3. الخطوط: Stale-While-Revalidate حتى لا تتجمد CSS الخطوط للأبد
  if (FONT_HOSTS.has(url.hostname)) {
    event.respondWith((async () => {
      const cache = await caches.open(FONTS_CACHE);
      const cached = await cache.match(req);

      const networkFetch = fetch(req).then(async res => {
        if (res && (res.ok || res.type === 'opaque')) {
          await cache.put(req, res.clone()).catch(() => {});
        }
        return res;
      }).catch(() => null);

      return cached || (await networkFetch) || new Response('', { status: 504, statusText: 'Font Unavailable Offline' });
    })());
  }
});
