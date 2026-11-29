// App shell: sign-in, library, viewer, and the menus that tie them together.
import * as store from './store.js';
import { api, getSession, setSession, profileKey, defaultServer, STATIC_HOST } from './api.js';
import { renderLibrary, setSyncState } from './library.js';
import { Viewer } from './viewer.js';
import { openScanner } from './scanner.js';
import { importFiles, importImagePages, deletePieceLocal, ACCEPT, detectType } from './docs.js';
import { exportPdf, appendImages, appendPdf, rotatePage, deletePage, movePage } from './pdftools.js';
import { initSync, syncNow, syncSoon, lastStatus } from './sync.js';
import { openSettings } from './account.js';
import { el, icon, toast, ask, modal, confirmBox, busy, pickFiles, shareOrDownload } from './ui.js';

export const VERSION = '1.0.0';
const app = document.getElementById('app');
let viewer = null;
let session = null;

// ---------------- popover menu (used for the ⋯ buttons) ----------------
let openPop = null;
export function popMenu(anchor, items, title) {
  closePop();
  const p = el('div', { class: 'popover' });
  if (title) p.append(el('div', { class: 'pop-title' }, title));
  p.append(el('div', { class: 'menu' }, items.filter((x) => x !== undefined).map((it) => {
    if (!it) return el('hr');
    const b = el('button', { class: 'mitem' + (it.danger ? ' danger' : ''), type: 'button' }, it.icon ? icon(it.icon) : null, el('span', {}, it.label));
    b.addEventListener('click', () => { closePop(); it.action(); });
    return b;
  })));
  document.body.append(p);
  const ar = anchor.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  p.style.top = Math.max(8, Math.min(window.innerHeight - pr.height - 8, ar.top + ar.height / 2 - pr.height / 2)) + 'px';
  if (ar.left > window.innerWidth / 2) p.style.right = (window.innerWidth - ar.left + 8) + 'px';
  else p.style.left = (ar.right + 8) + 'px';
  const away = (e) => { if (!p.contains(e.target)) { e.stopPropagation(); closePop(); } };
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  openPop = { p, away };
}
function closePop() {
  if (!openPop) return;
  openPop.p.remove();
  document.removeEventListener('pointerdown', openPop.away, true);
  openPop = null;
}

// ---------------- sign-in ----------------
function remembered() {
  try { return JSON.parse(localStorage.getItem('musicstand.people')) || {}; } catch { return {}; }
}
function remember(s) {
  const r = remembered();
  r[s.user.username] = s;
  localStorage.setItem('musicstand.people', JSON.stringify(r));
}
export function forget(username) {
  const r = remembered();
  delete r[username];
  localStorage.setItem('musicstand.people', JSON.stringify(r));
}

