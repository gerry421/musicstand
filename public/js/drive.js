// Google Drive storage. Each person signs in with their own Google account; the app
// keeps everything in a "MusicStand" folder in their Drive:
//   MusicStand/Music/     the pieces themselves, as normal PDFs you can open anywhere
//   MusicStand/App data/  small JSON files: piece details, markings, folders, programs
// It asks only for the "drive.file" permission, so it can see the files it made and
// nothing else in anyone's Drive.
import { GOOGLE_CLIENT_ID, GOOGLE_AUTH_URL, DRIVE_API, DRIVE_UPLOAD } from './config.js';
import { ApiError } from './api.js';
import { mergeAnn } from './store.js';

export const driveAvailable = () => !!GOOGLE_CLIENT_ID;
const SCOPE = 'https://www.googleapis.com/auth/drive.file';
const FOLDER = 'application/vnd.google-apps.folder';
const PENDING = 'musicstand.googleAuth';

function redirectUri() {
  return location.origin + location.pathname.replace(/index\.html$/, '');
}

// Leaves the app for Google's sign-in page; Google sends the person back here.
export function startGoogleSignIn({ email = '', purpose = 'signin' } = {}) {
  const state = crypto.getRandomValues(new Uint32Array(4)).join('-');
  localStorage.setItem(PENDING, JSON.stringify({ state, purpose, at: Date.now() }));
  const p = new URLSearchParams({
    client_id: GOOGLE_CLIENT_ID,
    redirect_uri: redirectUri(),
    response_type: 'token',
    scope: SCOPE,
    include_granted_scopes: 'true',
    state,
  });
  if (email) p.set('login_hint', email);
  else p.set('prompt', 'select_account');
  location.assign(GOOGLE_AUTH_URL + '?' + p);
}

// Called at start-up. If we've just come back from Google, returns
// {token, exp, purpose} or {error}; otherwise null.
export function takeGoogleRedirect() {
  const h = location.hash.startsWith('#') ? new URLSearchParams(location.hash.slice(1)) : null;
  if (!h || !(h.has('access_token') || h.has('error'))) return null;
  history.replaceState(null, '', location.pathname + location.search);
  let pending = null;
  try { pending = JSON.parse(localStorage.getItem(PENDING)); } catch {}
  localStorage.removeItem(PENDING);
  if (h.has('error')) return { error: h.get('error') === 'access_denied' ? 'Google sign-in was cancelled.' : 'Google sign-in failed: ' + h.get('error') };
  if (!pending || pending.state !== h.get('state')) return { error: 'That sign-in link was not started here. Please try again.' };
  if (!(h.get('scope') || SCOPE).includes('drive.file')) return { error: 'MusicStand needs permission to keep its files in your Google Drive. Please try again and allow it.' };
  return { token: h.get('access_token'), exp: Date.now() + (+h.get('expires_in') || 3600) * 1000 - 60000, purpose: pending.purpose };
}

export async function whoAmI(token) {
  const r = await fetch(DRIVE_API + '/about?fields=user(emailAddress,displayName)', { headers: { Authorization: 'Bearer ' + token } });
  if (!r.ok) throw new ApiError(r.status, 'Could not read your Google account');
  const { user } = await r.json();
  return { username: user.emailAddress, display: (user.displayName || user.emailAddress).split(' ')[0], email: user.emailAddress };
}

// ---------------------------------------------------------------------------
export class DriveBackend {
  constructor(session) {
    this.session = session;
    this.ids = null; // "kind:id[:blob]" -> Drive file id
    this.folders = null;
  }

  get name() { return 'Google Drive'; }

  async req(url, { method = 'GET', headers = {}, body, raw = false } = {}) {
    if (!this.session.token || Date.now() > (this.session.exp || 0)) throw new ApiError(401, 'Google sign-in has expired');
    let r;
    try {
      r = await fetch(url, { method, headers: { Authorization: 'Bearer ' + this.session.token, ...headers }, body, cache: 'no-store' });
    } catch { throw new ApiError(0, 'Can’t reach Google Drive'); }
    if (r.status === 401) throw new ApiError(401, 'Google sign-in has expired');
    if (!r.ok) {
      let msg = r.statusText;
      try { msg = (await r.json()).error?.message || msg; } catch {}
      throw new ApiError(r.status, 'Google Drive: ' + msg);
    }
    if (raw) return r;
    return r.status === 204 ? null : r.json();
  }

