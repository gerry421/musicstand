// Library: folders of music, plus concert programs. Actions sit in the left rail;
// every row has a big "⋯" button at the right edge.
import * as store from './store.js';
import { el, icon, railBtn, fmtDate, toast } from './ui.js';

const LS_VIEW = 'musicstand.libview';
const LS_FOLDER = 'musicstand.folder';
const LS_SORT = 'musicstand.sort';

export function currentFolder() { return localStorage.getItem(LS_FOLDER) || null; }
export function setCurrentFolder(id) { if (id) localStorage.setItem(LS_FOLDER, id); else localStorage.removeItem(LS_FOLDER); }
let namesOfferHidden = false; // "Not now" lasts until the app is opened again
export function setLibraryView(v) { localStorage.setItem(LS_VIEW, v); }
export function libraryView() { return localStorage.getItem(LS_VIEW) || 'music'; }

// Path of folders from the top down to `id`.
export function folderPath(folders, id) {
  const byId = new Map(folders.map((f) => [f.id, f]));
  const out = [];
  let cur = byId.get(id);
  const seen = new Set();
  while (cur && !seen.has(cur.id)) { seen.add(cur.id); out.unshift(cur); cur = byId.get(cur.parent); }
  return out;
}

export function pageCountOf(prog, docsById) {
  let n = 0;
  for (const it of prog.items || []) {
    const d = docsById.get(it.doc);
    if (!d || d.deleted) continue;
    const from = Math.max(0, it.from ?? 0), to = Math.min(d.pageCount - 1, it.to ?? d.pageCount - 1);
    n += Math.max(0, to - from + 1);
  }
  return n;
}

