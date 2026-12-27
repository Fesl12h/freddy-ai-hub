// Hält nur die Oberfläche offline bereit. Daten (/api) und Vorschauen (/p) gehen immer direkt ins Netz.
const CACHE = 'freddy-1';
self.addEventListener('install', (e) => e.waitUntil(caches.open(CACHE).then((c) => c.addAll(['/', '/icon.svg', '/manifest.webmanifest'])).then(() => self.skipWaiting())));
self.addEventListener('activate', (e) => e.waitUntil(caches.keys().then((k) => Promise.all(k.filter((x) => x !== CACHE).map((x) => caches.delete(x)))).then(() => self.clients.claim())));
self.addEventListener('fetch', (e) => {
  const u = new URL(e.request.url);
  if (e.request.method !== 'GET' || u.origin !== location.origin || /^\/(api|p)\//.test(u.pathname)) return;
  const keep = (r, key) => { if (r.ok) { const copy = r.clone(); caches.open(CACHE).then((c) => c.put(key, copy)); } return r; };
  if (e.request.mode === 'navigate') e.respondWith(fetch(e.request).then((r) => keep(r, '/')).catch(() => caches.match('/')));
  else if (u.pathname.startsWith('/assets/')) e.respondWith(caches.match(e.request).then((hit) => hit || fetch(e.request).then((r) => keep(r, e.request))));
});
