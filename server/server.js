#!/usr/bin/env node
// MusicStand server: serves the web app and stores each person's library.
// Uses only Node's standard library (Node 18+). No database: plain files under DATA_DIR.
//
//   PORT=8090 DATA_DIR=/var/lib/musicstand node server.js
//
// Layout of DATA_DIR:
//   users.json      [{id, username, display, admin, salt, hash, created}]
//   sessions.json   {token: {userId, created, seen}}
//   u/<userId>/<docId>/meta.json, ann.json, blob-<name>
'use strict';
const http = require('http');
const fs = require('fs');
const fsp = fs.promises;
const path = require('path');
const crypto = require('crypto');

const PORT = +(process.env.PORT || 8090);
const HOST = process.env.HOST || '0.0.0.0';
const DATA = path.resolve(process.env.DATA_DIR || path.join(__dirname, 'data'));
const PUBLIC = path.resolve(process.env.PUBLIC_DIR || path.join(__dirname, '..', 'public'));
const MAX_UPLOAD = +(process.env.MAX_UPLOAD_MB || 300) * 1024 * 1024;
const SESSION_DAYS = +(process.env.SESSION_DAYS || 365);
// Play Along: a PlayAlong server (reads the notes and plays them) this server can
// hand pieces to, e.g. http://playalong:8000 on the same Docker network. Unset = off.
const PLAYALONG_URL = (process.env.PLAYALONG_URL || '').replace(/\/$/, '');
const PLAYALONG_PUBLIC = (process.env.PLAYALONG_PUBLIC || PLAYALONG_URL).replace(/\/$/, '');

fs.mkdirSync(path.join(DATA, 'u'), { recursive: true });

// ---------- tiny JSON file store with serialised writes ----------
const locks = new Map();
function withLock(key, fn) {
  const prev = locks.get(key) || Promise.resolve();
  const next = prev.then(fn, fn);
  locks.set(key, next.catch(() => {}));
  return next;
}
async function readJSON(file, dflt) {
  try { return JSON.parse(await fsp.readFile(file, 'utf8')); } catch (e) { if (e.code === 'ENOENT') return dflt; throw e; }
}
async function writeJSON(file, data) {
  const tmp = file + '.' + process.pid + '.' + crypto.randomBytes(4).toString('hex') + '.tmp';
  await fsp.writeFile(tmp, JSON.stringify(data));
  await fsp.rename(tmp, file);
}
const USERS = path.join(DATA, 'users.json');
let sessionCache = null;
const SESSIONS = path.join(DATA, 'sessions.json');

// ---------- passwords & sessions ----------
function hashPw(pw, salt) { return crypto.scryptSync(pw, salt, 64).toString('hex'); }
function checkPw(user, pw) {
  const h = Buffer.from(hashPw(pw, user.salt), 'hex');
  const want = Buffer.from(user.hash, 'hex');
  return h.length === want.length && crypto.timingSafeEqual(h, want);
}
const publicUser = (u) => ({ id: u.id, username: u.username, display: u.display || u.username, admin: !!u.admin });
const validName = (s) => typeof s === 'string' && /^[a-z0-9._-]{2,32}$/i.test(s);
const validId = (s) => /^[A-Za-z0-9_-]{1,64}$/.test(s);
const validBlob = (s) => /^[a-z0-9]{1,16}$/.test(s);

async function newSession(userId) {
  const token = crypto.randomBytes(32).toString('base64url');
  await withLock(SESSIONS, async () => {
    const s = await readJSON(SESSIONS, {});
    s[token] = { userId, created: Date.now(), seen: Date.now() };
    await writeJSON(SESSIONS, s);
  });
  sessionCache = null;
  return token;
}

