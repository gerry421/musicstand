// Programs: an ordered running order of page ranges taken from any pieces, e.g. a
// concert: "Meditation pp. 1–3, then Czardas p. 2, then the encore".
import * as store from './store.js';
import { renderPage } from './docs.js';
import { pageCountOf, folderPath } from './library.js';
import { el, icon, railBtn, modal, ask, toast, uid, confirmBox, popMenu } from './ui.js';

export function newProgram(name) {
  const now = Date.now();
  return { id: uid(), name, items: [], created: now, updated: now, deleted: false };
}

export async function saveProgram(p) {
  p.updated = Date.now();
  await store.putRec('programs', p);
}

const rangeText = (it, d) => {
  const from = (it.from ?? 0) + 1, to = (it.to ?? d.pageCount - 1) + 1;
  if (from === 1 && to === d.pageCount) return d.pageCount === 1 ? 'Whole piece (1 page)' : `Whole piece (${d.pageCount} pages)`;
  return from === to ? `Page ${from}` : `Pages ${from}–${to}`;
};

// Small page images for pickers, drawn lazily as they scroll into view.
function pageThumb(doc, i, width = 110) {
  const box = el('span', { class: 'pthumb' });
  const p = doc.pages[i] || { w: 612, h: 792 };
  box.style.aspectRatio = `${p.w} / ${p.h}`;
  const io = new IntersectionObserver(async (ents) => {
    if (!ents.some((e) => e.isIntersecting)) return;
    io.disconnect();
    try {
      const node = await renderPage(doc, i, width, (width * p.h) / p.w, { dpr: Math.min(2, window.devicePixelRatio || 1) }).promise;
      node.className = 'pthumb-img';
      box.append(node);
    } catch {}
  }, { rootMargin: '200px' });
  requestAnimationFrame(() => io.observe(box));
  return box;
}

// Pick a page range from a piece. Resolves {from, to} or null.
export function pickRange(doc, { from = 0, to = doc.pageCount - 1, title } = {}) {
  let a = from, b = to;
  const grid = el('div', { class: 'range-grid' });
  const info = el('div', { class: 'range-info' });
  const cells = [];
  const paint = () => {
    cells.forEach((c, i) => {
      c.classList.toggle('in', i >= a && i <= b);
      c.classList.toggle('edge', i === a || i === b);
    });
    info.textContent = a === b ? `Page ${a + 1}` : `Pages ${a + 1}–${b + 1}`;
  };
  let picking = false; // first tap sets the start, second tap sets the end
  for (let i = 0; i < doc.pageCount; i++) {
    const c = el('button', { class: 'range-cell', type: 'button', 'aria-label': `Page ${i + 1}` }, pageThumb(doc, i), el('span', { class: 'n' }, String(i + 1)));
    c.addEventListener('click', () => {
      if (!picking) { a = b = i; picking = true; }
      else { if (i < a) { b = a; a = i; } else b = i; picking = false; }
      paint();
    });
    cells.push(c);
    grid.append(c);
  }
  const all = el('button', { class: 'mbtn', type: 'button' }, 'Whole piece');
  all.addEventListener('click', () => { a = 0; b = doc.pageCount - 1; picking = false; paint(); });
  paint();
  return modal({
    title: title || `Which pages of “${doc.title}”?`,
    wide: true,
    body: el('div', {}, el('p', { class: 'hint' }, 'Tap the first page, then the last page. Tap one page twice for just that page.'),
      el('div', { class: 'range-bar' }, info, all), grid),
    buttons: [
      { label: 'Cancel', class: 'secondary', value: null },
      { label: 'Use these pages', class: 'primary', action: () => ({ from: a, to: b }) },
    ],
  }).then((v) => v || null);
}