export async function renderLibrary(root, h) {
  // h: {title, isLocal, syncState, onOpen, onImport, onScan, onRowMenu, onFolderMenu, onNewFolder,
  //     onProgramOpen, onProgramMenu, onNewProgram, onSettings, onSync}
  const docs = (await store.getDocs()).filter((d) => !d.deleted);
  const docsById = new Map(docs.map((d) => [d.id, d]));
  const folders = (await store.getRecs('folders')).filter((f) => !f.deleted);
  const folderIds = new Set(folders.map((f) => f.id));
  const programs = (await store.getRecs('programs')).filter((p) => !p.deleted);
  const opened = {};
  for (const d of docs) opened[d.id] = (await store.kvGet('opened:' + d.id)) || d.updated || 0;
  for (const p of programs) opened['p:' + p.id] = (await store.kvGet('opened:p:' + p.id)) || p.updated || 0;

  let view = localStorage.getItem(LS_VIEW) === 'programs' ? 'programs' : 'music';
  let folder = currentFolder();
  if (folder && !folderIds.has(folder)) { folder = null; setCurrentFolder(null); }
  let sort = localStorage.getItem(LS_SORT) || 'recent';
  let query = '';
  // pieces whose folder no longer exists show at the top level
  const parentOf = (d) => (d.folder && folderIds.has(d.folder) ? d.folder : null);

  const wrap = el('div', { class: 'library viewer' });
  const left = el('nav', { class: 'rail left' });
  const main = el('main', { class: 'lib-main' });
  wrap.append(left, main);
  root.replaceChildren(wrap);

  const search = el('input', { class: 'search field', type: 'search', placeholder: 'Search', 'aria-label': 'Search' });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); draw(); });
  const toggleSearch = () => {
    search.classList.toggle('open');
    if (search.classList.contains('open')) search.focus();
    else { search.value = ''; query = ''; draw(); }
  };

  function rail() {
    // (filter: buttons that don't apply here are null, and the DOM would print "null")
    left.replaceChildren(...[
      railBtn('library', 'Library', () => { view = 'music'; setLibraryView(view); rail(); draw(); h.onNav && h.onNav(); }, { class: view === 'music' ? 'active' : '' }),
      railBtn('listMusic', 'Programs', () => { view = 'programs'; setLibraryView(view); rail(); draw(); h.onNav && h.onNav(); }, { class: view === 'programs' ? 'active' : '' }),
      el('div', { class: 'rail-gap' }),
      ...(view === 'music' ? [
        folder ? railBtn('up', 'Up a folder', () => openFolder(folderPath(folders, folder).slice(-2, -1)[0]?.id || null)) : null,
        railBtn('upload', 'Import', (e, b) => h.onImport(folder, b), { class: 'big' }),
        railBtn('camera', 'Scan', () => h.onScan(folder), { class: 'big' }),
        railBtn('folderPlus', 'New folder', () => h.onNewFolder(folder)),
      ] : [
        railBtn('plus', 'New program', () => h.onNewProgram(), { class: 'big' }),
      ]),
      railBtn('search', 'Search', toggleSearch),
      // says how the list is sorted now; tapping switches to the other order
      view === 'music' ? railBtn(sort === 'recent' ? 'clock' : 'sortAZ', sort === 'recent' ? 'Sort: Recent' : 'Sort: A–Z', () => {
        sort = sort === 'recent' ? 'az' : 'recent';
        localStorage.setItem(LS_SORT, sort);
        toast(sort === 'recent' ? 'Newest first' : 'Sorted A to Z', 1200);
        rail(); draw();
      }) : null,
      el('div', { class: 'spacer' }),
      h.isLocal ? null : railBtn('sync', 'Sync', () => h.onSync(), { id: 'syncBtn' }),
      railBtn('help', 'Help', () => h.onHelp()),
      railBtn('settings', 'Settings', () => h.onSettings()),
    ].filter(Boolean));
    setSyncState(h.syncState);
  }

  function openFolder(id) {
    folder = id || null;
    setCurrentFolder(folder);
    if (search.classList.contains('open')) toggleSearch();
    rail();
    draw();
    main.scrollTop = 0;
    h.onNav && h.onNav();
  }

  const head = el('header', { class: 'lib-head' });
  const list = el('div', { class: 'lib-list', role: 'list' });
  main.append(head, list);

  const thumbs = [];
  function thumbImg(id) {
    const img = el('img', { class: 'thumb', alt: '' });
    store.getBlob(id + ':thumb').then((b) => { if (b) { const u = URL.createObjectURL(b); thumbs.push(u); img.src = u; } });
    return img;
  }

  function pieceRow(d, showPath) {
    const kind = d.kind === 'pdf' ? 'PDF' : d.srcType === 'midi' ? 'MIDI' : d.kind === 'score' ? 'MusicXML' : 'Images';
    const notUp = !h.isLocal && (d.uploadedRev || 0) < (d.rev || 1);
    const where = showPath && parentOf(d) ? '📁 ' + folderPath(folders, parentOf(d)).map((f) => f.name).join(' › ') + ' · ' : '';
    const row = el('div', { class: 'lib-row', role: 'listitem' },
      el('button', { class: 'lib-open', type: 'button', 'aria-label': 'Open ' + d.title },
        thumbImg(d.id),
        el('span', { class: 'lib-text' },
          el('span', { class: 'lib-title' }, d.title),
          el('span', { class: 'lib-sub' }, `${d.composer ? d.composer + ' · ' : ''}${where}${d.pageCount} page${d.pageCount === 1 ? '' : 's'} · ${kind} · ${fmtDate(d.created)}`, notUp ? el('span', { class: 'pending' }, ' · not synced yet') : null))),
      el('button', { class: 'lib-more', type: 'button', 'aria-label': 'Options for ' + d.title }, icon('more')));
    row.querySelector('.lib-open').addEventListener('click', (e) => { if (dragJustEnded()) { e.preventDefault(); return; } h.onOpen(d); });
    row.querySelector('.lib-more').addEventListener('click', (e) => h.onRowMenu(d, e.currentTarget));
    makeDraggable(row, d);
    return row;
  }

  // ---- moving a piece into a folder by dragging ----
  // Computer: drag the card onto a folder (or onto a folder name in the path at
  // the top, to move it back out). iPad: press and hold the card until it lifts,
  // then slide it onto the folder.
  const DRAG_TYPE = 'application/x-musicstand-piece';
  let dragEndedAt = 0;
  const dragJustEnded = () => Date.now() - dragEndedAt < 400;
  const targets = () => [...wrap.querySelectorAll('[data-drop-folder]')];
  const ready = (on) => targets().forEach((t) => t.classList.toggle('drop-ready', on));
  const hover = (t) => targets().forEach((x) => x.classList.toggle('drop-on', x === t));
  async function drop(t, d) {
    if (!t) return;
    const to = t.dataset.dropFolder || null;
    if ((parentOf(d) || null) === to) return;
    await h.onMovePiece(d, to);
  }

  function makeDraggable(row, d) {
    row.querySelectorAll('img').forEach((i) => { i.draggable = false; });
    // mouse / trackpad
    row.draggable = true;
    row.addEventListener('dragstart', (e) => {
      e.dataTransfer.setData(DRAG_TYPE, d.id);
      e.dataTransfer.effectAllowed = 'move';
      row.classList.add('dragging');
      ready(true);
    });
    row.addEventListener('dragend', () => { row.classList.remove('dragging'); ready(false); hover(null); dragEndedAt = Date.now(); });

    // touch: press and hold, then slide
    let timer = 0, start = null, ghost = null, over = null;
    const cancel = () => { clearTimeout(timer); timer = 0; start = null; };
    const finish = () => {
      if (ghost) { ghost.remove(); ghost = null; }
      row.classList.remove('dragging'); ready(false); hover(null);
      dragEndedAt = Date.now();
    };
    row.addEventListener('touchstart', (e) => {
      if (e.touches.length !== 1 || e.target.closest('.lib-more')) return;
      const t = e.touches[0];
      start = { x: t.clientX, y: t.clientY };
      timer = setTimeout(() => {
        timer = 0;
        navigator.vibrate?.(15);
        row.classList.add('dragging');
        ready(true);
        ghost = el('div', { class: 'drag-ghost' }, row.querySelector('.thumb')?.cloneNode(true) || '', el('span', {}, d.title));
        ghost.style.left = start.x - 40 + 'px'; ghost.style.top = start.y - 50 + 'px';
        document.body.append(ghost);
      }, 450);
    }, { passive: true });
    row.addEventListener('touchmove', (e) => {
      const t = e.touches[0];
      if (!ghost) {
        // moved before the hold finished: it's a scroll, not a drag
        if (start && Math.hypot(t.clientX - start.x, t.clientY - start.y) > 10) cancel();
        return;
      }
      e.preventDefault(); // hold the list still while dragging
      ghost.style.left = t.clientX - 40 + 'px'; ghost.style.top = t.clientY - 50 + 'px';
      const hit = document.elementFromPoint(t.clientX, t.clientY);
      over = hit && hit.closest('[data-drop-folder]');
      hover(over);
      // near the top or bottom edge, scroll the list
      const mr = main.getBoundingClientRect();
      if (t.clientY < mr.top + 70) main.scrollTop -= 14; else if (t.clientY > mr.bottom - 70) main.scrollTop += 14;
    }, { passive: false });
    const end = (e) => {
      if (timer) { cancel(); return; }
      if (!ghost) return;
      if (e.cancelable) e.preventDefault();
      const t = over;
      finish();
      over = null;
      drop(t, d);
    };
    row.addEventListener('touchend', end);
    row.addEventListener('touchcancel', () => { cancel(); if (ghost) finish(); });
    row.addEventListener('contextmenu', (e) => { if (ghost || timer) e.preventDefault(); }); // no long-press menu
  }

  // folders and the folder path at the top accept dropped pieces
  function dropTarget(node, folderId) {
    node.dataset.dropFolder = folderId || '';
    node.addEventListener('dragover', (e) => {
      if (![...e.dataTransfer.types].includes(DRAG_TYPE)) return;
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; hover(node);
    });
    node.addEventListener('dragleave', (e) => { if (!node.contains(e.relatedTarget)) node.classList.remove('drop-on'); });
    node.addEventListener('drop', (e) => {
      const id = e.dataTransfer.getData(DRAG_TYPE);
      if (!id) return;
      e.preventDefault();
      const d = docsById.get(id);
      if (d) drop(node, d);
    });
  }

  function folderRow(f) {
    const nPieces = docs.filter((d) => parentOf(d) === f.id).length;
    const nFolders = folders.filter((x) => x.parent === f.id).length;
    const bits = [];
    if (nFolders) bits.push(`${nFolders} folder${nFolders === 1 ? '' : 's'}`);
    bits.push(`${nPieces} piece${nPieces === 1 ? '' : 's'}`);
    const row = el('div', { class: 'lib-row folder', role: 'listitem' },
      el('button', { class: 'lib-open', type: 'button', 'aria-label': 'Open folder ' + f.name },
        el('span', { class: 'thumb tile' }, icon('folder')),
        el('span', { class: 'lib-text' }, el('span', { class: 'lib-title' }, f.name), el('span', { class: 'lib-sub' }, bits.join(' · ')))),
      el('button', { class: 'lib-more', type: 'button', 'aria-label': 'Options for folder ' + f.name }, icon('more')));
    row.querySelector('.lib-open').addEventListener('click', () => openFolder(f.id));
    row.querySelector('.lib-more').addEventListener('click', (e) => h.onFolderMenu(f, e.currentTarget));
    dropTarget(row, f.id);
    return row;
  }

  function programRow(p) {
    const n = (p.items || []).length;
    const pages = pageCountOf(p, docsById);
    const row = el('div', { class: 'lib-row program', role: 'listitem' },
      el('button', { class: 'lib-open', type: 'button', 'aria-label': 'Open program ' + p.name },
        el('span', { class: 'thumb tile prog' }, icon('listMusic')),
        el('span', { class: 'lib-text' }, el('span', { class: 'lib-title' }, p.name),
          el('span', { class: 'lib-sub' }, `${n} item${n === 1 ? '' : 's'} · ${pages} page${pages === 1 ? '' : 's'}`))),
      el('button', { class: 'lib-more', type: 'button', 'aria-label': 'Options for program ' + p.name }, icon('more')));
    row.querySelector('.lib-open').addEventListener('click', () => h.onProgramOpen(p));
    row.querySelector('.lib-more').addEventListener('click', (e) => h.onProgramMenu(p, e.currentTarget));
    return row;
  }

  const byName = (a, b) => (a.name || a.title).localeCompare(b.name || b.title, undefined, { numeric: true });
  const sorter = sort === 'az' ? byName : (a, b) => opened[b.id] - opened[a.id];

  function drawHead() {
    head.replaceChildren();
    if (view === 'programs') {
      head.append(el('h1', {}, 'Programs'), search);
      return;
    }
    const crumbs = el('nav', { class: 'crumbs', 'aria-label': 'Folder path' });
    const top = el('button', { class: 'crumb' + (folder ? '' : ' here'), type: 'button' }, h.title);
    top.addEventListener('click', () => openFolder(null));
    if (folder) dropTarget(top, null); // drop here to move a piece back to the top
    crumbs.append(top);
    for (const f of folderPath(folders, folder)) {
      crumbs.append(el('span', { class: 'sep' }, '›'));
      const b = el('button', { class: 'crumb' + (f.id === folder ? ' here' : ''), type: 'button' }, f.name);
      b.addEventListener('click', () => openFolder(f.id));
      if (f.id !== folder) dropTarget(b, f.id);
      crumbs.append(b);
    }
    head.append(crumbs, search);
  }

  async function draw() {
    for (const u of thumbs.splice(0)) URL.revokeObjectURL(u);
    drawHead();
    list.replaceChildren();
    if (view === 'programs') {
      const items = programs.filter((p) => !query || p.name.toLowerCase().includes(query))
        .sort((a, b) => opened['p:' + b.id] - opened['p:' + a.id]);
      if (!programs.length) {
        list.append(el('div', { class: 'empty' }, el('h2', {}, 'No programs yet'),
          el('p', {}, 'A program is a running order for a concert or lesson: pages from different pieces, shown one after another. Tap New program to make one.')));
      } else if (!items.length) list.append(el('div', { class: 'empty' }, el('p', {}, 'Nothing matches that search.')));
      for (const p of items) list.append(programRow(p));
      return;
    }
    if (query) {
      const fs = folders.filter((f) => f.name.toLowerCase().includes(query)).sort(byName);
      const ds = docs.filter((d) => d.title.toLowerCase().includes(query) || (d.composer || '').toLowerCase().includes(query)).sort(sorter);
      for (const f of fs) list.append(folderRow(f));
      for (const d of ds) list.append(pieceRow(d, true));
      if (!fs.length && !ds.length) list.append(el('div', { class: 'empty' }, el('p', {}, 'Nothing matches that search.')));
      return;
    }
    const fs = folders.filter((f) => (f.parent || null) === folder && (!f.parent || folderIds.has(f.parent))).sort(byName);
    // folders whose parent vanished are shown at the top level
    if (!folder) for (const f of folders) if (f.parent && !folderIds.has(f.parent)) fs.push(f);
    const ds = docs.filter((d) => parentOf(d) === folder).sort(sorter);
    const hello = !folder && h.welcome ? h.welcome() : null;
    if (hello) list.append(hello);
    // pieces here with scanner names ("EPSON001"): offer to read their titles
    const unnamed = h.isGenericName && !namesOfferHidden ? ds.filter((d) => d.kind === 'pdf' && h.isGenericName(d.title)) : [];
    if (unnamed.length) {
      const go = el('button', { class: 'mbtn primary', type: 'button' }, icon('scanText'), ' Name them from the page');
      const later = el('button', { class: 'mbtn secondary', type: 'button' }, 'Not now');
      const bar = el('section', { class: 'name-offer' },
        el('p', {}, unnamed.length === 1 ? `“${unnamed[0].title}” has a scanner’s name. MusicStand can read the title printed on its first page.`
          : `${unnamed.length} pieces have scanner names like “${unnamed[0].title}”. MusicStand can read the titles printed on their first pages.`),
        el('div', { class: 'welcome-btns' }, go, later));
      go.addEventListener('click', () => h.onNameFromPages(unnamed));
      later.addEventListener('click', () => { namesOfferHidden = true; bar.remove(); });
      list.append(bar);
    }
    for (const f of fs) list.append(folderRow(f));
    for (const d of ds) list.append(pieceRow(d, false));
    if (!docs.length && !folders.length) {
      list.append(el('div', { class: 'empty' }, el('h2', {}, 'No music yet'),
        el('p', {}, 'Tap Import to add PDFs, photos, MusicXML or MIDI files, or Scan to photograph printed music. Use New folder to organise it.')));
    } else if (!fs.length && !ds.length) {
      list.append(el('div', { class: 'empty' }, el('p', {}, 'This folder is empty. Import or scan music while you’re here and it will be saved in this folder, or use “Move to folder” on any piece.')));
    }
  }

  rail();
  await draw();
}

export function setSyncState(st) {
  const b = document.getElementById('syncBtn');
  if (!b || !st) return;
  const lbl = b.querySelector('.lbl');
  b.classList.toggle('spinning', st.state === 'syncing');
  b.classList.toggle('warn', st.state === 'offline' || st.state === 'error' || st.state === 'signedout');
  lbl.textContent = { syncing: 'Syncing', ok: 'Synced', offline: 'Offline', error: 'Sync error', signedout: 'Reconnect', idle: 'Sync' }[st.state] || 'Sync';
  b.title = st.msg || lbl.textContent;
}