async function authUser(req) {
  const m = /^Bearer\s+(.+)$/.exec(req.headers.authorization || '');
  if (!m) return null;
  if (!sessionCache || Date.now() - sessionCache.at > 5000) sessionCache = { at: Date.now(), s: await readJSON(SESSIONS, {}) };
  const sess = sessionCache.s[m[1]];
  if (!sess || Date.now() - sess.created > SESSION_DAYS * 864e5) return null;
  const users = await readJSON(USERS, []);
  const u = users.find((x) => x.id === sess.userId);
  if (!u) return null;
  u._token = m[1];
  return u;
}

// login throttling
const fails = new Map();
function throttled(ip) {
  const f = fails.get(ip);
  return f && f.n >= 8 && Date.now() - f.at < 10 * 60e3;
}
function failed(ip) {
  const f = fails.get(ip) || { n: 0, at: Date.now() };
  if (Date.now() - f.at > 10 * 60e3) { f.n = 0; f.at = Date.now(); }
  f.n++; fails.set(ip, f);
}

// ---------- annotations merge (same rule as the app) ----------
function mergeAnn(a, b) {
  const items = { ...(a.items || {}), ...(b.items || {}) };
  const tomb = { ...(a.tomb || {}), ...(b.tomb || {}) };
  for (const k of Object.keys(tomb)) delete items[k];
  return { items, tomb };
}

// ---------- http helpers ----------
function send(res, code, body, headers = {}) {
  const isBuf = Buffer.isBuffer(body);
  const data = isBuf ? body : JSON.stringify(body ?? {});
  res.writeHead(code, { 'Content-Type': isBuf ? 'application/octet-stream' : 'application/json', 'Cache-Control': 'no-store', ...headers });
  res.end(data);
}
const err = (res, code, msg) => send(res, code, { error: msg });

function readBody(req, limit = MAX_UPLOAD) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    req.on('data', (c) => {
      size += c.length;
      if (size > limit) { reject(Object.assign(new Error('Upload too large'), { status: 413 })); req.destroy(); return; }
      chunks.push(c);
    });
    req.on('end', () => resolve(Buffer.concat(chunks)));
    req.on('error', reject);
  });
}
async function readJSONBody(req) {
  const b = await readBody(req, 50 * 1024 * 1024);
  try { return JSON.parse(b.toString('utf8') || '{}'); } catch { throw Object.assign(new Error('Bad JSON'), { status: 400 }); }
}

const userDir = (u) => path.join(DATA, 'u', u.id);
const docDir = (u, id) => path.join(userDir(u), id);

async function listState(u) {
  const dir = userDir(u);
  const out = {};
  let ids = [];
  try { ids = await fsp.readdir(dir); } catch {}
  for (const id of ids) {
    if (id.startsWith('_')) continue;
    const meta = await readJSON(path.join(dir, id, 'meta.json'), null);
    if (!meta) continue;
    const ann = await readJSON(path.join(dir, id, 'ann.json'), null);
    out[id] = { updated: meta.updated || 0, rev: meta.rev || 1, deleted: !!meta.deleted, annUpdated: ann ? ann.updated : 0, title: meta.title };
  }
  return out;
}

const REC_KINDS = ['folders', 'programs'];
async function listRecs(u) {
  const out = {};
  for (const kind of REC_KINDS) {
    out[kind] = {};
    const dir = path.join(userDir(u), '_recs', kind);
    let files = [];
    try { files = await fsp.readdir(dir); } catch {}
    for (const f of files) {
      if (!f.endsWith('.json')) continue;
      const r = await readJSON(path.join(dir, f), null);
      if (r) out[kind][r.id] = { updated: r.updated || 0, deleted: !!r.deleted };
    }
  }
  return out;
}

