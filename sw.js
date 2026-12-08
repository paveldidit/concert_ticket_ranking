/* Konzertticket – Offline. App-Dateien: erst Netz, dann Cache. Cover: Cache zuerst, gespeichert beim ersten Anzeigen. */
const SHELL = 'kt-shell-v4';
const IMG = 'kt-img-v1';
const FILES = ['./', 'index.html', 'style.css?v=4', 'core.js?v=4', 'app.js?v=4', 'manifest.webmanifest', 'icon.svg', 'icon-192.png', 'icon-512.png'];

self.addEventListener('install', e => {
  e.waitUntil(caches.open(SHELL).then(c => c.addAll(FILES)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', e => {
  e.waitUntil(
    caches.keys()
      .then(keys => Promise.all(keys.filter(k => k !== SHELL && k !== IMG).map(k => caches.delete(k))))
      .then(() => self.clients.claim())
  );
});

self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.hostname === 'i.scdn.co') { e.respondWith(cover(req)); return; }
  if (url.origin === self.location.origin) e.respondWith(shell(req));
});

async function cover(req) {
  const cache = await caches.open(IMG);
  const hit = await cache.match(req.url);
  if (hit) return hit;
  let res;
  try { res = await fetch(req.url, { mode: 'cors', credentials: 'omit', referrerPolicy: 'no-referrer' }); }
  catch (_) { return fetch(req); } // ohne CORS: normal laden, aber nicht speichern
  if (res.ok) cache.put(req.url, res.clone()).catch(() => {});
  return res;
}

async function shell(req) {
  const cache = await caches.open(SHELL);
  try {
    const res = await withTimeout(fetch(req), 3000);
    if (res.ok) cache.put(req, res.clone()).catch(() => {});
    return res;
  } catch (_) {
    const hit = await cache.match(req);
    if (hit) return hit;
    if (req.mode === 'navigate') return (await cache.match('index.html')) || Response.error();
    return Response.error();
  }
}

function withTimeout(p, ms) {
  return new Promise((resolve, reject) => {
    const t = setTimeout(() => reject(new Error('timeout')), ms);
    p.then(r => { clearTimeout(t); resolve(r); }, err => { clearTimeout(t); reject(err); });
  });
}
