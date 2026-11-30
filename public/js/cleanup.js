// "Clean up pages": run the scan clean-up on pages of a piece already in the
// library (photos imported as PDFs, scans from a copier, PDFs from elsewhere).
import { el, railBtn, toast, busy, popMenu, choose } from './ui.js';
import { LOOKS, enhanceCanvas } from './enhance.js';
import { lookLabel, STRENGTHS } from './scanner.js';
import { getPdf } from './docs.js';
import { replacePageImages } from './pdftools.js';

const LONG_SIDE = 3300; // ~300 dpi on a letter page

async function renderForCleanup(doc, i) {
  const pdf = await getPdf(doc);
  const page = await pdf.getPage(i + 1);
  const vp1 = page.getViewport({ scale: 1 });
  const vp = page.getViewport({ scale: LONG_SIDE / Math.max(vp1.width, vp1.height) });
  const c = document.createElement('canvas');
  c.width = Math.round(vp.width); c.height = Math.round(vp.height);
  const g = c.getContext('2d', { alpha: false, willReadFrequently: true });
  g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height);
  await page.render({ canvasContext: g, viewport: vp, background: '#fff' }).promise;
  return c;
}

// A page made on a computer (lots of real text, little picture) won't get better.
async function looksDigital(doc, i) {
  try {
    const pdf = await getPdf(doc);
    const page = await pdf.getPage(i + 1);
    const tc = await page.getTextContent();
    return tc.items.filter((t) => t.str && t.str.trim()).length > 15;
  } catch { return false; }
}

