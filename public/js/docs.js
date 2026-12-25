// Importing files into the library and turning any piece into renderable pages.
import * as pdfjsLib from '../vendor/pdf.min.mjs';
import * as store from './store.js';
import { renderScore, bufferToBinaryString, svgToCanvas } from './score.js';
import { midiToMusicXML } from './midi2xml.js';
import { uid } from './ui.js';
import { imagesToPdf } from './pdftools.js';

pdfjsLib.GlobalWorkerOptions.workerSrc = new URL('../vendor/pdf.worker.min.mjs', import.meta.url).href;
export { pdfjsLib };

const MAX_CANVAS_PIXELS = 14_000_000; // iPad Safari limit is ~16.7M per canvas

export const ACCEPT = '.pdf,application/pdf,image/*,.musicxml,.xml,.mxl,.mid,.midi,audio/midi,audio/x-midi,application/vnd.recordare.musicxml,application/vnd.recordare.musicxml+xml';

export function detectType(file) {
  const n = (file.name || '').toLowerCase();
  const t = file.type || '';
  if (n.endsWith('.pdf') || t === 'application/pdf') return 'pdf';
  if (n.endsWith('.mxl') || t === 'application/vnd.recordare.musicxml') return 'mxl';
  if (n.endsWith('.musicxml') || n.endsWith('.xml') || t.includes('musicxml')) return 'musicxml';
  if (n.endsWith('.mid') || n.endsWith('.midi') || t.includes('midi')) return 'midi';
  if (t.startsWith('image/') || /\.(jpe?g|png|gif|webp|heic|heif|tiff?|bmp)$/.test(n)) return 'image';
  return null;
}

export const baseName = (name) => (name || 'Untitled').replace(/\.[^.]+$/, '').replace(/[_]+/g, ' ').trim() || 'Untitled';

function newDoc(fields) {
  const now = Date.now();
  return { id: uid(), created: now, updated: now, deleted: false, uploaded: false, ...fields };
}

async function canvasToBlob(c, type = 'image/jpeg', q = 0.85) {
  return new Promise((res) => c.toBlob(res, type, q));
}

// ---------- page sources ----------

async function loadImage(blob) {
  const url = URL.createObjectURL(blob);
  const img = new Image();
  img.src = url;
  try { await img.decode(); } catch (e) { URL.revokeObjectURL(url); throw new Error('This image format cannot be opened in this browser'); }
  img._url = url;
  return img;
}

// Make sure the browser can show an image; convert HEIC/TIFF etc. to JPEG when needed.
async function normalizeImage(blob) {
  const img = await loadImage(blob);
  const w = img.naturalWidth, h = img.naturalHeight;
  let out = blob;
  if (!/image\/(jpeg|png|webp|gif)/.test(blob.type)) {
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0);
    out = await canvasToBlob(c, 'image/jpeg', 0.92);
  }
  URL.revokeObjectURL(img._url);
  return { blob: out, w, h };
}

const pdfCache = new Map();
export async function getPdf(doc) {
  if (pdfCache.has(doc.id)) return pdfCache.get(doc.id);
  const blob = await store.getBlob(doc.id + ':src');
  if (!blob) throw new Error('The PDF file is not on this device yet');
  const p = pdfjsLib.getDocument({ data: new Uint8Array(await blob.arrayBuffer()), isEvalSupported: false }).promise;
  pdfCache.set(doc.id, p);
  p.catch(() => pdfCache.delete(doc.id));
  return p;
}
export function releasePdf(id) {
  const p = pdfCache.get(id);
  if (p) { pdfCache.delete(id); p.then((d) => d.destroy()).catch(() => {}); }
}

// Score source → MusicXML text/binary for OSMD
async function scoreSource(doc) {
  const blob = await store.getBlob(doc.id + ':src');
  if (!blob) throw new Error('The score file is not on this device yet');
  if (doc.srcType === 'mxl') return bufferToBinaryString(await blob.arrayBuffer());
  if (doc.srcType === 'midi') return midiToMusicXML(await blob.arrayBuffer(), doc.title).xml;
  return blob.text();
}

