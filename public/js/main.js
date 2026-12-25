// App shell: sign-in, library (folders + programs), viewer, and the menus that tie
// them together.
import * as store from './store.js';
import { api, getSession, setSession, profileKey, defaultServer, STATIC_HOST } from './api.js';
import { renderLibrary, setSyncState, currentFolder, setCurrentFolder, setLibraryView, folderPath, libraryView } from './library.js';
import { Viewer } from './viewer.js';
import { openScanner } from './scanner.js';
import { importFiles, importImagePages, deletePieceLocal, ACCEPT, detectType } from './docs.js';
import { readTitle, readTitleFromImage, nameFromPages, isGenericName, suggestNames } from './titles.js';
import { pagesPdf, exportPdf, exportProgram, appendImages, appendPdf, rotatePage, deletePage, movePage, cleanupInfo, restoreOriginalPages } from './pdftools.js';
import { openCleanup } from './cleanup.js';
import { shareDialog, pieceFile, putSharedCopy, pickFromDrive, pickerAvailable, adoptDriveFile } from './driveshare.js';
import { initSync, syncNow, syncSoon, lastStatus } from './sync.js';
import { openSettings } from './account.js';
import { applyTheme, applyDevice } from './settings.js';
import { renderProgramEditor, newProgram, saveProgram, pickRange, addToProgram, deleteProgram } from './programs.js';
import { driveAvailable, startGoogleSignIn, takeGoogleRedirect, whoAmI } from './drive.js';
import { initHelp, openHelp, runTopic, welcomeCard, welcomeHidden } from './help.js';
import { el, icon, toast, ask, modal, confirmBox, choose, busy, pickFiles, shareOrDownload, popMenu, closePop, uid, asIs, startTitleCase } from './ui.js';

export const VERSION = '1.13.0';
const app = document.getElementById('app');
let viewer = null;
let session = null;
let screen = 'library'; // 'library' | 'viewer' | 'program'
let editingProgram = null;

// ---------------- people remembered on this device ----------------
function remembered() {
  try { return JSON.parse(localStorage.getItem('musicstand.people')) || {}; } catch { return {}; }
}
function remember(s) {
  const r = remembered();
  r[profileKey(s)] = s;
  localStorage.setItem('musicstand.people', JSON.stringify(r));
}
export function forget(s) {
  const r = remembered();
  delete r[profileKey(s)];
  delete r[s.user?.username]; // older entries
  localStorage.setItem('musicstand.people', JSON.stringify(r));
}

