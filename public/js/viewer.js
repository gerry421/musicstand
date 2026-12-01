// The music viewer: big page display, page turning (pedal / taps / swipes / edge
// buttons), zoom, margin trimming and annotation. All controls live in two rails at
// the left and right edges so they can be reached with thumbs.
import * as store from './store.js';
import { renderPage, releasePdf } from './docs.js';
import { PageInk, hitTest, COLORS, HL_COLORS, PEN_SIZES, HL_SIZES, STAMP_SIZES, SHAPE_SIZES, SHAPES, SHAPE_BY_K, STAMPS, drawStamp, drawItem, bbox, transform, isLineShape } from './ink.js';
import { settings, setSetting } from './settings.js';
import { el, icon, railBtn, toast, ask, uid } from './ui.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));

// A shape drawn in a unit square, for menu buttons.
function shapePreview(k, c) {
  const sh = SHAPE_BY_K[k];
  const it = { t: 'shape', k, c, w: 0.05 };
  if (k === 'bracket') Object.assign(it, { x1: 0.38, y1: 0.18, x2: 0.62, y2: 0.82 });
  else if (!sh.box) Object.assign(it, { x1: 0.16, y1: 0.68, x2: 0.84, y2: 0.32 });
  else if (sh.even) Object.assign(it, { x1: 0.24, y1: 0.24, x2: 0.76, y2: 0.76 });
  else Object.assign(it, { x1: 0.12, y1: 0.3, x2: 0.88, y2: 0.7 });
  return it;
}
const r4 = (v) => Math.round(v * 10000) / 10000;

// A Viewer shows a sequence of pages. For a single piece that's simply its pages;
// for a program it's page ranges from several pieces, played in order. Markings
// always belong to the underlying piece, so they show up wherever that page is used.
export class Viewer {
  // source: {doc} for one piece, or {program, docs: Map(id→doc)} for a program
  constructor(root, source, hooks) {
    this.root = root;
    this.source = source;
    this.program = source.program || null;
    this.hooks = hooks; // {onClose, onAnnChange, pageMenu, programMenu}
    this.page = 0;
    this.zoom = 1;
    this.tool = 'none';
    this.style = {
      pen: { c: COLORS[0].c, size: 1 },
      hl: { c: HL_COLORS[0].c, size: 1 },
      stamp: { c: COLORS[1].c, size: 1, g: 'p' },
      text: { c: COLORS[2].c, size: 1 },
      shape: { c: COLORS[1].c, size: 1, k: 'oval' },
      eraser: { size: 1 },
    };
    this.views = new Map(); // seq index -> {el, inner, ink, content, key}
    this.cache = new Map(); // `${docId}:${pg}@${w}` -> canvas/img
    this.undoStack = [];
    this.redoStack = [];
    this.anns = new Map();  // docId -> annotations
    this.crops = new Map(); // docId -> [crop per page]
    this.byPage = null;
    this.seq = [];
  }

  get lastKey() { return this.program ? 'last:prog:' + this.program.id : 'last:' + this.source.doc.id; }
  // the piece and page currently showing (first page of the view)
  curDoc() { return this.seq[this.page]?.doc; }
  curPg() { return this.seq[this.page]?.pg ?? 0; }
  get doc() { return this.curDoc(); }
  docsInUse() { const m = new Map(); for (const e of this.seq) m.set(e.doc.id, e.doc); return [...m.values()]; }

  buildSeq() {
    const seq = [];
    if (!this.program) {
      const d = this.source.doc;
      for (let p = 0; p < d.pageCount; p++) seq.push({ doc: d, pg: p, item: 0 });
    } else {
      this.program.items.forEach((it, k) => {
        const d = this.source.docs.get(it.doc);
        if (!d || d.deleted) return;
        const from = clamp(it.from ?? 0, 0, d.pageCount - 1);
        const to = clamp(it.to ?? d.pageCount - 1, from, d.pageCount - 1);
        for (let p = from; p <= to; p++) seq.push({ doc: d, pg: p, item: k });
      });
    }
    this.seq = seq;
  }

  async loadDocState() {
    for (const d of this.docsInUse()) {
      if (!this.anns.has(d.id)) this.anns.set(d.id, await store.getAnn(d.id));
      if (!this.crops.has(d.id)) this.crops.set(d.id, (await store.kvGet('crop2:' + d.id)) || []);
    }
    this.byPage = null;
  }

  async init() {
    try { const saved = JSON.parse(localStorage.getItem('musicstand.inkstyle')); if (saved) Object.assign(this.style, saved); } catch {}
    this.buildSeq();
    if (!this.seq.length) throw new Error(this.program ? 'This program has no pages yet' : 'This piece has no pages');
    await this.loadDocState();
    this.page = clamp((await store.kvGet(this.lastKey)) || 0, 0, this.seq.length - 1);
    this.build();
    this.bind();
    this.layout();
    this.cropsNeeded();
    window.__msViewer = this; // handy for debugging from the console
  }

  // Measure the margins of any piece that needs it (once per piece; kept on the
  // device). Called whenever trimming is on, whichever switch turned it on.
  cropsNeeded() {
    if (!settings().trim) return;
    this.cropping = this.cropping || new Set();
    const need = this.docsInUse().filter((d) => d.kind === 'pdf' && !(this.crops.get(d.id) || []).length && !this.cropping.has(d.id));
    if (!need.length) return;
    need.forEach((d) => this.cropping.add(d.id));
    this.computeCrops(need).finally(() => need.forEach((d) => this.cropping.delete(d.id)));
  }

  // ---------------- DOM ----------------
  build() {
    const s = settings();
    this.rootEl = el('div', { class: 'viewer' + (s.railsHidden ? ' rails-hidden' : '') + (s.nightMode ? ' night' : '') });
    this.left = el('nav', { class: 'rail left', 'aria-label': 'Left controls' });
    this.right = el('nav', { class: 'rail right', 'aria-label': 'Right controls' });
    this.stage = el('div', { class: 'stage', tabindex: '-1' });
    this.spread = el('div', { class: 'spread' });
    this.stage.append(this.spread);
    this.showL = el('button', { class: 'show-rails l', 'aria-label': 'Show controls', type: 'button' }, icon('menu'));
    this.showR = el('button', { class: 'show-rails r', 'aria-label': 'Show controls', type: 'button' }, icon('menu'));
    for (const b of [this.showL, this.showR]) b.addEventListener('click', () => this.toggleRails(false));
    this.rootEl.append(this.left, this.stage, this.right, this.showL, this.showR);
    this.root.replaceChildren(this.rootEl);
    this.renderRails();
  }