// Score pages are rendered once and cached as SVG. Pieces synced from another
// device arrive without the cache, so it's rebuilt here.
export async function ensureScorePages(doc) {
  if (doc.kind !== 'score') return doc;
  const keys = await store.blobKeys(doc.id);
  if (keys.includes(doc.id + ':p0') && keys.includes(doc.id + ':thumb')) return doc;
  const r = await renderScore(await scoreSource(doc));
  for (let i = 0; i < r.pages.length; i++) await store.putBlob(`${doc.id}:p${i}`, new Blob([r.pages[i]], { type: 'image/svg+xml' }));
  if (r.pages.length !== doc.pageCount) {
    doc.pageCount = r.pages.length;
    doc.pages = r.sizes;
    await store.putDoc(doc);
  }
  await makeThumb(doc);
  return doc;
}

// Renders page i into an element sized cssW × cssH (CSS px).
// Returns {el, cancel}. PDFs are rasterised at the screen's full pixel density.
export function renderPage(doc, i, cssW, cssH, { dpr = window.devicePixelRatio || 1 } = {}) {
  let cancelled = false;
  let task = null;
  const promise = (async () => {
    if (doc.kind === 'pdf') {
      const pdf = await getPdf(doc);
      const page = await pdf.getPage(i + 1);
      const vp1 = page.getViewport({ scale: 1 });
      let scale = (cssW * dpr) / vp1.width;
      const px = vp1.width * vp1.height * scale * scale;
      if (px > MAX_CANVAS_PIXELS) scale *= Math.sqrt(MAX_CANVAS_PIXELS / px);
      const vp = page.getViewport({ scale });
      const c = document.createElement('canvas');
      c.width = Math.floor(vp.width); c.height = Math.floor(vp.height);
      c.className = 'pg-content';
      const g = c.getContext('2d', { alpha: false });
      g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
      if (cancelled) return null;
      task = page.render({ canvasContext: g, viewport: vp, background: '#fff' });
      await task.promise;
      return c;
    }
    const blob = await store.getBlob(`${doc.id}:p${i}`);
    if (!blob) throw new Error('Page not available');
    const img = await loadImage(blob);
    img.className = 'pg-content';
    img.draggable = false;
    return img;
  })();
  return {
    promise,
    cancel() { cancelled = true; try { task && task.cancel(); } catch {} },
  };
}

export async function makeThumb(doc) {
  try {
    const W = 240;
    const size = doc.pages?.[0] || { w: 612, h: 792 };
    const H = Math.round((W * size.h) / size.w);
    let src;
    if (doc.kind === 'score') {
      const svg = await store.getBlob(`${doc.id}:p0`);
      src = await svgToCanvas(await svg.text(), W);
    } else {
      const r = renderPage(doc, 0, W, H, { dpr: 1 });
      src = await r.promise;
    }
    const c = document.createElement('canvas');
    c.width = W; c.height = H;
    const g = c.getContext('2d');
    g.fillStyle = '#fff'; g.fillRect(0, 0, W, H);
    g.drawImage(src, 0, 0, W, H);
    if (src._url) URL.revokeObjectURL(src._url);
    await store.putBlob(doc.id + ':thumb', await canvasToBlob(c, 'image/jpeg', 0.8));
  } catch (e) { console.warn('thumb failed', e); }
}

// ---------- importing ----------

export async function importPdf(file, title) {
  const doc = newDoc({ kind: 'pdf', srcType: 'pdf', srcName: file.name, title: title || baseName(file.name), rev: 1 });
  const data = new Uint8Array(await file.arrayBuffer());
  const pdf = await pdfjsLib.getDocument({ data: data.slice(), isEvalSupported: false }).promise;
  doc.pageCount = pdf.numPages;
  doc.pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const vp = (await pdf.getPage(i)).getViewport({ scale: 1 });
    doc.pages.push({ w: Math.round(vp.width), h: Math.round(vp.height) });
  }
  if (!title) try {
    const meta = await pdf.getMetadata();
    const t = meta?.info?.Title;
    if (t && t.trim().length > 2 && !/untitled|microsoft|\.pdf$/i.test(t)) doc.title = t.trim();
  } catch {}
  pdf.destroy();
  await store.putBlob(doc.id + ':src', new Blob([data], { type: 'application/pdf' }));
  await store.putDoc(doc);
  await makeThumb(doc);
  return doc;
}

