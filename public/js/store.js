// Local storage (IndexedDB). Each person/profile gets its own database, so a shared
// Chromebook keeps everyone's music and markings separate.
//
// stores:
//   docs  — piece metadata  {id, title, kind, srcType, srcName, pageCount, pages:[{w,h}], created, updated, deleted, uploaded}
//   blobs — binary data keyed "<id>:src" (original file), "<id>:p<N>" (page image / rendered SVG), "<id>:thumb"
//   ann   — annotations {id, items:{}, tomb:{}, updated, dirty, serverUpdated}
//   kv    — small settings (last page per piece, etc.)
//   folders  — {id, name, parent, created, updated, deleted}
//   programs — {id, name, items:[{id, doc, from, to}], created, updated, deleted}
//   (folders/programs also carry a local-only "synced" stamp)

export const REC_KINDS = ['folders', 'programs'];
let db = null;
let dbName = null;

function req(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export async function openStore(profileKey) {
  if (db) { db.close(); db = null; }
  dbName = 'musicstand:' + profileKey;
  const r = indexedDB.open(dbName, 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    if (!d.objectStoreNames.contains('ann')) d.createObjectStore('ann', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
    for (const k of REC_KINDS) if (!d.objectStoreNames.contains(k)) d.createObjectStore(k, { keyPath: 'id' });
  };
  db = await req(r);
  if (navigator.storage && navigator.storage.persist) navigator.storage.persist().catch(() => {});
  return db;
}

export async function deleteStore(profileKey) {
  const name = 'musicstand:' + profileKey;
  if (db && dbName === name) { db.close(); db = null; }
  await req(indexedDB.deleteDatabase(name)).catch(() => {});
}

function tx(store, mode = 'readonly') { return db.transaction(store, mode).objectStore(store); }

export const getDocs = async () => (await req(tx('docs').getAll())).filter(Boolean);
export const getDoc = (id) => req(tx('docs').get(id));
export const putDoc = (doc) => req(tx('docs', 'readwrite').put(doc));
export const removeDoc = (id) => req(tx('docs', 'readwrite').delete(id));

export const getBlob = (key) => req(tx('blobs').get(key));
export const putBlob = (key, blob) => req(tx('blobs', 'readwrite').put(blob, key));
export const deleteBlob = (key) => req(tx('blobs', 'readwrite').delete(key));
export async function deleteBlobs(id) {
  const s = tx('blobs', 'readwrite');
  const range = IDBKeyRange.bound(id + ':', id + ':￿');
  await req(s.delete(range));
}
export async function blobKeys(id) {
  return req(tx('blobs').getAllKeys(IDBKeyRange.bound(id + ':', id + ':￿')));
}

export async function getAnn(id) {
  return (await req(tx('ann').get(id))) || { id, items: {}, tomb: {}, updated: 0, dirty: false, serverUpdated: 0 };
}
export const putAnn = (a) => req(tx('ann', 'readwrite').put(a));
export const removeAnn = (id) => req(tx('ann', 'readwrite').delete(id));

export const kvGet = (k) => req(tx('kv').get(k));
export const kvSet = (k, v) => req(tx('kv', 'readwrite').put(v, k));

// Merge two annotation sets. Items never change once drawn, so a union of items
// minus a union of deletions loses nothing when two devices were used offline.
export function mergeAnn(a, b) {
  const items = { ...(a.items || {}), ...(b.items || {}) };
  const tomb = { ...(a.tomb || {}), ...(b.tomb || {}) };
  for (const k of Object.keys(tomb)) delete items[k];
  return { items, tomb };
}

// ---------- folders & programs ----------
export const getRecs = async (kind) => (await req(tx(kind).getAll())).filter(Boolean);
export const getRec = (kind, id) => req(tx(kind).get(id));
export const putRec = (kind, rec) => req(tx(kind, 'readwrite').put(rec));
export const removeRec = (kind, id) => req(tx(kind, 'readwrite').delete(id));

// Copy everything from one profile's database into the currently open one
// (used when someone who started "on this device" connects an account).
export async function copyProfileInto(fromKey) {
  const name = 'musicstand:' + fromKey;
  if (name === dbName) return 0;
  const r = indexedDB.open(name, 2);
  r.onupgradeneeded = () => {
    const d = r.result;
    for (const k of ['docs', 'ann', ...REC_KINDS]) if (!d.objectStoreNames.contains(k)) d.createObjectStore(k, { keyPath: 'id' });
    for (const k of ['blobs', 'kv']) if (!d.objectStoreNames.contains(k)) d.createObjectStore(k);
  };
  const src = await req(r);
  const read = (store) => new Promise((res, rej) => {
    const out = [];
    const c = src.transaction(store).objectStore(store).openCursor();
    c.onsuccess = () => { const cur = c.result; if (!cur) return res(out); out.push([cur.key, cur.value]); cur.continue(); };
    c.onerror = () => rej(c.error);
  });
  let n = 0;
  for (const [, d] of await read('docs')) { if (d.deleted) continue; await putDoc({ ...d, uploadedRev: 0 }); n++; }
  for (const [k, b] of await read('blobs')) await putBlob(k, b);
  for (const [, a] of await read('ann')) await putAnn({ ...a, dirty: true, serverUpdated: 0 });
  for (const kind of REC_KINDS) for (const [, rec] of await read(kind)) await putRec(kind, { ...rec, synced: 0 });
  for (const [k, v] of await read('kv')) await kvSet(k, v);
  src.close();
  return n;
}

export async function profileHasMusic(key) {
  const dbs = indexedDB.databases ? await indexedDB.databases() : null;
  if (dbs && !dbs.some((d) => d.name === 'musicstand:' + key)) return false;
  const r = indexedDB.open('musicstand:' + key);
  let created = false;
  r.onupgradeneeded = () => { created = true; };
  const d = await req(r);
  let n = 0;
  if (!created && d.objectStoreNames.contains('docs')) n = (await req(d.transaction('docs').objectStore('docs').count()));
  d.close();
  if (created) await req(indexedDB.deleteDatabase('musicstand:' + key)).catch(() => {});
  return n > 0;
}
