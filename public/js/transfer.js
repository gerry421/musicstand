// Copying music between accounts: Google Drive ↔ a MusicStand server ↔ "this
// device only", any direction. Pieces come with their markings; folders and
// programs come too. Running it again only adds what's new: a piece already in
// the other account is skipped, and its markings are combined (nothing lost).
//
// Two ways to reach the other account:
//   • an account already used on this device: copied straight between the two
//     accounts' storage here, no sign-in needed (that account uploads it the
//     next time it's opened and syncs)
//   • a MusicStand server account: signed in to on the spot, copied over the net
import * as store from './store.js';
import { ServerBackend } from './backends.js';
import { syncedBlobNames, rebuildDerived } from './docs.js';

const STORES_KEYED = ['docs', 'ann', ...store.REC_KINDS];
const req = (r) => new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });

async function openDb(key) {
  const r = indexedDB.open('musicstand:' + key, 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    for (const k of STORES_KEYED) if (!d.objectStoreNames.contains(k)) d.createObjectStore(k, { keyPath: 'id' });
    for (const k of ['blobs', 'kv']) if (!d.objectStoreNames.contains(k)) d.createObjectStore(k);
  };
  return req(r);
}
const all = (db, s) => req(db.transaction(s).objectStore(s).getAll());
const get = (db, s, k) => req(db.transaction(s).objectStore(s).get(k));
const put = (db, s, v, k) => req(db.transaction(s, 'readwrite').objectStore(s).put(v, k));
const blobKeysOf = (db, id) => req(db.transaction('blobs').objectStore('blobs').getAllKeys(IDBKeyRange.bound(id + ':', id + ':￿')));

function mergeAnn(a, b) {
  const m = store.mergeAnn(a || {}, b || {});
  return { items: m.items, tomb: m.tomb };
}

// What's in an account on this device (for the confirmation question).
export async function summarizeLocal(key) {
  const db = await openDb(key);
  try {
    const docs = (await all(db, 'docs')).filter((d) => d && !d.deleted);
    const folders = (await all(db, 'folders')).filter((f) => f && !f.deleted);
    const programs = (await all(db, 'programs')).filter((p) => p && !p.deleted);
    return { pieces: docs.length, folders: folders.length, programs: programs.length };
  } finally { db.close(); }
}

// ---- between two accounts on this device ----
export async function copyLocal(fromKey, toKey, progress = () => {}) {
  if (fromKey === toKey) throw new Error('That’s the same account');
  const src = await openDb(fromKey), dst = await openDb(toKey);
  const out = { added: 0, skipped: 0, folders: 0, programs: 0 };
  try {
    const docs = (await all(src, 'docs')).filter((d) => d && !d.deleted);
    for (const [i, d] of docs.entries()) {
      progress(`Copying ${i + 1} of ${docs.length}: ${d.title}…`);
      const there = await get(dst, 'docs', d.id);
      if (!there || there.deleted) {
        for (const k of await blobKeysOf(src, d.id)) await put(dst, 'blobs', await get(src, 'blobs', k), k);
        await put(dst, 'docs', { ...d, uploadedRev: 0, updated: Date.now() });
        out.added++;
      } else out.skipped++;
      const a = await get(src, 'ann', d.id);
      if (a) {
        const b = await get(dst, 'ann', d.id);
        await put(dst, 'ann', { id: d.id, ...mergeAnn(b, a), updated: Date.now(), dirty: true, serverUpdated: b?.serverUpdated || 0 });
      }
    }
    for (const kind of store.REC_KINDS) {
      for (const r of (await all(src, kind)).filter((x) => x && !x.deleted)) {
        const there = await get(dst, kind, r.id);
        if (!there || there.deleted || (there.updated || 0) < (r.updated || 0)) { await put(dst, kind, { ...r, synced: 0 }); out[kind]++; }
      }
    }
  } finally { src.close(); dst.close(); }
  return out;
}

// ---- to / from a MusicStand server account ----
const publicMeta = (d) => { const { uploadedRev, ...m } = d; return m; };

