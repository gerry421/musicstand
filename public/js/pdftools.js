// PDF building and editing (pdf-lib): scans → PDF, add/rotate/delete pages,
// and exporting a PDF with annotations burned in.
import * as store from './store.js';
import { stampCanvas, shapeCommands, SHAPE_BY_K } from './ink.js';
import { svgToCanvas } from './score.js';

let libP = null;
export function PDFLib() {
  if (window.PDFLib) return Promise.resolve(window.PDFLib);
  if (!libP) {
    libP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = new URL('../vendor/pdf-lib.min.js', import.meta.url).href;
      s.onload = () => res(window.PDFLib);
      s.onerror = () => rej(new Error('Could not load the PDF tools'));
      document.head.append(s);
    });
  }
  return libP;
}

const LETTER_W = 612; // points

async function embedImage(pdf, blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  if (blob.type === 'image/png') return pdf.embedPng(bytes);
  if (blob.type === 'image/jpeg') return pdf.embedJpg(bytes);
  // anything else → JPEG via canvas
  const url = URL.createObjectURL(blob);
  try {
    const img = new Image(); img.src = url; await img.decode();
    const c = document.createElement('canvas');
    c.width = img.naturalWidth; c.height = img.naturalHeight;
    const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(img, 0, 0);
    const jb = await new Promise((r) => c.toBlob(r, 'image/jpeg', 0.92));
    return pdf.embedJpg(new Uint8Array(await jb.arrayBuffer()));
  } finally { URL.revokeObjectURL(url); }
}

async function addImagePages(pdf, pages) {
  for (const p of pages) {
    const img = await embedImage(pdf, p.blob);
    const h = (LETTER_W * img.height) / img.width;
    const page = pdf.addPage([LETTER_W, h]);
    page.drawImage(img, { x: 0, y: 0, width: LETTER_W, height: h });
  }
}

// pages: [{blob}] (JPEG/PNG) → PDF Blob
export async function imagesToPdf(pages, title = 'Scan') {
  const { PDFDocument } = await PDFLib();
  const pdf = await PDFDocument.create();
  pdf.setTitle(title);
  pdf.setCreator('MusicStand');
  await addImagePages(pdf, pages);
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

async function loadSrc(doc) {
  const { PDFDocument } = await PDFLib();
  const blob = await store.getBlob(doc.id + ':src');
  return PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { ignoreEncryption: true });
}

// A PDF of just pages from..to (0-based, inclusive) of a piece, without markings.
export async function pagesPdf(doc, from, to) {
  const { PDFDocument } = await PDFLib();
  const src = await loadSrc(doc);
  const out = await PDFDocument.create();
  const idx = [];
  for (let i = from; i <= to && i < src.getPageCount(); i++) idx.push(i);
  (await out.copyPages(src, idx)).forEach((pg) => out.addPage(pg));
  return new Blob([await out.save()], { type: 'application/pdf' });
}

function pageSizes(pdf) {
  return pdf.getPages().map((p) => {
    const { width, height } = p.getSize();
    const rot = ((p.getRotation().angle % 360) + 360) % 360;
    return rot === 90 || rot === 270 ? { w: Math.round(height), h: Math.round(width) } : { w: Math.round(width), h: Math.round(height) };
  });
}

async function saveSrc(doc, pdf, { keepBackup = false } = {}) {
  // any other page edit means "restore original pages" can no longer line up
  if (!keepBackup) await dropCleanupBackup(doc);
  const bytes = await pdf.save();
  await store.putBlob(doc.id + ':src', new Blob([bytes], { type: 'application/pdf' }));
  doc.pages = pageSizes(pdf);
  doc.pageCount = doc.pages.length;
  doc.rev = (doc.rev || 1) + 1;
  doc.updated = Date.now();
  await store.putDoc(doc);
  await store.kvSet('crop:' + doc.id, null);
}

export async function appendImages(doc, pages) {
  const pdf = await loadSrc(doc);
  await addImagePages(pdf, pages);
  await saveSrc(doc, pdf);
}

