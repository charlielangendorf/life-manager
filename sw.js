// Lets the planner open without a connection: always try the network first,
// keep a copy, and fall back to it offline. Calls to GitHub's API are never
// touched; github.js looks after the data itself.
const CACHE = 'lifemgr-shell-v2';
const FONTS = ['https://fonts.googleapis.com', 'https://fonts.gstatic.com'];

self.addEventListener('install', () => self.skipWaiting());

self.addEventListener('activate', (event) => {
  event.waitUntil(
    caches.keys()
      .then((keys) => Promise.all(keys.filter((k) => k !== CACHE).map((k) => caches.delete(k))))
      .then(() => self.clients.claim()),
  );
});

const keep = (req, res) => {
  if (res.ok) {
    const copy = res.clone();
    caches.open(CACHE).then((c) => c.put(req, copy));
  }
  return res;
};

self.addEventListener('fetch', (event) => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const { origin } = new URL(req.url);
  if (FONTS.includes(origin)) {
    // Fonts don't change, so a saved copy is as good as a new one.
    event.respondWith(caches.match(req).then((hit) => hit || fetch(req).then((res) => keep(req, res))));
    return;
  }
  if (origin !== self.location.origin) return;
  // 'no-cache' asks the server whether each file is still current, so an
  // update never arrives as a mix of old and new files.
  event.respondWith(
    fetch(req, { cache: 'no-cache' })
      .then((res) => keep(req, res))
      .catch(() => caches.match(req).then((hit) => hit
        || (req.mode === 'navigate' && caches.match('./'))
        || Response.error())),
  );
});