async function copyDoc(fromUser, toUser, id, withAnn) {
  const src = docDir(fromUser, id);
  const meta = await readJSON(path.join(src, 'meta.json'), null);
  if (!meta || meta.deleted) throw Object.assign(new Error('Not found'), { status: 404 });
  const nid = crypto.randomBytes(10).toString('base64url');
  const dst = docDir(toUser, nid);
  await fsp.mkdir(dst, { recursive: true });
  for (const f of await fsp.readdir(src)) {
    if (f.startsWith('blob-')) await fsp.copyFile(path.join(src, f), path.join(dst, f));
  }
  const now = Date.now();
  await writeJSON(path.join(dst, 'meta.json'), { ...meta, id: nid, created: now, updated: now, folder: null, from: fromUser.display || fromUser.username });
  if (withAnn) {
    const ann = await readJSON(path.join(src, 'ann.json'), null);
    if (ann) await writeJSON(path.join(dst, 'ann.json'), { items: Object.fromEntries(Object.values(ann.items || {}).map((it) => [it.id, it])), tomb: {}, updated: now });
  }
  return nid;
}

// ---------- API ----------
async function handleApi(req, res, url) {
  const parts = url.pathname.split('/').filter(Boolean).slice(1); // after 'api'
  const ip = req.headers['x-forwarded-for']?.split(',')[0].trim() || req.socket.remoteAddress;
  const M = req.method;

  if (parts[0] === 'status' && M === 'GET') {
    const users = await readJSON(USERS, []);
    return send(res, 200, { ok: true, hasUsers: users.length > 0, version: '1.1.0', playalong: !!PLAYALONG_URL });
  }

  if ((parts[0] === 'login' || parts[0] === 'setup') && M === 'POST') {
    if (throttled(ip)) return err(res, 429, 'Too many tries. Wait a few minutes.');
    const { username, password } = await readJSONBody(req);
    if (parts[0] === 'setup') {
      return withLock(USERS, async () => {
        const users = await readJSON(USERS, []);
        if (users.length) return err(res, 403, 'Already set up');
        if (!validName(username)) return err(res, 400, 'Names can use letters, numbers, dots and dashes (2–32 characters)');
        if (!password || password.length < 6) return err(res, 400, 'Password must be at least 6 characters');
        const salt = crypto.randomBytes(16).toString('hex');
        const u = { id: crypto.randomBytes(8).toString('hex'), username: username.toLowerCase(), display: username.charAt(0).toUpperCase() + username.slice(1), admin: true, salt, hash: hashPw(password, salt), created: Date.now() };
        await writeJSON(USERS, [u]);
        return send(res, 200, { token: await newSession(u.id), user: publicUser(u) });
      });
    }
    const users = await readJSON(USERS, []);
    const u = users.find((x) => x.username === String(username || '').toLowerCase().trim());
    if (!u || !checkPw(u, String(password || ''))) { failed(ip); return err(res, 401, 'Wrong name or password'); }
    return send(res, 200, { token: await newSession(u.id), user: publicUser(u) });
  }

  const me = await authUser(req);
  if (!me) return err(res, 401, 'Please sign in');

  if (parts[0] === 'logout' && M === 'POST') {
    await withLock(SESSIONS, async () => { const s = await readJSON(SESSIONS, {}); delete s[me._token]; await writeJSON(SESSIONS, s); });
    sessionCache = null;
    return send(res, 200, { ok: true });
  }
  if (parts[0] === 'me' && !parts[1] && M === 'GET') return send(res, 200, { user: publicUser(me) });
  if (parts[0] === 'me' && parts[1] === 'password' && M === 'POST') {
    const b = await readJSONBody(req);
    if (!checkPw(me, String(b.old || ''))) return err(res, 403, 'Current password is wrong');
    if (!b.new || b.new.length < 6) return err(res, 400, 'Password must be at least 6 characters');
    await withLock(USERS, async () => {
      const users = await readJSON(USERS, []);
      const u = users.find((x) => x.id === me.id);
      u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPw(b.new, u.salt);
      await writeJSON(USERS, users);
    });
    return send(res, 200, { ok: true });
  }

  // people
  if (parts[0] === 'users') {
    if (M === 'GET' && !parts[1]) {
      const users = await readJSON(USERS, []);
      return send(res, 200, { users: users.map(publicUser) });
    }
    if (!me.admin) return err(res, 403, 'Only an administrator can do that');
    if (M === 'POST' && !parts[1]) {
      const b = await readJSONBody(req);
      if (!validName(b.username)) return err(res, 400, 'Names can use letters, numbers, dots and dashes (2–32 characters)');
      if (!b.password || b.password.length < 6) return err(res, 400, 'Password must be at least 6 characters');
      return withLock(USERS, async () => {
        const users = await readJSON(USERS, []);
        if (users.some((x) => x.username === b.username.toLowerCase())) return err(res, 409, 'That name is taken');
        const salt = crypto.randomBytes(16).toString('hex');
        const u = { id: crypto.randomBytes(8).toString('hex'), username: b.username.toLowerCase(), display: (b.display || b.username).slice(0, 60), admin: !!b.admin, salt, hash: hashPw(b.password, salt), created: Date.now() };
        users.push(u);
        await writeJSON(USERS, users);
        return send(res, 200, { user: publicUser(u) });
      });
    }
    if (parts[1] && parts[2] === 'password' && M === 'POST') {
      const b = await readJSONBody(req);
      if (!b.password || b.password.length < 6) return err(res, 400, 'Password must be at least 6 characters');
      return withLock(USERS, async () => {
        const users = await readJSON(USERS, []);
        const u = users.find((x) => x.id === parts[1]);
        if (!u) return err(res, 404, 'No such person');
        u.salt = crypto.randomBytes(16).toString('hex'); u.hash = hashPw(b.password, u.salt);
        await writeJSON(USERS, users);
        return send(res, 200, { ok: true });
      });
    }
    if (parts[1] && M === 'DELETE') {
      if (parts[1] === me.id) return err(res, 400, 'You can’t remove yourself');
      return withLock(USERS, async () => {
        const users = await readJSON(USERS, []);
        const u = users.find((x) => x.id === parts[1]);
        if (!u) return err(res, 404, 'No such person');
        await writeJSON(USERS, users.filter((x) => x.id !== u.id));
        await fsp.rm(userDir(u), { recursive: true, force: true });
        await withLock(SESSIONS, async () => {
          const s = await readJSON(SESSIONS, {});
          for (const [t, v] of Object.entries(s)) if (v.userId === u.id) delete s[t];
          await writeJSON(SESSIONS, s);
        });
        sessionCache = null;
        return send(res, 200, { ok: true });
      });
    }
    return err(res, 404, 'Not found');
  }

  if (parts[0] === 'state' && M === 'GET') return send(res, 200, { docs: await listState(me), recs: await listRecs(me) });

  // folders & programs: small JSON records, newest change wins
  if (parts[0] === 'recs' && REC_KINDS.includes(parts[1]) && parts[2]) {
    const kind = parts[1], id = parts[2];
    if (!validId(id)) return err(res, 400, 'Bad id');
    const dir = path.join(userDir(me), '_recs', kind);
    const file = path.join(dir, id + '.json');
    if (M === 'GET') { const r = await readJSON(file, null); return r ? send(res, 200, r) : err(res, 404, 'Not found'); }
    if (M === 'PUT') {
      const rec = await readJSONBody(req);
      rec.id = id;
      return withLock(file, async () => {
        await fsp.mkdir(dir, { recursive: true });
        const old = await readJSON(file, null);
        if (old && (old.updated || 0) > (rec.updated || 0)) return send(res, 200, old);
        await writeJSON(file, rec);
        return send(res, 200, rec);
      });
    }
  }

  if (parts[0] === 'docs' && parts[1]) {
    const id = parts[1];
    if (!validId(id)) return err(res, 400, 'Bad id');
    const dir = docDir(me, id);
    const what = parts[2];
    // Play Along: send this person's own piece to PlayAlong to be read and played
    // ...and how PlayAlong is getting on with reading it. ?pages=3-4 (1-based) picks
    // which pages were sent; no pages = the whole piece.
    const paPages = () => {
      const m = /^(\d{1,4})(?:-(\d{1,4}))?$/.exec(url.searchParams.get('pages') || '');
      if (!m) return null;
      const a = +m[1], z = +(m[2] || m[1]);
      return a >= 1 && z >= a ? { a, z, key: a === z ? String(a) : `${a}-${z}` } : null;
    };
    const paCache = async (file) => {
      const c = await readJSON(file, null);
      if (!c) return { sent: {} };
      if (c.sid) return { sent: { [`${c.rev}|all`]: { sid: c.sid, at: c.at } } }; // older single-entry form
      return c;
    };
    if (what === 'playalong' && M === 'GET') {
      if (!PLAYALONG_URL) return err(res, 404, 'Play Along isn’t set up on this server');
      const meta = await readJSON(path.join(dir, 'meta.json'), null);
      const pr = paPages();
      const cache = await paCache(path.join(dir, 'playalong.json'));
      const hit = meta && cache.sent[`${meta.rev || 1}|${pr ? pr.key : 'all'}`];
      if (!hit) return err(res, 404, 'Not sent to PlayAlong yet');
      try {
        const r = await fetch(`${PLAYALONG_URL}/api/scores/${hit.sid}/status`, { signal: AbortSignal.timeout(10000) });
        if (!r.ok) return err(res, 502, 'PlayAlong no longer has this piece. Tap Play Along again.');
        const st = await r.json();
        return send(res, 200, { sid: hit.sid, url: `${PLAYALONG_PUBLIC}/#/score/${hit.sid}`, status: st.status, progress: st.progress || 0, message: st.message || st.error || '' });
      } catch { return err(res, 502, 'PlayAlong isn’t reachable right now'); }
    }
    if (what === 'playalong' && M === 'POST') {
      if (!PLAYALONG_URL) return err(res, 404, 'Play Along isn’t set up on this server');
      const meta = await readJSON(path.join(dir, 'meta.json'), null);
      if (!meta || meta.deleted) return err(res, 404, 'Upload the piece first');
      const pr = paPages();
      const body = await readBody(req); // the chosen pages as a PDF, made by the app
      const cacheFile = path.join(dir, 'playalong.json');
      const key = `${meta.rev || 1}|${pr ? pr.key : 'all'}`;
      const urlFor = (sid) => `${PLAYALONG_PUBLIC}/#/score/${sid}`;
      const cache = await paCache(cacheFile);
      const hit = cache.sent[key];
      if (hit) {
        // already sent: reuse it if PlayAlong still has it and didn't fail
        try {
          const r = await fetch(`${PLAYALONG_URL}/api/scores/${hit.sid}/status`, { signal: AbortSignal.timeout(10000) });
          if (r.ok) { const st = await r.json(); if (st.status !== 'error') return send(res, 200, { sid: hit.sid, url: urlFor(hit.sid), reused: true }); }
        } catch { /* fall through and send again */ }
      }
      const ext = { pdf: 'pdf', musicxml: 'musicxml', mxl: 'mxl', midi: 'mid' };
      const safe = (meta.title || 'music').replace(/[^\w .-]+/g, '_').slice(0, 60);
      const files = [];
      if (pr && body.length && body.subarray(0, 5).toString() === '%PDF-') {
        files.push({ data: body, name: `${safe} p${pr.key}.pdf`, type: 'application/pdf' });
      } else if (meta.kind === 'images') {
        const from = pr ? pr.a - 1 : 0, to = pr ? Math.min(pr.z, meta.pageCount || 0) : (meta.pageCount || 0);
        for (let i = from; i < to; i++) {
          const f = path.join(dir, 'blob-p' + i);
          if (fs.existsSync(f)) files.push({ data: await fsp.readFile(f), name: `page${i + 1}.jpg`, type: 'image/jpeg' });
        }
      } else if (pr) {
        return err(res, 400, 'The chosen pages didn’t come through. Try again.');
      } else {
        const f = path.join(dir, 'blob-src');
        if (fs.existsSync(f)) files.push({ data: await fsp.readFile(f), name: `${safe}.${ext[meta.srcType] || 'pdf'}`, type: 'application/octet-stream' });
      }
      if (!files.length) return err(res, 409, 'This piece hasn’t finished uploading yet. Try again in a moment.');
      const fd = new FormData();
      for (const f of files) fd.append('files', new Blob([f.data], { type: f.type }), f.name);
      fd.append('title', (meta.title || 'Music') + (pr ? (pr.a === pr.z ? ` (p. ${pr.a})` : ` (pp. ${pr.a}–${pr.z})`) : ''));
      fd.append('engine', 'auto');
      let r;
      try { r = await fetch(`${PLAYALONG_URL}/api/scores`, { method: 'POST', body: fd, signal: AbortSignal.timeout(180000) }); }
      catch { return err(res, 502, 'PlayAlong isn’t reachable right now'); }
      if (!r.ok) { let m = r.statusText; try { m = (await r.json()).detail || m; } catch {} return err(res, 502, 'PlayAlong: ' + m); }
      const { id: sid } = await r.json();
      // keep the latest revision's entries only
      const sent = Object.fromEntries(Object.entries(cache.sent).filter(([k]) => k.startsWith(`${meta.rev || 1}|`)));
      sent[key] = { sid, at: Date.now() };
      await writeJSON(cacheFile, { sent });
      return send(res, 200, { sid, url: urlFor(sid), reused: false });
    }
    if (what === 'meta') {
      if (M === 'GET') {
        const m = await readJSON(path.join(dir, 'meta.json'), null);
        return m ? send(res, 200, m) : err(res, 404, 'Not found');
      }
      if (M === 'PUT') {
        const meta = await readJSONBody(req);
        meta.id = id;
        return withLock(dir, async () => {
          await fsp.mkdir(dir, { recursive: true });
          const old = await readJSON(path.join(dir, 'meta.json'), null);
          if (old && (old.updated || 0) > (meta.updated || 0) && (old.rev || 1) >= (meta.rev || 1)) return send(res, 200, old); // newer already stored
          await writeJSON(path.join(dir, 'meta.json'), meta);
          if (meta.deleted) {
            for (const f of await fsp.readdir(dir)) if (f !== 'meta.json') await fsp.rm(path.join(dir, f), { force: true });
          }
          return send(res, 200, meta);
        });
      }
    }
    if (what === 'ann') {
      const file = path.join(dir, 'ann.json');
      if (M === 'GET') return send(res, 200, (await readJSON(file, null)) || { items: {}, tomb: {}, updated: 0 });
      if (M === 'PUT') {
        const incoming = await readJSONBody(req);
        return withLock(file, async () => {
          if (!fs.existsSync(path.join(dir, 'meta.json'))) return err(res, 404, 'Upload the piece first');
          const cur = (await readJSON(file, null)) || { items: {}, tomb: {}, updated: 0 };
          const m = mergeAnn(cur, incoming);
          const changed = Object.keys(m.items).length !== Object.keys(cur.items).length || Object.keys(m.tomb).length !== Object.keys(cur.tomb).length;
          const out = { items: m.items, tomb: m.tomb, updated: changed ? Date.now() : cur.updated || Date.now() };
          if (changed || !cur.updated) await writeJSON(file, out);
          return send(res, 200, out);
        });
      }
    }
    if (what === 'blob' && parts[3]) {
      const name = parts[3];
      if (!validBlob(name)) return err(res, 400, 'Bad name');
      const file = path.join(dir, 'blob-' + name);
      if (M === 'GET') {
        try {
          const st = await fsp.stat(file);
          const type = (await readJSON(file + '.type', null)) || 'application/octet-stream';
          res.writeHead(200, { 'Content-Type': type, 'Content-Length': st.size, 'Cache-Control': 'no-store' });
          fs.createReadStream(file).pipe(res);
          return;
        } catch { return err(res, 404, 'Not found'); }
      }
      if (M === 'PUT') {
        const body = await readBody(req);
        await fsp.mkdir(dir, { recursive: true });
        const tmp = file + '.tmp';
        await fsp.writeFile(tmp, body);
        await fsp.rename(tmp, file);
        await writeJSON(file + '.type', String(req.headers['content-type'] || 'application/octet-stream').slice(0, 100));
        return send(res, 200, { ok: true, size: body.length });
      }
    }
    if (what === 'copy' && M === 'POST') {
      const b = await readJSONBody(req);
      const users = await readJSON(USERS, []);
      const to = users.find((x) => x.username === String(b.to || '').toLowerCase());
      if (!to) return err(res, 404, 'No such person');
      const nid = await withLock(docDir(to, '_copy'), () => copyDoc(me, to, id, !!b.annotations));
      return send(res, 200, { ok: true, id: nid });
    }
  }
  return err(res, 404, 'Not found');
}

