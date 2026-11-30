import { DEFAULT_SERVER, STATIC_HOSTS } from './config.js';
// Talks to the MusicStand server (accounts + sync). The server is normally the same
// site the app was loaded from; a different address can be set on the sign-in screen.

const SESSION_KEY = 'musicstand.session';

export function getSession() {
  try { return JSON.parse(localStorage.getItem(SESSION_KEY)) || null; } catch { return null; }
}
export function setSession(s) {
  if (s) localStorage.setItem(SESSION_KEY, JSON.stringify(s));
  else localStorage.removeItem(SESSION_KEY);
}
export function profileKey(s = getSession()) {
  if (!s || s.local) return 'local';
  if (s.mode === 'drive') return `${s.user.username}@drive`;
  let host = s.server || location.host;
  try { host = new URL(s.server || location.origin).host; } catch {}
  return `${s.user.username}@${host}`;
}

// True when the app is served as static files only (GitHub Pages, also under our
// own domain), with no server behind it.
export const STATIC_HOST = /\.github\.io$/i.test(location.hostname) || STATIC_HOSTS.includes(location.hostname);

export function defaultServer() {
  if (STATIC_HOST) return DEFAULT_SERVER || '';
  if (location.protocol === 'http:' || location.protocol === 'https:') return location.origin;
  return '';
}

export class ApiError extends Error {
  constructor(status, msg) { super(msg); this.status = status; }
}

export async function api(path, { method = 'GET', body, raw = false, session = getSession(), server, timeout = 60000 } = {}) {
  const base = (server ?? session?.server ?? defaultServer()).replace(/\/$/, '');
  const headers = {};
  if (session?.token) headers.Authorization = 'Bearer ' + session.token;
  let payload = body;
  if (body && !(body instanceof Blob) && !(body instanceof ArrayBuffer)) {
    headers['Content-Type'] = 'application/json';
    payload = JSON.stringify(body);
  } else if (body instanceof Blob) {
    headers['Content-Type'] = body.type || 'application/octet-stream';
  }
  const ctl = new AbortController();
  const t = setTimeout(() => ctl.abort(), timeout);
  let r;
  try {
    r = await fetch(base + path, { method, headers, body: payload, signal: ctl.signal, cache: 'no-store' });
  } catch (e) {
    throw new ApiError(0, 'Cannot reach the server');
  } finally { clearTimeout(t); }
  if (!r.ok) {
    let msg = r.statusText;
    try { msg = (await r.json()).error || msg; } catch {}
    throw new ApiError(r.status, msg);
  }
  if (raw) return r;
  const ct = r.headers.get('Content-Type') || '';
  return ct.includes('json') ? r.json() : r.blob();
}
