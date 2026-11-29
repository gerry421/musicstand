// Library: the list of pieces. Actions sit in the left rail; each row has a big
// "⋯" button at the right edge.
import * as store from './store.js';
import { el, icon, railBtn, fmtDate } from './ui.js';

export async function renderLibrary(root, h) {
  // h: {title, onOpen, onImport, onScan, onRowMenu, onSettings, onSync, syncState, isLocal}
  const docs = (await store.getDocs()).filter((d) => !d.deleted);
  const opened = {};
  for (const d of docs) opened[d.id] = (await store.kvGet('opened:' + d.id)) || d.updated || 0;
  let sort = localStorage.getItem('musicstand.sort') || 'recent';
  let query = '';

  const wrap = el('div', { class: 'library viewer' });
  const left = el('nav', { class: 'rail left' });
  const main = el('main', { class: 'lib-main' });
  wrap.append(left, main);
  root.replaceChildren(wrap);

  const syncBtn = h.isLocal ? null : railBtn('sync', 'Sync', () => h.onSync(), { id: 'syncBtn' });
  const search = el('input', { class: 'search field', type: 'search', placeholder: 'Search your music', 'aria-label': 'Search' });
  search.addEventListener('input', () => { query = search.value.trim().toLowerCase(); draw(); });

  left.append(
    railBtn('upload', 'Import', () => h.onImport(), { class: 'big' }),
    railBtn('camera', 'Scan', () => h.onScan(), { class: 'big' }),
    railBtn('search', 'Search', () => { search.classList.toggle('open'); if (search.classList.contains('open')) search.focus(); else { search.value = ''; query = ''; draw(); } }),
    railBtn(sort === 'recent' ? 'sync' : 'text', sort === 'recent' ? 'Recent' : 'A–Z', (e, b) => {
      sort = sort === 'recent' ? 'az' : 'recent';
      localStorage.setItem('musicstand.sort', sort);
      b.querySelector('.lbl').textContent = sort === 'recent' ? 'Recent' : 'A–Z';
      draw();
    }),
    el('div', { class: 'spacer' }),
    syncBtn,
    railBtn('settings', 'Settings', () => h.onSettings()),
  );

  const head = el('header', { class: 'lib-head' }, el('h1', {}, h.title), search);
  const list = el('div', { class: 'lib-list', role: 'list' });
  main.append(head, list);

  const thumbs = [];
  async function draw() {
    for (const u of thumbs.splice(0)) URL.revokeObjectURL(u);
    let items = docs.filter((d) => !query || d.title.toLowerCase().includes(query));
    items.sort(sort === 'az' ? (a, b) => a.title.localeCompare(b.title, undefined, { numeric: true }) : (a, b) => opened[b.id] - opened[a.id]);
    list.replaceChildren();
    if (!docs.length) {
      list.append(el('div', { class: 'empty' },
        el('h2', {}, 'No music yet'),
        el('p', {}, 'Tap Import to add PDFs, photos, MusicXML or MIDI files, or tap Scan to photograph printed music.')));
      return;
    }
    if (!items.length) { list.append(el('div', { class: 'empty' }, el('p', {}, 'Nothing matches that search.'))); return; }
    for (const d of items) {
      const img = el('img', { class: 'thumb', alt: '' });
      store.getBlob(d.id + ':thumb').then((b) => { if (b) { const u = URL.createObjectURL(b); thumbs.push(u); img.src = u; } });
      const kind = d.kind === 'pdf' ? 'PDF' : d.srcType === 'midi' ? 'MIDI' : d.kind === 'score' ? 'MusicXML' : 'Images';
      const notUp = !h.isLocal && (d.uploadedRev || 0) < (d.rev || 1);
      const row = el('div', { class: 'lib-row', role: 'listitem' },
        el('button', { class: 'lib-open', type: 'button', 'aria-label': 'Open ' + d.title },
          img,
          el('span', { class: 'lib-text' },
            el('span', { class: 'lib-title' }, d.title),
            el('span', { class: 'lib-sub' }, `${d.pageCount} page${d.pageCount === 1 ? '' : 's'} · ${kind} · ${fmtDate(d.created)}`, notUp ? el('span', { class: 'pending' }, ' · not synced yet') : null))),
        el('button', { class: 'lib-more', type: 'button', 'aria-label': 'Options for ' + d.title }, icon('more')));
      row.querySelector('.lib-open').addEventListener('click', () => h.onOpen(d));
      row.querySelector('.lib-more').addEventListener('click', (e) => h.onRowMenu(d, e.currentTarget));
      list.append(row);
    }
  }
  await draw();
  setSyncState(h.syncState);
}

export function setSyncState(st) {
  const b = document.getElementById('syncBtn');
  if (!b || !st) return;
  const lbl = b.querySelector('.lbl');
  b.classList.toggle('spinning', st.state === 'syncing');
  b.classList.toggle('warn', st.state === 'offline' || st.state === 'error' || st.state === 'signedout');
  lbl.textContent = { syncing: 'Syncing', ok: 'Synced', offline: 'Offline', error: 'Sync error', signedout: 'Sign in', idle: 'Sync' }[st.state] || 'Sync';
  b.title = st.msg || lbl.textContent;
}