// ---------- static files ----------
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json', '.webmanifest': 'application/manifest+json',
  '.png': 'image/png', '.svg': 'image/svg+xml', '.ico': 'image/x-icon', '.txt': 'text/plain; charset=utf-8',
};
async function serveStatic(req, res, url) {
  let p = decodeURIComponent(url.pathname);
  if (p.endsWith('/')) p += 'index.html';
  const file = path.normalize(path.join(PUBLIC, p));
  if (!file.startsWith(PUBLIC + path.sep) && file !== PUBLIC) return err(res, 403, 'Forbidden');
  try {
    const st = await fsp.stat(file);
    if (!st.isFile()) throw new Error();
    const ext = path.extname(file);
    const noCache = ext === '.html' || p.endsWith('sw.js') || ext === '.webmanifest';
    res.writeHead(200, {
      'Content-Type': TYPES[ext] || 'application/octet-stream',
      'Content-Length': st.size,
      'Cache-Control': noCache ? 'no-cache' : 'public, max-age=3600',
      'X-Content-Type-Options': 'nosniff',
    });
    if (req.method === 'HEAD') return res.end();
    fs.createReadStream(file).pipe(res);
  } catch {
    if (req.headers.accept?.includes('text/html')) { url.pathname = '/'; return serveStatic(req, res, url); }
    err(res, 404, 'Not found');
  }
}