// Copy the open account's music (the current store) to a server account.
export async function copyToServer(session, progress = () => {}) {
  const B = new ServerBackend(session);
  const st = await B.state();
  const remote = st.docs || {}, recs = st.recs || {};
  const out = { added: 0, skipped: 0, folders: 0, programs: 0 };
  const docs = (await store.getDocs()).filter((d) => !d.deleted);
  for (const [i, d] of docs.entries()) {
    progress(`Copying ${i + 1} of ${docs.length}: ${d.title}…`);
    const R = remote[d.id];
    if (!R || R.deleted) {
      await B.putMeta(publicMeta(d));
      for (const name of syncedBlobNames(d)) {
        const blob = await store.getBlob(`${d.id}:${name}`);
        if (blob) await B.putBlob(d.id, name, blob, d);
      }
      out.added++;
    } else out.skipped++;
    const a = await store.getAnn(d.id);
    if (Object.keys(a.items || {}).length || Object.keys(a.tomb || {}).length) await B.putAnn(d.id, a);
  }
  for (const kind of store.REC_KINDS) {
    for (const r of (await store.getRecs(kind)).filter((x) => !x.deleted)) {
      const R = (recs[kind] || {})[r.id];
      if (!R || R.deleted || (R.updated || 0) < (r.updated || 0)) { await B.putRec(kind, r); out[kind]++; }
    }
  }
  return out;
}

// Bring a server account's music into the open account (it then syncs as usual).
export async function copyFromServer(session, progress = () => {}) {
  const B = new ServerBackend(session);
  const st = await B.state();
  const remote = st.docs || {}, recs = st.recs || {};
  const out = { added: 0, skipped: 0, folders: 0, programs: 0 };
  const ids = Object.keys(remote).filter((id) => !remote[id].deleted);
  for (const [i, id] of ids.entries()) {
    const here = await store.getDoc(id);
    if (here && !here.deleted) {
      out.skipped++;
    } else {
      const meta = await B.getMeta(id);
      progress(`Copying ${i + 1} of ${ids.length}: ${meta.title}…`);
      for (const name of syncedBlobNames(meta)) await store.putBlob(`${id}:${name}`, await B.getBlob(id, name));
      const doc = { ...meta, uploadedRev: 0, updated: Date.now() };
      await store.putDoc(doc);
      await rebuildDerived(doc);
      out.added++;
    }
    // reading markings: sending an empty set returns what the server has
    const theirs = await B.putAnn(id, { items: {}, tomb: {} });
    const mine = await store.getAnn(id);
    await store.putAnn({ id, ...mergeAnn(mine, theirs), updated: Date.now(), dirty: true, serverUpdated: mine.serverUpdated || 0 });
  }
  for (const kind of store.REC_KINDS) {
    for (const [rid, R] of Object.entries(recs[kind] || {})) {
      if (R.deleted) continue;
      const here = await store.getRec(kind, rid);
      if (!here || here.deleted || (here.updated || 0) < (R.updated || 0)) {
        const rec = await B.getRec(kind, rid);
        await store.putRec(kind, { ...rec, synced: 0 });
        out[kind]++;
      }
    }
  }
  return out;
}

export function describe(out) {
  const bits = [];
  bits.push(`${out.added} piece${out.added === 1 ? '' : 's'} copied`);
  if (out.skipped) bits.push(`${out.skipped} already there (their markings brought up to date)`);
  if (out.folders) bits.push(`${out.folders} folder${out.folders === 1 ? '' : 's'}`);
  if (out.programs) bits.push(`${out.programs} program${out.programs === 1 ? '' : 's'}`);
  return bits.join(', ');
}

// ---------------- the dialog ----------------
import { el, modal, choose, busy, toast, confirmBox } from './ui.js';
import { api, profileKey } from './api.js';
import { DEFAULT_SERVER } from './config.js';

const accountLabel = (p) => (p.local ? 'This device only' : p.user.display || p.user.username);
// clear names for the "Copy … from X to Y?" question
const fullName = (p) => (p.local ? 'this device only (no account)'
  : p.mode === 'drive' ? `Google Drive (${p.user.username})`
  : `the server account “${p.user.username}” on ${new URL(p.server || location.origin).host}`);
const accountSub = (p) => (p.local ? 'Music kept in this browser, no account'
  : p.mode === 'drive' ? `Google Drive · ${p.user.username}` : `Server · ${new URL(p.server || location.origin).host} · ${p.user.username}`);