  renderRails() {
    const L = this.left, R = this.right;
    L.replaceChildren(); R.replaceChildren();
    const edit = this.tool !== 'none';
    this.rootEl.classList.toggle('editing', edit);
    if (!edit) {
      L.append(
        railBtn('library', 'Library', () => this.close()),
        railBtn('pen', 'Mark up', () => this.setTool(this.lastTool || 'pen')),
        railBtn('grid', 'Go to page', (e, b) => this.pagePicker(b)),
        railBtn('bookOpen', 'View', (e, b) => this.viewMenu(b)),
        railBtn('more', 'More', (e, b) => (this.program ? this.hooks.programMenu(this, b) : this.hooks.pageMenu(this, b))),
        el('div', { class: 'spacer' }),
        railBtn('left', 'Back', () => this.turn(-1), { class: 'turn' }),
        railBtn('right', 'Next', () => this.turn(1), { class: 'turn' }),
      );
    } else {
      const t = (name, label, tool) => railBtn(name, label, () => this.setTool(tool), { class: this.tool === tool ? 'active' : '' });
      const st = this.selItem() || this.style[this.kindOf(this.tool)] || {};
      const swatch = el('span', { class: 'swatch', style: { background: st.c || '#999' } });
      const styleBtn = railBtn('palette', 'Color & size', (e, b) => this.styleMenu(b));
      styleBtn.querySelector('.ic').append(swatch);
      L.append(
        railBtn('check', 'Done', () => this.setTool('none'), { class: 'done' }),
        t('select', 'Select', 'select'),
        t('pen', 'Pen', 'pen'),
        t('hl', 'Highlight', 'hl'),
        t('eraser', 'Eraser', 'eraser'),
        railBtn('shapes', 'Shapes', (e, b) => this.shapeMenu(b), { class: this.tool === 'shape' ? 'active' : '' }),
        railBtn('stamp', 'Symbols', (e, b) => this.stampMenu(b), { class: this.tool === 'stamp' ? 'active' : '' }),
        t('text', 'Text', 'text'),
        styleBtn,
      );
    }
    this.label = el('div', { class: 'page-label', role: 'status' });
    if (edit) {
      R.append(
        railBtn('undo', 'Undo', () => this.undo(), { id: 'undoBtn' }),
        railBtn('redo', 'Redo', () => this.redo(), { id: 'redoBtn' }),
        ...(this.sel ? [
          railBtn('copy', 'Copy mark', () => this.duplicateSel()),
          railBtn('trash', 'Delete mark', () => this.deleteSel(), { class: 'danger' }),
        ] : [
          railBtn('hand', settings().fingerDraw ? 'Finger draws' : 'Pencil only', () => this.toggleFinger(), { class: settings().fingerDraw ? 'on' : '' }),
          railBtn('zoomIn', 'Zoom in', () => this.setZoom(this.zoom * 1.25)),
          railBtn('zoomOut', 'Zoom out', () => this.setZoom(this.zoom / 1.25)),
        ]),
        el('div', { class: 'spacer' }),
        this.label,
        railBtn('left', 'Back', () => this.turn(-1), { class: 'turn' }),
        railBtn('right', 'Next', () => this.turn(1), { class: 'turn' }),
      );
      this.updateLabel();
      this.updateUndo();
      this.stage.classList.toggle('finger-draw', this.fingerActive());
      return;
    }
    R.append(
      railBtn('zoomIn', 'Zoom in', () => this.setZoom(this.zoom * 1.25)),
      railBtn('zoomOut', 'Zoom out', () => this.setZoom(this.zoom / 1.25)),
      railBtn('fit', 'Fit', () => this.setZoom(1)),
      railBtn('hide', 'Hide controls', () => this.toggleRails(true)),
      el('div', { class: 'spacer' }),
      this.label,
      railBtn('left', 'Back', () => this.turn(-1), { class: 'turn' }),
      railBtn('right', 'Next', () => this.turn(1), { class: 'turn' }),
    );
    this.updateLabel();
    this.updateUndo();
    this.stage.classList.toggle('finger-draw', this.fingerActive());
  }

  // Tools placed with a deliberate tap (select, shapes, symbols, text) always take
  // fingers; drawing tools only when "Finger draws" is on.
  fingerActive() {
    if (this.tool === 'none') return false;
    return settings().fingerDraw || ['select', 'shape', 'stamp', 'text'].includes(this.tool);
  }

  toggleRails(hide) {
    setSetting('railsHidden', hide);
    this.rootEl.classList.toggle('rails-hidden', hide);
    this.layout();
  }

  // ---------------- popovers ----------------
  popover(anchor, content, cls = '') {
    this.closePopover();
    const p = el('div', { class: 'popover ' + cls });
    p.append(content);
    this.rootEl.append(p);
    const ar = anchor.getBoundingClientRect();
    const fromRight = ar.left > window.innerWidth / 2;
    const pr = p.getBoundingClientRect();
    const top = clamp(ar.top + ar.height / 2 - pr.height / 2, 8, window.innerHeight - pr.height - 8);
    p.style.top = top + 'px';
    if (fromRight) p.style.right = (window.innerWidth - ar.left + 8) + 'px';
    else p.style.left = (ar.right + 8) + 'px';
    this.pop = p;
    setTimeout(() => {
      this.popAway = (e) => { if (!p.contains(e.target) && !e.target.closest?.('.demo-layer')) { e.stopPropagation(); this.closePopover(); } };
      document.addEventListener('pointerdown', this.popAway, true);
    }, 0);
    return p;
  }
  closePopover() {
    if (this.pop) { this.pop.remove(); this.pop = null; }
    if (this.popAway) { document.removeEventListener('pointerdown', this.popAway, true); this.popAway = null; }
  }
  menuList(items) {
    return el('div', { class: 'menu' }, items.map((it) => {
      if (!it) return el('hr');
      const b = el('button', { class: 'mitem' + (it.on ? ' on' : '') + (it.danger ? ' danger' : ''), type: 'button' }, it.icon ? icon(it.icon) : null, el('span', {}, it.label));
      b.addEventListener('click', () => { this.closePopover(); it.action(); });
      return b;
    }));
  }

  viewMenu(anchor) {
    const s = settings();
    this.popover(anchor, this.menuList([
      { label: 'Pages: automatic (two when wide)', icon: 'sparkles', on: s.perView !== 1 && s.perView !== 2, action: () => { setSetting('perView', 'auto'); this.layout(); } },
      { label: 'One page', icon: 'file', on: s.perView === 1, action: () => { setSetting('perView', 1); this.layout(); } },
      { label: 'Two pages side by side', icon: 'twoUp', on: s.perView === 2, action: () => { setSetting('perView', 2); this.layout(); } },
      null,
      { label: 'Fit whole page', icon: 'fit', on: s.fitMode === 'page', action: () => { setSetting('fitMode', 'page'); this.zoom = 1; this.layout(); } },
      { label: 'Fit width (scroll down)', icon: 'fitWidth', on: s.fitMode === 'width', action: () => { setSetting('fitMode', 'width'); this.zoom = 1; this.layout(); } },
      null,
      { label: 'Trim white margins', icon: 'wand', on: !!s.trim, action: () => this.toggleTrim() },
      { label: 'Night mode (dark pages)', icon: 'hide', on: !!s.nightMode, action: () => { setSetting('nightMode', !s.nightMode); this.rootEl.classList.toggle('night', settings().nightMode); } },
    ]));
  }

  pagePicker(anchor) {
    const wrap = el('div', {});
    let grid = null, lastItem = -1;
    this.seq.forEach((e, i) => {
      if (this.program && e.item !== lastItem) {
        lastItem = e.item;
        wrap.append(el('div', { class: 'pop-title', 'data-asis': '' }, `${e.item + 1}. ${e.doc.title}`));
        grid = null;
      }
      if (!grid) { grid = el('div', { class: 'page-grid' }); wrap.append(grid); }
      const b = el('button', { class: 'pg-num' + (i === this.page ? ' on' : ''), type: 'button' }, String(e.pg + 1));
      b.addEventListener('click', () => { this.closePopover(); this.goTo(i); });
      grid.append(b);
    });
    this.popover(anchor, el('div', {}, this.program ? null : el('div', { class: 'pop-title' }, 'Go to page'), wrap), 'wide');
  }

  // the style group an item (or tool) belongs to
  kindOf(t) { return t === 'none' || t === 'eraser' || t === 'select' ? 'pen' : t; }
  markSizes(kind) { return kind === 'hl' ? HL_SIZES : kind === 'shape' ? SHAPE_SIZES : kind === 'stamp' || kind === 'text' ? STAMP_SIZES : PEN_SIZES; }