// Choose a piece from the library (with search). Resolves doc or null.
export async function pickPiece(title = 'Add which piece?') {
  const docs = (await store.getDocs()).filter((d) => !d.deleted).sort((x, y) => x.title.localeCompare(y.title, undefined, { numeric: true }));
  const folders = (await store.getRecs('folders')).filter((f) => !f.deleted);
  if (!docs.length) { toast('Import some music first'); return null; }
  const search = el('input', { class: 'field', type: 'search', placeholder: 'Search' });
  const list = el('div', { class: 'choices pick-list' });
  const urls = [];
  const draw = () => {
    const q = search.value.trim().toLowerCase();
    list.replaceChildren();
    for (const d of docs.filter((x) => !q || x.title.toLowerCase().includes(q))) {
      const img = el('img', { class: 'mini-thumb', alt: '' });
      store.getBlob(d.id + ':thumb').then((b) => { if (b) { const u = URL.createObjectURL(b); urls.push(u); img.src = u; } });
      const where = d.folder ? folderPath(folders, d.folder).map((f) => f.name).join(' › ') : '';
      const b = el('button', { class: 'choice', type: 'button' }, img,
        el('span', { class: 'pick-text' }, el('span', {}, d.title), el('span', { class: 'hint' }, `${d.pageCount} page${d.pageCount === 1 ? '' : 's'}${where ? ' · ' + where : ''}`)));
      b.addEventListener('click', () => b.closest('.modal-back')._close(d));
      list.append(b);
    }
  };
  search.addEventListener('input', draw);
  draw();
  const r = await modal({ title, body: el('div', {}, search, list), buttons: [{ label: 'Cancel', class: 'secondary', value: null }] });
  urls.forEach((u) => URL.revokeObjectURL(u));
  return r || null;
}

// Choose a program (or make a new one). Resolves program or null.
export async function pickProgram(title = 'Add to which program?') {
  const progs = (await store.getRecs('programs')).filter((p) => !p.deleted).sort((a, b) => b.updated - a.updated);
  const list = el('div', { class: 'choices' });
  const nb = el('button', { class: 'choice new', type: 'button' }, icon('plus'), el('span', {}, 'New program…'));
  nb.addEventListener('click', () => nb.closest('.modal-back')._close('new'));
  list.append(nb);
  for (const p of progs) {
    const b = el('button', { class: 'choice', type: 'button' }, icon('listMusic'), el('span', {}, p.name), el('span', { class: 'hint' }, ` ${p.items.length} item${p.items.length === 1 ? '' : 's'}`));
    b.addEventListener('click', () => b.closest('.modal-back')._close(p));
    list.append(b);
  }
  const r = await modal({ title, body: list, buttons: [{ label: 'Cancel', class: 'secondary', value: null }] });
  if (r === 'new') {
    const name = await ask('Name the program', '', { placeholder: 'e.g. Spring Concert 2027', okLabel: 'Create' });
    if (!name || !name.trim()) return null;
    const p = newProgram(name.trim());
    await saveProgram(p);
    return p;
  }
  return r || null;
}

// Add pages of a piece to a program (asks which program, and which pages unless given).
export async function addToProgram(doc, range) {
  const prog = await pickProgram();
  if (!prog) return null;
  const r = range || (await pickRange(doc));
  if (!r) return null;
  const last = prog.items[prog.items.length - 1];
  if (range && last && last.doc === doc.id && last.to === r.from - 1) last.to = r.to; // extend a run of pages
  else prog.items.push({ id: uid(), doc: doc.id, from: r.from, to: r.to });
  await saveProgram(prog);
  toast(`Added to “${prog.name}”`);
  return prog;
}

