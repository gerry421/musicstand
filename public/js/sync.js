// Keeps this device's library in step with the person's account on the server.
// Everything works offline; changes are sent when the server can be reached.
import * as store from './store.js';
import { api, getSession } from './api.js';
import { syncedBlobNames, rebuildDerived, deletePieceLocal } from './docs.js';

const LOCAL_FIELDS = ['uploadedRev'];
let running = false;
let again = false;
let timer = null;
let hooks = { status() {}, docsChanged() {}, annChanged() {}, docChanged() {} };
export let lastStatus = { state: 'idle', msg: '' };

export function initSync(h) {
  hooks = { ...hooks, ...h };
  clearInterval(timer);
  timer = setInterval(() => { if (document.visibilityState === 'visible') syncNow(); }, 60000);
  window.addEventListener('online', () => syncNow());
  document.addEventListener('visibilitychange', () => { if (document.visibilityState === 'visible') syncNow(); });
}

let soonT;
export function syncSoon(ms = 2500) { clearTimeout(soonT); soonT = setTimeout(syncNow, ms); }

function status(state, msg = '') { lastStatus = { state, msg, at: Date.now() }; hooks.status(state, msg); }

const publicMeta = (d) => { const m = { ...d }; for (const k of LOCAL_FIELDS) delete m[k]; return m; };

async function pushBlobs(doc) {
  for (const name of syncedBlobNames(doc)) {
    const blob = await store.getBlob(`${doc.id}:${name}`);
    if (blob) await api(`/api/docs/${doc.id}/blob/${name}`, { method: 'PUT', body: blob, timeout: 600000 });
  }
  await api(`/api/docs/${doc.id}/meta`, { method: 'PUT', body: publicMeta(doc) });
  doc.uploadedRev = doc.rev || 1;
  await store.putDoc(doc);
}

async function pullBlobs(doc) {
  for (const name of syncedBlobNames(doc)) {
    const blob = await api(`/api/docs/${doc.id}/blob/${name}`, { timeout: 600000 });
    await store.putBlob(`${doc.id}:${name}`, blob);
  }
}

async function syncAnn(id) {
  const before = await store.getAnn(id);
  const sentAt = before.updated;
  const merged = await api(`/api/docs/${id}/ann`, { method: 'PUT', body: { items: before.items, tomb: before.tomb } });
  const now = await store.getAnn(id); // may have new strokes drawn during the request
  const m = store.mergeAnn(merged, now);
  const changedFromServer = Object.keys(merged.items).some((k) => !before.items[k]) || Object.keys(merged.tomb).some((k) => !before.tomb[k]);
  await store.putAnn({ id, items: m.items, tomb: m.tomb, updated: Math.max(now.updated, merged.updated || 0), dirty: now.updated > sentAt, serverUpdated: merged.updated });
  if (changedFromServer) hooks.annChanged(id);
}

export async function syncNow() {
  const s = getSession();
  if (!s || s.local) return;
  if (running) { again = true; return; }
  running = true;
  status('syncing');
  let changedList = false;
  try {
    const state = await api('/api/state');
    const remote = state.docs || {};
    const local = await store.getDocs();
    const lmap = new Map(local.map((d) => [d.id, d]));
    const ids = new Set([...lmap.keys(), ...Object.keys(remote)]);
    for (const id of ids) {
      let L = lmap.get(id);
      const R = remote[id];
      if (L && !R) {
        if (L.deleted) { await deletePieceLocal(id); continue; }
        status('syncing', `Uploading “${L.title}”…`);
        await pushBlobs(L);
        await syncAnn(id);
        changedList = true;
        continue;
      }
      if (!L && R) {
        if (R.deleted) continue;
        status('syncing', 'Downloading new music…');
        const meta = await api(`/api/docs/${id}/meta`);
        await pullBlobs(meta);
        meta.uploadedRev = meta.rev || 1;
        await store.putDoc(meta);
        await rebuildDerived(meta);
        await syncAnn(id);
        changedList = true;
        continue;
      }
      // on both sides
      if (L.deleted) {
        if (!R.deleted) await api(`/api/docs/${id}/meta`, { method: 'PUT', body: publicMeta(L) });
        await deletePieceLocal(id);
        continue;
      }
      if (R.deleted) { await deletePieceLocal(id); changedList = true; hooks.docChanged(id, 'deleted'); continue; }
      const lrev = L.rev || 1, rrev = R.rev || 1;
      if (lrev > rrev || (lrev === rrev && (L.uploadedRev || 0) < lrev && R.updated <= L.updated)) {
        status('syncing', `Uploading “${L.title}”…`);
        await pushBlobs(L);
        changedList = true;
      } else if (rrev > lrev) {
        status('syncing', `Updating “${L.title}”…`);
        const meta = await api(`/api/docs/${id}/meta`);
        await pullBlobs(meta);
        meta.uploadedRev = meta.rev || 1;
        await store.putDoc(meta);
        await rebuildDerived(meta);
        L = meta;
        changedList = true;
        hooks.docChanged(id, 'content');
      } else if (L.updated > R.updated) {
        await api(`/api/docs/${id}/meta`, { method: 'PUT', body: publicMeta(L) });
      } else if (R.updated > L.updated) {
        const meta = await api(`/api/docs/${id}/meta`);
        meta.uploadedRev = L.uploadedRev;
        await store.putDoc(meta);
        changedList = true;
        hooks.docChanged(id, 'meta');
      }
      const A = await store.getAnn(id);
      if (A.dirty || (R.annUpdated || 0) !== (A.serverUpdated || 0)) await syncAnn(id);
    }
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