  styleMenu(anchor) {
    const selItem = this.selItem();
    if (selItem) return this.selStyleMenu(anchor, selItem);
    const tool = this.kindOf(this.tool);
    const st = this.style[tool];
    const colors = tool === 'hl' ? HL_COLORS : COLORS;
    const wrap = el('div', { class: 'style-pop' });
    wrap.append(el('div', { class: 'pop-title' }, { hl: 'Highlighter', stamp: 'Symbols', text: 'Text', shape: 'Shapes' }[tool] || 'Pen'));
    const row = el('div', { class: 'swatches' });
    for (const c of colors) {
      const b = el('button', { class: 'sw' + (st.c === c.c ? ' on' : ''), style: { background: c.c }, 'aria-label': c.name, type: 'button' });
      b.addEventListener('click', () => { st.c = c.c; this.saveStyle(); this.closePopover(); this.renderRails(); });
      row.append(b);
    }
    wrap.append(row);
    const sizes = el('div', { class: 'sizes' });
    ['Thin', 'Medium', 'Thick'].forEach((name, k) => {
      const dot = el('span', { class: 'dot', style: { width: 8 + k * 8 + 'px', height: 8 + k * 8 + 'px', background: st.c } });
      const b = el('button', { class: 'sz' + (st.size === k ? ' on' : ''), type: 'button', 'aria-label': name }, dot);
      b.addEventListener('click', () => { st.size = k; this.style.eraser.size = k; this.saveStyle(); this.closePopover(); });
      sizes.append(b);
    });
    wrap.append(sizes);
    const clr = el('button', { class: 'mitem danger', type: 'button' }, icon('trash'), el('span', {}, 'Clear markings on this page'));
    clr.addEventListener('click', () => { this.closePopover(); this.clearPage(); });
    wrap.append(clr);
    this.popover(anchor, wrap);
  }

  // Change colour / size of the selected mark.
  selStyleMenu(anchor, it) {
    const kind = it.t;
    const sizes = this.markSizes(kind);
    const cur = kind === 'stamp' || kind === 'text' ? it.s : it.w;
    let curSize = 0;
    sizes.forEach((v, k) => { if (Math.abs(v - cur) < Math.abs(sizes[curSize] - cur)) curSize = k; });
    const colors = kind === 'hl' ? HL_COLORS : COLORS;
    const wrap = el('div', { class: 'style-pop' });
    wrap.append(el('div', { class: 'pop-title' }, 'Change this mark'));
    const row = el('div', { class: 'swatches' });
    for (const c of colors) {
      const b = el('button', { class: 'sw' + (it.c === c.c ? ' on' : ''), style: { background: c.c }, 'aria-label': c.name, type: 'button' });
      b.addEventListener('click', () => { this.closePopover(); this.editSel((x) => ({ ...x, c: c.c })); });
      row.append(b);
    }
    wrap.append(row);
    const sz = el('div', { class: 'sizes' });
    ['Thin', 'Medium', 'Thick'].forEach((name, k) => {
      const dot = el('span', { class: 'dot', style: { width: 8 + k * 8 + 'px', height: 8 + k * 8 + 'px', background: it.c } });
      const b = el('button', { class: 'sz' + (curSize === k ? ' on' : ''), type: 'button', 'aria-label': name }, dot);
      b.addEventListener('click', () => {
        this.closePopover();
        this.editSel((x) => {
          if (x.t === 'stamp' || x.t === 'text') return { ...x, s: sizes[k] };
          if (x.t === 'pen' || x.t === 'hl') return { ...x, w: sizes[k] };
          return { ...x, w: sizes[k] };
        });
      });
      sz.append(b);
    });
    wrap.append(sz);
    if (kind === 'text') {
      const ed = el('button', { class: 'mitem', type: 'button' }, icon('text'), el('span', {}, 'Change the words'));
      ed.addEventListener('click', async () => {
        this.closePopover();
        const g = await ask('Text', it.g, { okLabel: 'Change' });
        if (g && g.trim()) this.editSel((x) => ({ ...x, g: g.trim().slice(0, 200) }));
      });
      wrap.append(ed);
    }
    if (it.t === 'shape') {
      const sw = el('div', { class: 'shape-swap' });
      for (const sh of SHAPES.filter((x) => !!x.box === !!SHAPE_BY_K[it.k]?.box)) {
        const c = el('canvas', { width: 96, height: 96 });
        drawItem(c.getContext('2d'), shapePreview(sh.k, '#111'), 96);
        const b = el('button', { class: 'stamp-btn small' + (sh.k === it.k ? ' on' : ''), type: 'button', 'aria-label': sh.label, title: sh.label }, c);
        b.addEventListener('click', () => { this.closePopover(); this.editSel((x) => ({ ...x, k: sh.k })); });
        sw.append(b);
      }
      wrap.append(el('div', { class: 'pop-title' }, 'Change shape'), sw);
    }
    const del = el('button', { class: 'mitem danger', type: 'button' }, icon('trash'), el('span', {}, 'Delete this mark'));
    del.addEventListener('click', () => { this.closePopover(); this.deleteSel(); });
    wrap.append(del);
    this.popover(anchor, wrap);
  }

  shapeMenu(anchor) {
    const st = this.style.shape;
    const grid = el('div', { class: 'stamp-grid' });
    for (const sh of SHAPES) {
      const c = el('canvas', { width: 120, height: 120 });
      drawItem(c.getContext('2d'), shapePreview(sh.k, '#111'), 120);
      const b = el('button', { class: 'stamp-btn' + (st.k === sh.k && this.tool === 'shape' ? ' on' : ''), 'aria-label': sh.label, title: sh.label, type: 'button' }, c);
      b.addEventListener('click', () => {
        st.k = sh.k; this.saveStyle(); this.closePopover(); this.setTool('shape');
        const name = sh.label.toLowerCase(), an = /^[aeiou]/.test(name) ? 'an' : 'a';
        toast(SHAPE_BY_K[sh.k].box ? `Tap to place ${an} ${name}, or drag to draw one` : `Drag to draw ${an} ${name}, or tap to place one`);
      });
      grid.append(b);
    }
    this.popover(anchor, el('div', {}, el('div', { class: 'pop-title' }, 'Tap a shape, then tap or drag on the music'), grid), 'wide');
  }

  stampMenu(anchor) {
    const st = this.style.stamp;
    const grid = el('div', { class: 'stamp-grid' });
    for (const s of STAMPS) {
      const c = el('canvas', { width: 120, height: 120 });
      drawStamp(c.getContext('2d'), { t: 'stamp', g: s.g, x: 0.5, y: 0.5, s: s.kind === 'dyn' || s.kind === 'word' ? 0.32 : 0.42, c: '#111' }, 120);
      const b = el('button', { class: 'stamp-btn' + (st.g === s.g && this.tool === 'stamp' ? ' on' : ''), 'aria-label': s.label, title: s.label, type: 'button' }, c);
      b.addEventListener('click', () => { st.g = s.g; this.saveStyle(); this.closePopover(); this.setTool('stamp'); toast(`Tap the music to place “${s.label}”`); });
      grid.append(b);
    }
    this.popover(anchor, el('div', {}, el('div', { class: 'pop-title' }, 'Tap a symbol, then tap the music'), grid), 'wide');
  }

  saveStyle() { localStorage.setItem('musicstand.inkstyle', JSON.stringify(this.style)); }

  setTool(t) {
    if (t !== 'none') this.lastTool = t;
    this.tool = t;
    if (!['select', 'shape', 'stamp', 'text'].includes(t)) this.clearSel(false);
    this.closePopover();
    this.renderRails();
  }

  toggleFinger() {
    setSetting('fingerDraw', !settings().fingerDraw);
    toast(settings().fingerDraw ? 'Fingers draw while marking up' : 'Only Apple Pencil / stylus draws; fingers turn pages');
    this.renderRails();
  }