async function showLogin(message) {
  if (viewer) { await viewer.close(); viewer = null; }
  let server = localStorage.getItem('musicstand.server') || defaultServer();
  let status = null;
  if (server) { try { status = await api('/api/status', { server, session: null, timeout: 8000 }); status._server = server; } catch {} }
  const noServer = !server;
  const people = Object.values(remembered());

  const user = el('input', { class: 'field', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Name' });
  const pass = el('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const srv = el('input', { class: 'field', value: server, placeholder: 'https://music.example.com', autocapitalize: 'none' });
  const msg = el('p', { class: 'login-msg' }, message || '');
  const setup = status && !status.hasUsers;

  const submit = async () => {
    msg.textContent = '';
    server = srv.value.trim().replace(/\/$/, '') || defaultServer();
    if (!server && STATIC_HOST) { msg.textContent = 'Enter your MusicStand server address first (under “Server address”).'; return; }
    localStorage.setItem('musicstand.server', server);
    try {
      let first = setup;
      if (!status || server !== (status._server || defaultServer())) {
        const st = await api('/api/status', { server, session: null, timeout: 10000 });
        first = !st.hasUsers;
        if (first && !(await confirmBox('New server', 'This server has no accounts yet. Create the first account (the administrator) with this name and password?', 'Create account'))) return;
      }
      const r = await api(first ? '/api/setup' : '/api/login', { method: 'POST', body: { username: user.value.trim(), password: pass.value }, server, session: null });
      const s = { server, token: r.token, user: r.user };
      setSession(s); remember(s);
      startApp(s);
    } catch (e) { msg.textContent = e.message || 'Could not sign in'; }
  };
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  const peopleRow = people.length ? el('div', { class: 'people' },
    el('div', { class: 'people-title' }, 'On this device'),
    ...people.map((p) => {
      const b = el('button', { class: 'person', type: 'button' }, icon('user'), el('span', {}, p.user.display || p.user.username));
      b.addEventListener('click', async () => {
        try { await api('/api/me', { session: p, timeout: 8000 }); setSession(p); startApp(p); }
        catch (e) {
          if (e.status === 401) { forget(p.user.username); user.value = p.user.username; pass.focus(); msg.textContent = 'Please enter your password again.'; }
          else { setSession(p); startApp(p); } // offline: open the downloaded music
        }
      });
      return b;
    })) : null;

  const local = el('button', { class: noServer ? 'mbtn primary local-big' : 'linkish', type: 'button' }, noServer ? 'Use on this device' : 'Use without an account (this device only)');
  local.addEventListener('click', () => { const s = { local: true, user: { username: 'local', display: 'This device' } }; setSession(s); startApp(s); });

  const advanced = el('details', { class: 'server-box' }, el('summary', {}, 'Server address'), srv);
  if (!status || noServer) advanced.open = true;

  app.replaceChildren(el('div', { class: 'login' },
    el('div', { class: 'login-card' },
      el('img', { src: 'icons/icon-192.png', class: 'login-logo', alt: '' }),
      el('h1', {}, 'MusicStand'),
      setup ? el('p', {}, 'Welcome! Create the first account. It will be the administrator and can add everyone else.') : null,
      noServer ? el('p', {}, 'To share music between your devices and with other people, enter your MusicStand server address below and sign in. Or just use it on this device.') : null,
      !status && !noServer ? el('p', { class: 'warn' }, 'Can’t reach the music server right now. Check the address below, or use the app on this device only.') : null,
      peopleRow,
      noServer ? local : null,
      noServer ? el('h2', { class: 'login-sub' }, 'Sign in to a server') : null,
      user, pass, msg,
      el('div', { class: 'login-buttons' },
        el('span'),
        Object.assign(el('button', { class: 'mbtn primary', type: 'button' }, setup ? 'Create account' : 'Sign in'), { onclick: submit })),
      advanced,
      noServer ? null : local)));
}

// ---------------- app ----------------
async function startApp(s) {
  session = s;
  await store.openStore(profileKey(s));
  initSync({
    status: (state, msg) => setSyncState({ state, msg }),
    docsChanged: () => { if (!viewer) showLibrary(); },
    annChanged: (id) => { if (viewer && viewer.doc.id === id) viewer.refreshAnn(); },
    docChanged: async (id, what) => {
      if (!viewer || viewer.doc.id !== id) return;
      if (what === 'deleted') { toast('This piece was deleted on another device'); await viewer.close(); }
      else viewer.reload();
    },
  });
  await showLibrary();
  if (!s.local) syncNow();
}

async function showLibrary() {
  closePop();
  const name = session.local ? 'My music' : `${session.user.display || session.user.username}’s music`;
  await renderLibrary(app, {
    title: name,
    isLocal: !!session.local,
    syncState: lastStatus,
    onOpen: openPiece,
    onImport: importFlow,
    onScan: scanFlow,
    onSettings: () => openSettings({ session, version: VERSION, onSignOut: signOut, onSwitch: switchPerson, refresh: showLibrary }),
    onSync: () => { if (lastStatus.state === 'signedout') showLogin('Please sign in again.'); else syncNow(); },
    onRowMenu: rowMenu,
  });
}

async function openPiece(doc) {
  closePop();
  store.kvSet('opened:' + doc.id, Date.now());
  viewer = new Viewer(app, doc, {
    onClose: () => { viewer = null; showLibrary(); },
    onAnnChange: () => syncSoon(),
    pageMenu: (v, anchor) => pieceMenu(v.doc, anchor, v),
  });
  try { await viewer.init(); } catch (e) { console.error(e); toast('Could not open: ' + e.message); viewer = null; showLibrary(); }
}

async function signOut() {
  try { if (!session.local) await api('/api/logout', { method: 'POST' }); } catch {}
  if (!session.local) forget(session.user.username);
  setSession(null);
  showLogin();
}
function switchPerson() { setSession(null); showLogin(); }

// ---------------- importing ----------------
async function importFlow() {
  const files = await pickFiles({ accept: ACCEPT, multiple: true });
  if (!files.length) return;
  const unknown = files.filter((f) => !detectType(f));
  const b = busy('Importing…');
  try {
    const { docs, errors } = await importFiles(files.filter((f) => detectType(f)), (m) => b.set(m));
    b.done();
    const problems = [...errors, ...unknown.map((f) => `${f.name}: not a supported file type`)];
    if (problems.length) await modal({ title: 'Some files could not be imported', body: el('ul', {}, problems.map((p) => el('li', {}, p))), buttons: [{ label: 'OK', class: 'primary' }] });
    if (docs.length) toast(`Added ${docs.length} piece${docs.length > 1 ? 's' : ''}`);
    syncSoon(500);
    await showLibrary();
    if (docs.length === 1) openPiece(docs[0]);
  } catch (e) { b.done(); toast('Import failed: ' + e.message); }
}

function scanFlow() {
  // must stay synchronous until the camera opens (iPad requires a direct tap)
  openScanner({ title: 'Scan new music' }).then(async (pages) => {
    if (!pages || !pages.length) return;
    const title = (await ask('Name this piece', '', { placeholder: 'e.g. Meditation from Thaïs', okLabel: 'Save' })) || 'Scanned music';
    const b = busy('Saving PDF…');
    try {
      const doc = await importImagePages(pages, title.trim() || 'Scanned music');
      b.done();
      syncSoon(500);
      await showLibrary();
      openPiece(doc);
    } catch (e) { b.done(); toast('Could not save: ' + e.message); }
  });
}

// ---------------- piece actions ----------------
async function rename(doc, v) {
  const t = await ask('Rename', doc.title, { okLabel: 'Rename' });
  if (!t || !t.trim()) return;
  doc.title = t.trim();
  doc.updated = Date.now();
  await store.putDoc(doc);
  syncSoon(500);
  if (!v) showLibrary();
}

async function exportMarked(doc, withAnnotations) {
  const b = busy('Making PDF…');
  try {
    await flushViewer();
    const ann = await store.getAnn(doc.id);
    const blob = await exportPdf(doc, ann, { withAnnotations });
    b.done();
    await shareOrDownload(blob, `${doc.title.replace(/[\\/:*?"<>|]+/g, '-')}${withAnnotations ? '' : ' (clean)'}.pdf`);
  } catch (e) { b.done(); console.error(e); toast('Export failed: ' + e.message); }
}

async function shareOriginal(doc) {
  const blob = await store.getBlob(doc.id + ':src');
  if (!blob) return toast('The original file isn’t on this device yet');
  const ext = { pdf: 'pdf', musicxml: 'musicxml', mxl: 'mxl', midi: 'mid' }[doc.srcType] || 'bin';
  await shareOrDownload(blob, `${doc.title.replace(/[\\/:*?"<>|]+/g, '-')}.${ext}`);
}

async function flushViewer() { if (viewer) await viewer.save(); }

async function editPdf(doc, v, label, fn) {
  const b = busy(label);
  try {
    await flushViewer();
    await fn();
    const fresh = await store.getDoc(doc.id);
    const { rebuildDerived } = await import('./docs.js');
    await rebuildDerived(fresh);
    b.done();
    syncSoon(500);
    if (v) await v.reload(fresh); else showLibrary();
  } catch (e) { b.done(); console.error(e); toast(e.message); }
}

function addPages(doc, v, anchor) {
  if (doc.kind !== 'pdf') return toast('Pages can only be added to PDFs');
  popMenu(anchor, [
    { label: 'Scan with camera', icon: 'camera', action: () => {
      openScanner({ title: `Add pages to “${doc.title}”` }).then((pages) => {
        if (pages && pages.length) editPdf(doc, v, 'Adding pages…', () => appendImages(doc, pages));
      });
    } },
    { label: 'From Photos', icon: 'image', action: () => {
      openScanner({ title: `Add pages to “${doc.title}”`, startWithCamera: false }).then((pages) => {
        if (pages && pages.length) editPdf(doc, v, 'Adding pages…', () => appendImages(doc, pages));
      });
    } },
    { label: 'From a PDF file', icon: 'file', action: async () => {
      const [f] = await pickFiles({ accept: '.pdf,application/pdf' });
      if (f) editPdf(doc, v, 'Adding pages…', () => appendPdf(doc, f));
    } },
  ], 'Add pages at the end');
}

async function sendCopyFlow(doc) {
  if (session.local) return;
  let users;
  try { users = (await api('/api/users')).users.filter((u) => u.username !== session.user.username); }
  catch { return toast('Need a connection to the server for that'); }
  if (!users.length) return toast('There’s nobody else to send to yet. Add people in Settings.');
  const withAnn = el('input', { type: 'checkbox' });
  withAnn.checked = true;
  const choices = el('div', { class: 'choices' });
  const p = modal({
    title: `Send a copy of “${doc.title}” to…`,
    body: el('div', {}, el('label', { class: 'check' }, withAnn, el('span', {}, 'Include my markings')), choices),
    buttons: [{ label: 'Cancel', class: 'secondary' }],
  });
  for (const u of users) {
    const b = el('button', { class: 'choice', type: 'button' }, icon('user'), el('span', {}, u.display || u.username));
    b.addEventListener('click', () => b.closest('.modal-back')._close(u));
    choices.append(b);
  }
  const target = await p;
  if (!target) return;
  const bz = busy('Sending…');
  try {
    await flushViewer();
    await syncNow(); // make sure the server has the latest copy
    const d = await store.getDoc(doc.id);
    if ((d.uploadedRev || 0) < (d.rev || 1)) throw new Error('This piece hasn’t finished uploading yet. Try again in a moment.');
    await api(`/api/docs/${doc.id}/copy`, { method: 'POST', body: { to: target.username, annotations: withAnn.checked } });
    bz.done();
    toast(`Sent to ${target.display || target.username}`);
  } catch (e) { bz.done(); toast(e.message); }
}

async function deletePiece(doc) {
  if (!(await confirmBox('Delete this piece?', `“${doc.title}” and its markings will be removed${session.local ? '' : ' from all your devices'}.`, 'Delete', true))) return;
  if (session.local) await deletePieceLocal(doc.id);
  else {
    doc.deleted = true; doc.updated = Date.now();
    await store.putDoc(doc);
    await store.deleteBlobs(doc.id);
    syncSoon(300);
  }
  showLibrary();
}

function rowMenu(doc, anchor) {
  popMenu(anchor, [
    { label: 'Open', icon: 'file', action: () => openPiece(doc) },
    { label: 'Rename', icon: 'rename', action: () => rename(doc) },
    doc.kind === 'pdf' ? { label: 'Add pages…', icon: 'plus', action: () => addPages(doc, null, anchor) } : undefined,
    { label: 'Export PDF with markings', icon: 'share', action: () => exportMarked(doc, true) },
    { label: doc.kind === 'pdf' ? 'Export clean PDF' : 'Export original file', icon: 'download', action: () => (doc.kind === 'pdf' ? exportMarked(doc, false) : shareOriginal(doc)) },
    session.local ? undefined : { label: 'Send a copy to…', icon: 'send', action: () => sendCopyFlow(doc) },
    null,
    { label: 'Delete', icon: 'trash', danger: true, action: () => deletePiece(doc) },
  ], doc.title);
}

function pieceMenu(doc, anchor, v) {
  const pg = v.page;
  const isPdf = doc.kind === 'pdf';
  popMenu(anchor, [
    { label: 'Export PDF with markings', icon: 'share', action: () => exportMarked(doc, true) },
    { label: 'Rename', icon: 'rename', action: () => rename(doc, v) },
    isPdf ? { label: 'Add pages…', icon: 'plus', action: () => addPages(doc, v, anchor) } : undefined,
    isPdf ? { label: `Rotate page ${pg + 1}`, icon: 'rotate', action: () => editPdf(doc, v, 'Rotating…', () => rotatePage(doc, pg)) } : undefined,
    isPdf && pg > 0 ? { label: `Move page ${pg + 1} earlier`, icon: 'left', action: () => editPdf(doc, v, 'Moving…', async () => { await movePage(doc, pg, pg - 1); v.page = pg - 1; }) } : undefined,
    isPdf && pg < doc.pageCount - 1 ? { label: `Move page ${pg + 1} later`, icon: 'right', action: () => editPdf(doc, v, 'Moving…', async () => { await movePage(doc, pg, pg + 1); v.page = pg + 1; }) } : undefined,
    isPdf && doc.pageCount > 1 ? { label: `Delete page ${pg + 1}`, icon: 'trash', danger: true, action: async () => {
      if (await confirmBox(`Delete page ${pg + 1}?`, 'The page and its markings will be removed from this piece.', 'Delete page', true)) editPdf(doc, v, 'Deleting page…', () => deletePage(doc, pg));
    } } : undefined,
    session.local ? undefined : { label: 'Send a copy to…', icon: 'send', action: () => sendCopyFlow(doc) },
    null,
    { label: 'Settings', icon: 'settings', action: () => openSettings({ session, version: VERSION, onSignOut: signOut, onSwitch: switchPerson, refresh: () => v.layout() }) },
  ], doc.title);
}

// ---------------- boot ----------------
async function boot() {
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('No offline support:', e.message));
  }
  // stop iPad Safari from zooming the whole app on double-tap / pinch
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  const s = getSession();
  if (s) startApp(s); else showLogin();
}
boot();