// Scanned or photographed pages are saved as a PDF, like everything else.
// pages: [{blob, w, h}]
export async function importImagePages(pages, title) {
  const pdfBlob = await imagesToPdf(pages, title);
  const file = new File([pdfBlob], title + '.pdf', { type: 'application/pdf' });
  return importPdf(file, title);
}

export async function importImages(files) {
  const pages = [];
  for (const f of files) pages.push(await normalizeImage(f));
  return importImagePages(pages, baseName(files[0].name));
}

export async function importScore(file, srcType) {
  const doc = newDoc({ kind: 'score', srcType, srcName: file.name, title: baseName(file.name), rev: 1 });
  let source;
  if (srcType === 'mxl') source = bufferToBinaryString(await file.arrayBuffer());
  else if (srcType === 'midi') {
    const r = midiToMusicXML(await file.arrayBuffer(), doc.title);
    source = r.xml;
    if (r.title && r.title !== doc.title) doc.title = r.title;
  } else source = await file.text();
  const r = await renderScore(source);
  if (r.title && srcType !== 'midi') doc.title = r.title;
  if (r.composer) doc.composer = r.composer;
  doc.pageCount = r.pages.length;
  doc.pages = r.sizes;
  await store.putBlob(doc.id + ':src', new Blob([await file.arrayBuffer()], { type: file.type || 'application/octet-stream' }));
  for (let i = 0; i < r.pages.length; i++) await store.putBlob(`${doc.id}:p${i}`, new Blob([r.pages[i]], { type: 'image/svg+xml' }));
  await store.putDoc(doc);
  await makeThumb(doc);
  return doc;
}

// Import a mixed selection. Images picked together become one piece.
export async function importFiles(files, onProgress = () => {}) {
  const out = [];
  const errors = [];
  const images = files.filter((f) => detectType(f) === 'image');
  const others = files.filter((f) => detectType(f) !== 'image');
  for (const f of others) {
    onProgress(`Importing ${f.name}…`);
    const t = detectType(f);
    try {
      if (t === 'pdf') out.push(await importPdf(f));
      else if (t === 'musicxml' || t === 'mxl' || t === 'midi') out.push(await importScore(f, t));
      else errors.push(`${f.name}: unsupported file type`);
    } catch (e) {
      console.error(e);
      errors.push(`${f.name}: ${e.message || e}`);
    }
  }
  if (images.length) {
    onProgress(`Importing ${images.length} image${images.length > 1 ? 's' : ''}…`);
    try { out.push(await importImages(images)); } catch (e) { errors.push(`Images: ${e.message || e}`); }
  }
  return { docs: out, errors };
}

export async function deletePieceLocal(id) {
  releasePdf(id);
  await store.deleteBlobs(id);
  await store.removeAnn(id);
  await store.removeDoc(id);
}

// Which blobs make up the piece itself (what gets synced).
export function syncedBlobNames(doc) {
  if (doc.kind === 'images') return Array.from({ length: doc.pageCount }, (_, i) => 'p' + i);
  return ['src'];
}

// After a piece's file changes (or arrives from another device), rebuild the local
// caches that are derived from it.
export async function rebuildDerived(doc) {
  releasePdf(doc.id);
  if (doc.kind === 'score') {
    const keys = await store.blobKeys(doc.id);
    for (const k of keys) if (/:p\d+$|:thumb$/.test(k)) await store.deleteBlob(k);
    await ensureScorePages(doc);
  } else {
    await makeThumb(doc);
  }
  await store.kvSet('crop:' + doc.id, null);
}