  // ---------------- layout & rendering ----------------
  // pages showing at once: 'auto' shows two when the stage is clearly wider than
  // tall (a computer screen, a landscape tablet with room), one otherwise
  perView() {
    const pv = settings().perView;
    if (pv === 1 || pv === 2) return pv;
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    return W && H && W / H >= 1.38 && this.seq.length > 1 ? 2 : 1;
  }
  visible() {
    const n = this.perView();
    const out = [];
    for (let i = this.page; i < Math.min(this.seq.length, this.page + n); i++) out.push(i);
    return out;
  }
  crop(i) {
    if (!settings().trim) return { l: 0, t: 0, r: 1, b: 1 };
    const e = this.seq[i];
    return (this.crops.get(e.doc.id) || [])[e.pg] || { l: 0, t: 0, r: 1, b: 1 };
  }
  aspect(i) {
    const e = this.seq[i];
    const p = (e && e.doc.pages[e.pg]) || { w: 612, h: 792 };
    return p.h / p.w;
  }
  visAspect(i) {
    const c = this.crop(i);
    return (this.aspect(i) * (c.b - c.t)) / (c.r - c.l);
  }

  // visible size (CSS px) of each page in a view
  sizesFor(idx) {
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    const pad = 4, gap = 6;
    const asp = idx.map((i) => this.visAspect(i));
    const n = idx.length;
    let ws;
    if (settings().fitMode === 'width') {
      const pv = this.perView();
      const each = (W - 2 * pad - gap * (pv - 1)) / pv;
      ws = asp.map(() => each * this.zoom);
    } else {
      const h = Math.min(H - 2 * pad, (W - 2 * pad - gap * (n - 1)) / asp.reduce((s, a) => s + 1 / a, 0));
      ws = asp.map((a) => (h / a) * this.zoom);
    }
    return ws.map((w, k) => ({ w: Math.floor(w), h: Math.floor(w * asp[k]) }));
  }
  innerWidth(i, visW) { const c = this.crop(i); return visW / (c.r - c.l); }

  layout() {
    if (!this.stage.isConnected) return;
    this.cropsNeeded();
    const W = this.stage.clientWidth, H = this.stage.clientHeight;
    if (!W || !H) return;
    const pad = 4, gap = 6;
    const idx = this.visible();
    const n = idx.length;
    const sizes = this.sizesFor(idx);
    const sw = sizes.reduce((s, z) => s + z.w, 0) + gap * (n - 1);
    const sh = Math.max(...sizes.map((z) => z.h));
    Object.assign(this.spread.style, {
      width: sw + 'px', height: sh + 'px', gap: gap + 'px',
      marginTop: Math.max(pad, (H - sh) / 2) + 'px', marginBottom: pad + 'px',
      marginLeft: Math.max(pad, (W - sw) / 2) + 'px', marginRight: Math.max(pad, (W - sw) / 2) + 'px',
    });

    // build/reuse page views
    for (const [i, v] of this.views) if (!idx.includes(i)) { v.el.remove(); this.views.delete(i); }
    idx.forEach((i, k) => {
      let v = this.views.get(i);
      if (!v) {
        const pel = el('div', { class: 'page', 'data-page': i });
        const inner = el('div', { class: 'inner' });
        pel.append(inner);
        v = { el: pel, inner, ink: new PageInk(inner), content: null, key: null };
        this.views.set(i, v);
      }
      this.spread.append(v.el); // keeps order
      const c = this.crop(i);
      const innerW = this.innerWidth(i, sizes[k].w);
      const innerH = innerW * this.aspect(i);
      Object.assign(v.el.style, { width: sizes[k].w + 'px', height: sizes[k].h + 'px' });
      Object.assign(v.inner.style, { width: innerW + 'px', height: innerH + 'px', left: -c.l * innerW + 'px', top: -c.t * innerH + 'px' });
      v.innerW = innerW; v.innerH = innerH;
      v.ink.resize(innerW, innerH);
      v.ink.redraw(this.itemsOn(i));
      this.showContent(i, v);
    });
    this.updateLabel();
    this.drawSel();
    clearTimeout(this.prefetchT);
    this.prefetchT = setTimeout(() => this.prefetch(), 250);
  }

  cacheKey(i, w) { const e = this.seq[i]; return `${e.doc.id}:${e.pg}@${Math.round(w)}`; }

  showContent(i, v) {
    const key = this.cacheKey(i, v.innerW);
    if (v.key === key) return;
    const cached = this.cache.get(key);
    if (cached) { this.setContent(v, cached, key); return; }
    // show any lower/higher-res version of this page while the sharp one renders
    const pre = key.slice(0, key.lastIndexOf('@') + 1);
    for (const [k, c] of this.cache) if (k.startsWith(pre)) { this.setContent(v, c, null); break; }
    if (!v.content) v.inner.classList.add('loading');
    if (v.task) v.task.cancel();
    const task = renderPage(this.seq[i].doc, this.seq[i].pg, v.innerW, v.innerH);
    v.task = task;
    task.promise.then((node) => {
      if (!node || v.task !== task) return;
      this.cachePut(key, node);
      if (this.views.get(i) === v && this.seq[i] && this.cacheKey(i, v.innerW) === key) this.setContent(v, node, key);
    }).catch((e) => {
      if (e && e.name === 'RenderingCancelledException') return;
      console.error(e);
      v.inner.classList.remove('loading');
      v.inner.classList.add('error');
    });
  }

  setContent(v, node, key) {
    v.inner.classList.remove('loading', 'error');
    if (v.content && v.content !== node) v.content.remove();
    v.content = node;
    v.key = key;
    if (node.parentNode !== v.inner) v.inner.prepend(node);
  }

  cachePut(key, node) {
    this.cache.delete(key);
    this.cache.set(key, node);
    const inUse = new Set([...this.views.values()].map((v) => v.content));
    while (this.cache.size > 10) {
      const [k, n] = this.cache.entries().next().value;
      if (inUse.has(n)) { this.cache.delete(k); this.cache.set(k, n); if ([...this.cache.values()].every((x) => inUse.has(x))) break; continue; }
      this.cache.delete(k);
      if (n._url) URL.revokeObjectURL(n._url);
      if (n.width) { n.width = 0; n.height = 0; }
    }
  }

  // Render the pages just after (and before) the current view so turns are instant.
  async prefetch() {
    const n = this.visible().length || 1;
    const groups = [];
    for (let k = 1; k <= 2; k++) groups.push(this.page + n * k);
    groups.push(this.page - this.step());
    for (const start of groups) {
      if (start < 0 || start >= this.seq.length) continue;
      const idx = [];
      for (let i = start; i < Math.min(this.seq.length, start + n); i++) idx.push(i);
      const sizes = this.sizesFor(idx);
      for (let k = 0; k < idx.length; k++) {
        const i = idx[k];
        if (this.views.has(i)) continue;
        const w = this.innerWidth(i, sizes[k].w);
        const key = this.cacheKey(i, w);
        if (this.cache.has(key)) continue;
        try {
          const node = await renderPage(this.seq[i].doc, this.seq[i].pg, w, w * this.aspect(i)).promise;
          if (node) this.cachePut(key, node);
        } catch {}
        if (this.closed) return;
      }
    }
  }

  updateLabel() {
    if (!this.label) return;
    const idx = this.visible();
    const a = idx[0] + 1, b = idx[idx.length - 1] + 1;
    const nums = (a === b ? a : `${a}–${b}`) + ' / ' + this.seq.length;
    if (!this.program) { this.label.textContent = nums; return; }
    const e = this.seq[this.page];
    this.label.replaceChildren(
      el('span', { class: 'prog-item' }, `${e.item + 1}. ${e.doc.title}`),
      el('span', { class: 'prog-pg' }, `p. ${e.pg + 1}`),
      el('span', {}, nums));
  }

  async computeCrops(docs) {
    for (const d of docs) {
      if (this.closed) return;
      const crops = await this.cropsFor(d);
      if (!crops) return;
      this.crops.set(d.id, crops);
      await store.kvSet('crop2:' + d.id, crops);
      if (settings().trim) this.layout();
    }
  }

