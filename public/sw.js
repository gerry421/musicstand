// Offline support: the whole app is cached on first load, so music already on
// the device opens with no internet (e.g. at a gig). Bump VERSION on each release.
const VERSION = 'musicstand-1.12.0';
const ASSETS = [
  './', 'index.html', 'privacy.html', 'manifest.webmanifest', 'css/app.css',
  'js/main.js', 'js/ui.js', 'js/icons.js', 'js/api.js', 'js/store.js', 'js/settings.js', 'js/library.js',
  'js/viewer.js', 'js/ink.js', 'js/docs.js', 'js/score.js', 'js/midi2xml.js', 'js/scanner.js',
  'js/pdftools.js', 'js/sync.js', 'js/account.js', 'js/programs.js', 'js/drive.js', 'js/backends.js', 'js/config.js', 'js/enhance.js', 'js/cleanup.js', 'js/driveshare.js', 'js/transfer.js', 'js/help.js', 'js/titles.js', 'demo/practice.pdf', 'js/icons-ph-light.js', 'js/icons-ph-regular.js', 'js/icons-ph-duotone.js', 'js/icons-ph-fill.js',
  'vendor/pdf.min.mjs', 'vendor/pdf.worker.min.mjs', 'vendor/opensheetmusicdisplay.min.js',
  'vendor/pdf-lib.min.js', 'vendor/tonejs-midi.mjs',
  'icons/icon-192.png', 'icons/icon-512.png', 'icons/apple-touch-icon.png', 'icons/maskable-512.png',
];

self.addEventListener('install', (e) => {
  e.waitUntil(caches.open(VERSION).then((c) => c.addAll(ASSETS)).then(() => self.skipWaiting()));
});

self.addEventListener('activate', (e) => {
  e.waitUntil(caches.keys().then((keys) => Promise.all(keys.filter((k) => k !== VERSION && !k.startsWith(OCR_CACHE)).map((k) => caches.delete(k)))).then(() => self.clients.claim()));
});

// The text-recognition engine (about 11 MB) is fetched only when a scan needs
// reading, and kept across app updates so it isn't downloaded again.
const OCR_CACHE = 'musicstand-ocr-5';
self.addEventListener('fetch', (e) => {
  if (e.request.method === 'GET' && e.request.url.includes('/vendor/tesseract/')) {
    e.respondWith(caches.open(OCR_CACHE).then((c) => c.match(e.request).then((hit) => hit || fetch(e.request).then((r) => { if (r.ok) c.put(e.request, r.clone()); return r; }))));
    return;
  }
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