  async list(q, fields = 'id,name,appProperties') {
    const out = [];
    let pageToken = '';
    do {
      const p = new URLSearchParams({ q, fields: `nextPageToken,files(${fields})`, pageSize: '1000', spaces: 'drive' });
      if (pageToken) p.set('pageToken', pageToken);
      const r = await this.req(`${DRIVE_API}/files?${p}`);
      out.push(...(r.files || []));
      pageToken = r.nextPageToken || '';
    } while (pageToken);
    return out;
  }

  async ensureFolders() {
    if (this.folders) return this.folders;
    const find = async (name, parent, tag) => {
      const q = `mimeType='${FOLDER}' and trashed=false and appProperties has { key='ms' and value='${tag}' }` + (parent ? ` and '${parent}' in parents` : '');
      const hit = (await this.list(q, 'id,name'))[0];
      if (hit) return hit.id;
      const meta = { name, mimeType: FOLDER, appProperties: { ms: tag }, ...(parent ? { parents: [parent] } : {}) };
      const r = await this.req(`${DRIVE_API}/files?fields=id`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(meta) });
      return r.id;
    };
    const root = await find('MusicStand', null, 'root');
    const music = await find('Music', root, 'music');
    const data = await find('App data', root, 'data');
    this.folders = { root, music, data };
    return this.folders;
  }

  // Upload (create or replace) one file.
  async upload(key, { name, parent, appProperties, blob }) {
    const existing = this.ids && this.ids.get(key);
    const meta = { name, appProperties };
    if (!existing) meta.parents = [parent];
    const boundary = 'ms' + Math.random().toString(36).slice(2);
    const body = new Blob([
      `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n`, JSON.stringify(meta),
      `\r\n--${boundary}\r\nContent-Type: ${blob.type || 'application/octet-stream'}\r\n\r\n`, blob,
      `\r\n--${boundary}--`,
    ]);
    const url = existing
      ? `${DRIVE_UPLOAD}/files/${existing}?uploadType=multipart&fields=id`
      : `${DRIVE_UPLOAD}/files?uploadType=multipart&fields=id`;
    const r = await this.req(url, { method: existing ? 'PATCH' : 'POST', headers: { 'Content-Type': `multipart/related; boundary=${boundary}` }, body });
    this.ids.set(key, r.id);
    return r.id;
  }

  async download(key, as = 'json') {
    const id = this.ids && this.ids.get(key);
    if (!id) throw new ApiError(404, 'Not found in Drive');
    const r = await this.req(`${DRIVE_API}/files/${id}?alt=media`, { raw: true });
    return as === 'json' ? r.json() : r.blob();
  }

  async trash(key) {
    const id = this.ids.get(key);
    if (!id) return;
    await this.req(`${DRIVE_API}/files/${id}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ trashed: true }) });
    this.ids.delete(key);
  }

  // Everything the sync needs to compare, read from file properties (no downloads).
  async state() {
    const f = await this.ensureFolders();
    const files = await this.list(`trashed=false and ('${f.data}' in parents or '${f.music}' in parents)`);
    this.ids = new Map();
    const docs = {}, recs = { folders: {}, programs: {} };
    for (const file of files) {
      const a = file.appProperties || {};
      if (!a.ms || !a.id) continue;
      if (a.ms === 'meta') {
        this.ids.set('meta:' + a.id, file.id);
        docs[a.id] = { ...(docs[a.id] || {}), updated: +a.u || 0, rev: +a.r || 1, deleted: a.del === '1', title: file.name };
      } else if (a.ms === 'ann') {
        this.ids.set('ann:' + a.id, file.id);
        docs[a.id] = { ...(docs[a.id] || {}), annUpdated: +a.u || 0 };
      } else if (a.ms === 'blob') {
        this.ids.set(`blob:${a.id}:${a.b}`, file.id);
      } else if (a.ms === 'rec' && recs[a.k]) {
        this.ids.set(`rec:${a.k}:${a.id}`, file.id);
        recs[a.k][a.id] = { updated: +a.u || 0, deleted: a.del === '1' };
      }
    }
    // a piece whose details file is missing (half-uploaded) is treated as absent
    for (const id of Object.keys(docs)) if (!this.ids.has('meta:' + id)) delete docs[id];
    return { docs, recs };
  }

  getMeta(id) { return this.download('meta:' + id); }

  async putMeta(meta) {
    const f = await this.ensureFolders();
    await this.upload('meta:' + meta.id, {
      name: `${meta.id}.json`, parent: f.data,
      appProperties: { ms: 'meta', id: meta.id, u: String(meta.updated || 0), r: String(meta.rev || 1), del: meta.deleted ? '1' : '0' },
      blob: new Blob([JSON.stringify(meta)], { type: 'application/json' }),
    });
    const srcKey = `blob:${meta.id}:src`;
    if (meta.deleted) {
      for (const k of [...this.ids.keys()]) if (k.startsWith(`blob:${meta.id}:`) || k === 'ann:' + meta.id) await this.trash(k);
    } else if (this.ids.has(srcKey)) {
      // keep the PDF's name in Drive matching the title
      const name = fileName(meta);
      await this.req(`${DRIVE_API}/files/${this.ids.get(srcKey)}?fields=id`, { method: 'PATCH', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ name }) }).catch(() => {});
    }
    return meta;
  }

  getBlob(id, name) { return this.download(`blob:${id}:${name}`, 'blob'); }

  async putBlob(id, name, blob, meta) {
    const f = await this.ensureFolders();
    const isSrc = name === 'src';
    await this.upload(`blob:${id}:${name}`, {
      name: isSrc ? fileName(meta) : `${id}.${name}`,
      parent: isSrc ? f.music : f.data,
      appProperties: { ms: 'blob', id, b: name },
      blob,
    });
  }

  async putAnn(id, local) {
    const f = await this.ensureFolders();
    let remote = { items: {}, tomb: {}, updated: 0 };
    if (this.ids.has('ann:' + id)) { try { remote = await this.download('ann:' + id); } catch (e) { if (e.status !== 404) throw e; } }
    const m = mergeAnn(remote, local);
    const changed = Object.keys(m.items).length !== Object.keys(remote.items || {}).length || Object.keys(m.tomb).length !== Object.keys(remote.tomb || {}).length;
    const out = { items: m.items, tomb: m.tomb, updated: changed || !remote.updated ? Date.now() : remote.updated };
    if (changed || !this.ids.has('ann:' + id)) {
      await this.upload('ann:' + id, {
        name: `${id}.ann.json`, parent: f.data,
        appProperties: { ms: 'ann', id, u: String(out.updated) },
        blob: new Blob([JSON.stringify(out)], { type: 'application/json' }),
      });
    }
    return out;
  }

  getRec(kind, id) { return this.download(`rec:${kind}:${id}`); }

  async putRec(kind, rec) {
    const f = await this.ensureFolders();
    const { synced, ...clean } = rec;
    await this.upload(`rec:${kind}:${rec.id}`, {
      name: `${kind}-${rec.id}.json`, parent: f.data,
      appProperties: { ms: 'rec', k: kind, id: rec.id, u: String(rec.updated || 0), del: rec.deleted ? '1' : '0' },
      blob: new Blob([JSON.stringify(clean)], { type: 'application/json' }),
    });
  }
}

function fileName(meta) {
  const ext = { pdf: 'pdf', musicxml: 'musicxml', mxl: 'mxl', midi: 'mid' }[meta.srcType] || 'bin';
  const safe = String(meta.title || 'Untitled').replace(/[\\/:*?"<>|]+/g, '-').slice(0, 120);
  return `${safe}.${ext}`;
}
