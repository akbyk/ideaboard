'use strict';

/*
 * Makes the website work offline. Pages, styles and scripts always come from the
 * network when there is one, so a new deploy shows up right away; the saved copy
 * is only used offline. Pictures and fonts never change, so they come from the copy.
 */
const CACHE = 'ideaboard-4';
const PAPERS = ['yellow', 'pink', 'blue', 'green', 'orange', 'purple', 'white', 'grid', 'spiral'];
const FILES = [
  '/', '/scrapbook.html', '/css/style.css', '/css/scrapbook.css',
  '/js/shared.js', '/js/app.js', '/js/scrapbook.js', '/favicon.svg', '/manifest.json',
  '/assets/alazsays.woff2', '/assets/opendyslexic.woff2', '/assets/icon-192.png',
  ...['cork', 'pin', 'pin-shadow', 'yarn', 'stamp', 'trash', 'archive', 'cover', 'desk', 'page'].map((n) => `/assets/${n}.webp`),
  ...PAPERS.flatMap((p) => [`/assets/paper-${p}.webp`, `/assets/note-${p}.webp`]),
];

/** One name per page: hosts may serve /scrapbook.html as /scrapbook. */
function nameOf(url) {
  const p = new URL(url).pathname;
  if (p === '/index.html') return '/';
  if (p === '/scrapbook') return '/scrapbook.html';
  return p;
}

/** A redirected response may not answer a page load, so keep a plain copy. */
async function keep(cache, name, res) {
  if (!res.ok || res.type !== 'basic') return;
  const copy = res.clone();
  await cache.put(name, copy.redirected
    ? new Response(await copy.blob(), { status: 200, headers: copy.headers })
    : copy);
}

self.addEventListener('install', (e) => {
  e.waitUntil((async () => {
    const cache = await caches.open(CACHE);
    await Promise.all(FILES.map(async (f) => {
      const res = await fetch(f, { cache: 'no-cache' });
      if (!res.ok) throw new Error(f);
      await keep(cache, f, res);
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (e) => {
  e.waitUntil((async () => {
    for (const k of await caches.keys()) if (k.startsWith('ideaboard-') && k !== CACHE) await caches.delete(k);
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', (e) => {
  const { request } = e;
  if (request.method !== 'GET' || new URL(request.url).origin !== self.location.origin) return;
  const name = nameOf(request.url);
  if (!FILES.includes(name)) return;
  e.respondWith((async () => {
    const cache = await caches.open(CACHE);
    if (name.startsWith('/assets/')) {
      const hit = await cache.match(name);
      if (hit) return hit;
    }
    try {
      const res = await fetch(request);
      e.waitUntil(keep(cache, name, res.clone()).catch(() => {}));
      return res;
    } catch (err) {
      const hit = await cache.match(name);
      if (hit) return hit;
      throw err;
    }
  })());
});
