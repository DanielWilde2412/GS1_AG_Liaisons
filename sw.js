// Service worker: lets the viewer open and show the list with no network.
//
// - The app shell (page, styles, scripts, icons) is cached when the worker
//   installs, and served from that cache.
// - The data is fetched from the network first, so readers always get the
//   latest list when online. That covers the page's own copy and the copy on
//   GitHub (raw.githubusercontent.com, see js/source.js). Each good response is also saved, and that saved
//   copy is used when the network fails, marked with an X-Served-From: cache
//   header so the page can say it is showing a saved copy.
//
// WHENEVER A SHELL FILE CHANGES, BUMP VERSION, so returning visitors get the
// new files. tests/sw.test.js checks that SHELL lists every file the page loads.

const VERSION = 'v4';
const SHELL_CACHE = `ag-liaisons-shell-${VERSION}`;
const DATA_CACHE = 'ag-liaisons-data';

const SHELL = [
  './',
  'index.html',
  'manifest.webmanifest',
  'css/style.css',
  'css/palette.css',
  'css/base.css',
  'css/tool.css',
  'lib/vue.global.prod.js',
  'js/viewer.js',
  'js/dataset.js',
  'js/source.js',
  'js/config.js',
  'assets/gs1logo.png',
  'assets/icon.svg',
  'assets/icon-192.png',
  'assets/icon-512.png',
];

const DATA_FILES = ['data/liaisons.jsonld', 'data/context.jsonld'];
const GITHUB_RAW = 'https://raw.githubusercontent.com';

self.addEventListener('install', event => {
  event.waitUntil((async () => {
    const cache = await caches.open(SHELL_CACHE);
    await cache.addAll(SHELL.map(path => new Request(path, { cache: 'reload' })));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', event => {
  event.waitUntil((async () => {
    const keep = new Set([SHELL_CACHE, DATA_CACHE]);
    for (const key of await caches.keys()) {
      if (key.startsWith('ag-liaisons-') && !keep.has(key)) await caches.delete(key);
    }
    await self.clients.claim();
  })());
});

self.addEventListener('fetch', event => {
  const req = event.request;
  if (req.method !== 'GET') return;
  const url = new URL(req.url);
  if (url.origin === GITHUB_RAW) {
    // The data read from GitHub: saved like the page's own copy, keyed without ?v=.
    if (DATA_FILES.some(f => url.pathname.endsWith('/' + f))) {
      event.respondWith(networkFirst(req, url.origin + url.pathname));
    }
    return;
  }
  if (url.origin !== self.location.origin) return;

  const scope = new URL(self.registration.scope);
  const path = url.pathname.startsWith(scope.pathname) ? url.pathname.slice(scope.pathname.length) : null;
  if (path === null) return;

  if (DATA_FILES.includes(path)) {
    event.respondWith(networkFirst(req, new URL(path, scope).href));
  } else if (req.mode === 'navigate') {
    // The viewer's address, with or without ?view=…&q=…, is served offline.
    // Other pages (the editor) need the network and are left to the browser.
    if (path === '' || path === 'index.html') {
      event.respondWith(cacheFirst(req, new URL('index.html', scope).href, true));
    }
  } else if (SHELL.includes(path)) {
    event.respondWith(cacheFirst(req, url.href.split('?')[0], false));
  }
  // Anything else (editor scripts, mock API calls in development) goes
  // straight to the network as if there were no service worker.
});

async function networkFirst(req, cacheKey) {
  const cache = await caches.open(DATA_CACHE);
  try {
    const res = await fetch(req);
    if (res.ok) await cache.put(cacheKey, res.clone());
    return res;
  } catch (err) {
    const saved = await cache.match(cacheKey);
    if (!saved) throw err;
    const headers = new Headers(saved.headers);
    headers.set('X-Served-From', 'cache');
    return new Response(saved.body, { status: saved.status, statusText: saved.statusText, headers });
  }
}

async function cacheFirst(req, cacheKey, isPage) {
  const cache = await caches.open(SHELL_CACHE);
  const hit = await cache.match(cacheKey);
  if (hit) return hit;
  try {
    return await fetch(req);
  } catch (err) {
    if (isPage) {
      const page = await cache.match(new URL('./', self.registration.scope).href);
      if (page) return page;
    }
    throw err;
  }
}