// ---------------- sign-in ----------------
async function showLogin(message) {
  if (viewer) { await viewer.close(); viewer = null; }
  let server = localStorage.getItem('musicstand.server') || defaultServer();
  let status = null;
  if (server) { try { status = await api('/api/status', { server, session: null, timeout: 6000 }); status._server = server; } catch {} }
  const people = Object.values(remembered());
  const hasDrive = driveAvailable();
  // when this copy is served by a MusicStand server, that's the main way in
  const serverFirst = !!status && !STATIC_HOST && server === defaultServer();

  const user = el('input', { class: 'field', autocomplete: 'username', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Name' });
  const pass = el('input', { class: 'field', type: 'password', autocomplete: 'current-password', placeholder: 'Password' });
  const srv = el('input', { class: 'field', value: server, placeholder: 'https://music.example.com', autocapitalize: 'none' });
  const msg = el('p', { class: 'login-msg' }, message || '');
  const setup = status && !status.hasUsers;

  const submit = async () => {
    msg.textContent = '';
    server = srv.value.trim().replace(/\/$/, '') || defaultServer();
    if (!server) { msg.textContent = 'Enter the server’s address first.'; return; }
    localStorage.setItem('musicstand.server', server);
    try {
      let first = setup;
      if (!status || server !== status._server) {
        const st = await api('/api/status', { server, session: null, timeout: 10000 });
        first = !st.hasUsers;
        if (first && !(await confirmBox('New server', 'This server has no accounts yet. Create the first account (the administrator) with this name and password?', 'Create account'))) return;
      }
      const r = await api(first ? '/api/setup' : '/api/login', { method: 'POST', body: { username: user.value.trim(), password: pass.value }, server, session: null });
      await enter({ mode: 'server', server, token: r.token, user: r.user });
    } catch (e) { msg.textContent = e.message || 'Could not sign in'; }
  };
  pass.addEventListener('keydown', (e) => { if (e.key === 'Enter') submit(); });

  const personBtn = (p) => {
    const label = p.local ? 'This device only' : p.user.display || p.user.username;
    const sub = p.local ? '' : p.mode === 'drive' ? `Google Drive · ${p.user.username}` : `Server · ${new URL(p.server || location.origin).host}`;
    const b = el('button', { class: 'person', type: 'button' }, icon(p.mode === 'drive' ? 'drive' : 'user'),
      el('span', { class: 'person-text' }, el('span', {}, label), sub ? el('span', { class: 'hint' }, sub) : null));
    b.addEventListener('click', async () => {
      if (p.mode === 'server') {
        try { await api('/api/me', { session: p, timeout: 8000 }); }
        catch (e) { if (e.status === 401) { forget(p); user.value = p.user.username; pass.focus(); msg.textContent = 'Please enter your password again.'; return; } }
      }
      // Drive sign-ins are refreshed from the Sync button, so the music opens even offline.
      setSession(p); startApp(p);
    });
    return b;
  };
  const peopleRow = people.length ? el('div', { class: 'people' }, el('div', { class: 'people-title' }, 'Signed in on this device'), ...people.map(personBtn)) : null;

  // ---- the choices, as a plain ruled list ----
  const option = (ic, title, desc, extra = null) => {
    const b = el('button', { class: 'way', type: 'button' }, icon(ic),
      el('span', { class: 'way-text' }, el('span', { class: 'way-title' }, title), el('span', { class: 'way-desc' }, desc)),
      el('span', { class: 'way-go' }, icon('right')));
    return extra ? el('div', { class: 'way-item' }, b, extra) : el('div', { class: 'way-item' }, b);
  };
  const googleOpt = hasDrive ? option('drive', 'Google Drive', 'Sign in with your own Google account. Your music is saved in your Drive and follows you to your other devices.') : null;
  if (googleOpt) googleOpt.querySelector('.way').addEventListener('click', () => startGoogleSignIn());

  const host = (() => { try { return new URL(server).host; } catch { return server; } })();
  const serverPanel = el('div', { class: 'way-panel' },
    setup ? el('p', {}, 'This server has no accounts yet. The first one you create will be the administrator.') : null,
    el('label', { class: 'field-label' }, 'Name', user),
    el('label', { class: 'field-label' }, 'Password', pass),
    msg,
    el('details', { class: 'srv-addr' }, el('summary', {}, 'Server: ', el('b', {}, host || 'not set'), ' (change)'), el('label', { class: 'field-label' }, 'Server address', srv)),
    el('div', { class: 'login-buttons' }, el('span'),
      Object.assign(el('button', { class: 'mbtn primary', type: 'button' }, setup ? 'Create account' : 'Sign in'), { onclick: submit })));
  const serverOpt = option('user', serverFirst ? 'Sign in' : 'A MusicStand server',
    'With a name and password from whoever runs the server, such as your family. Works with school Chromebooks.', serverPanel);
  const openServer = (open) => {
    serverOpt.classList.toggle('open', open);
    if (open) setTimeout(() => (user.value ? pass : user).focus(), 50);
  };
  serverOpt.querySelector('.way').addEventListener('click', () => openServer(!serverOpt.classList.contains('open')));
  if (serverFirst || message || (!hasDrive && STATIC_HOST && server)) serverOpt.classList.add('open');

  const localOpt = option('file', 'Just this device', 'No account needed. Good for trying it out. Music stays in this browser.');
  localOpt.querySelector('.way').addEventListener('click', () => enter({ local: true, user: { username: 'local', display: 'This device' } }));

  const helpBtn = el('button', { class: 'login-help', type: 'button' }, icon('help'), el('span', { class: 'long' }, 'Which should I choose?'), el('span', { class: 'short' }, 'Help'));
  helpBtn.addEventListener('click', () => loginHelp(host, hasDrive));

  app.replaceChildren(el('div', { class: 'login' },
    el('div', { class: 'login-card' },
      el('header', { class: 'login-head' },
        el('div', { class: 'login-brand' },
          el('img', { src: 'icons/icon-192.png', class: 'login-logo', alt: '' }),
          el('h1', { 'data-asis': '' }, 'MusicStand')),
        helpBtn),
      el('div', { class: 'staff', 'aria-hidden': 'true' }, el('i'), el('i'), el('i'), el('i'), el('i')),
      el('p', { class: 'login-lede' }, 'Your sheet music on a stand: read it, mark it up, and turn the pages with a tap or a pedal.'),
      message && !serverOpt.classList.contains('open') ? el('p', { class: 'login-msg' }, message) : null,
      peopleRow,
      el('h2', { class: 'ways-title' }, people.length ? 'Or sign in another way' : 'Where should your music be kept?'),
      el('div', { class: 'ways' }, serverFirst ? serverOpt : googleOpt, serverFirst ? googleOpt : serverOpt, localOpt),
      el('p', { class: 'login-foot' }, 'You can switch later and bring your music along. ', el('a', { class: 'privacy-link', href: 'privacy.html' }, 'Privacy')))));
}

// "Which should I choose?" on the sign-in page
function loginHelp(host, hasDrive) {
  const part = (ic, title, ...paras) => el('section', { class: 'lhelp' }, el('h3', {}, icon(ic), ' ', title), ...paras.map((t) => el('p', {}, t)));
  return modal({
    title: 'Which should I choose?',
    wide: true,
    body: el('div', { class: 'lhelp-body' },
      el('p', { class: 'hint' }, 'It’s the same MusicStand whichever you pick. The difference is where your music is kept, and so whether it follows you to other devices.'),
      hasDrive ? part('drive', 'Google Drive',
        'Best if you have your own Google (Gmail) account. Your music is saved in a MusicStand folder in your Google Drive, so it’s backed up and shows up on any device where you choose Google Drive again.',
        'School and work Google accounts are often not allowed to do this. If Google says no, use a MusicStand server instead.') : null,
      part('user', 'A MusicStand server',
        `If someone runs a MusicStand server for you, such as your family, they give you a name and password. It works on any device, including school Chromebooks and iPads.${host ? ` The address is filled in already (${host}).` : ''}`,
        'Don’t have a name and password? Ask whoever runs the server to add you.'),
      part('file', 'Just this device',
        'Nothing to sign up for, so it’s good for trying MusicStand out. The music stays in this browser on this device only: it isn’t backed up, and clearing the browser’s data erases it.'),
      part('copy', 'Changing your mind later',
        'Sign in the other way, then go to Settings, Copy Music Between Accounts. Music on “Just this device” is offered to you automatically the first time you sign in.')),
    buttons: [{ label: 'Got it', class: 'primary' }],
  });
}

async function enter(s) {
  const firstTime = !s.local && !remembered()[profileKey(s)];
  setSession(s);
  if (!s.local) remember(s);
  if (firstTime) await offerLocalMusic(s);
  await startApp(s);
}

// Someone who started with "this device only" can bring that music into their account.
async function offerLocalMusic(s) {
  await store.openStore(profileKey(s));
  if (!(await store.profileHasMusic('local'))) return;
  const where = s.mode === 'drive' ? 'your Google Drive' : 'your account';
  if (!(await confirmBox('Bring your music along?', `There is music saved on this device without an account. Copy it into ${where} so it’s on all your devices?`, 'Copy it'))) return;
  const b = busy('Copying your music…');
  try { const n = await store.copyProfileInto('local'); toast(`Copied ${n} piece${n === 1 ? '' : 's'}`); } finally { b.done(); }
}

// Back from Google's sign-in page.
async function finishGoogle(ret) {
  if (ret.error) { showLogin(ret.error); return; }
  let who;
  try { who = await whoAmI(ret.token); } catch (e) { showLogin(e.message); return; }
  const s = { mode: 'drive', token: ret.token, exp: ret.exp, user: who };
  await enter(s);
}

// ---------------- app ----------------
// What the MusicStand server offers (e.g. Play Along); asked once per sign-in.
let serverFeatures = {};
async function loadServerFeatures(s) {
  serverFeatures = {};
  if (s.mode !== 'server') return;
  try { serverFeatures = await api('/api/status', { server: s.server, session: null, timeout: 8000 }); } catch {}
}

async function startApp(s) {
  session = s;
  loadServerFeatures(s);
  await store.openStore(profileKey(s));
  initSync({
    status: (state, msg) => setSyncState({ state, msg }),
    docsChanged: () => refreshScreen(),
    recsChanged: () => refreshScreen(),
    annChanged: (id) => { if (viewer) viewer.refreshAnn(id); },
    docChanged: async (id, what) => {
      if (!viewer || !viewer.docsInUse().some((d) => d.id === id)) return;
      if (what === 'deleted' && !viewer.program) { toast('This piece was deleted on another device'); await viewer.close(); }
      else viewer.reload();
    },
  });
  await showLibrary();
  if (!s.local) syncNow();
}

function refreshScreen() {
  if (screen === 'library') showLibrary();
  else if (screen === 'program' && editingProgram) store.getRec('programs', editingProgram.id).then((p) => p && !p.deleted && openProgramEditor(p));
}

function syncClicked() {
  if (lastStatus.state === 'signedout') {
    if (session.mode === 'drive') startGoogleSignIn({ email: session.user.email || session.user.username, purpose: 'reconnect' });
    else showLogin('Please sign in again.');
  } else syncNow();
}

const settingsArgs = (refresh) => ({
  onHelp: openHelp, onTour: () => runTopic('tour'),
  session, version: VERSION, onSignOut: signOut, onSwitch: switchPerson,
  onReconnect: () => startGoogleSignIn({ email: session.user.username, purpose: 'reconnect' }), refresh,
  people: Object.values(remembered()),
  onCopied: () => { if (!session.local) syncSoon(300); showLibrary(); },
});

// ---- Back and Forward (browser buttons, mouse buttons, Alt+arrows) ----
// Each screen is an entry in the browser's history, so Back goes to the
// previous screen in MusicStand (a piece back to the library, a folder back
// to the one above) instead of leaving the app.
let navFromHistory = false;
let openDocId = null;
function routeNow() {
  if (screen === 'viewer' && viewer) return viewer.program ? { s: 'play', id: viewer.program.id } : { s: 'piece', id: openDocId };
  if (screen === 'program' && editingProgram) return { s: 'program', id: editingProgram.id };
  return { s: 'library', folder: currentFolder() || null, view: libraryView() };
}
const routeKey = (r) => (r ? JSON.stringify({ s: r.s, id: r.id || null, folder: r.folder || null, view: r.view || null }) : '');
function noteRoute() {
  if (!session) return;
  const r = { ms: 1, ...routeNow() };
  const cur = history.state && history.state.ms ? history.state : null;
  try {
    if (navFromHistory || !cur) history.replaceState({ ...r, prev: cur ? cur.prev : null }, '');
    else if (routeKey(cur) !== routeKey(r)) history.pushState({ ...r, prev: routeKey(cur) }, '');
  } catch {}
}
// The app's own Back buttons: step back through history when the screen
// before this one is where Back is going anyway, so Forward works afterwards.
function backTo(target, fallback) {
  const cur = history.state;
  if (cur && cur.ms && cur.prev && cur.prev === routeKey(target)) history.back();
  else fallback();
}
const libraryRoute = () => ({ s: 'library', folder: currentFolder() || null, view: libraryView() });
window.addEventListener('popstate', async (e) => {
  const r = e.state;
  if (!r || !r.ms || !session) return;
  closePop();
  document.querySelectorAll('.modal-back').forEach((m) => m._close && m._close(undefined));
  navFromHistory = true;
  try {
    if (viewer) { const v = viewer; viewer = null; v.hooks.onClose = () => {}; await v.close(); }
    if (r.s === 'piece') {
      const d = await store.getDoc(r.id);
      if (d && !d.deleted) { await openPiece(d); return; }
    } else if (r.s === 'play' || r.s === 'program') {
      const p = await store.getRec('programs', r.id);
      if (p && !p.deleted) { await (r.s === 'play' ? playProgram(p) : openProgramEditor(p)); return; }
    }
    setCurrentFolder(r.folder || null);
    setLibraryView(r.view === 'programs' ? 'programs' : 'music');
    await showLibrary();
  } finally { navFromHistory = false; }
});

async function showLibrary() {
  closePop();
  screen = 'library';
  editingProgram = null;
  const name = session.local ? 'My Music' : `${session.user.display || session.user.username}’s Music`;
  await renderLibrary(app, {
    title: name,
    isLocal: !!session.local,
    syncState: lastStatus,
    onOpen: openPiece,
    onImport: importFlow,
    onScan: scanFlow,
    onRowMenu: rowMenu,
    onMovePiece: async (d, folderId) => {
      const doc = await store.getDoc(d.id);
      doc.folder = folderId;
      doc.updated = Date.now();
      await store.putDoc(doc);
      syncSoon(800);
      const name = folderId ? (await store.getRec('folders', folderId))?.name : 'the top level';
      toast(`Moved “${doc.title}” to ${name}`);
      showLibrary();
    },
    onFolderMenu: folderMenu,
    onNewFolder: newFolder,
    onProgramOpen: openProgramEditor,
    onProgramMenu: programRowMenu,
    onNewProgram: async () => {
      const n = await ask('Name the program', '', { placeholder: 'e.g. Spring Concert 2027', okLabel: 'Create' });
      if (!n || !n.trim()) return;
      const p = newProgram(n.trim());
      await saveProgram(p);
      syncSoon(800);
      openProgramEditor(p);
    },
    onSettings: () => openSettings(settingsArgs(showLibrary)),
    onSync: syncClicked,
    onHelp: openHelp,
    welcome: () => (welcomeHidden() ? null : welcomeCard()),
    onNameFromPages: nameExisting,
    isGenericName,
    onNav: noteRoute,
  });
  noteRoute();
}

// ---- Help & How-To: what the demonstrations need from the app ----
const waitFor = async (sel, ms = 15000) => {
  const t0 = Date.now();
  while (!document.querySelector(sel) && Date.now() - t0 < ms) await new Promise((r) => setTimeout(r, 100));
  return document.querySelector(sel);
};
async function helpToLibrary() {
  closePop();
  if (viewer) { editingProgram = null; const v = viewer; await v.close(); }
  else if (screen !== 'library' || !document.querySelector('.library')) await showLibrary();
  await waitFor('.library');
}
// The practice piece (three short public-domain tunes) that the demonstrations
// use; added to the library the first time it's needed.
async function openPractice(page = 0) {
  let added = false;
  let doc = null;
  const id = await store.kvGet('practiceDoc');
  if (id) { doc = await store.getDoc(id); if (doc && doc.deleted) doc = null; }
  if (!doc) {
    const b = busy('Adding the practice piece…');
    try {
      const r = await fetch(new URL('../demo/practice.pdf', import.meta.url));
      const file = new File([await r.blob()], 'Practice Piece.pdf', { type: 'application/pdf' });
      const { docs } = await importFiles([file]);
      doc = docs[0];
      doc.title = 'Practice Piece'; doc.folder = null; doc.updated = Date.now();
      await store.putDoc(doc);
      await store.kvSet('practiceDoc', doc.id);
      added = true;
      syncSoon(1500);
    } catch (e) { b.done(); toast('Couldn’t add the practice piece: ' + e.message); return null; }
    b.done();
  }
  if (!(viewer && !viewer.program && viewer.curDoc()?.id === doc.id)) {
    if (viewer) { editingProgram = null; viewer.hooks.onClose = () => {}; await viewer.close(); viewer = null; }
    closePop();
    await openPiece(doc);
  }
  await waitFor('.viewer .page canvas.pg-content');
  if (viewer) { if (viewer.tool !== 'none') viewer.setTool('none'); viewer.goTo(page); }
  return { added, doc };
}
initHelp({
  toLibrary: helpToLibrary,
  openPractice,
  viewer: () => viewer,
  features: () => ({ playalong: session?.mode === 'server' && !!serverFeatures.playalong, drive: session?.mode === 'drive' }),
});

function viewerHooks() {
  return {
    onClose: () => {
      viewer = null;
      const prog = editingProgram;
      if (prog) backTo({ s: 'program', id: prog.id }, () => openProgramEditor(prog));
      else backTo(libraryRoute(), showLibrary);
    },
    onAnnChange: () => syncSoon(),
    pageMenu: (v, anchor) => pieceMenu(v.curDoc(), anchor, v),
    programMenu: (v, anchor) => programPlayMenu(v, anchor),
  };
}

async function openPiece(doc) {
  closePop();
  screen = 'viewer';
  editingProgram = null;
  store.kvSet('opened:' + doc.id, Date.now());
  openDocId = doc.id;
  viewer = new Viewer(app, { doc }, viewerHooks());
  try { await viewer.init(); noteRoute(); } catch (e) { console.error(e); toast('Could not open: ' + e.message); viewer = null; showLibrary(); }
}

async function playProgram(prog, startItem = 0) {
  closePop();
  const docs = new Map((await store.getDocs()).filter((d) => !d.deleted).map((d) => [d.id, d]));
  const playable = prog.items.filter((it) => docs.has(it.doc));
  if (!playable.length) { toast(prog.items.length ? 'The music in this program isn’t on this device yet' : 'Add some music to the program first'); return; }
  screen = 'viewer';
  editingProgram = prog;
  store.kvSet('opened:p:' + prog.id, Date.now());
  viewer = new Viewer(app, { program: prog, docs }, viewerHooks());
  try {
    await viewer.init();
    noteRoute();
    if (startItem > 0) {
      const i = viewer.seq.findIndex((e) => e.item >= startItem);
      if (i >= 0) viewer.goTo(i);
    }
  } catch (e) { console.error(e); toast('Could not open: ' + e.message); viewer = null; openProgramEditor(prog); }
}

async function openProgramEditor(prog) {
  closePop();
  screen = 'program';
  editingProgram = prog;
  setLibraryView('programs');
  await renderProgramEditor(app, prog, {
    onBack: () => { editingProgram = null; setLibraryView('programs'); backTo(libraryRoute(), showLibrary); },
    onPlay: playProgram,
    onMenu: (p, anchor) => programRowMenu(p, anchor, true),
    onChanged: () => syncSoon(),
  });
  noteRoute();
}

async function signOut(wipe) {
  try { if (session.mode === 'server') await api('/api/logout', { method: 'POST' }); } catch {}
  if (wipe) await store.deleteStore(profileKey(session));
  if (!session.local) forget(session);
  setSession(null);
  showLogin();
}
function switchPerson() { setSession(null); showLogin(); }

// ---------------- importing ----------------
async function placeInFolder(docs, folder) {
  if (!folder) return;
  for (const d of docs) { d.folder = folder; await store.putDoc(d); }
}

function importFlow(folder = currentFolder(), anchor = null) {
  // With Google Drive, offer Drive as well as this device. (Each choice must open
  // its picker straight from the tap, or the iPad blocks it.)
  if (anchor && session.mode === 'drive' && pickerAvailable()) {
    return popMenu(anchor, [
      { label: 'From this device', icon: 'upload', action: () => importFromDevice(folder) },
      { label: 'From Google Drive', icon: 'drive', action: () => importFromDrive(folder) },
      { label: 'New in my Drive Music folder', icon: 'folderInput', action: () => importFromDriveMusic(folder) },
    ], 'Import music');
  }
  return importFromDevice(folder);
}

async function importFromDevice(folder) {
  const files = await pickFiles({ accept: ACCEPT, multiple: true });
  if (files.length) await importPicked(files, folder);
}

async function importFromDrive(folder) {
  try {
    const { files, errors } = await pickFromDrive(session);
    if (files.length || errors.length) await importPicked(files, folder, errors);
  } catch (e) { toast(e.message, 4500); }
}

// Files added to MusicStand › Music from Drive's website. PDFs, MusicXML and
// MIDI become the piece's own file; photos are turned into a PDF as usual.
async function importFromDriveMusic(folder) {
  let r;
  try { r = await pickFromDrive(session, { musicFolder: true }); } catch (e) { return toast(e.message, 4500); }
  const { files, errors, driveIds } = r;
  if (!files.length && !errors.length) return;
  const b = busy('Importing…');
  const added = [];
  try {
    for (const f of files) {
      const type = detectType(f);
      if (!type) { errors.push(`${f.name}: not a supported file type`); continue; }
      b.set(`Importing ${f.name}…`);
      const { docs, errors: errs } = await importFiles([f], () => {});
      errors.push(...errs);
      if (!docs.length) continue;
      await placeInFolder(docs, folder);
      added.push(...docs);
      if (type !== 'image') {
        // keep the name it has in Drive, so the file isn't renamed under you
        const d = docs[0];
        d.title = f.name.replace(/\.[^.]+$/, '').trim() || d.title;
        await store.putDoc(d);
        try { await adoptDriveFile(session, driveIds.get(f), d.id); } catch (e) { console.warn('adopt failed', e); }
      }
    }
    try { await checkNames(added, b); } catch (e) { console.warn('naming failed', e); }
  } finally { b.done(); }
  if (errors.length) await modal({ title: added.length ? 'Some files weren’t added' : 'Nothing was added', body: el('ul', {}, errors.map((p) => el('li', {}, p))), buttons: [{ label: 'OK', class: 'primary' }] });
  if (added.length) toast(`Added ${added.length} piece${added.length > 1 ? 's' : ''}`);
  syncSoon(500);
  await showLibrary();
}

async function importPicked(files, folder, earlier = []) {
  const unknown = files.filter((f) => !detectType(f));
  const b = busy('Importing…');
  try {
    const { docs, errors } = await importFiles(files.filter((f) => detectType(f)), (m) => b.set(m));
    await placeInFolder(docs, folder);
    try { await checkNames(docs, b); } catch (e) { console.warn('naming failed', e); }
    b.done();
    const problems = [...earlier, ...errors, ...unknown.map((f) => `${f.name}: not a supported file type`)];
    if (problems.length) await modal({ title: 'Some files could not be imported', body: el('ul', {}, problems.map((p) => el('li', {}, p))), buttons: [{ label: 'OK', class: 'primary' }] });
    if (docs.length) toast(`Added ${docs.length} piece${docs.length > 1 ? 's' : ''}`);
    syncSoon(500);
    await showLibrary();
    if (docs.length === 1) openPiece(docs[0]);
  } catch (e) { b.done(); toast('Import failed: ' + e.message); }
}

function scanFlow(folder = currentFolder()) {
  // must stay synchronous until the camera opens (iPad requires a direct tap)
  openScanner({ title: 'Scan new music' }).then(async (pages) => {
    if (!pages || !pages.length) return;
    let found = { title: '', composer: '' };
    const rb = busy('Reading the title…');
    try { found = await Promise.race([readTitleFromImage(pages[0].blob), new Promise((r) => setTimeout(() => r(found), 25000))]); } catch (e) { console.warn(e); }
    rb.done();
    const b = busy('Saving PDF…');
    try {
      const doc = await importImagePages(pages, found.title || 'Scanned music');
      if (found.composer) { doc.composer = found.composer; await store.putDoc(doc); }
      await placeInFolder([doc], folder);
      b.done();
      await reviewNames([{ doc, title: found.title, composer: found.composer || '', how: found.title ? 'page' : 'none', fileName: '' }]);
      syncSoon(500);
      await showLibrary();
      openPiece(doc);
    } catch (e) { b.done(); toast('Could not save: ' + e.message); }
  });
}

// ---------------- folders ----------------
async function newFolder(parent = currentFolder()) {
  const name = await ask('New folder', '', { placeholder: 'e.g. Orchestra, Solos, Lessons', okLabel: 'Create' });
  if (!name || !name.trim()) return null;
  const now = Date.now();
  const f = { id: uid(), name: name.trim(), parent: parent || null, created: now, updated: now, deleted: false };
  await store.putRec('folders', f);
  syncSoon(800);
  if (screen === 'library') showLibrary();
  return f;
}

// Pick a folder. `exclude` hides a folder and everything inside it (can't move a folder into itself).
async function chooseFolder(title, { exclude = null, current = undefined } = {}) {
  const folders = (await store.getRecs('folders')).filter((f) => !f.deleted);
  const kids = (pid) => folders.filter((f) => (f.parent || null) === pid).sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  const list = el('div', { class: 'choices folder-pick' });
  const add = (f, depth) => {
    if (exclude && f && f.id === exclude) return;
    const b = el('button', { class: 'choice' + ((f ? f.id : null) === current ? ' on' : ''), type: 'button', style: { paddingLeft: 16 + depth * 26 + 'px' } },
      icon(f ? 'folder' : 'library'), el('span', {}, f ? f.name : 'Top level (no folder)'));
    b.addEventListener('click', () => b.closest('.modal-back')._close({ id: f ? f.id : null }));
    list.append(b);
    for (const k of kids(f ? f.id : null)) add(k, depth + 1);
  };
  add(null, 0);
  const nb = el('button', { class: 'choice new', type: 'button' }, icon('folderPlus'), el('span', {}, 'New folder…'));
  nb.addEventListener('click', () => nb.closest('.modal-back')._close('new'));
  list.append(nb);
  const r = await modal({ title, body: list, buttons: [{ label: 'Cancel', class: 'secondary', value: null }] });
  if (r === 'new') { const f = await newFolder(null); return f ? { id: f.id } : null; }
  return r || null;
}

async function movePieceToFolder(doc) {
  const r = await chooseFolder(`Move “${doc.title}” to…`, { current: doc.folder || null });
  if (!r) return;
  doc.folder = r.id;
  doc.updated = Date.now();
  await store.putDoc(doc);
  syncSoon(800);
  const f = r.id ? (await store.getRec('folders', r.id))?.name : 'the top level';
  toast(`Moved to ${f}`);
  if (screen === 'library') showLibrary();
}

function folderMenu(f, anchor) {
  popMenu(anchor, [
    { label: 'Rename', icon: 'rename', action: async () => {
      const n = await ask('Rename folder', f.name, { okLabel: 'Rename' });
      if (!n || !n.trim()) return;
      f.name = n.trim(); f.updated = Date.now();
      await store.putRec('folders', f); syncSoon(800); showLibrary();
    } },
    { label: 'Move folder to…', icon: 'folderInput', action: async () => {
      const r = await chooseFolder(`Move “${f.name}” into…`, { exclude: f.id, current: f.parent || null });
      if (!r) return;
      f.parent = r.id; f.updated = Date.now();
      await store.putRec('folders', f); syncSoon(800); showLibrary();
    } },
    null,
    { label: 'Delete folder', icon: 'trash', danger: true, action: async () => {
      if (!(await confirmBox(`Delete “${f.name}”?`, 'Only the folder goes. The music and folders inside it move up one level.', 'Delete folder', true))) return;
      const now = Date.now();
      for (const d of await store.getDocs()) if (d.folder === f.id) { d.folder = f.parent || null; d.updated = now; await store.putDoc(d); }
      for (const sub of await store.getRecs('folders')) if (sub.parent === f.id && !sub.deleted) { sub.parent = f.parent || null; sub.updated = now; await store.putRec('folders', sub); }
      f.deleted = true; f.updated = now;
      await store.putRec('folders', f);
      if (currentFolder() === f.id) setCurrentFolder(f.parent || null);
      syncSoon(800); showLibrary();
    } },
  ], asIs(f.name));
}

// ---------------- piece actions ----------------
// Name and composer, with a button that reads them off the first page.
async function rename(doc, v) {
  const title = el('input', { class: 'field', value: doc.title, placeholder: 'Title' });
  const composer = el('input', { class: 'field', value: doc.composer || '', placeholder: 'Composer (optional)' });
  const note = el('p', { class: 'hint', 'aria-live': 'polite' });
  const read = el('button', { class: 'mbtn', type: 'button' }, icon('scanText'), ' Read from the first page');
  read.addEventListener('click', async () => {
    read.disabled = true; note.textContent = 'Reading the top of the first page…';
    try {
      const r = await readTitle(doc);
      if (r.title) title.value = r.title;
      if (r.composer) composer.value = r.composer;
      note.textContent = r.title || r.composer ? 'Filled in from the page. Check it, then Save.' : 'Couldn’t find a title printed on the first page.';
    } catch (e) { note.textContent = 'Couldn’t read the page: ' + e.message; }
    read.disabled = false;
  });
  const ok = await modal({
    title: 'Name and composer',
    body: el('div', { class: 'form-col' },
      el('label', { class: 'field-label' }, 'Title', title),
      el('label', { class: 'field-label' }, 'Composer', composer),
      doc.kind === 'pdf' ? el('div', {}, read) : null, note),
    buttons: [{ label: 'Cancel', class: 'secondary' }, { label: 'Save', class: 'primary', value: true }],
  });
  if (!ok || !title.value.trim()) return;
  doc.title = title.value.trim();
  doc.composer = composer.value.trim();
  doc.updated = Date.now();
  await store.putDoc(doc);
  syncSoon(500);
  if (v) v.updateLabel(); else showLibrary();
}

// After importing: pieces with scanner names ("EPSON001") get the title printed
// on their first page, and every piece gets its composer noted if it shows.
async function nameImported(docs, b) {
  const pdfs = docs.filter((d) => d.kind === 'pdf');
  if (!pdfs.length) return [];
  return nameFromPages(pdfs, {
    onProgress: (i, n, d) => b && b.set(n > 1 ? `Reading titles… ${i} of ${n}` : 'Reading the title…'),
    save: (d) => store.putDoc(d),
  });
}

// After any import: show what was read from each piece (or that nothing was
// found and the file name is suggested), and let it be fixed before saving.
async function checkNames(docs, b) {
  if (!docs.length) return;
  const sugs = await suggestNames(docs, (i, n) => b && b.set(n > 1 ? `Reading titles… ${i} of ${n}` : 'Reading the title…'));
  b && b.done();
  return reviewNames(sugs);
}
async function reviewNames(sugs) {
  if (!sugs.length) return;
  const urls = [];
  const rows = await Promise.all(sugs.map(async (sg) => {
    const t = el('input', { class: 'field', value: sg.title, placeholder: 'Title', 'aria-label': 'Title' });
    const c = el('input', { class: 'field', value: sg.composer, placeholder: 'Composer (optional)', 'aria-label': 'Composer' });
    const note = sg.how === 'page' ? 'Read from the top of the first page'
      : sg.how === 'file' ? 'From the music file'
      : sg.fileName ? `Couldn’t find a title on the page, so this is the file name` : 'Couldn’t find a title on the page. Type a name.';
    const tb = await store.getBlob(sg.doc.id + ':thumb').catch(() => null);
    const url = tb ? URL.createObjectURL(tb) : null; if (url) urls.push(url);
    const node = el('div', { class: 'name-row' + (sg.how === 'none' ? ' not-found' : '') },
      url ? el('img', { class: 'name-thumb', src: url, alt: '' }) : el('div', { class: 'name-thumb' }),
      el('div', { class: 'name-fields' },
        el('div', { class: 'name-note' }, icon(sg.how === 'none' ? 'help' : 'check'), el('span', { 'data-asis': '' }, note)),
        el('label', { class: 'field-label' }, 'Title', t),
        el('label', { class: 'field-label' }, 'Composer', c)));
    return { sg, t, c, node };
  }));
  const found = sugs.filter((x) => x.how !== 'none').length;
  const intro = sugs.length === 1
    ? (found ? 'Here’s what MusicStand read from the music. Fix anything that’s wrong, then Save.' : 'MusicStand couldn’t find a title printed on the music. Check the name, then Save.')
    : `MusicStand read ${found} of ${sugs.length} titles from the music. Fix anything that’s wrong, then Save.`;
  const ok = await modal({
    title: sugs.length > 1 ? 'Check the names' : 'Check the name',
    wide: sugs.length > 1,
    noFocus: true,
    body: el('div', { class: 'name-list' }, el('p', { class: 'hint' }, intro), rows.map((r) => r.node)),
    buttons: [{ label: 'Leave as they are', class: 'secondary', value: false }, { label: 'Save', class: 'primary', value: true }],
  });
  urls.forEach((u) => URL.revokeObjectURL(u));
  if (!ok) return;
  for (const r of rows) {
    const d = r.sg.doc;
    const title = r.t.value.trim() || r.sg.fileName || d.title;
    const composer = r.c.value.trim();
    if (title === d.title && composer === (d.composer || '')) continue;
    d.title = title; d.composer = composer; d.updated = Date.now();
    await store.putDoc(d);
  }
}

// For pieces already in the library with scanner names.
async function nameExisting(docs) {
  const b = busy('Reading titles…');
  let changed = [];
  try { changed = await nameImported(docs, b); } finally { b.done(); }
  const named = changed.filter((d) => !isGenericName(d.title)).length;
  const left = docs.length - named;
  toast(named ? `Named ${named} piece${named > 1 ? 's' : ''} from the first page${left ? `. ${left} still need${left > 1 ? '' : 's'} a name: no title was found on the page.` : '.'}` : 'No titles could be read from those pages. Use Rename to name them.', 5000);
  syncSoon(500);
  await showLibrary();
}

const safeName = (s) => String(s).replace(/[\\/:*?"<>|]+/g, '-');

async function exportMarked(doc, withAnnotations) {
  const b = busy('Making PDF…');
  try {
    await flushViewer();
    const ann = await store.getAnn(doc.id);
    const blob = await exportPdf(doc, ann, { withAnnotations });
    b.done();
    await shareOrDownload(blob, `${safeName(doc.title)}${withAnnotations ? '' : ' (clean)'}.pdf`);
  } catch (e) { b.done(); console.error(e); toast('Export failed: ' + e.message); }
}

async function exportProgramPdf(prog) {
  const b = busy('Making the program PDF…');
  try {
    await flushViewer();
    const docs = new Map((await store.getDocs()).filter((d) => !d.deleted).map((d) => [d.id, d]));
    const blob = await exportProgram(prog, docs);
    b.done();
    await shareOrDownload(blob, `${safeName(prog.name)}.pdf`);
  } catch (e) { b.done(); console.error(e); toast('Export failed: ' + e.message); }
}

async function shareOriginal(doc) {
  const blob = await store.getBlob(doc.id + ':src');
  if (!blob) return toast('The original file isn’t on this device yet');
  const ext = { pdf: 'pdf', musicxml: 'musicxml', mxl: 'mxl', midi: 'mid' }[doc.srcType] || 'bin';
  await shareOrDownload(blob, `${safeName(doc.title)}.${ext}`);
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
    if (v) await v.reload({ doc: fresh }); else showLibrary();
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
  if (session.mode !== 'server') return;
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
  const progs = (await store.getRecs('programs')).filter((p) => !p.deleted && p.items.some((i) => i.doc === doc.id));
  const extra = progs.length ? ` It will also be left out of ${progs.length === 1 ? `the program “${progs[0].name}”` : `${progs.length} programs`}.` : '';
  if (!(await confirmBox('Delete this piece?', `“${doc.title}” and its markings will be removed${session.local ? '' : ' from all your devices'}.${extra}`, 'Delete', true))) return;
  if (session.local) await deletePieceLocal(doc.id);
  else {
    doc.deleted = true; doc.updated = Date.now();
    await store.putDoc(doc);
    await store.deleteBlobs(doc.id);
    syncSoon(300);
  }
  for (const p of progs) { p.items = p.items.filter((i) => i.doc !== doc.id); await saveProgram(p); }
  showLibrary();
}

// ---- sharing through Google Drive ----
async function sharePiece(doc) {
  await flushViewer();
  const marked = {
    id: 'marked', label: 'With my markings', note: 'A PDF copy with your markings, kept in MusicStand › Shared copies. It’s updated each time you share it again.',
    get: async () => {
      const d = await store.getDoc(doc.id);
      const blob = await exportPdf(d, await store.getAnn(d.id), { withAnnotations: true });
      return putSharedCopy(session, 'marked:' + d.id, `${d.title} (with markings).pdf`, blob);
    },
  };
  const variants = [];
  if (doc.kind !== 'images') {
    variants.push({
      id: 'music', label: doc.kind === 'pdf' ? 'Just the music' : 'Original file', note: 'The piece itself, as kept in your MusicStand › Music folder, without markings.',
      get: async () => {
        let f = await pieceFile(session, doc.id);
        if (!f) { await syncNow(); f = await pieceFile(session, doc.id); }
        if (!f) throw new Error('This piece hasn’t finished uploading to Drive yet. Try again in a moment.');
        return f;
      },
    });
  }
  variants.push(marked);
  await shareDialog(session, doc.title, variants);
}

async function shareProgram(prog) {
  await flushViewer();
  await shareDialog(session, prog.name, [{
    id: 'program', label: 'Program PDF', note: '',
    get: async () => {
      const docs = new Map((await store.getDocs()).filter((d) => !d.deleted).map((d) => [d.id, d]));
      const p = (await store.getRec('programs', prog.id)) || prog;
      return putSharedCopy(session, 'program:' + p.id, `${p.name}.pdf`, await exportProgram(p, docs));
    },
  }]);
}

const shareItem = (fn) => (session.mode === 'drive' ? { label: 'Share with…', icon: 'send', action: fn } : undefined);

async function cleanupPages(doc, v, pg = 0) {
  await flushViewer();
  const fresh = await store.getDoc(doc.id);
  if (!(await store.getBlob(doc.id + ':src'))) return toast('This piece isn’t on this device yet');
  if (!(await openCleanup(fresh, pg))) return;
  const after = await store.getDoc(doc.id);
  const { rebuildDerived } = await import('./docs.js');
  await rebuildDerived(after);
  syncSoon(500);
  if (v) await v.reload({ doc: after }); else showLibrary();
}

async function restorePages(doc, v) {
  const ok = await confirmBox('Put back the original pages?', 'This undoes the clean-up on this piece. Your markings stay, and move back with the pages.', 'Put back');
  if (ok) editPdf(doc, v, 'Putting back the original pages…', async () => restoreOriginalPages(await store.getDoc(doc.id)));
}

// ---- Play Along (server accounts): PlayAlong reads the notes and plays them ----
const playItem = (doc, pg = 0, v = null) => (session.mode === 'server' && serverFeatures.playalong
  ? { label: 'Play Along…', icon: 'play', action: () => playAlong(doc, pg, v) } : undefined);

// PlayAlong is meant for one piece at a time, so ask which pages first.
// Resolves {from, to} (0-based) or null for the whole piece; undefined = cancelled.
async function playAlongPages(doc, pg) {
  const n = doc.pageCount || 1;
  if (doc.kind !== 'pdf' && doc.kind !== 'images') return null;
  if (n === 1) return null;
  const opts = [
    { value: 'one', icon: 'file', label: `Just this page (page ${pg + 1})` },
    pg + 1 < n ? { value: 'two', icon: 'twoUp', label: `This page and the next (pages ${pg + 1}–${pg + 2})` } : null,
    { value: 'pick', icon: 'grid', label: 'Choose pages…', sub: 'For a piece that runs longer' },
    { value: 'all', icon: 'bookOpen', label: `The whole score (${n} pages)`, sub: 'Not recommended: PlayAlong is meant for one piece at a time' },
  ].filter(Boolean);
  const c = await choose('Send which pages to PlayAlong?', opts);
  if (c === 'one') return { from: pg, to: pg };
  if (c === 'two') return { from: pg, to: pg + 1 };
  if (c === 'all') return null;
  if (c === 'pick') {
    const r = await pickRange(doc, { from: pg, to: pg, title: 'Which pages go to PlayAlong?' });
    if (!r) return undefined;
    return r.from === 0 && r.to === n - 1 ? null : r;
  }
  return undefined;
}

async function playAlong(doc, pg = 0, v = null) {
  if (v) await v.save();
  const range = await playAlongPages(doc, pg);
  if (range === undefined) return;
  const pagesQ = range ? `?pages=${range.from + 1}${range.to > range.from ? '-' + (range.to + 1) : ''}` : '';
  const which = range ? (range.from === range.to ? ` (page ${range.from + 1})` : ` (pages ${range.from + 1}–${range.to + 1})`) : '';
  // Open the new tab right away, while it still counts as the tap (or it's
  // blocked). It shows progress and moves to the music once PlayAlong has read it:
  // opening PlayAlong before then only gets "not ready yet".
  const w = window.open('', '_blank');
  const esc = (t) => String(t).replace(/[&<>"]/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;' }[c]));
  const say = (html) => {
    if (!w || w.closed) return;
    try { w.document.title = 'PlayAlong'; w.document.body.innerHTML = `<div style="font:22px/1.5 system-ui,sans-serif;padding:48px;max-width:640px">${html}</div>`; } catch {}
  };
  const openWhenTapped = (url) => modal({ title: 'Play Along', body: el('p', {}, `“${doc.title}” is ready in PlayAlong.`),
    buttons: [{ label: 'Close', class: 'secondary' }, { label: 'Open PlayAlong', class: 'primary', action: () => { window.open(url, '_blank'); } }] });
  say('Sending the music to PlayAlong…');
  const b = busy('Sending to PlayAlong…');
  try {
    await flushViewer();
    const d = await store.getDoc(doc.id);
    if ((d.uploadedRev || 0) < (d.rev || 1)) { b.set('Uploading the piece first…'); await syncNow(); }
    b.set('Sending to PlayAlong…');
    let body;
    if (range && doc.kind === 'pdf') body = await pagesPdf(await store.getDoc(doc.id), range.from, range.to);
    await api(`/api/docs/${doc.id}/playalong${pagesQ}`, { method: 'POST', timeout: 200000, body });
  } catch (e) {
    b.done();
    if (w && !w.closed) w.close();
    toast(e.message || 'Couldn’t reach PlayAlong', 5000);
    return;
  }
  b.done();
  // wait for the reading without holding up MusicStand
  let told = false;
  const t0 = Date.now();
  while (Date.now() - t0 < 10 * 60e3) {
    let st = null;
    try { st = await api(`/api/docs/${doc.id}/playalong${pagesQ}`, { timeout: 20000 }); } catch {}
    if (st && st.status === 'ready') {
      if (w && !w.closed) w.location.href = st.url; else await openWhenTapped(st.url);
      return;
    }
    if (st && st.status === 'error') {
      say(`PlayAlong couldn’t read “${esc(doc.title)}”.<br><small>${esc(st.message)}</small>`);
      toast('PlayAlong couldn’t read this music' + (st.message ? ': ' + st.message : ''), 6000);
      return;
    }
    if (!told) { toast('PlayAlong is reading the music. The PlayAlong tab opens it by itself when it’s ready.', 4500); told = true; }
    const pct = st ? Math.round((st.progress || 0) * 100) : 0;
    say(`PlayAlong is reading “${esc(doc.title)}”${which}… ${pct}%<br><small style="color:#666">The first time takes about a minute. This page opens the music by itself when it’s ready.</small>`);
    await new Promise((r) => setTimeout(r, 3000));
  }
  say('PlayAlong is still reading. Open PlayAlong later: the piece will be in its list.');
}

async function cleanupItems(doc, v, pg) {
  if (doc.kind !== 'pdf') return [];
  const info = await cleanupInfo(doc);
  return [
    { label: 'Clean up pages…', icon: 'scanText', action: () => cleanupPages(doc, v, pg) },
    info ? { label: 'Put back original pages', icon: 'undo', action: () => restorePages(doc, v) } : undefined,
  ];
}

async function rowMenu(doc, anchor) {
  const clean = await cleanupItems(doc, null, 0);
  popMenu(anchor, [
    { label: 'Open', icon: 'file', action: () => openPiece(doc) },
    { label: 'Name and composer…', icon: 'rename', action: () => rename(doc) },
    { label: 'Move to folder…', icon: 'folderInput', action: () => movePieceToFolder(doc) },
    { label: 'Add to a program…', icon: 'listPlus', action: async () => { if (await addToProgram(doc)) syncSoon(800); } },
    doc.kind === 'pdf' ? { label: 'Add pages…', icon: 'plus', action: () => addPages(doc, null, anchor) } : undefined,
    playItem(doc),
    ...clean,
    shareItem(() => sharePiece(doc)),
    { label: 'Export PDF with markings', icon: 'share', action: () => exportMarked(doc, true) },
    { label: doc.kind === 'pdf' ? 'Export clean PDF' : 'Export original file', icon: 'download', action: () => (doc.kind === 'pdf' ? exportMarked(doc, false) : shareOriginal(doc)) },
    session.mode === 'server' ? { label: 'Send a copy to…', icon: 'send', action: () => sendCopyFlow(doc) } : undefined,
    null,
    { label: 'Delete', icon: 'trash', danger: true, action: () => deletePiece(doc) },
  ], asIs(doc.title));
}

async function pieceMenu(doc, anchor, v) {
  const pg = v.curPg();
  const isPdf = doc.kind === 'pdf';
  const clean = await cleanupItems(doc, v, pg);
  popMenu(anchor, [
    playItem(doc, pg, v),
    { label: `Add page ${pg + 1} to a program…`, icon: 'listPlus', action: async () => { await v.save(); if (await addToProgram(doc, { from: pg, to: pg })) syncSoon(800); } },
    { label: 'Add pages to a program…', icon: 'listMusic', action: async () => {
      await v.save();
      const prog = await addToProgram(doc);
      if (prog) syncSoon(800);
    } },
    null,
    shareItem(() => sharePiece(doc)),
    { label: 'Export PDF with markings', icon: 'share', action: () => exportMarked(doc, true) },
    { label: 'Name and composer…', icon: 'rename', action: () => rename(doc, v) },
    { label: 'Move to folder…', icon: 'folderInput', action: () => movePieceToFolder(doc) },
    isPdf ? { label: 'Add pages…', icon: 'plus', action: () => addPages(doc, v, anchor) } : undefined,
    ...clean,
    isPdf ? { label: `Rotate page ${pg + 1}`, icon: 'rotate', action: () => editPdf(doc, v, 'Rotating…', () => rotatePage(doc, pg)) } : undefined,
    isPdf && pg > 0 ? { label: `Move page ${pg + 1} earlier`, icon: 'left', action: () => editPdf(doc, v, 'Moving…', async () => { await movePage(doc, pg, pg - 1); v.page = pg - 1; }) } : undefined,
    isPdf && pg < doc.pageCount - 1 ? { label: `Move page ${pg + 1} later`, icon: 'right', action: () => editPdf(doc, v, 'Moving…', async () => { await movePage(doc, pg, pg + 1); v.page = pg + 1; }) } : undefined,
    isPdf && doc.pageCount > 1 ? { label: `Delete page ${pg + 1}`, icon: 'trash', danger: true, action: async () => {
      if (await confirmBox(`Delete page ${pg + 1}?`, 'The page and its markings will be removed from this piece.', 'Delete page', true)) editPdf(doc, v, 'Deleting page…', () => deletePage(doc, pg));
    } } : undefined,
    session.mode === 'server' ? { label: 'Send a copy to…', icon: 'send', action: () => sendCopyFlow(doc) } : undefined,
    null,
    { label: 'Settings', icon: 'settings', action: () => openSettings(settingsArgs(() => v.layout())) },
    { label: 'Help & How-To', icon: 'help', action: openHelp },
  ], asIs(doc.title));
}

// "More" while a program is playing
function programPlayMenu(v, anchor) {
  const prog = v.program;
  const doc = v.curDoc();
  popMenu(anchor, [
    { label: 'Edit this program', icon: 'listMusic', action: () => v.close() },
    shareItem(() => shareProgram(prog)),
    { label: 'Export program as one PDF', icon: 'share', action: () => exportProgramPdf(prog) },
    null,
    { label: `Open “${doc.title}” on its own`, icon: 'file', action: async () => { const d = doc; await v.save(); editingProgram = null; viewer.hooks.onClose = () => {}; await viewer.close(); viewer = null; openPiece(d); } },
    { label: 'Settings', icon: 'settings', action: () => openSettings(settingsArgs(() => v.layout())) },
    { label: 'Help & How-To', icon: 'help', action: openHelp },
  ], asIs(prog.name));
}

function programRowMenu(prog, anchor, inEditor = false) {
  popMenu(anchor, [
    { label: 'Play', icon: 'play', action: () => playProgram(prog, 0) },
    inEditor ? undefined : { label: 'Edit', icon: 'listMusic', action: () => openProgramEditor(prog) },
    { label: 'Rename', icon: 'rename', action: async () => {
      const n = await ask('Rename program', prog.name, { okLabel: 'Rename' });
      if (!n || !n.trim()) return;
      prog.name = n.trim(); await saveProgram(prog); syncSoon(800);
      if (inEditor) openProgramEditor(prog); else showLibrary();
    } },
    shareItem(() => shareProgram(prog)),
    { label: 'Export as one PDF', icon: 'share', action: () => exportProgramPdf(prog) },
    { label: 'Duplicate', icon: 'copy', action: async () => {
      const p = newProgram(prog.name + ' (copy)');
      p.items = prog.items.map((i) => ({ ...i, id: uid() }));
      await saveProgram(p); syncSoon(800);
      if (inEditor) openProgramEditor(p); else showLibrary();
    } },
    null,
    { label: 'Delete program', icon: 'trash', danger: true, action: async () => {
      if (await deleteProgram(prog)) { syncSoon(800); editingProgram = null; showLibrary(); }
    } },
  ], asIs(prog.name));
}

// ---------------- drag and drop ----------------
// Drop files anywhere on the library to add them (into the folder you're in).
function setupDragDrop() {
  const zone = el('div', { class: 'drop-zone', 'aria-hidden': 'true' }, icon('upload'), el('b', {}), el('span', {}));
  document.body.append(zone);
  let depth = 0;
  // only files dragged in from outside count; dragging something within the app
  // (like moving a piece to a folder) never shows the "add music" frame
  let internal = false;
  document.addEventListener('dragstart', () => { internal = true; });
  document.addEventListener('dragend', () => { internal = false; });
  const hasFiles = (e) => !internal && [...(e.dataTransfer?.types || [])].includes('Files') && ![...(e.dataTransfer?.types || [])].includes('application/x-musicstand-piece');
  const ready = () => session && screen === 'library' && document.querySelector('.library') && !document.querySelector('.modal-back, .scanner');
  const show = () => {
    const f = currentFolder();
    zone.querySelector('b').textContent = ready() ? 'Drop to add music' : 'Go to the library to add music';
    zone.querySelector('span').textContent = ready() ? (f ? 'It goes into this folder' : 'PDFs, photos, MusicXML or MIDI') : '';
    zone.classList.add('on');
  };
  const hide = () => { depth = 0; zone.classList.remove('on'); };
  window.addEventListener('dragenter', (e) => { if (!hasFiles(e)) return; e.preventDefault(); depth++; show(); });
  window.addEventListener('dragover', (e) => { if (!hasFiles(e)) return; e.preventDefault(); e.dataTransfer.dropEffect = ready() ? 'copy' : 'none'; });
  window.addEventListener('dragleave', (e) => { if (!hasFiles(e)) return; if (--depth <= 0) hide(); });
  window.addEventListener('drop', (e) => {
    if (!hasFiles(e)) return;
    e.preventDefault(); // never let the browser open the file instead
    hide();
    if (!ready()) return toast('Go back to the library to add music');
    const files = [...e.dataTransfer.files];
    if (files.length) importPicked(files, currentFolder());
  });
}

// ---------------- boot ----------------
async function boot() {
  startTitleCase();
  setupDragDrop();
  applyTheme();
  applyDevice();
  if ('serviceWorker' in navigator && location.protocol !== 'file:') {
    navigator.serviceWorker.register('sw.js').catch((e) => console.warn('No offline support:', e.message));
  }
  // stop iPad Safari from zooming the whole app on double-tap / pinch
  document.addEventListener('gesturestart', (e) => e.preventDefault());
  document.addEventListener('dblclick', (e) => e.preventDefault(), { passive: false });
  const ret = takeGoogleRedirect();
  if (ret) return finishGoogle(ret);
  const s = getSession();
  if (s) startApp(s); else showLogin();
}
boot();
