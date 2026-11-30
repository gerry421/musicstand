// Where an account's music is kept. Both backends offer the same small interface,
// so the sync engine doesn't care which one it's talking to.
import { api } from './api.js';
import { DriveBackend } from './drive.js';

export class ServerBackend {
  constructor(session) { this.session = session; }
  get name() { return 'MusicStand server'; }
  state() { return api('/api/state', { session: this.session }); }
  getMeta(id) { return api(`/api/docs/${id}/meta`, { session: this.session }); }
  putMeta(meta) { return api(`/api/docs/${meta.id}/meta`, { method: 'PUT', body: meta, session: this.session }); }
  getBlob(id, name) { return api(`/api/docs/${id}/blob/${name}`, { session: this.session, timeout: 600000 }); }
  putBlob(id, name, blob) { return api(`/api/docs/${id}/blob/${name}`, { method: 'PUT', body: blob, session: this.session, timeout: 600000 }); }
  putAnn(id, ann) { return api(`/api/docs/${id}/ann`, { method: 'PUT', body: { items: ann.items, tomb: ann.tomb }, session: this.session }); }
  getRec(kind, id) { return api(`/api/recs/${kind}/${id}`, { session: this.session }); }
  putRec(kind, rec) { const { synced, ...clean } = rec; return api(`/api/recs/${kind}/${rec.id}`, { method: 'PUT', body: clean, session: this.session }); }
}

export function backendFor(session) {
  if (!session || session.local) return null;
  if (session.mode === 'drive') return new DriveBackend(session);
  return new ServerBackend(session);
}
