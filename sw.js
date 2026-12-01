// Muxics service worker: network first, cached copy when offline.
// The offline reader (library/omr/, ~195 MB) lives in its own "musisc-omr-<version>" cache, filled by the
// page when the user agrees to download it; those files are served cache-first and never copied here.
const CACHE = 'musisc-v6';
const CORE = ['./', './index.html', './app.js', './abcjs-basic-min.js', './piano.json', './manifest.webmanifest', './icon.svg'];

// Fonts: on the first visit the page loads them before this worker is in charge, so they would not be
// saved until the next visit. Save them here instead: read the fonts link from the cached page (the one
// place it is written), then save that stylesheet and its Latin font files. Never fails the install.
async function saveFonts(c) {
  try {
    const page = await (await c.match('./index.html')).text();
    const href = (page.match(/https:\/\/fonts\.googleapis\.com\/css2\?[^"'\s>]+/) || [])[0];
    if (!href) return;
    const cssUrl = href.replace(/&amp;/g, '&');
    const res = await fetch(cssUrl);
    if (!res.ok) return;
    const css = await res.clone().text();
    await c.put(cssUrl, res);
    let urls = [...css.matchAll(/\/\*\s*([\w-]+)\s*\*\/\s*@font-face\s*{[^}]*?url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)]
      .filter(m => m[1] === 'latin' || m[1] === 'latin-ext').map(m => m[2]);
    if (!urls.length) urls = [...css.matchAll(/url\((https:\/\/fonts\.gstatic\.com\/[^)]+)\)/g)].map(m => m[1]);
    await Promise.all([...new Set(urls)].map(u => fetch(u).then(r => r.ok && c.put(u, r)).catch(() => {})));
  } catch (e) {}
}

self.addEventListener('install', e => {
  e.waitUntil(caches.open(CACHE).then(c => c.addAll(CORE).then(() => saveFonts(c))).then(() => self.skipWaiting()));
});
self.addEventListener('activate', e => {
  e.waitUntil(caches.keys().then(keys => Promise.all(keys.filter(k => k !== CACHE && !k.startsWith('musisc-omr-')).map(k => caches.delete(k)))).then(() => self.clients.claim()));
});
self.addEventListener('fetch', e => {
  const req = e.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === location.origin && url.pathname.includes('/library/omr/')) {
    // the page checks for updates of manifest.json itself (cache: 'no-cache'); everything else is versioned by it
    if (url.pathname.endsWith('/manifest.json')) {
      e.respondWith(fetch(req).catch(() => caches.match(req, { ignoreSearch: true }).then(r => r || Response.error())));
    } else {
      e.respondWith(caches.match(req, { ignoreSearch: true }).then(r => r || fetch(req)));
    }
    return;
  }
  const cacheable = url.origin === location.origin || url.hostname.endsWith('fonts.googleapis.com') || url.hostname.endsWith('fonts.gstatic.com') || url.hostname === 'cdnjs.cloudflare.com';
  if (!cacheable) return;
  e.respondWith(
    fetch(req, url.origin === location.origin ? { cache: 'no-cache' } : {}).then(res => {
      if (res.ok || res.type === 'opaque') { const copy = res.clone(); caches.open(CACHE).then(c => c.put(req, copy)); }
      return res;
    }).catch(() => caches.match(req, { ignoreSearch: true, ignoreVary: true }).then(r => r || (req.mode === 'navigate' ? caches.match('./index.html') : Response.error())))
  );
});
