// Only the static app shell belongs here. Personal data is kept in device storage.
const base = self.registration.scope;
const prefix = 'cozy-diary:' + base + ':';
const cacheName = prefix + 'foot-v6-controls';
const assets = new Map([
  ['./', 'text/html'], ['index.html', 'text/html'],
  ['massage.css','text/css'], ['massage.js','javascript'], ['massage-core.js','javascript'],
  ['manifest.webmanifest', 'json'],
  ['pair.png', 'image/png'],
  ['icon-180.png', 'image/png'], ['icon-192.png', 'image/png'], ['icon-512.png', 'image/png']
].map(([path, type]) => [new URL(path, base).href, type]));

async function download(url, timeout) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeout);
  try {
    const res = await fetch(url, {
      cache: 'no-store', redirect: 'error', signal: controller.signal
    });
    // Leave the last working copy intact on a server error or fallback HTML page.
    if (res.status !== 200 || !res.headers.get('content-type')?.includes(assets.get(url))) {
      throw new Error('Unexpected app file: ' + url);
    }
    return res;
  } finally {
    clearTimeout(timer);
  }
}

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(cacheName);
    await Promise.all([...assets.keys()].map(async url => {
      await cache.put(url, await download(url, 30000));
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const old = (await caches.keys()).filter(key => key.startsWith(prefix) && key !== cacheName);
    await Promise.all(old.map(key => caches.delete(key)));
    await self.clients.claim();
  })());
});

async function refresh(url) {
  const cache = await caches.open(cacheName);
  if (!self.navigator.onLine) {
    const saved = await cache.match(url);
    if (saved) return saved;
  }
  try {
    const res = await download(url, 3500);
    // A full cache must not block access to a working online copy.
    try { await cache.put(url, res.clone()); } catch { /* keep using the response */ }
    return res;
  } catch {
    return await cache.match(url) || Response.error();
  }
}

self.addEventListener('fetch', event => {
  if (event.request.method !== 'GET') return;
  const url = new URL(event.request.url);
  if (!url.href.startsWith(base)) return;
  url.search = '';
  url.hash = '';
  if (assets.has(url.href)) event.respondWith(refresh(url.href));
});

// Confirm that every file needed for a cold start exists before showing readiness.
self.addEventListener('message',event=>{
  if(event.data!=='offline-check'||!event.ports[0]) return;
  const port=event.ports[0];
  event.waitUntil((async()=>{
    try {
      const cache=await caches.open(cacheName);
      const present=await Promise.all([...assets.keys()].map(url=>cache.match(url)));
      port.postMessage(present.every(response=>response?.ok));
    } catch { port.postMessage(false); }
  })());
});
