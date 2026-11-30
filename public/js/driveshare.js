// Google Drive extras for people signed in with Drive:
//   • Share with…   share a piece (or a program) from your Drive with someone by
//                   email, or make a link — Drive does the permissions, so nobody
//                   has to know how to share folders.
//   • Import from Google Drive   pick files with Google's own file picker, including
//                   music other people have shared with you.
import { GOOGLE_API_KEY, GOOGLE_APP_ID, DRIVE_API, DRIVE_UPLOAD, PICKER_SCRIPT } from './config.js';
import { el, icon, toast, modal, busy } from './ui.js';
import { ApiError } from './api.js';

const FOLDER = 'application/vnd.google-apps.folder';
const RECENT = 'musicstand.shareRecent';

export const pickerAvailable = () => !!GOOGLE_API_KEY;

function tokenOf(session) {
  if (!session || session.mode !== 'drive') throw new ApiError(0, 'Sign in with Google Drive to use this');
  if (!session.token || Date.now() > (session.exp || 0)) throw new ApiError(401, 'Your Google sign-in has expired. Tap Sync to sign in again, then try once more.');
  return session.token;
}

async function g(session, url, { method = 'GET', body, headers = {}, raw = false } = {}) {
  let r;
  try {
    r = await fetch(url, {
      method, cache: 'no-store',
      headers: { Authorization: 'Bearer ' + tokenOf(session), ...(body && !(body instanceof Blob) ? { 'Content-Type': 'application/json' } : {}), ...headers },
      body: body && !(body instanceof Blob) ? JSON.stringify(body) : body,
    });
  } catch { throw new ApiError(0, 'Can’t reach Google Drive'); }
  if (r.status === 401) throw new ApiError(401, 'Your Google sign-in has expired. Tap Sync to sign in again, then try once more.');
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error?.message || msg; } catch {}
    throw new ApiError(r.status, 'Google Drive: ' + msg);
  }
  if (raw) return r;
  return r.status === 204 ? null : r.json();
}

const q = (s) => encodeURIComponent(s);
async function findOne(session, query, fields = 'id,name,webViewLink') {
  const r = await g(session, `${DRIVE_API}/files?q=${q(query)}&fields=${q(`files(${fields})`)}&spaces=drive&pageSize=10`);
  return (r.files || [])[0] || null;
}

// The piece's own PDF in MusicStand/Music (put there by sync).
export async function pieceFile(session, docId) {
  return findOne(session, `trashed=false and appProperties has { key='ms' and value='blob' } and appProperties has { key='id' and value='${docId}' } and appProperties has { key='b' and value='src' }`);
}

async function sharedFolder(session) {
  const root = await findOne(session, `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ms' and value='root' }`, 'id');
  if (!root) throw new ApiError(0, 'Your MusicStand folder isn’t in Drive yet. Tap Sync and try again.');
  const hit = await findOne(session, `mimeType='${FOLDER}' and trashed=false and '${root.id}' in parents and appProperties has { key='ms' and value='shared' }`, 'id');
  if (hit) return hit.id;
  return (await g(session, `${DRIVE_API}/files?fields=id`, { method: 'POST', body: { name: 'Shared copies', mimeType: FOLDER, parents: [root.id], appProperties: { ms: 'shared' } } })).id;
}