export async function appendPdf(doc, blob) {
  const { PDFDocument } = await PDFLib();
  const pdf = await loadSrc(doc);
  const other = await PDFDocument.load(new Uint8Array(await blob.arrayBuffer()), { ignoreEncryption: true });
  const copied = await pdf.copyPages(other, other.getPageIndices());
  copied.forEach((p) => pdf.addPage(p));
  await saveSrc(doc, pdf);
}

// Re-make annotations whose page moved or turned. Items are immutable (for safe
// syncing), so changed items get new ids and the old ones are marked deleted.
function rewriteAnn(ann, fn) {
  const now = Date.now();
  for (const it of Object.values(ann.items)) {
    const out = fn(it);
    if (out === it) continue;
    delete ann.items[it.id];
    ann.tomb[it.id] = now;
    if (out) {
      const nid = it.id.slice(0, 10) + Math.random().toString(36).slice(2, 10);
      ann.items[nid] = { ...out, id: nid };
    }
  }
  ann.updated = now; ann.dirty = true;
}

export async function rotatePage(doc, i) {
  const { degrees } = await PDFLib();
  const pdf = await loadSrc(doc);
  const page = pdf.getPage(i);
  const before = doc.pages[i];
  page.setRotation(degrees((page.getRotation().angle + 90) % 360));
  await saveSrc(doc, pdf);
  // turn this page's markings with it (clockwise)
  const a = before.h / before.w; // old height in old page-width units
  const ann = await store.getAnn(doc.id);
  rewriteAnn(ann, (it) => {
    if (it.pg !== i) return it;
    const r = (x, y) => [(a - y) / a, x / a];
    if (it.pts) {
      const pts = [];
      for (let k = 0; k < it.pts.length; k += 3) {
        const [x, y] = r(it.pts[k], it.pts[k + 1]);
        pts.push(+x.toFixed(4), +y.toFixed(4), it.pts[k + 2]);
      }
      return { ...it, pts, w: it.w / a };
    }
    const [x, y] = r(it.x, it.y);
    return { ...it, x, y, s: it.s / a };
  });
  await store.putAnn(ann);
}

export async function deletePage(doc, i) {
  const pdf = await loadSrc(doc);
  if (pdf.getPageCount() <= 1) throw new Error('A piece needs at least one page');
  pdf.removePage(i);
  await saveSrc(doc, pdf);
  const ann = await store.getAnn(doc.id);
  rewriteAnn(ann, (it) => (it.pg === i ? null : it.pg > i ? { ...it, pg: it.pg - 1 } : it));
  await store.putAnn(ann);
}

export async function movePage(doc, from, to) {
  const pdf = await loadSrc(doc);
  const n = pdf.getPageCount();
  if (to < 0 || to >= n || from === to) return;
  const [copied] = await pdf.copyPages(pdf, [from]);
  pdf.removePage(from);
  pdf.insertPage(to, copied);
  await saveSrc(doc, pdf);
  const map = (p) => {
    if (p === from) return to;
    if (from < to && p > from && p <= to) return p - 1;
    if (from > to && p >= to && p < from) return p + 1;
    return p;
  };
  const ann = await store.getAnn(doc.id);
  rewriteAnn(ann, (it) => (map(it.pg) === it.pg ? it : { ...it, pg: map(it.pg) }));
  await store.putAnn(ann);
}

// ---------- export with annotations ----------

