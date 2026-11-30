// Keeps this device's library in step with the person's account (Google Drive or a
// MusicStand server). Everything works offline; changes are sent when possible.
import * as store from './store.js';
import { getSession } from './api.js';
import { backendFor } from './backends.js';
import { syncedBlobNames, rebuildDerived, deletePieceLocal } from './docs.js';

const LOCAL_FIELDS = ['uploadedRev'];
let running = false;
let again = false;
let timer = null;
let hooks = { status() {}, docsChanged() {}, annChanged() {}, docChanged() {}, recsChanged() {} };
export let lastStatus = { state: 'idle', msg: '' };

export function initSync(h) {
  hooks = { ...hooks, ...h };
  clearInterval(timer);
  lastStatus = { state: 'idle', msg: '' };
  timer = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  if (!initSync.bound) {
    initSync.bound = true;
    window.addEventListener('online', () => syncNow());
    document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
  }
}

let soonT;
export function syncSoon(ms = 2500) { clearTimeout(soonT); soonT = setTimeout(syncNow, ms); }

function status(state, msg = '') { lastStatus = { state, msg, at: Date.now() }; hooks.status(state, msg); }

const publicMeta = (d) => { const m = { ...d }; for (const k of LOCAL_FIELDS) delete m[k]; return m; };

async function pushBlobs(B, doc) {
  for (const name of syncedBlobNames(doc)) {
    const blob = await store.getBlob(`${doc.id}:${name}`);
    if (blob) await B.putBlob(doc.id, name, blob, doc);
  }
  await B.putMeta(publicMeta(doc));
  doc.uploadedRev = doc.rev || 1;
  await store.putDoc(doc);
}

async function pullBlobs(B, doc) {
  for (const name of syncedBlobNames(doc)) {
    await store.putBlob(`${doc.id}:${name}`, await B.getBlob(doc.id, name));
  }
}

async function syncAnn(B, id) {
  const before = await store.getAnn(id);
  const sentAt = before.updated;
  const merged = await B.putAnn(id, before);
  const now = await store.getAnn(id); // may have new strokes drawn during the request
  const m = store.mergeAnn(merged, now);
  const changedFromRemote = Object.keys(merged.items).some((k) => !before.items[k]) || Object.keys(merged.tomb).some((k) => !before.tomb[k]);
  await store.putAnn({ id, items: m.items, tomb: m.tomb, updated: Math.max(now.updated, merged.updated || 0), dirty: now.updated > sentAt, serverUpdated: merged.updated });
  if (changedFromRemote) hooks.annChanged(id);
}

// Folders and programs: small records, last change wins.
async function syncRecs(B, remoteAll) {
  let changed = false;
  for (const kind of store.REC_KINDS) {
    const remote = (remoteAll && remoteAll[kind]) || {};
    const local = await store.getRecs(kind);
    const lmap = new Map(local.map((r) => [r.id, r]));
    for (const id of new Set([...lmap.keys(), ...Object.keys(remote)])) {
      const L = lmap.get(id), R = remote[id];
      if (L && (!R || L.updated > R.updated)) {
        await B.putRec(kind, L);
        L.synced = L.updated;
        await store.putRec(kind, L);
      } else if (R && (!L || R.updated > L.updated)) {
        const rec = await B.getRec(kind, id);
        rec.synced = rec.updated;
        await store.putRec(kind, rec);
        changed = true;
      }
    }
  }
  if (changed) hooks.recsChanged();
  return changed;
}

export async function syncNow() {
  const s = getSession();
  const B = backendFor(s);
  if (!B) return;
  if (running) { again = true; return; }
  running = true;
  status('syncing');
  let changedList = false;
  try {
    const state = await B.state();
    // folders and programs first: they're tiny, and a problem with one piece
    // below must never stop them from syncing
    if (await syncRecs(B, state.recs)) changedList = true;
    const remote = state.docs || {};
    const local = await store.getDocs();
    const lmap = new Map(local.map((d) => [d.id, d]));
    const ids = new Set([...lmap.keys(), ...Object.keys(remote)]);
    let failed = 0, lastErr = null;
    for (const id of ids) {
     try {
      let L = lmap.get(id);
      const R = remote[id];
      if (L && !R) {
        if (L.deleted) { await deletePieceLocal(id); continue; }
        status('syncing', `Uploading “${L.title}”…`);
        await pushBlobs(B, L);
        await syncAnn(B, id);
        changedList = true;
        continue;
      }
      if (!L && R) {
        if (R.deleted) continue;
        status('syncing', 'Downloading new music…');
        const meta = await B.getMeta(id);
        await pullBlobs(B, meta);
        meta.uploadedRev = meta.rev || 1;
        await store.putDoc(meta);
        await rebuildDerived(meta);
        await syncAnn(B, id);
        changedList = true;
        continue;
      }
      // on both sides
      if (L.deleted) {
        if (!R.deleted) await B.putMeta(publicMeta(L));
        await deletePieceLocal(id);
        continue;
      }
      if (R.deleted) { await deletePieceLocal(id); changedList = true; hooks.docChanged(id, 'deleted'); continue; }
      const lrev = L.rev || 1, rrev = R.rev || 1;
      if (lrev > rrev || (lrev === rrev && (L.uploadedRev || 0) < lrev && R.updated <= L.updated)) {
        status('syncing', `Uploading “${L.title}”…`);
        await pushBlobs(B, L);
        changedList = true;
      } else if (rrev > lrev) {
        status('syncing', `Updating “${L.title}”…`);
        const meta = await B.getMeta(id);
        await pullBlobs(B, meta);
        meta.uploadedRev = meta.rev || 1;
        await store.putDoc(meta);
        await rebuildDerived(meta);
        L = meta;
        changedList = true;
        hooks.docChanged(id, 'content');
      } else if (L.updated > R.updated) {
        await B.putMeta(publicMeta(L));
      } else if (R.updated > L.updated) {
        const meta = await B.getMeta(id);
        meta.uploadedRev = L.uploadedRev;
        await store.putDoc(meta);
        changedList = true;
        hooks.docChanged(id, 'meta');
      }
      const A = await store.getAnn(id);
      if (A.dirty || (R.annUpdated || 0) !== (A.serverUpdated || 0)) await syncAnn(B, id);
     } catch (e) {
      // one piece failing (a network blip, a damaged file) shouldn't stop the rest
      if (e && (e.status === 401 || e.status === 0)) throw e; // signed out / offline: stop now
      console.warn('sync: piece failed', id, e);
      failed++; lastErr = e;
     }
    }
    if (failed) throw lastErr;
    status('ok');
  } catch (e) {
    console.warn('sync failed', e);
    status(e.status === 0 ? 'offline' : e.status === 401 ? 'signedout' : 'error', e.message);
  } finally {
    running = false;
    if (changedList) hooks.docsChanged();
    if (again) { again = false; setTimeout(syncNow, 500); }
  }
}