// Upload (or replace) a made-for-sharing PDF in MusicStand/Shared copies.
// tag identifies it, e.g. "marked:<docId>" or "program:<id>".
export async function putSharedCopy(session, tag, name, blob) {
  const folder = await sharedFolder(session);
  const existing = await findOne(session, `trashed=false and '${folder}' in parents and appProperties has { key='share' and value='${tag}' }`);
  const meta = existing ? { name } : { name, parents: [folder], appProperties: { ms: 'sharecopy', share: tag } };
  const boundary = 'ms' + Math.random().toString(36).slice(2);
  const body = new Blob([
    `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify(meta),
    `\r\n--${boundary}\r\nContent-Type: application/pdf\r\n\r\n`, blob, `\r\n--${boundary}--`,
  ]);
  const url = existing ? `${DRIVE_UPLOAD}/files/${existing.id}?uploadType=multipart&fields=id,name,webViewLink` : `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id,name,webViewLink`;
  return g(session, url, { method: existing ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
}

async function listPeople(session, fileId) {
  const r = await g(session, `${DRIVE_API}/files/${fileId}/permissions?fields=${q('permissions(id,type,role,emailAddress,displayName)')}`);
  return (r.permissions || []).filter((p) => p.role !== 'owner');
}

function recent() { try { return JSON.parse(localStorage.getItem(RECENT)) || []; } catch { return []; } }
function remember(email) {
  const list = [email, ...recent().filter((e) => e.toLowerCase() !== email.toLowerCase())].slice(0, 8);
  localStorage.setItem(RECENT, JSON.stringify(list));
}

// variants: [{id, label, note, get: async () => driveFile}] — what can be shared.
export async function shareDialog(session, title, variants) {
  try { tokenOf(session); } catch (e) { return toast(e.message, 4000); }
  let v = variants[0];
  let file = null;
  const email = el('input', { class: 'field', type: 'email', placeholder: 'Their email address', autocomplete: 'email', inputmode: 'email' });
  const seg = el('div', { class: 'seg' });
  const people = el('div', { class: 'choices' });
  const shared = el('div', { class: 'choices' });
  const recentBox = el('div', { class: 'choices' });
  const note = el('p', { class: 'hint' });

  const loadFile = async () => {
    file = null;
    shared.replaceChildren(el('p', { class: 'hint' }, 'Checking who has it…'));
    try {
      file = await v.get();
      await drawShared();
    } catch (e) { shared.replaceChildren(el('p', { class: 'hint' }, e.message)); }
  };
  const drawShared = async () => {
    const list = await listPeople(session, file.id);
    shared.replaceChildren(...(list.length ? list.map((p) => {
      const who = p.type === 'anyone' ? 'Anyone with the link' : p.displayName || p.emailAddress || p.type;
      const rm = el('button', { class: 'mini danger', type: 'button', 'aria-label': 'Stop sharing with ' + who }, icon('x'));
      rm.addEventListener('click', async () => {
        rm.disabled = true;
        try { await g(session, `${DRIVE_API}/files/${file.id}/permissions/${p.id}`, { method: 'DELETE' }); toast(`Stopped sharing with ${who}`); await drawShared(); }
        catch (e) { toast(e.message); rm.disabled = false; }
      });
      return el('div', { class: 'row person-row' }, el('span', {}, icon(p.type === 'anyone' ? 'share' : 'user'), ' ', who, p.role === 'writer' ? ' (can edit)' : p.role === 'commenter' ? ' (can comment)' : ''), rm);
    }) : [el('p', { class: 'hint' }, 'Not shared with anyone yet.')]));
  };
  const drawSeg = () => {
    note.textContent = v.note || '';
    if (variants.length < 2) return seg.replaceChildren();
    seg.replaceChildren(...variants.map((x) => {
      const b = el('button', { class: 'seg-b' + (x === v ? ' on' : ''), type: 'button' }, x.label);
      b.addEventListener('click', () => { v = x; drawSeg(); loadFile(); });
      return b;
    }));
  };
  const drawRecent = () => {
    const r = recent();
    recentBox.replaceChildren(...r.map((e) => {
      const b = el('button', { class: 'choice', type: 'button' }, icon('user'), el('span', {}, e));
      b.addEventListener('click', () => doShare(e));
      return b;
    }));
  };

  const doShare = async (addr) => {
    addr = (addr || email.value).trim();
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(addr)) { toast('Type their email address first'); email.focus(); return; }
    const b = busy(`Sharing with ${addr}…`);
    try {
      if (!file) file = await v.get();
      await g(session, `${DRIVE_API}/files/${file.id}/permissions?sendNotificationEmail=true&emailMessage=${q(`Music from MusicStand: ${title}`)}&fields=id`, {
        method: 'POST', body: { type: 'user', role: 'reader', emailAddress: addr },
      });
      remember(addr);
      email.value = '';
      b.done();
      toast(`Shared with ${addr}. Google has emailed them a link.`, 3500);
      drawRecent();
      await drawShared();
    } catch (e) { b.done(); toast(e.message, 4500); }
  };

  const copyLink = async () => {
    const b = busy('Making a link…');
    try {
      if (!file) file = await v.get();
      const perms = await listPeople(session, file.id);
      if (!perms.some((p) => p.type === 'anyone')) await g(session, `${DRIVE_API}/files/${file.id}/permissions?fields=id`, { method: 'POST', body: { type: 'anyone', role: 'reader' } });
      const { webViewLink } = await g(session, `${DRIVE_API}/files/${file.id}?fields=webViewLink`);
      b.done();
      await drawShared();
      if (navigator.share) { try { await navigator.share({ title, url: webViewLink }); return; } catch (e) { if (e.name === 'AbortError') return; } }
      try {
        await navigator.clipboard.writeText(webViewLink);
        toast('Link copied. Anyone with the link can view it.', 3500);
      } catch {
        const f = el('input', { class: 'field', readonly: 'readonly', value: webViewLink });
        f.addEventListener('focus', () => f.select());
        await modal({ title: 'Link to share', body: el('div', {}, el('p', {}, 'Anyone with this link can view it:'), f), buttons: [{ label: 'OK', class: 'primary' }] });
      }
    } catch (e) { b.done(); toast(e.message, 4500); }
  };

  email.addEventListener('keydown', (e) => { if (e.key === 'Enter') doShare(); });
  const shareBtn = el('button', { class: 'mbtn primary', type: 'button' }, icon('send'), 'Share');
  shareBtn.addEventListener('click', () => doShare());
  const linkBtn = el('button', { class: 'mbtn', type: 'button' }, icon('share'), 'Share a link');
  linkBtn.addEventListener('click', copyLink);

  drawSeg(); drawRecent();
  const body = el('div', { class: 'settings' },
    variants.length > 1 ? el('div', { class: 'set-sec' }, el('h3', {}, 'What to share'), seg, note) : null,
    el('div', { class: 'set-sec' }, el('h3', {}, 'Share with'), recentBox, el('div', { class: 'row' }, email), el('div', { class: 'btn-row' }, linkBtn, shareBtn),
      el('p', { class: 'hint' }, 'They get an email from Google with a link. They can view it, download it, or import it into their own MusicStand.')),
    el('div', { class: 'set-sec' }, el('h3', {}, 'Who has it'), shared),
  );
  loadFile();
  await modal({ title: `Share “${title}”`, body, buttons: [{ label: 'Done', class: 'primary' }] });
}

// ---------------- Google Picker ----------------
let pickerP = null;
function loadPicker() {
  if (window.google?.picker) return Promise.resolve();
  if (!pickerP) {
    pickerP = new Promise((res, rej) => {
      const s = document.createElement('script');
      s.src = PICKER_SCRIPT;
      s.onload = () => window.gapi.load('picker', { callback: res, onerror: () => rej(new Error('Could not open Google’s file picker')) });
      s.onerror = () => { pickerP = null; rej(new Error('Could not reach Google. Are you online?')); };
      document.head.append(s);
    });
  }
  return pickerP;
}

async function musicFolderId(session) {
  const f = await findOne(session, `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ms' and value='music' }`, 'id');
  if (!f) throw new ApiError(0, 'Your MusicStand › Music folder isn’t in Drive yet. Tap Sync and try again.');
  return f.id;
}

// Resolves with {files: [File], errors, driveIds: Map(File → Drive id)} after
// downloading what was picked. With {musicFolder: true} the picker opens in
// MusicStand › Music, for files added there in Drive.
export async function pickFromDrive(session, { musicFolder = false } = {}) {
  const token = tokenOf(session);
  const b = busy('Opening Google Drive…');
  let parent = null;
  try { await loadPicker(); if (musicFolder) parent = await musicFolderId(session); } finally { b.done(); }
  const P = window.google.picker;
  const picked = await new Promise((resolve) => {
    const views = [];
    if (parent) views.push(new P.DocsView(P.ViewId.DOCS).setParent(parent).setIncludeFolders(false).setMode(P.DocsViewMode.LIST).setLabel('MusicStand › Music'));
    else {
      views.push(new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setOwnedByMe(true).setMode(P.DocsViewMode.LIST).setLabel('My Drive'));
      views.push(new P.DocsView(P.ViewId.DOCS).setIncludeFolders(true).setOwnedByMe(false).setMode(P.DocsViewMode.LIST).setLabel('Shared with me'));
    }
    let builder = new P.PickerBuilder();
    for (const v of views) builder = builder.addView(v);
    const picker = builder
      .enableFeature(P.Feature.MULTISELECT_ENABLED)
      .setOAuthToken(token)
      .setDeveloperKey(GOOGLE_API_KEY)
      .setAppId(GOOGLE_APP_ID)
      .setOrigin(location.origin)
      .setTitle(parent ? 'Choose the new music in your Music folder' : 'Choose music to import')
      .setSize(Math.min(1051, innerWidth - 20), Math.min(650, innerHeight - 40))
      .setCallback((d) => {
        if (d[P.Response.ACTION] === P.Action.PICKED) resolve(d[P.Response.DOCUMENTS] || []);
        else if (d[P.Response.ACTION] === P.Action.CANCEL) resolve([]);
      })
      .build();
    picker.setVisible(true);
  });
  if (!picked.length) return { files: [], errors: [], driveIds: new Map() };
  const files = [], errors = [], driveIds = new Map();
  const bz = busy('Downloading from Google Drive…');
  try {
    for (const [k, f] of picked.entries()) {
      bz.set(`Downloading ${k + 1} of ${picked.length}: ${f.name}…`);
      if ((f.mimeType || '').startsWith('application/vnd.google-apps')) { errors.push(`${f.name}: Google Docs/Sheets can’t be imported as music`); continue; }
      try {
        const info = await g(session, `${DRIVE_API}/files/${f.id}?fields=${q('id,name,appProperties')}`);
        if ((info.appProperties || {}).ms) { errors.push(`${f.name}: already in your library`); continue; }
        const r = await g(session, `${DRIVE_API}/files/${f.id}?alt=media`, { raw: true });
        const blob = await r.blob();
        const file = new File([blob], f.name, { type: f.mimeType || blob.type });
        files.push(file);
        driveIds.set(file, f.id);
      } catch (e) { errors.push(`${f.name}: ${e.message}`); }
    }
  } finally { bz.done(); }
  return { files, errors, driveIds };
}

// A file put in MusicStand › Music from Drive becomes the piece's own file (it
// gets MusicStand's labels), so the folder doesn't end up with a second copy.
export async function adoptDriveFile(session, driveId, docId) {
  await g(session, `${DRIVE_API}/files/${driveId}?fields=id`, { method: 'PATCH', body: { appProperties: { ms: 'blob', id: docId, b: 'src' } } });
}
