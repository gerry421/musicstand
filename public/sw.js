// Offline support: the whole app is cached on first load, so music already on
// the device opens with no internet (e.g. at a gig). Bump VERSION on each release.
const VERSION = 'musicstand-1.11.3';
const ASSETS = [
  './', 'index.html', 'privacy.html', 'manifest.webmanifest', 'css/app.css',
  'js/main.js', 'js/ui.js', 'js/icons.js', 'js/api.js', 'js/store.js', 'js/settings.js', 'js/library.js',
  'js/viewer.js', 'js/ink.js', 'js/docs.js', 'js/score.js', 'js/midi2xml.js', 'js/scanner.js',
  'js/pdftools.js', 'js/sync.js', 'js/account.js', 'js/programs.js', 'js/drive.js', 'js/backends.js', 'js/config.js', 'js/enhance.js', 'js/cleanup.js', 'js/driveshare.js', 'js/transfer.js', 'js/help.js', 'demo/practice.pdf', 'js/icons-ph-light.js', 'js/icons-ph-regular.js', 'js/icons-ph-duotone.js', 'js/icons-ph-fill.js',
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/opensheetmusicdisplay.min.js',
  'vendor/pdf-lib.min.js', 'vendor/tonejs-midi.mjs',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

self.addEventListener('fetch', (e) => {
  const url = new URL(e.request.url);
  if (e.request.method !== 'GET' || url.origin !== location.origin || url.pathname.includes('/api/')) return;
  if (e.request.mode === 'navigate') {
    e.respondWith(fetch(e.request).catch(() => caches.match('index.html')));
    return;
  }
  e.respondWith(
    caches.match(e.request, { ignoreSearch: true }).then((hit) => hit || fetch(e.request).then((r) => {
      if (r.ok && r.type === 'basic') { const copy = r.clone(); caches.open(VERSION).then((c) => c.put(e.request, copy)); }
      return r;
    })),
  );
});
