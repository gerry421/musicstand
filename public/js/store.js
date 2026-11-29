// Local storage (IndexedDB). Each person/profile gets its own database, so a shared
// Chromebook keeps everyone's music and markings separate.
//
// stores:
//   docs  — piece metadata  {id, title, kind, srcType, srcName, pageCount, pages:[{w,h}], created, updated, deleted, uploaded}
//   blobs — binary data keyed "<id>:src" (original file), "<id>:p<N>" (page image / rendered SVG), "<id>:thumb"
//   ann   — annotations {id, items:{}, tomb:{}, updated, dirty, serverUpdated}
//   kv    — small settings (last page per piece, etc.)

let db = null;
let dbName = null;

function req(r) {
  return new Promise((res, rej) => { r.onsuccess = () => res(r.result); r.onerror = () => rej(r.error); });
}

export async function openStore(profileKey) {
  if (db) { db.close(); db = null; }
  dbName = 'musicstand:' + profileKey;
  const r = indexedDB.open(dbName, 1);
  r.onupgradeneeded = () => {
    const d = r.result;
    if (!d.objectStoreNames.contains('docs')) d.createObjectStore('docs', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('blobs')) d.createObjectStore('blobs');
    if (!d.objectStoreNames.contains('ann')) d.createObjectStore('ann', { keyPath: 'id' });
    if (!d.objectStoreNames.contains('kv')) d.createObjectStore('kv');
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
