// Name a piece from its first page: the title (and the composer, when it's
// there) printed at the top. A PDF made on a computer has its words in it and
// is read directly; a scan (like "EPSON001.pdf") is read with OCR, on the device.
import { getPdf, baseName } from './docs.js';

// Names that say nothing about the music: scanners, cameras, phones, dates.
const GENERIC = /^(epson|scan|scanned|scanner|scansnap|scan ?\d+|img|image|images|dsc|dscn|dcim|pxl|photo|picture|pic|document|doc|untitled|page|pages|file|new|cam ?scanner|adobe ?scan|genius ?scan|scanned music|scanned document|sheet ?music|music|copy|print|printout|pdf|brother|canon|hp|xerox|ricoh|sharp|lexmark|kodak|fujitsu|konica|kyocera|samsung|whatsapp image|screenshot|screen shot)[\s_\-#.()]*\d*[\s_\-#.()]*\d*$/i;
export function isGenericName(t) {
  const s = String(t || '').trim();
  return !s || GENERIC.test(s) || /^[\d\s_\-.:()]+$/.test(s) || /^(img|dsc|pxl|scan|epson)[_\- ]?\d{2,}/i.test(s) || /^\d{4}[-_.]?\d{2}[-_.]?\d{2}\b/.test(s) || /^[0-9a-f]{8}-[0-9a-f]{4}-/i.test(s);
}

// Lines at the top of a page that are never the title.
const INSTRUMENTS = 'violin|viola|cello|violoncello|contrabass|double bass|bass|string bass|flute|piccolo|oboe|english horn|clarinet|bass clarinet|bassoon|saxophone|alto sax|tenor sax|baritone sax|sax|trumpet|cornet|horn|french horn|trombone|bass trombone|euphonium|baritone|tuba|piano|keyboard|organ|harp|guitar|electric bass|drums|drum set|percussion|timpani|mallets|bells|xylophone|marimba|vibraphone|glockenspiel|voice|vocal|vocals|soprano|alto|tenor|soprano 1|soprano 2|satb|choir|conductor|score|full score|condensed score|part|solo|melody|lead sheet';
const SKIP = new RegExp([
  `^(${INSTRUMENTS})(\\s+(in\\s+)?[a-g]?\\s*(♭|b|flat|♯|#)?)?(\\s*[0-9ivx]+)?\\.?$`, // "Clarinet in B♭", "Violin I"
  '^(1st|2nd|3rd|4th|first|second|third)\\s+\\w+$',
  '^(allegro|allegretto|andante|andantino|adagio|largo|larghetto|lento|grave|moderato|presto|vivace|maestoso|cantabile|tempo|a tempo|moderately|slowly|brightly|fast|faster|slow|medium|swing|bright|ballad|rock|freely|rubato|march|waltz|gently|lively|with energy|with motion|tempo di|mod\\.)\\b',
  '[♩♪=].{0,4}\\d', '^\\d+$', '©|\\(c\\)|copyright|all rights reserved|international|used by permission|unauthorized|printed in|www\\.|\\.com\\b|imslp|public domain|musescore',
  '^(page|p\\.)\\s*\\d', '^for\\s', '^(from|as performed|transcribed|edited|edition|version|duration|grade|level)\\b',
].join('|'), 'i');
const CREDIT = /\b(music by|words by|lyrics by|words and music by|composed by|composer|by|arr\.?|arranged by|arrangement|transcr\.?|orch\.?)\b/i;

const letters = (s) => (s.match(/\p{L}/gu) || []).length;
function looksLikeWords(s) {
  const t = s.replace(/\s+/g, '');
  if (t.length < 2) return false;
  if (letters(t) / t.length < 0.72) return false;
  return /\p{L}{3,}/u.test(s) || /^\p{L}{2}$/u.test(t);
}
const smallWords = new Set(['a', 'an', 'and', 'as', 'at', 'but', 'by', 'for', 'from', 'in', 'into', 'of', 'on', 'or', 'the', 'to', 'with', 'de', 'la', 'le', 'du', 'des', 'van', 'von', 'der', 'di', 'da']);
function tidyCase(s) {
  // ALL CAPS titles become Title Case; anything already mixed is left as printed
  if (letters(s) < 4 || s !== s.toUpperCase()) return s;
  return s.toLowerCase().split(/(\s+)/).map((w, i) => (i > 0 && smallWords.has(w) ? w : w.replace(/^(\p{L})/u, (c) => c.toUpperCase()))).join('');
}
function clean(s) {
  return s.replace(/[|_~^`]+/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—.,:;'"“”‘’*•]+|[\s\-–—,:;*•]+$/g, '').replace(/^["“'‘](.*)["”'’]$/, '$1').trim();
}

// Pick the title and composer from the lines near the top of the page.
// lines: [{text, x0, x1, y0, y1, h, conf}] in page pixels; W, H: page size.
export function pickTitle(lines, W, H) {
  const top = lines.filter((l) => l.y0 < H * 0.42 && (l.conf ?? 100) >= 68).map((l) => ({ ...l, text: clean(l.text) }))
    .filter((l) => l.text.length >= 2 && l.text.length <= 80 && looksLikeWords(l.text));
  const centered = (l) => Math.abs((l.x0 + l.x1) / 2 - W / 2) < W * 0.14;
  const cands = top.filter((l) => !SKIP.test(l.text) && !(CREDIT.test(l.text) && !centered(l)));
  if (!cands.length) return { title: '', composer: '' };
  const score = (l) => l.h * (centered(l) ? 1.2 : 1) * (CREDIT.test(l.text) ? 0.5 : 1);
  const best = cands.reduce((a, b) => (score(b) > score(a) ? b : a));
  // a title set much like the text around it, and not centred, is a guess too far
  const sizes = top.map((l) => l.h).sort((a, b) => a - b);
  const median = sizes[Math.floor(sizes.length / 2)] || best.h;
  const sure = centered(best) || best.h >= median * 1.3 || top.length === 1;
  let title = '';
  if (sure) {
    const parts = [best];
    // a second line of the title, set nearly as large right under it
    const next = cands.find((l) => l !== best && l.y0 > best.y0 && l.y0 - best.y1 < best.h * 0.9 && l.h >= best.h * 0.72 && centered(l) === centered(best) && !CREDIT.test(l.text));
    if (next) parts.push(next);
    title = tidyCase(clean(parts.map((p) => p.text).join(' ')));
    if (/^\(.*\)$/.test(title) || title.length < 2) title = '';
  }
  // composer: a credit line ("Music by …", "by …"), or a name set to the right
  const others = top.filter((l) => l !== best && !SKIP.test(l.text) && l.y0 < H * 0.45);
  const strip = (s) => clean(s.replace(/\((?=[^)]*\d)[^)]*\)/g, '').replace(/\b(\d{4})\s*[-–]\s*(\d{2,4})\b/g, '')
    .replace(/^.*?\b(words and music by|music and lyrics by|music by|composed by|by)\b[\s.:]*/i, '').replace(/\s*\b(arr\.?|arranged by|words by|lyrics by|transcribed by|ed\.|edited by)\b.*$/i, ''));
  const nameLike = (s) => /^\p{Lu}[\p{L}.'’\-]*(\s+(\p{L}[\p{L}.'’\-]*|&|and)){0,5}$/u.test(s) && s.split(/\s+/).length <= 6;
  let composer = '';
  const credit = others.find((l) => /\b(music by|composed by|words and music by|music and lyrics by)\b/i.test(l.text))
    || others.find((l) => /(^|\s)by\s/i.test(l.text) && !/\barr/i.test(l.text.split(/by/i)[0]));
  if (credit) composer = strip(credit.text);
  if (!composer) {
    const right = others.filter((l) => l.x1 > W * 0.68 && l.x0 > W * 0.42 && !/^\s*(arr|arranged|words|lyrics|transcr|ed\.)/i.test(l.text))
      .sort((a, b) => a.y0 - b.y0);
    for (const l of right) { const s = strip(l.text); if (s && nameLike(s)) { composer = s; break; } }
  }
  if (composer && (composer.length > 60 || !looksLikeWords(composer) || composer === title)) composer = '';
  return { title, composer: composer ? tidyCase(composer) : '' };
}

// ---- the words already in a PDF ----
async function textLines(page) {
  const vp = page.getViewport({ scale: 1 });
  const tc = await page.getTextContent();
  const items = tc.items.filter((it) => it.str && it.str.trim()).map((it) => {
    const [a, b, c, d, e, f] = it.transform;
    const size = Math.hypot(c, d) || it.height || 10;
    const [x, y] = vp.convertToViewportPoint(e, f);
    return { s: it.str, x0: x, x1: x + (it.width || size * it.str.length * 0.5), base: y, size };
  });
  const chars = items.reduce((n, it) => n + it.s.trim().length, 0);
  if (chars < 12) return null; // a scan: no words to read
  items.sort((p, q) => p.base - q.base || p.x0 - q.x0);
  const lines = [];
  for (const it of items) {
    const l = lines.find((L) => Math.abs(L.base - it.base) < Math.max(L.h, it.size) * 0.45 && it.x0 - L.x1 < Math.max(L.h, it.size) * 3);
    if (l) { l.parts.push(it); l.x0 = Math.min(l.x0, it.x0); l.x1 = Math.max(l.x1, it.x1); l.h = Math.max(l.h, it.size); }
    else lines.push({ parts: [it], x0: it.x0, x1: it.x1, base: it.base, h: it.size });
  }
  return {
    W: vp.width, H: vp.height,
    lines: lines.map((l) => {
      l.parts.sort((p, q) => p.x0 - q.x0);
      let text = '';
      for (let i = 0; i < l.parts.length; i++) {
        const p = l.parts[i], prev = l.parts[i - 1];
        if (prev && p.x0 - prev.x1 > p.size * 0.18 && !text.endsWith(' ')) text += ' ';
        text += p.s;
      }
      return { text, x0: l.x0, x1: l.x1, y0: l.base - l.h, y1: l.base, h: l.h, conf: 100 };
    }),
  };
}

// ---- OCR, for scans ----
let workerP = null, idleTimer = null;
function ocrWorker() {
  clearTimeout(idleTimer);
  if (!workerP) {
    const base = new URL('../vendor/tesseract/', import.meta.url).href;
    workerP = import('../vendor/tesseract/tesseract.esm.min.js').then(({ default: T }) =>
      (T.createWorker || T.default?.createWorker)('eng', 1, { workerPath: base + 'worker.min.js', corePath: base, langPath: base, gzip: true, workerBlobURL: false })
        // "sparse text": find scattered headings anywhere, instead of laying out a page
        // of prose (which can skip a big title, and joins left and right credits)
        .then(async (w) => { await w.setParameters({ tessedit_pageseg_mode: '11' }); return w; }));
    workerP.catch(() => { workerP = null; });
  }
  return workerP;
}
// let the OCR engine go a little while after the last use (it takes memory)
function releaseSoon() {
  clearTimeout(idleTimer);
  idleTimer = setTimeout(async () => { const w = workerP; workerP = null; try { (await w)?.terminate(); } catch {} }, 60000);
}

async function ocrLines(canvas) {
  const w = await ocrWorker();
  try {
    const r = await w.recognize(canvas, {}, { text: true, blocks: true });
    const lines = r.data.lines || (r.data.blocks || []).flatMap((b) => b.paragraphs.flatMap((p) => p.lines));
    // split a line wherever the words are far apart ("Violin ……… Jules Massenet")
    const out = [];
    for (const l of lines) {
      const h = l.bbox.y1 - l.bbox.y0;
      let seg = [];
      const flush = () => {
        if (!seg.length) return;
        const conf = seg.reduce((a, w) => a + w.confidence, 0) / seg.length;
        out.push({ text: seg.map((w) => w.text).join(' '), x0: seg[0].bbox.x0, x1: seg[seg.length - 1].bbox.x1,
          y0: Math.min(...seg.map((w) => w.bbox.y0)), y1: Math.max(...seg.map((w) => w.bbox.y1)), h, conf });
        seg = [];
      };
      for (const w of l.words || []) {
        if (seg.length && w.bbox.x0 - seg[seg.length - 1].bbox.x1 > h * 2.2) flush();
        seg.push(w);
      }
      flush();
    }
    return out;
  } finally { releaseSoon(); }
}

// Draw the top of a page (where titles live) into a canvas for OCR.
function topOf(source, sw, sh) {
  const W = 1800, scale = W / sw, H = Math.round(sh * scale);
  const c = document.createElement('canvas');
  c.width = W; c.height = Math.round(H * 0.42);
  const g = c.getContext('2d', { willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  g.drawImage(source, 0, 0, sw, sh, 0, 0, W, H);
  return { canvas: c, W, H };
}

async function readPage(page) {
  const fromText = await textLines(page).catch(() => null);
  if (fromText) return pickTitle(fromText.lines, fromText.W, fromText.H);
  const vp0 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: 1800 / vp0.width });
  const full = document.createElement('canvas');
  full.width = Math.round(vp.width); full.height = Math.round(vp.height * 0.42);
  const g = full.getContext('2d');
  g.fillStyle = '#fff'; g.fillRect(0, 0, full.width, full.height);
  await page.render({ canvasContext: g, viewport: vp }).promise;
  const lines = await ocrLines(full);
  return pickTitle(lines, vp.width, vp.height);
}

// The title and composer printed on a piece's first page.
export async function readTitle(doc) {
  if (doc.kind !== 'pdf') return { title: '', composer: '' };
  const pdf = await getPdf(doc);
  return readPage(await pdf.getPage(1));
}

// The same, for a photographed page that isn't saved yet (a Blob or image).
export async function readTitleFromImage(blob) {
  const bmp = await createImageBitmap(blob);
  const { canvas, W, H } = topOf(bmp, bmp.width, bmp.height);
  bmp.close?.();
  return pickTitle(await ocrLines(canvas), W, H);
}

// Give pieces with scanner-style names ("EPSON001") the title from their first
// page, and note the composer. Returns the pieces that changed.
export async function nameFromPages(docs, { onProgress = () => {}, rename = (d) => isGenericName(d.title), save } = {}) {
  const changed = [];
  let i = 0;
  for (const d of docs) {
    i++;
    if (d.kind !== 'pdf') continue;
    const wantTitle = rename(d);
    if (!wantTitle && d.composer) continue;
    onProgress(i, docs.length, d);
    let r;
    try { r = await readTitle(d); } catch (e) { console.warn('title reading failed', d.title, e); continue; }
    let touched = false;
    if (wantTitle && r.title) { d.title = r.title; touched = true; }
    if (r.composer && !d.composer) { d.composer = r.composer; touched = true; }
    if (touched) { d.updated = Date.now(); if (save) await save(d); changed.push(d); }
  }
  return changed;
}

// What to call each newly imported piece: the title and composer printed on its
// first page (or written in a MusicXML/MIDI file); otherwise the file name.
// how: 'page' | 'file' | 'none'
export async function suggestNames(docs, onProgress = () => {}) {
  const out = [];
  let i = 0;
  for (const d of docs) {
    i++;
    onProgress(i, docs.length, d);
    const fileName = baseName(d.srcName || d.title);
    if (d.kind === 'pdf') {
      let r = { title: '', composer: '' };
      try { r = await readTitle(d); } catch (e) { console.warn('title reading failed', d.title, e); }
      // a title saved inside the PDF (not a scanner's) is the next best thing
      const fallback = !isGenericName(d.title) && d.title !== fileName ? d.title : fileName;
      out.push({ doc: d, title: r.title || fallback, composer: r.composer || d.composer || '', how: r.title ? 'page' : 'none', fileName });
    } else {
      const fromFile = d.title && d.title !== fileName;
      out.push({ doc: d, title: d.title || fileName, composer: d.composer || '', how: fromFile || d.composer ? 'file' : 'none', fileName });
    }
  }
  return out;
}