const server = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://x');
  try {
    if (url.pathname.startsWith('/api/')) {
      if (req.method === 'OPTIONS') { res.writeHead(204, corsHeaders(req)); return res.end(); }
      for (const [k, v] of Object.entries(corsHeaders(req))) res.setHeader(k, v);
      return await handleApi(req, res, url);
    }
    if (req.method !== 'GET' && req.method !== 'HEAD') return err(res, 405, 'Method not allowed');
    return await serveStatic(req, res, url);
  } catch (e) {
    if (!res.headersSent) err(res, e.status || 500, e.status ? e.message : 'Server error');
    if (!e.status) console.error(e);
  }
});

// Allow the app to be served from somewhere else (e.g. testing) if ALLOW_ORIGIN is set.
function corsHeaders(req) {
  const allow = process.env.ALLOW_ORIGIN;
  if (!allow) return {};
  const origin = req.headers.origin;
  // one site, or several separated by commas, or * for any
  const list = allow.split(',').map((x) => x.trim().replace(/\/$/, '')).filter(Boolean);
  if (!list.includes('*') && !list.includes(origin)) return {};
  return { 'Access-Control-Allow-Origin': origin || '*', 'Access-Control-Allow-Headers': 'Authorization, Content-Type', 'Access-Control-Allow-Methods': 'GET, PUT, POST, DELETE, OPTIONS', Vary: 'Origin' };
}

server.requestTimeout = 15 * 60e3;
server.listen(PORT, HOST, () => console.log(`MusicStand on http://${HOST}:${PORT}  (data: ${DATA})`));