// ---------------- program editor screen ----------------
export async function renderProgramEditor(root, prog, h) {
  // h: {onBack, onPlay(prog, startItemIndex), onMenu(prog, anchor), onChanged()}
  const docs = new Map((await store.getDocs()).filter((d) => !d.deleted).map((d) => [d.id, d]));
  const wrap = el('div', { class: 'library viewer program-editor' });
  const left = el('nav', { class: 'rail left' });
  const main = el('main', { class: 'lib-main' });
  wrap.append(left, main);
  root.replaceChildren(wrap);

  const changed = async () => { await saveProgram(prog); h.onChanged && h.onChanged(prog); draw(); };

  left.append(
    railBtn('arrowLeft', 'All programs', () => h.onBack()),
    railBtn('play', 'Play', () => h.onPlay(prog, 0), { class: 'big done' }),
    railBtn('plus', 'Add music', async () => {
      const d = await pickPiece();
      if (!d) return;
      const r = await pickRange(d);
      if (!r) return;
      prog.items.push({ id: uid(), doc: d.id, from: r.from, to: r.to });
      await changed();
      main.scrollTop = main.scrollHeight;
    }, { class: 'big' }),
    railBtn('rename', 'Rename', async () => {
      const n = await ask('Rename program', prog.name, { okLabel: 'Rename' });
      if (n && n.trim()) { prog.name = n.trim(); await changed(); }
    }),
    el('div', { class: 'spacer' }),
    railBtn('more', 'More', (e, b) => h.onMenu(prog, b)),
  );

  const head = el('header', { class: 'lib-head' });
  const list = el('div', { class: 'lib-list prog-list', role: 'list' });
  main.append(head, list);

  function itemRow(it, k) {
    const d = docs.get(it.doc);
    const row = el('div', { class: 'lib-row prog-row', role: 'listitem' });
    const num = el('span', { class: 'prog-num' }, String(k + 1));
    if (!d) {
      row.append(el('div', { class: 'lib-open missing' }, num, el('span', { class: 'lib-text' }, el('span', { class: 'lib-title' }, 'Missing piece'), el('span', { class: 'lib-sub' }, 'It was deleted, or hasn’t synced to this device yet'))));
    } else {
      const open = el('button', { class: 'lib-open', type: 'button', 'aria-label': `Play from ${d.title}` },
        num, pageThumb(d, it.from ?? 0, 70),
        el('span', { class: 'lib-text' }, el('span', { class: 'lib-title' }, d.title), el('span', { class: 'lib-sub' }, rangeText(it, d))));
      open.addEventListener('click', () => h.onPlay(prog, k));
      row.append(open);
    }
    const updown = el('div', { class: 'updown' });
    const up = el('button', { class: 'ud', type: 'button', 'aria-label': 'Move up' }, icon('chevUp'));
    const dn = el('button', { class: 'ud', type: 'button', 'aria-label': 'Move down' }, icon('chevDown'));
    up.disabled = k === 0; dn.disabled = k === prog.items.length - 1;
    up.addEventListener('click', () => { [prog.items[k - 1], prog.items[k]] = [prog.items[k], prog.items[k - 1]]; changed(); });
    dn.addEventListener('click', () => { [prog.items[k + 1], prog.items[k]] = [prog.items[k], prog.items[k + 1]]; changed(); });
    updown.append(up, dn);
    const more = el('button', { class: 'lib-more', type: 'button', 'aria-label': 'Options' }, icon('more'));
    more.addEventListener('click', () => itemMenu(it, k, more));
    row.append(updown, more);
    return row;
  }

  async function itemMenu(it, k, anchor) {
    const d = docs.get(it.doc);
    popMenu(anchor, [
      d ? { label: 'Change pages', icon: 'grid', action: async () => {
        const r = await pickRange(d, { from: it.from ?? 0, to: it.to ?? d.pageCount - 1 });
        if (r) { it.from = r.from; it.to = r.to; changed(); }
      } } : undefined,
      d ? { label: 'Play from here', icon: 'play', action: () => h.onPlay(prog, k) } : undefined,
      { label: 'Duplicate', icon: 'copy', action: () => { prog.items.splice(k + 1, 0, { ...it, id: uid() }); changed(); } },
      null,
      { label: 'Remove from program', icon: 'trash', danger: true, action: () => { prog.items.splice(k, 1); changed(); } },
    ], d ? d.title : 'Missing piece');
  }

  function draw() {
    const pages = pageCountOf(prog, docs);
    head.replaceChildren(el('h1', {}, prog.name), el('p', { class: 'lib-sub' }, `${prog.items.length} item${prog.items.length === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'} · tap an item to play from there`));
    list.replaceChildren();
    if (!prog.items.length) {
      list.append(el('div', { class: 'empty' }, el('h2', {}, 'Empty program'),
        el('p', {}, 'Tap Add music to choose a piece and the pages you need. You can also add the page you’re looking at from inside any piece (More › Add to a program).')));
    }
    prog.items.forEach((it, k) => list.append(itemRow(it, k)));
  }
  draw();
}

export async function deleteProgram(prog) {
  if (!(await confirmBox('Delete this program?', `“${prog.name}” will be removed. The music in it is not affected.`, 'Delete', true))) return false;
  prog.deleted = true;
  await saveProgram(prog);
  return true;
}