function hexRgb(rgb, hex) {
  const n = parseInt(hex.slice(1), 16);
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

async function drawAnnotations(lib, pdf, page, items, pageW, pageH) {
  const { rgb, LineCapStyle, BlendMode } = lib;
  // pageW/pageH: the page's visible (rotation-applied) size in points.
  // Map page-width units → PDF user space, accounting for page rotation.
  const rot = ((page.getRotation().angle % 360) + 360) % 360;
  const { width: mw, height: mh } = page.getSize();
  const S = pageW;
  const map = (x, y) => {
    const vx = x * S, vy = y * S; // visible coords, origin top-left, y down
    switch (rot) {
      case 90: return [vy, vx];
      case 180: return [mw - vx, vy];
      case 270: return [mw - vy, mh - vx];
      default: return [vx, mh - vy];
    }
  };
  for (const it of items.filter((i) => i.t === 'hl')) {
    let d = '';
    for (let k = 0; k < it.pts.length; k += 3) {
      const [x, y] = map(it.pts[k], it.pts[k + 1]);
      d += `${k ? 'L' : 'M'}${x.toFixed(2)} ${(mh - y).toFixed(2)} `;
    }
    if (it.pts.length === 3) { const [x, y] = map(it.pts[0], it.pts[1]); d += `L${(x + 0.1).toFixed(2)} ${(mh - y).toFixed(2)}`; }
    page.drawSvgPath(d, { x: 0, y: mh, borderColor: hexRgb(rgb, it.c), borderWidth: it.w * S, borderOpacity: 0.42, borderLineCap: LineCapStyle.Round, blendMode: BlendMode.Multiply });
  }
  for (const it of items.filter((i) => i.t === 'pen')) {
    const color = hexRgb(rgb, it.c);
    const n = it.pts.length / 3;
    if (n === 1) {
      const [x, y] = map(it.pts[0], it.pts[1]);
      page.drawCircle({ x, y, size: (it.w * S * (0.45 + 0.9 * it.pts[2])) / 2, color });
      continue;
    }
    for (let k = 1; k < n; k++) {
      const [x0, y0] = map(it.pts[(k - 1) * 3], it.pts[(k - 1) * 3 + 1]);
      const [x1, y1] = map(it.pts[k * 3], it.pts[k * 3 + 1]);
      const p = (it.pts[(k - 1) * 3 + 2] + it.pts[k * 3 + 2]) / 2;
      page.drawLine({ start: { x: x0, y: y0 }, end: { x: x1, y: y1 }, thickness: it.w * S * (0.45 + 0.9 * p), color, lineCap: LineCapStyle.Round });
    }
  }
  for (const it of items.filter((i) => i.t === 'shape')) {
    let d = '';
    const P = (x, y) => { const [px, py] = map(x, y); return `${px.toFixed(2)} ${(mh - py).toFixed(2)}`; };
    for (const c of shapeCommands(it)) {
      if (c[0] === 'M') d += `M${P(c[1], c[2])} `;
      else if (c[0] === 'L') d += `L${P(c[1], c[2])} `;
      else if (c[0] === 'C') d += `C${P(c[1], c[2])} ${P(c[3], c[4])} ${P(c[5], c[6])} `;
      else d += 'Z ';
    }
    page.drawSvgPath(d, { x: 0, y: mh, borderColor: hexRgb(rgb, it.c), borderWidth: Math.max(0.5, it.w * S), borderLineCap: LineCapStyle.Round });
  }
  const stampCache = new Map();
  for (const it of items.filter((i) => i.t === 'stamp' || i.t === 'text')) {
    const key = `${it.t}|${it.g}|${it.c}|${it.s}`;
    let entry = stampCache.get(key);
    if (!entry) {
      const pxPerUnit = 2400; // high-res stamp image
      const { canvas, wU, hU } = stampCanvas(it, pxPerUnit);
      const png = await new Promise((r) => canvas.toBlob(r, 'image/png'));
      entry = { img: await pdf.embedPng(new Uint8Array(await png.arrayBuffer())), wU, hU };
      stampCache.set(key, entry);
    }
    const w = entry.wU * S, h = entry.hU * S;
    const [cx, cy] = map(it.x, it.y);
    const r = rot === 90 ? 90 : rot === 270 ? 270 : rot === 180 ? 180 : 0;
    // place centred, rotated with the page so it reads upright on screen
    const ang = (r * Math.PI) / 180;
    const ox = (-w / 2) * Math.cos(ang) + (h / 2) * Math.sin(ang);
    const oy = (-w / 2) * Math.sin(ang) - (h / 2) * Math.cos(ang);
    page.drawImage(entry.img, { x: cx + ox, y: cy + oy, width: w, height: h, rotate: lib.degrees(r) });
  }
}

export async function exportPdf(doc, ann, { withAnnotations = true } = {}) {
  const lib = await PDFLib();
  const { PDFDocument } = lib;
  const items = withAnnotations ? Object.values(ann.items || {}) : [];
  let pdf;
  if (doc.kind === 'pdf') {
    pdf = await loadSrc(doc);
  } else {
    pdf = await PDFDocument.create();
    for (let i = 0; i < doc.pageCount; i++) {
      const blob = await store.getBlob(`${doc.id}:p${i}`);
      let pageBlob = blob;
      if (doc.kind === 'score') {
        const c = await svgToCanvas(await blob.text(), 2550);
        pageBlob = await new Promise((r) => c.toBlob(r, 'image/png'));
      }
      await addImagePages(pdf, [{ blob: pageBlob }]);
    }
  }
  pdf.setTitle(doc.title);
  const pages = pdf.getPages();
  for (let i = 0; i < pages.length; i++) {
    const its = items.filter((it) => it.pg === i);
    if (!its.length) continue;
    const { width, height } = pages[i].getSize();
    const rot = ((pages[i].getRotation().angle % 360) + 360) % 360;
    const [vw, vh] = rot === 90 || rot === 270 ? [height, width] : [width, height];
    await drawAnnotations(lib, pdf, pages[i], its, vw, vh);
  }
  return new Blob([await pdf.save()], { type: 'application/pdf' });
}

// One PDF with every page of a program in order, markings included — a concert binder.
export async function exportProgram(prog, docsById) {
  const lib = await PDFLib();
  const { PDFDocument } = lib;
  const out = await PDFDocument.create();
  out.setTitle(prog.name);
  out.setCreator('MusicStand');
  const loaded = new Map();
  for (const it of prog.items) {
    const doc = docsById.get(it.doc);
    if (!doc || doc.deleted) continue;
    const from = Math.max(0, it.from ?? 0), to = Math.min(doc.pageCount - 1, it.to ?? doc.pageCount - 1);
    const ann = await store.getAnn(doc.id);
    const items = Object.values(ann.items || {});
    let pages;
    if (doc.kind === 'pdf') {
      if (!loaded.has(doc.id)) loaded.set(doc.id, await loadSrc(doc));
      const src = loaded.get(doc.id);
      const idx = [];
      for (let i = from; i <= to; i++) idx.push(i);
      pages = await out.copyPages(src, idx);
      pages.forEach((p) => out.addPage(p));
    } else {
      pages = [];
      for (let i = from; i <= to; i++) {
        const blob = await store.getBlob(`${doc.id}:p${i}`);
        let pageBlob = blob;
        if (doc.kind === 'score') {
          const c = await svgToCanvas(await blob.text(), 2550);
          pageBlob = await new Promise((r) => c.toBlob(r, 'image/png'));
        }
        await addImagePages(out, [{ blob: pageBlob }]);
        pages.push(out.getPage(out.getPageCount() - 1));
      }
    }
    for (let k = 0; k < pages.length; k++) {
      const its = items.filter((x) => x.pg === from + k);
      if (!its.length) continue;
      const page = pages[k];
      const { width, height } = page.getSize();
      const rot = ((page.getRotation().angle % 360) + 360) % 360;
      const [vw, vh] = rot === 90 || rot === 270 ? [height, width] : [width, height];
      await drawAnnotations(lib, out, page, its, vw, vh);
    }
  }
  if (!out.getPageCount()) throw new Error('This program has no pages yet');
  return new Blob([await out.save()], { type: 'application/pdf' });
}

// ---------- cleaned-up pages ----------
// Rotate markings on page i about the page centre, the same way a straightened
// page image was turned (deg as passed to enhance.rotateBy). Box shapes, stamps
// and text keep their size and orientation and just move with the music.
function turnMarks(ann, doc, angles) {
  rewriteAnn(ann, (it) => {
    const deg = angles[it.pg];
    if (!deg) return it;
    const a = doc.pages[it.pg].h / doc.pages[it.pg].w;
    const t = (-deg * Math.PI) / 180, c = Math.cos(t), s = Math.sin(t);
    const rot = (x, y) => { const dx = x - 0.5, dy = y - a / 2; return [+(0.5 + dx * c - dy * s).toFixed(4), +(a / 2 + dx * s + dy * c).toFixed(4)]; };
    if (it.pts) {
      const pts = it.pts.slice();
      for (let k = 0; k < pts.length; k += 3) [pts[k], pts[k + 1]] = rot(pts[k], pts[k + 1]);
      return { ...it, pts };
    }
    if (it.t === 'shape') {
      if (!SHAPE_BY_K[it.k]?.box) { const [x1, y1] = rot(it.x1, it.y1), [x2, y2] = rot(it.x2, it.y2); return { ...it, x1, y1, x2, y2 }; }
      const [cx, cy] = rot((it.x1 + it.x2) / 2, (it.y1 + it.y2) / 2), hx = (it.x2 - it.x1) / 2, hy = (it.y2 - it.y1) / 2;
      return { ...it, x1: cx - hx, y1: cy - hy, x2: cx + hx, y2: cy + hy };
    }
    const [x, y] = rot(it.x, it.y);
    return { ...it, x, y };
  });
}

async function dropCleanupBackup(doc) {
  if (await store.kvGet('clean:' + doc.id)) {
    await store.kvSet('clean:' + doc.id, null);
    await store.deleteBlob(doc.id + ':orig');
  }
}

export async function cleanupInfo(doc) { return store.kvGet('clean:' + doc.id); }

// results: [{i, blob, angle}] — replace those pages with the cleaned images (same
// page size), turning their markings to match. The first clean-up keeps a copy
// of the original file on this device so it can be put back.
export async function replacePageImages(doc, results) {
  const pdf = await loadSrc(doc);
  let info = await store.kvGet('clean:' + doc.id);
  if (!info) {
    await store.putBlob(doc.id + ':orig', await store.getBlob(doc.id + ':src'));
    info = { angles: {}, pageCount: doc.pageCount, at: Date.now() };
  }
  const angles = {};
  for (const r of results) {
    const { w, h } = doc.pages[r.i];
    const img = await embedImage(pdf, r.blob);
    pdf.removePage(r.i);
    const page = pdf.insertPage(r.i, [w, h]);
    page.drawImage(img, { x: 0, y: 0, width: w, height: h });
    if (r.angle) { angles[r.i] = r.angle; info.angles[r.i] = (info.angles[r.i] || 0) + r.angle; }
  }
  await saveSrc(doc, pdf, { keepBackup: true });
  await store.kvSet('clean:' + doc.id, info);
  if (Object.keys(angles).length) {
    const ann = await store.getAnn(doc.id);
    turnMarks(ann, doc, angles);
    await store.putAnn(ann);
  }
}

export async function restoreOriginalPages(doc) {
  const info = await store.kvGet('clean:' + doc.id);
  const orig = await store.getBlob(doc.id + ':orig');
  if (!info || !orig) throw new Error('The original pages aren’t kept on this device');
  const { PDFDocument } = await PDFLib();
  const pdf = await PDFDocument.load(new Uint8Array(await orig.arrayBuffer()), { ignoreEncryption: true });
  await saveSrc(doc, pdf, { keepBackup: true });
  const back = {};
  for (const [i, a] of Object.entries(info.angles)) back[i] = -a;
  if (Object.keys(back).length) {
    const ann = await store.getAnn(doc.id);
    turnMarks(ann, doc, back);
    await store.putAnn(ann);
  }
  await dropCleanupBackup(doc);
}