  async cropsFor(doc) {
    // find each page's printed area by rendering a small copy and scanning for ink
    const crops = [];
    for (let i = 0; i < doc.pageCount; i++) {
      if (this.closed) return null;
      try {
        const p = doc.pages[i] || { w: 612, h: 792 };
        const W = 300, H = Math.round((W * p.h) / p.w);
        const c = await renderPage(doc, i, W, H, { dpr: 1 }).promise;
        const g = c.getContext('2d');
        const d = g.getImageData(0, 0, c.width, c.height).data;
        const cw = c.width, ch = c.height;
        const rows = new Uint32Array(ch), cols = new Uint32Array(cw);
        for (let y = 0; y < ch; y++) for (let x = 0; x < cw; x++) {
          const o = (y * cw + x) * 4;
          if (d[o] * 0.3 + d[o + 1] * 0.59 + d[o + 2] * 0.11 < 170) { rows[y]++; cols[x]++; }
        }
        const minRow = Math.max(1, cw * 0.004), minCol = Math.max(1, ch * 0.004);
        // A short line of small print sitting apart at the very bottom (copyright,
        // page number), or a lone page number at the top, isn't music: leave it out
        // so the margins can really shrink.
        const gapMin = Math.round(ch * 0.03), inkTotal = rows.reduce((a, v) => a + v, 0) || 1;
        const bands = [];
        for (let y = 0, start = -1, empty = 0; y <= ch; y++) {
          const on = y < ch && rows[y] >= minRow;
          if (on) { if (start < 0) start = y; empty = 0; }
          else if (start >= 0 && (++empty >= gapMin || y === ch)) { bands.push([start, y - empty]); start = -1; empty = 0; }
        }
        const inkOf = ([a, z]) => { let n = 0; for (let y = a; y <= z; y++) n += rows[y]; return n / inkTotal; };
        while (bands.length > 1 && bands[bands.length - 1][1] - bands[bands.length - 1][0] < ch * 0.04 && inkOf(bands[bands.length - 1]) < 0.015) {
          const [a, z] = bands.pop(); for (let y = a; y <= z; y++) rows[y] = 0;
        }
        while (bands.length > 1 && bands[0][1] - bands[0][0] < ch * 0.025 && inkOf(bands[0]) < 0.004) {
          const [a, z] = bands.shift(); for (let y = a; y <= z; y++) rows[y] = 0;
        }
        let t = rows.findIndex((v) => v >= minRow), b = ch - 1 - [...rows].reverse().findIndex((v) => v >= minRow);
        let l = cols.findIndex((v) => v >= minCol), r = cw - 1 - [...cols].reverse().findIndex((v) => v >= minCol);
        if (t < 0 || l < 0 || b <= t || r <= l) { crops.push({ l: 0, t: 0, r: 1, b: 1 }); continue; }
        const px = cw * 0.025;
        crops.push({ l: clamp((l - px) / cw, 0, 1), t: clamp((t - px) / ch, 0, 1), r: clamp((r + px) / cw, 0, 1), b: clamp((b + px) / ch, 0, 1) });
      } catch { crops.push({ l: 0, t: 0, r: 1, b: 1 }); }
    }
    return crops;
  }

  toggleTrim() {
    setSetting('trim', !settings().trim);
    if (settings().trim) this.cropsNeeded();
    this.layout();
  }

  // ---------------- navigation ----------------
  step() { return settings().turnStep === 'one' ? 1 : this.visible().length || 1; }
  turn(dir) {
    const target = clamp(this.page + dir * this.step(), 0, this.seq.length - 1);
    if (target === this.page) { toast(dir > 0 ? (this.program ? 'End of the program' : 'Last page') : (this.program ? 'Start of the program' : 'First page'), 900); return; }
    const before = this.seq[this.page]?.item;
    this.goTo(target);
    const e = this.seq[this.page];
    if (this.program && e.item !== before) toast(`${e.item + 1}. ${e.doc.title}`, 1600);
  }
  goTo(i) {
    if (this.sel) this.clearSel();
    this.page = clamp(i, 0, this.seq.length - 1);
    store.kvSet(this.lastKey, this.page);
    this.layout();
    this.stage.scrollTop = 0;
    this.stage.scrollLeft = 0;
  }
  setZoom(z, keepCenter = true) {
    const old = this.zoom;
    this.zoom = clamp(z, 0.5, 5);
    const st = this.stage;
    const cx = (st.scrollLeft + st.clientWidth / 2) / (st.scrollWidth || 1);
    const cy = (st.scrollTop + st.clientHeight / 2) / (st.scrollHeight || 1);
    this.layout();
    if (keepCenter && old !== this.zoom) {
      st.scrollLeft = cx * st.scrollWidth - st.clientWidth / 2;
      st.scrollTop = cy * st.scrollHeight - st.clientHeight / 2;
    }
  }
  hScrollable() { return this.stage.scrollWidth > this.stage.clientWidth + 4; }

  tapAt(clientX) {
    const r = this.stage.getBoundingClientRect();
    const f = (clientX - r.left) / r.width;
    const mode = settings().turnMode;
    if (f < 1 / 3 || f > 2 / 3) {
      if (mode === 'both' || mode === 'tap') this.turn(f < 1 / 3 ? -1 : 1);
    } else if (settings().railsHidden) {
      this.toggleRails(false);
    }
  }

  // ---------------- input ----------------
  bind() {
    const st = this.stage;
    this.onResize = () => { clearTimeout(this.rt); this.rt = setTimeout(() => this.layout(), 120); };
    window.addEventListener('resize', this.onResize);
    this.ro = new ResizeObserver(this.onResize);
    this.ro.observe(st);

    // keyboard + Bluetooth page-turn pedals (they type keys)
    this.onKey = (e) => {
      if (document.querySelector('.modal-back') || /INPUT|TEXTAREA|SELECT/.test(e.target.tagName)) return;
      const s = settings();
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'z') { e.preventDefault(); e.shiftKey ? this.redo() : this.undo(); return; }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (s.keysNext.includes(e.key) || s.keysNext.includes(e.code)) { e.preventDefault(); if (!e.repeat) this.turn(1); }
      else if (s.keysPrev.includes(e.key) || s.keysPrev.includes(e.code)) { e.preventDefault(); if (!e.repeat) this.turn(-1); }
      else if ((e.key === 'Delete' || e.key === 'Backspace') && this.sel) { e.preventDefault(); this.deleteSel(); }
      else if (e.key === 'Escape') { if (this.pop) this.closePopover(); else if (this.sel) this.clearSel(); else if (this.tool !== 'none') this.setTool('none'); }
      else if (e.key === '+' || e.key === '=') this.setZoom(this.zoom * 1.25);
      else if (e.key === '-') this.setZoom(this.zoom / 1.25);
    };
    document.addEventListener('keydown', this.onKey);

