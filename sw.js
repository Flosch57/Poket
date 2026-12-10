// Binderplaner – Service Worker
// App-Dateien offline verfügbar, Kartenbilder werden zwischengespeichert,
// Kartendaten kommen frisch aus dem Netz (bei Funkloch aus dem Zwischenspeicher).
const VERSION = 'bp-18';
const SHELL = `${VERSION}-shell`, API = 'bp-api', IMG = 'bp-img', LIB = 'bp-lib';
const SHELL_FILES = ['./', './index.html', './manifest.webmanifest', './apple-touch-icon.png', './icon-192.png', './icon-512.png', './icon-maskable-512.png', './favicon-64.png'];
const MAX_IMG = 400, MAX_API = 300;

self.addEventListener('install', e => {
  self.skipWaiting(); // neue Version sofort übernehmen, nicht erst nach Schließen aller Fenster
  // Jede Datei einzeln und am Browser-Cache vorbei laden: fehlt eine (z. B. ein neues Icon), scheitert das Update nicht
  e.waitUntil(caches.open(SHELL)
    .then(c => Promise.all(SHELL_FILES.map(f => fetch(new Request(f, {cache: 'reload'})).then(r => { if (r.ok) return c.put(f, r); }).catch(() => {}))))
    .then(() => self.skipWaiting()).catch(() => {}));
});

self.addEventListener('activate', e => {
  e.waitUntil((async () => {
    const keep = [SHELL, API, IMG, LIB];
    for (const k of await caches.keys()) if (!keep.includes(k)) await caches.delete(k);
    await self.clients.claim();
  })());
});

async function trim(name, max) {
  const c = await caches.open(name), keys = await c.keys();
  for (let i = 0; i < keys.length - max; i++) await c.delete(keys[i]);
}

async function networkFirst(req, cacheName, timeoutMs) {
  const cache = await caches.open(cacheName);
  try {
    // App-Dateien immer beim Server nachfragen (kein veralteter Browser-/CDN-Stand)
    const net = cacheName === SHELL ? fetch(req.url, {cache: 'no-cache', credentials: 'same-origin'}) : fetch(req);
    const res = await (timeoutMs ? Promise.race([net, new Promise((_, rej) => setTimeout(() => rej(new Error('timeout')), timeoutMs))]) : net);
    if (res && (res.ok || res.type === 'opaque')) { cache.put(req, res.clone()); if (cacheName === API) trim(API, MAX_API); }
    return res;
  } catch (err) {
    const hit = await cache.match(req, { ignoreSearch: cacheName === SHELL });
    if (hit) return hit;
    throw err;
  }
}

async function cacheFirst(req, cacheName, max) {
  const cache = await caches.open(cacheName);
  const hit = await cache.match(req);
  if (hit) return hit;
  const res = await fetch(req);
  if (res && (res.ok || res.type === 'opaque')) { cache.put(req, res.clone()); trim(cacheName, max); }
  return res;
}

self.addEventListener('message', e => {
  if (e.data === 'version' && e.ports[0]) e.ports[0].postMessage(VERSION);
  if (e.data === 'skip') self.skipWaiting();
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);

  if (req.mode === 'navigate') { e.respondWith(networkFirst(req, SHELL, 4000).catch(() => caches.match('./index.html'))); return; }
  if (url.origin === location.origin) { e.respondWith(networkFirst(req, SHELL, 4000)); return; }
  if (url.hostname === 'api.tcgdex.net') { e.respondWith(networkFirst(req, API)); return; }
  // Texterkennung (Tesseract.js + Sprachdaten): einmal laden, dann offline
  if (url.hostname === 'cdn.jsdelivr.net' || url.hostname === 'tessdata.projectnaptha.com') { e.respondWith(cacheFirst(req, LIB, 60)); return; }
  if (url.hostname === 'assets.tcgdex.net' || url.hostname === 'fonts.gstatic.com' || url.hostname === 'fonts.googleapis.com') {
    e.respondWith(cacheFirst(req, IMG, MAX_IMG)); return;
  }
});