// Resolves true if pages were changed.
export function openCleanup(doc, startPage = 0) {
  return new Promise((resolve) => {
    let look = localStorage.getItem('musicstand.scanfilter') || 'auto';
    if (!LOOKS.some((l) => l.id === look)) look = 'auto';
    let strength = +(localStorage.getItem('musicstand.scanstrength') || 0.6);
    let straighten = localStorage.getItem('musicstand.scanstraighten') !== 'no';
    let pg = startPage;
    let showOriginal = false;
    let last = null;           // {key, url, look, angle, blob}
    const srcCache = new Map(); // page → rendered canvas (current page only)

    const root = el('div', { class: 'scanner viewer' });
    const left = el('nav', { class: 'rail left' });
    const right = el('nav', { class: 'rail right' });
    const stage = el('div', { class: 'stage scan-stage' });
    root.append(left, stage, right);
    document.body.append(root);
    const finish = (v) => { root.remove(); if (last) URL.revokeObjectURL(last.url); resolve(v); };

    const source = async (i) => {
      if (!srcCache.has(i)) { srcCache.clear(); srcCache.set(i, await renderForCleanup(doc, i)); }
      return srcCache.get(i);
    };
    const process = async (i, src) => {
      const s = src || await renderForCleanup(doc, i);
      // enhanceCanvas may work in place, so give it a copy of the cached render
      const copy = document.createElement('canvas');
      copy.width = s.width; copy.height = s.height;
      copy.getContext('2d').drawImage(s, 0, 0);
      const r = enhanceCanvas(copy, { look, straighten, strength });
      const blob = await new Promise((res) => r.canvas.toBlob(res, 'image/jpeg', 0.9));
      return { blob, look: r.look, angle: r.angle };
    };

    const show = async () => {
      const key = [pg, look, strength, straighten].join('|');
      const b = busy(`Cleaning up page ${pg + 1}…`);
      try {
        const src = await source(pg);
        if (!last || last.key !== key) {
          const r = await process(pg, src);
          if (last) URL.revokeObjectURL(last.url);
          last = { key, ...r, url: URL.createObjectURL(r.blob) };
        }
        const img = showOriginal ? src : el('img', { class: 'scan-preview', src: last.url, alt: `Page ${pg + 1}, cleaned up` });
        if (showOriginal) img.classList.add('scan-preview');
        stage.replaceChildren(el('div', { class: 'crop-wrap preview' }, img));
        rails();
        if (!showOriginal) {
          const bits = [];
          if (look === 'auto') bits.push(lookLabel(last.look));
          if (Math.abs(last.angle) >= 0.1) bits.push(`straightened ${Math.abs(last.angle).toFixed(1)}°`);
          if (bits.length) toast(bits.join(' · '), 1800);
        }
      } catch (e) { console.error(e); toast('Could not clean up this page: ' + e.message); }
      finally { b.done(); }
    };

    const remember = () => {
      localStorage.setItem('musicstand.scanfilter', look);
      localStorage.setItem('musicstand.scanstrength', strength);
      localStorage.setItem('musicstand.scanstraighten', straighten ? 'yes' : 'no');
    };

    const apply = async () => {
      let which = 'this';
      if (doc.pageCount > 1) {
        which = await choose('Clean up which pages?', [
          { label: `Just page ${pg + 1}`, value: 'this', icon: 'file' },
          { label: `All ${doc.pageCount} pages`, value: 'all', icon: 'grid' },
        ]);
        if (!which) return;
      }
      remember();
      const pages = which === 'all' ? [...Array(doc.pageCount).keys()] : [pg];
      const b = busy('Cleaning up…');
      try {
        const results = [];
        for (const i of pages) {
          b.set(`Cleaning up page ${i + 1} of ${doc.pageCount}…`);
          if (i === pg && last && last.key.startsWith(pg + '|')) results.push({ i, blob: last.blob, angle: last.angle });
          else results.push({ i, ...(await process(i, i === pg ? await source(i) : null)) });
          await new Promise((r) => setTimeout(r, 0)); // let the screen update
        }
        b.set('Saving…');
        await replacePageImages(doc, results);
        b.done();
        toast(pages.length > 1 ? `Cleaned up ${pages.length} pages` : `Cleaned up page ${pg + 1}`);
        finish(true);
      } catch (e) { b.done(); console.error(e); toast('Clean-up failed: ' + e.message); }
    };

    function rails() {
      const goto = (i) => { pg = i; showOriginal = false; show(); };
      const prev = railBtn('left', 'Back', () => goto(pg - 1), { class: 'turn', disabled: pg <= 0 });
      const next = railBtn('right', 'Next', () => goto(pg + 1), { class: 'turn', disabled: pg >= doc.pageCount - 1 });
      left.replaceChildren(
        railBtn('x', 'Cancel', () => finish(false)),
        railBtn(showOriginal ? 'sparkles' : 'image', showOriginal ? 'Show cleaned' : 'Show original', () => { showOriginal = !showOriginal; show(); }, { class: showOriginal ? 'on' : '' }),
        el('div', { class: 'spacer' }),
        el('div', { class: 'page-label' }, `${pg + 1} / ${doc.pageCount}`),
        prev, next,
      );
      const lookBtn = railBtn('palette', lookLabel(look), () => popMenu(lookBtn, LOOKS.map((l) => ({
        label: l.label + (l.id === 'auto' && last && look === 'auto' ? ` (${lookLabel(last.look)})` : ''),
        sub: l.note, on: look === l.id, onclick: () => { look = l.id; show(); },
      })), 'Page look'));
      const st = STRENGTHS.reduce((a, b) => (Math.abs(b.v - strength) < Math.abs(a.v - strength) ? b : a));
      right.replaceChildren(
        lookBtn,
        railBtn('sliders', st.label, () => { strength = STRENGTHS[(STRENGTHS.indexOf(st) + 1) % STRENGTHS.length].v; show(); }, { disabled: look === 'original' }),
        railBtn('straighten', 'Straighten', () => { straighten = !straighten; show(); }, { class: straighten ? 'on' : '' }),
        el('div', { class: 'spacer' }),
        railBtn('check', 'Apply', apply, { class: 'done' }),
      );
    }

    rails();
    show().then(async () => {
      if (await looksDigital(doc, pg)) toast('This page looks like it was made on a computer, not scanned — clean-up probably won’t improve it.', 5000);
    });
  });
}