    // Pencil must never scroll the page, and fingers must not scroll while drawing
    this.onTouchStart = (e) => {
      const stylus = [...e.touches].some((t) => t.touchType === 'stylus');
      if (stylus || (this.fingerActive() && e.touches.length === 1)) { e.preventDefault(); return; }
      if (e.touches.length === 2) {
        const [a, b] = e.touches;
        this.pinch = { d: Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY), z: this.zoom, s: 1, cx: (a.clientX + b.clientX) / 2, cy: (a.clientY + b.clientY) / 2 };
        this.gesture = null;
        if (this.active) this.cancelStroke();
        return;
      }
      if (e.touches.length === 1) {
        const t = e.touches[0];
        this.gesture = { x: t.clientX, y: t.clientY, t: performance.now(), sl: st.scrollLeft, st: st.scrollTop };
      } else this.gesture = null;
    };
    this.onTouchMove = (e) => {
      const stylus = [...e.touches].some((t) => t.touchType === 'stylus');
      if (stylus || (this.fingerActive() && e.touches.length === 1 && !this.pinch)) { e.preventDefault(); return; }
      if (this.pinch && e.touches.length === 2) {
        e.preventDefault();
        const [a, b] = e.touches;
        const d = Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
        this.pinch.s = clamp(d / this.pinch.d, 0.5 / this.pinch.z, 5 / this.pinch.z);
        const r = this.spread.getBoundingClientRect();
        this.spread.style.transformOrigin = `${this.pinch.cx - r.left}px ${this.pinch.cy - r.top}px`;
        this.spread.style.transform = `scale(${this.pinch.s})`;
      }
    };
    this.onTouchEnd = (e) => {
      if (this.pinch) {
        if (e.touches.length < 2) {
          const z = this.pinch.z * this.pinch.s;
          this.pinch = null;
          this.spread.style.transform = '';
          this.setZoom(z);
        }
        this.gesture = null;
        return;
      }
      const g = this.gesture;
      this.gesture = null;
      if (!g || e.changedTouches.length !== 1 || e.changedTouches[0].touchType === 'stylus') return;
      if (this.fingerActive()) return;
      const t = e.changedTouches[0];
      const dx = t.clientX - g.x, dy = t.clientY - g.y, dt = performance.now() - g.t;
      const scrolled = Math.abs(st.scrollLeft - g.sl) + Math.abs(st.scrollTop - g.st) > 6;
      const mode = settings().turnMode;
      if (Math.abs(dx) < 12 && Math.abs(dy) < 12 && dt < 400 && !scrolled) {
        if (e.target.closest('button')) return;
        if (this.tool === 'stamp' || this.tool === 'text') return; // handled by pointer events
        this.lastTouchTap = performance.now();
        this.tapAt(t.clientX);
      } else if ((mode === 'both' || mode === 'swipe') && Math.abs(dx) > 50 && Math.abs(dx) > Math.abs(dy) * 1.6 && dt < 800 && !this.hScrollable()) {
        this.turn(dx < 0 ? 1 : -1);
      }
    };
    st.addEventListener('touchstart', this.onTouchStart, { passive: false });
    st.addEventListener('touchmove', this.onTouchMove, { passive: false });
    st.addEventListener('touchend', this.onTouchEnd);
    st.addEventListener('touchcancel', () => { this.gesture = null; if (this.pinch) { this.pinch = null; this.spread.style.transform = ''; } });

    // trackpad pinch on Chromebook arrives as ctrl+wheel
    st.addEventListener('wheel', (e) => {
      if (e.ctrlKey) { e.preventDefault(); this.setZoom(this.zoom * Math.exp(-e.deltaY / 200)); }
    }, { passive: false });

    st.addEventListener('pointerdown', (e) => this.pDown(e));
    st.addEventListener('pointermove', (e) => this.pMove(e));
    st.addEventListener('pointerup', (e) => this.pUp(e));
    st.addEventListener('pointercancel', (e) => { if (this.active && this.active.id === e.pointerId) this.cancelStroke(); });
    st.addEventListener('contextmenu', (e) => e.preventDefault());
  }

  drawToolFor(e) {
    const s = settings();
    if (e.pointerType === 'pen') {
      if (!s.pencilSeen) {
        setSetting('pencilSeen', true);
        setSetting('fingerDraw', false);
        toast('Pencil found: the Pencil draws, fingers turn pages. (Tap ✋ to let fingers draw.)', 4500);
        if (this.tool !== 'none') this.renderRails();
      }
      return this.tool === 'none' ? 'pen' : this.tool;
    }
    if (this.tool === 'none') return null;
    if (e.pointerType === 'mouse') return e.button === 0 ? this.tool : null;
    if (e.pointerType === 'touch') return this.fingerActive() && !this.pinch ? this.tool : null;
    return null;
  }

  pointToPage(v, e) {
    const r = v.inner.getBoundingClientRect();
    const x = clamp((e.clientX - r.left) / r.width, 0, 1);
    const y = clamp((e.clientY - r.top) / r.width, 0, r.height / r.width);
    return [x, y];
  }

  pDown(e) {
    if (this.pop) return;
    const tool = this.drawToolFor(e);
    if (!tool) {
      if (e.pointerType === 'mouse' && e.button === 0) this.mouseDown = { x: e.clientX, y: e.clientY };
      return;
    }
    if (this.active) return; // one stroke at a time (palm rejection)
    const pel = e.target.closest('.page');
    if (!pel) return;
    const si = +pel.dataset.page;
    const v = this.views.get(si);
    if (!v || !this.seq[si]) return;
    e.preventDefault();
    try { this.stage.setPointerCapture(e.pointerId); } catch {}
    const [x, y] = this.pointToPage(v, e);
    const { doc, pg } = this.seq[si];
    const base = { id: e.pointerId, tool, si, d: doc.id, pg, v, removed: [], down: [x, y], downT: performance.now() };

    // grabbing the selected mark (its box or a handle) moves / resizes it
    const h = e.target.closest('[data-h]');
    if (h && this.sel && this.sel.si === si && tool !== 'pen' && tool !== 'hl' && tool !== 'eraser') {
      const it = this.selItem();
      if (it) { this.active = { ...base, manip: h.dataset.h, orig: it, b0: bbox(it), start: [x, y] }; return; }
    }
    this.active = base;
    if (tool === 'pen' || tool === 'hl') {
      const st = this.style[tool];
      const item = { id: uid(), pg, t: tool, c: st.c, w: (tool === 'hl' ? HL_SIZES : PEN_SIZES)[st.size], pts: [] };
      this.active.item = item;
      this.addPoint(e);
    } else if (tool === 'eraser') {
      this.eraseAt(x, y);
    } else if (tool === 'select') {
      const hit = this.pickAt(si, x, y);
      if (hit) {
        this.setSel({ si, d: doc.id, id: hit.id });
        this.active = { ...base, manip: 'move', orig: hit, b0: bbox(hit), start: [x, y] };
      } else this.clearSel();
    } else if (tool === 'shape') {
      const st = this.style.shape;
      this.clearSel();
      this.active.shape = { id: uid(), pg, t: 'shape', k: st.k, c: st.c, w: SHAPE_SIZES[st.size], x1: r4(x), y1: r4(y), x2: r4(x), y2: r4(y) };
    }
  }

  // The mark under a tap: lines you touch win, then the smallest box you're inside.
  pickAt(si, x, y) {
    const items = this.itemsOn(si);
    const area = (it) => { const b = bbox(it); return (b.x1 - b.x0) * (b.y1 - b.y0); };
    const touched = items.filter((it) => hitTest(it, x, y, 0.012)).sort((p, q) => area(p) - area(q));
    if (touched.length) return touched[0];
    const pad = 0.01;
    const inside = items.filter((it) => { const b = bbox(it); return x >= b.x0 - pad && x <= b.x1 + pad && y >= b.y0 - pad && y <= b.y1 + pad; })
      .sort((p, q) => area(p) - area(q));
    return inside[0] || null;
  }

  // New version of the selected mark while its box or a handle is dragged.
  manipulated(a, x, y) {
    const dx = x - a.start[0], dy = y - a.start[1];
    const o = a.orig, b0 = a.b0;
    if (a.manip === 'move') return transform(o, b0, { x0: b0.x0 + dx, y0: b0.y0 + dy, x1: b0.x1 + dx, y1: b0.y1 + dy });
    if (a.manip === 'p1') return { ...o, x1: r4(o.x1 + dx), y1: r4(o.y1 + dy) };
    if (a.manip === 'p2') return { ...o, x2: r4(o.x2 + dx), y2: r4(o.y2 + dy) };
    const b = { ...b0 }, m = a.manip, min = 0.012;
    if (m.includes('w')) b.x0 = Math.min(b0.x0 + dx, b0.x1 - min);
    if (m.includes('e')) b.x1 = Math.max(b0.x1 + dx, b0.x0 + min);
    if (m.includes('n')) b.y0 = Math.min(b0.y0 + dy, b0.y1 - min);
    if (m.includes('s')) b.y1 = Math.max(b0.y1 + dy, b0.y0 + min);
    const keep = o.t === 'stamp' || o.t === 'text' || (o.t === 'shape' && SHAPE_BY_K[o.k]?.even);
    if (keep) { // keep proportions, pinned at the opposite corner
      const k = Math.max((b.x1 - b.x0) / (b0.x1 - b0.x0), (b.y1 - b.y0) / (b0.y1 - b0.y0));
      const w = (b0.x1 - b0.x0) * k, hh = (b0.y1 - b0.y0) * k;
      if (m.includes('w')) b.x0 = b0.x1 - w; else b.x1 = b0.x0 + w;
      if (m.includes('n')) b.y0 = b0.y1 - hh; else b.y1 = b0.y0 + hh;
    }
    return transform(o, b0, b);
  }

  addPoint(e) {
    const a = this.active;
    const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [];
    for (const ev of evs.length ? evs : [e]) {
      const [x, y] = this.pointToPage(a.v, ev);
      const p = ev.pointerType === 'pen' ? (ev.pressure || 0.5) : 0.5;
      const pts = a.item.pts;
      const n = pts.length;
      if (n && Math.hypot(pts[n - 3] - x, pts[n - 2] - y) < 0.0007) continue;
      pts.push(r4(x), r4(y), Math.round(p * 100) / 100);
      a.v.ink.drawLive(a.item, pts.length / 3 - 1);
    }
  }

  pMove(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) return;
    e.preventDefault();
    if (a.item) this.addPoint(e);
    else if (a.manip) {
      const [x, y] = this.pointToPage(a.v, e);
      a.temp = this.manipulated(a, x, y);
      a.v.ink.redraw(this.itemsOn(a.si).map((it) => (it.id === a.orig.id ? a.temp : it)));
      this.drawSel(a.temp);
    } else if (a.shape) {
      const [x, y] = this.pointToPage(a.v, e);
      const sh = a.shape;
      let dx = x - sh.x1, dy = y - sh.y1;
      if (SHAPE_BY_K[sh.k]?.even) { const d = Math.max(Math.abs(dx), Math.abs(dy)); dx = Math.sign(dx || 1) * d; dy = Math.sign(dy || 1) * d; }
      sh.x2 = r4(sh.x1 + dx); sh.y2 = r4(sh.y1 + dy);
      if (Math.hypot(dx, dy) > 0.008) a.moved = true;
      a.v.ink.redraw([...this.itemsOn(a.si), sh]);
    } else if (a.tool === 'eraser') {
      const evs = e.getCoalescedEvents ? e.getCoalescedEvents() : [e];
      for (const ev of evs.length ? evs : [e]) { const [x, y] = this.pointToPage(a.v, ev); this.eraseAt(x, y); }
    }
  }

  async pUp(e) {
    const a = this.active;
    if (!a || a.id !== e.pointerId) {
      if (e.pointerType === 'mouse' && this.mouseDown && this.tool === 'none') {
        const m = this.mouseDown;
        this.mouseDown = null;
        if (Math.abs(e.clientX - m.x) < 5 && Math.abs(e.clientY - m.y) < 5 && !e.target.closest('button')) this.tapAt(e.clientX);
      }
      return;
    }
    this.active = null;
    if (a.item) {
      if (!a.item.pts.length) return;
      this.commit({ add: [{ d: a.d, it: a.item }] });
      a.v.ink.redraw(this.itemsOn(a.si));
    } else if (a.manip) {
      const t = a.temp;
      if (t && JSON.stringify(t) !== JSON.stringify(a.orig)) {
        const nu = { ...t, id: uid() };
        this.removeItems([{ d: a.d, it: a.orig }]);
        this.addItems([{ d: a.d, it: nu }]);
        this.pushOp({ remove: [{ d: a.d, it: a.orig }], add: [{ d: a.d, it: nu }] });
        this.sel = { si: a.si, d: a.d, id: nu.id };
      }
      a.v.ink.redraw(this.itemsOn(a.si));
      this.drawSel();
    } else if (a.shape) {
      const sh = a.shape;
      if (!a.moved) { // a tap places a ready-made shape centred on the spot
        const def = SHAPE_BY_K[sh.k].def;
        const [x, y] = a.down;
        Object.assign(sh, { x1: r4(x - def[0] / 2), y1: r4(y - def[1] / 2), x2: r4(x + def[0] / 2), y2: r4(y + def[1] / 2) });
      }
      this.commit({ add: [{ d: a.d, it: sh }] });
      a.v.ink.redraw(this.itemsOn(a.si));
      this.setSel({ si: a.si, d: a.d, id: sh.id });
    } else if (a.tool === 'eraser') {
      if (a.removed.length) this.pushOp({ remove: a.removed });
    } else if (a.tool === 'stamp' || a.tool === 'text') {
      const [x, y] = a.down;
      const st = this.style[a.tool];
      let g = st.g;
      if (a.tool === 'text') {
        g = await ask('Text to add', '', { placeholder: 'e.g. “slower here”', okLabel: 'Add' });
        if (!g || !g.trim()) return;
        g = g.trim().slice(0, 200);
      }
      const item = { id: uid(), pg: a.pg, t: a.tool, g, c: st.c, s: STAMP_SIZES[st.size], x: r4(x), y: r4(y) };
      this.commit({ add: [{ d: a.d, it: item }] });
      a.v.ink.redraw(this.itemsOn(a.si));
      this.setSel({ si: a.si, d: a.d, id: item.id });
    }
  }

  // ---------------- selection ----------------
  selItem() {
    if (!this.sel) return null;
    return this.anns.get(this.sel.d)?.items[this.sel.id] || null;
  }
  setSel(sel) {
    const had = !!this.sel;
    this.sel = sel;
    this.drawSel();
    if (had !== !!sel) this.renderRails();
  }
  clearSel(render = true) {
    if (this.selEl) { this.selEl.remove(); this.selEl = null; }
    if (!this.sel) return;
    this.sel = null;
    if (render) this.renderRails();
  }
  // Box with big handles around the selected mark (or a preview while dragging).
  drawSel(preview) {
    if (this.selEl) { this.selEl.remove(); this.selEl = null; }
    if (!this.sel) return;
    const it = preview || this.selItem();
    if (!it) { this.clearSel(); return; }
    const v = this.views.get(this.sel.si);
    if (!v) return;
    const W = v.innerW;
    const b = bbox(it);
    const minU = 46 / W; // keep the box big enough to grab with a thumb
    let { x0, y0, x1, y1 } = b;
    if (x1 - x0 < minU) { const c = (x0 + x1) / 2; x0 = c - minU / 2; x1 = c + minU / 2; }
    if (y1 - y0 < minU) { const c = (y0 + y1) / 2; y0 = c - minU / 2; y1 = c + minU / 2; }
    const o = el('div', { class: 'sel-overlay' });
    o.append(el('div', { class: 'sel-box', 'data-h': 'move', style: { left: x0 * W + 'px', top: y0 * W + 'px', width: (x1 - x0) * W + 'px', height: (y1 - y0) * W + 'px' } }));
    // corner handles sit just outside the box so they don't hide a small mark
    const handle = (hx, hy, h, ox = 0, oy = 0) => o.append(el('div', { class: 'sel-handle', 'data-h': h, style: { left: hx * W + ox + 'px', top: hy * W + oy + 'px' } }));
    const off = 14;
    if (isLineShape(it)) { handle(it.x1, it.y1, 'p1'); handle(it.x2, it.y2, 'p2'); }
    else { handle(x0, y0, 'nw', -off, -off); handle(x1, y0, 'ne', off, -off); handle(x0, y1, 'sw', -off, off); handle(x1, y1, 'se', off, off); }
    v.inner.append(o);
    this.selEl = o;
  }
  // Replace the selected mark with a changed copy (colour, size, shape, words…).
  editSel(fn) {
    const it = this.selItem();
    if (!it) return;
    const d = this.sel.d;
    const nu = { ...fn(it), id: uid() };
    this.removeItems([{ d, it }]);
    this.addItems([{ d, it: nu }]);
    this.pushOp({ remove: [{ d, it }], add: [{ d, it: nu }] });
    this.sel.id = nu.id;
    this.views.get(this.sel.si)?.ink.redraw(this.itemsOn(this.sel.si));
    this.drawSel();
  }
  deleteSel() {
    const it = this.selItem();
    if (!it) return;
    const { d, si } = this.sel;
    this.removeItems([{ d, it }]);
    this.pushOp({ remove: [{ d, it }] });
    this.clearSel();
    this.views.get(si)?.ink.redraw(this.itemsOn(si));
  }
  duplicateSel() {
    const it = this.selItem();
    if (!it) return;
    const { d, si } = this.sel;
    const b = bbox(it), off = 0.025;
    const nu = { ...transform(it, b, { x0: b.x0 + off, y0: b.y0 + off, x1: b.x1 + off, y1: b.y1 + off }), id: uid() };
    this.addItems([{ d, it: nu }]);
    this.pushOp({ add: [{ d, it: nu }] });
    this.views.get(si)?.ink.redraw(this.itemsOn(si));
    this.setSel({ si, d, id: nu.id });
  }

  cancelStroke() {
    const a = this.active;
    this.active = null;
    if (a && a.v) a.v.ink.redraw(this.itemsOn(a.si));
  }

  eraseAt(x, y) {
    const a = this.active;
    const r = [0.006, 0.012, 0.022][this.style.eraser.size ?? 1];
    const hits = this.itemsOn(a.si).filter((it) => hitTest(it, x, y, r)).map((it) => ({ d: a.d, it }));
    if (!hits.length) return;
    this.removeItems(hits);
    a.removed.push(...hits);
    a.v.ink.redraw(this.itemsOn(a.si));
  }

  // ---------------- annotation model ----------------
  // Undo entries hold {d: docId, it: item} pairs, since a program spans pieces.
  itemsOn(si) {
    if (!this.byPage) {
      this.byPage = new Map();
      for (const [d, ann] of this.anns) for (const it of Object.values(ann.items)) {
        const k = d + ':' + it.pg;
        if (!this.byPage.has(k)) this.byPage.set(k, []);
        this.byPage.get(k).push(it);
      }
    }
    const e = this.seq[si];
    return e ? this.byPage.get(e.doc.id + ':' + e.pg) || [] : [];
  }
  addItems(list) {
    for (const { d, it } of list) { this.anns.get(d).items[it.id] = it; this.touch(d); }
    this.byPage = null;
  }
  removeItems(list) {
    const now = Date.now();
    for (const { d, it } of list) { const a = this.anns.get(d); delete a.items[it.id]; a.tomb[it.id] = now; this.touch(d); }
    this.byPage = null;
  }
  revive(list) {
    const out = list.map(({ d, it }) => ({ d, it: { ...it, id: uid() } }));
    this.addItems(out);
    return out;
  }
  commit(op) {
    if (op.add) this.addItems(op.add);
    this.pushOp(op);
  }
  pushOp(op) {
    this.undoStack.push(op);
    if (this.undoStack.length > 200) this.undoStack.shift();
    this.redoStack = [];
    this.updateUndo();
  }
  undo() {
    const op = this.undoStack.pop();
    if (!op) return;
    if (op.add) this.removeItems(op.add);
    if (op.remove) op.remove = this.revive(op.remove);
    this.redoStack.push(op);
    this.afterOp(op);
  }
  redo() {
    const op = this.redoStack.pop();
    if (!op) return;
    if (op.add) op.add = this.revive(op.add);
    if (op.remove) this.removeItems(op.remove);
    this.undoStack.push(op);
    this.afterOp(op);
  }
  afterOp(op) {
    const touched = [...(op.add || []), ...(op.remove || [])].map(({ d, it }) => d + ':' + it.pg);
    let shown = false;
    for (const [si, v] of this.views) {
      const e = this.seq[si];
      if (touched.includes(e.doc.id + ':' + e.pg)) { v.ink.redraw(this.itemsOn(si)); shown = true; }
    }
    if (!shown && touched.length) {
      const at = this.seq.findIndex((e) => e.doc.id + ':' + e.pg === touched[0]);
      if (at >= 0) this.goTo(at);
    }
    this.updateUndo();
    this.drawSel();
  }
  updateUndo() {
    const u = this.left.querySelector('#undoBtn'), r = this.left.querySelector('#redoBtn');
    if (u) u.disabled = !this.undoStack.length;
    if (r) r.disabled = !this.redoStack.length;
  }
  clearPage() {
    const list = this.visible().flatMap((si) => this.itemsOn(si).map((it) => ({ d: this.seq[si].doc.id, it })));
    if (!list.length) { toast('No markings on this page'); return; }
    this.removeItems(list);
    this.pushOp({ remove: list });
    for (const si of this.visible()) this.views.get(si)?.ink.redraw(this.itemsOn(si));
    toast('Cleared. Tap Undo to bring them back.');
  }
  // mark a piece's markings as changed and schedule a save
  touch(d) {
    const a = this.anns.get(d);
    a.updated = Date.now();
    a.dirty = true;
    a._unsaved = true;
    clearTimeout(this.saveT);
    this.saveT = setTimeout(() => this.save(), 400);
  }
  async save() {
    clearTimeout(this.saveT);
    for (const [d, a] of this.anns) {
      if (!a._unsaved) continue;
      a._unsaved = false;
      const { _unsaved, ...rec } = a;
      await store.putAnn(rec);
      this.hooks.onAnnChange && this.hooks.onAnnChange(d);
    }
  }

  // Called after a piece changed (pages added/rotated/deleted, or a sync), or a
  // program was edited. Pass the fresh doc and/or program.
  async reload({ doc, program, docs } = {}) {
    await this.save();
    if (doc && !this.program) this.source.doc = doc;
    if (program) this.program = this.source.program = program;
    if (docs) this.source.docs = docs;
    if (this.program && !docs) {
      for (const id of new Set(this.program.items.map((i) => i.doc))) { const d = await store.getDoc(id); if (d) this.source.docs.set(id, d); }
    }
    if (!this.program && !doc) this.source.doc = (await store.getDoc(this.source.doc.id)) || this.source.doc;
    for (const d of this.docsInUse()) releasePdf(d.id);
    for (const n of this.cache.values()) { if (n._url) URL.revokeObjectURL(n._url); }
    this.cache.clear();
    for (const v of this.views.values()) v.el.remove();
    this.views.clear();
    this.buildSeq();
    this.anns.clear(); this.crops.clear();
    await this.loadDocState();
    this.undoStack = []; this.redoStack = [];
    this.page = clamp(this.page, 0, Math.max(0, this.seq.length - 1));
    this.renderRails();
    if (this.seq.length) this.layout();
    this.cropsNeeded();
  }

  // markings changed on another device: merge them in without losing local undo
  async refreshAnn(docId) {
    if (this.active || !this.anns.has(docId)) return;
    const mine = this.anns.get(docId);
    const fresh = await store.getAnn(docId);
    const m = store.mergeAnn(mine, fresh);
    mine.items = m.items; mine.tomb = m.tomb; mine.serverUpdated = fresh.serverUpdated;
    if (!mine.dirty) mine.dirty = fresh.dirty;
    this.byPage = null;
    for (const [si, v] of this.views) v.ink.redraw(this.itemsOn(si));
  }

  async close() {
    this.closed = true;
    this.closePopover();
    await this.save();
    window.removeEventListener('resize', this.onResize);
    this.ro && this.ro.disconnect();
    document.removeEventListener('keydown', this.onKey);
    for (const v of this.views.values()) v.task && v.task.cancel();
    for (const n of this.cache.values()) { if (n._url) URL.revokeObjectURL(n._url); if (n.width) { n.width = 0; n.height = 0; } }
    this.cache.clear();
    for (const d of this.docsInUse()) releasePdf(d.id);
    this.hooks.onClose && this.hooks.onClose();
  }
}
