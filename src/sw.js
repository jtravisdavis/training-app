// Service worker: makes the app open with no connection and install to the home screen.
//
// The build fills in VERSION and FILES. Every file of one build is stored together under that version, so
// the app never runs a mix of old and new files. A new build installs in the background and waits; the
// page shows "Update ready" and the new version takes over when the person taps it (or next cold start).
// Only this site's own files are handled here. Calls to GitHub and to the coach go straight to the network.

const VERSION = '__VERSION__';
const FILES = __FILES__;
const CACHE = 'training-' + VERSION;

self.addEventListener('install', (event) => {
  event.waitUntil(
    caches.open(CACHE).then((cache) => cache.addAll(FILES.map((f) => new Request(f, { cache: 'reload' })))),
  );
});

self.addEventListener('activate', (event) => {
  event.waitUntil(
    (async () => {
      for (const key of await caches.keys()) {
        if (key.startsWith('training-') && key !== CACHE) await caches.delete(key);
      }
      await self.clients.claim();
    })(),
  );
});

self.addEventListener('message', (event) => {
  if (event.data === 'skip-waiting') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin !== self.location.origin) return;
  event.respondWith(
    (async () => {
      const cache = await caches.open(CACHE);
      // Hosts add Vary headers that would make a cached file miss for a request with different headers.
      const opts = { ignoreSearch: true, ignoreVary: true };
      const hit =
        (await cache.match(req, opts)) || (req.mode === 'navigate' ? await cache.match('./', opts) : null);
      if (hit) return hit;
      try {
        return await fetch(req);
      } catch {
        return new Response('Offline', { status: 503, headers: { 'Content-Type': 'text/plain' } });
      }
    })(),
  );
});