async function signInToServer() {
  const srv = el('input', { class: 'field', value: localStorage.getItem('musicstand.server') || DEFAULT_SERVER, placeholder: 'https://sync.example.com', autocapitalize: 'none', spellcheck: 'false' });
  const user = el('input', { class: 'field', autocomplete: 'off', autocapitalize: 'none', spellcheck: 'false', placeholder: 'Name' });
  const pass = el('input', { class: 'field', type: 'password', autocomplete: 'off', placeholder: 'Password' });
  const msg = el('p', { class: 'login-msg' });
  let result = null;
  const body = el('div', { class: 'server-box' },
    el('label', { class: 'field-label' }, 'Server address', srv),
    el('label', { class: 'field-label' }, 'Name', user),
    el('label', { class: 'field-label' }, 'Password', pass), msg);
  const go = async () => {
    msg.textContent = '';
    const server = srv.value.trim().replace(/\/$/, '');
    try {
      const r = await api('/api/login', { method: 'POST', body: { username: user.value.trim(), password: pass.value }, server, session: null });
      result = { mode: 'server', server, token: r.token, user: r.user };
      return 'ok';
    } catch (e) { msg.textContent = e.message || 'Could not sign in'; return false; }
  };
  const p = modal({ title: 'Sign in to the other account', body, buttons: [{ label: 'Cancel', class: 'secondary', value: null }, { label: 'Sign in', class: 'primary', action: go }] });
  pass.addEventListener('keydown', async (e) => { if (e.key === 'Enter' && (await go())) body.closest('.modal-back')?._close('ok'); });
  setTimeout(() => user.focus(), 60);
  await p;
  return result;
}

// people: accounts remembered on this device. onCopied: called when the open
// account received music.
export async function transferDialog({ session, people, onCopied }) {
  const me = profileKey(session);
  const dir = await choose('Copy Music Between Accounts', [
    { label: 'Copy my music to another account', sub: `From ${accountLabel(session)} to an account you pick`, value: 'to', icon: 'upload' },
    { label: 'Bring music in from another account', sub: `Into ${accountLabel(session)} from an account you pick`, value: 'from', icon: 'download' },
  ], 'Pieces come with their markings, plus your folders and programs. Anything already there is skipped, so it’s safe to run again later.');
  if (!dir) return;

  // accounts on this device (other than this one), then "a server account"
  const others = [];
  for (const p of people) if (profileKey(p) !== me) others.push(p);
  if (!session.local && (dir === 'from' ? await store.profileHasMusic('local') : true)) others.push({ local: true, user: { username: 'local' } });
  const opts = others.map((p) => ({ label: accountLabel(p), sub: accountSub(p) + ' · on this device', value: profileKey(p), icon: p.mode === 'drive' ? 'drive' : p.local ? 'file' : 'user' }));
  opts.push({ label: 'A MusicStand server account', sub: 'Sign in to it here, e.g. ' + new URL(DEFAULT_SERVER).host, value: '@server', icon: 'cloud' });
  const pick = await choose(dir === 'to' ? 'Copy my music to…' : 'Bring music in from…', opts,
    dir === 'to' ? 'To copy into a Google account that isn’t listed, sign in with it on this device once, then come back here.' : null);
  if (!pick) return;

  let remote = null, otherKey = null, otherName;
  if (pick === '@server') {
    remote = await signInToServer();
    if (!remote) return;
    if (profileKey(remote) === me) { toast('That’s the account you’re using now'); return; }
    otherName = fullName(remote);
  } else {
    otherKey = pick;
    const p = others.find((x) => profileKey(x) === pick);
    otherName = fullName(p);
  }

  // confirm, with counts where we know them
  let what = '';
  if (dir === 'to') { const s = await summarizeLocal(me); what = `${s.pieces} piece${s.pieces === 1 ? '' : 's'}, ${s.folders} folder${s.folders === 1 ? '' : 's'} and ${s.programs} program${s.programs === 1 ? '' : 's'}`; }
  else if (otherKey) { const s = await summarizeLocal(otherKey); what = `${s.pieces} piece${s.pieces === 1 ? '' : 's'}, ${s.folders} folder${s.folders === 1 ? '' : 's'} and ${s.programs} program${s.programs === 1 ? '' : 's'}`; }
  else what = 'everything';
  const from = dir === 'to' ? fullName(session) : otherName, to = dir === 'to' ? otherName : fullName(session);
  if (!(await confirmBox('Copy music?', `Copy ${what} from ${from} to ${to}? Nothing is removed from either account.`, 'Copy'))) return;

  const b = busy('Copying…');
  try {
    let out;
    if (remote) out = dir === 'to' ? await copyToServer(remote, (m) => b.set(m)) : await copyFromServer(remote, (m) => b.set(m));
    else out = dir === 'to' ? await copyLocal(me, otherKey, (m) => b.set(m)) : await copyLocal(otherKey, me, (m) => b.set(m));
    b.done();
    const later = dir === 'to' && !remote && !otherKey.startsWith('local') ? ` It uploads the next time you open ${otherName}.` : '';
    await modal({ title: 'Done', body: el('p', {}, describe(out) + '.' + later), buttons: [{ label: 'OK', class: 'primary' }] });
    if (dir === 'from') onCopied && onCopied();
  } catch (e) {
    b.done();
    console.error(e);
    toast('Copying stopped: ' + (e.message || e), 5000);
  }
}
