// Small DOM + dialog helpers. All dialogs anchor their buttons to the screen edges
// so they can be reached with thumbs while holding the iPad.
import { ICONS } from './icons.js';

export function el(tag, attrs = {}, ...children) {
  const n = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs || {})) {
    if (v == null || v === false) continue;
    if (k === 'class') n.className = v;
    else if (k === 'style' && typeof v === 'object') Object.assign(n.style, v);
    else if (k.startsWith('on') && typeof v === 'function') n.addEventListener(k.slice(2), v);
    else if (k === 'html') n.innerHTML = v;
    else n.setAttribute(k, v === true ? '' : v);
  }
  for (const c of children.flat()) {
    if (c == null || c === false) continue;
    n.append(c instanceof Node ? c : document.createTextNode(String(c)));
  }
  return n;
}

// Icons come from the current style's icon set (Lucide by default); switching
// style swaps every icon already on screen.
let iconSet = ICONS;
export function icon(name) {
  const s = el('span', { class: 'ic', 'aria-hidden': 'true', 'data-icon': name });
  s.innerHTML = iconSet[name] || ICONS[name] || '';
  return s;
}
export function setIconSet(set) {
  iconSet = set || ICONS;
  for (const s of document.querySelectorAll('.ic[data-icon]')) s.innerHTML = iconSet[s.dataset.icon] || ICONS[s.dataset.icon] || '';
}

// ---- Title Case for titles, buttons and menu items ----
// Small words stay lower case (except first / after a colon), words with their
// own capitals (PDF, MusicXML, iPad) are left alone, and anything in quotes, like
// a piece's name, is never touched. Wrap user-typed text in asIs() to keep it.
const SMALL = new Set('a an and as at but by for from in into nor of on onto or per the to via vs with'.split(' '));
export function titleCase(str) {
  if (typeof str !== 'string' || !str) return str;
  let first = true;
  return str.split(/(“[^”]*”|"[^"]*"|‘[^’]*’)/).map((part, qi) => {
    if (qi % 2) { first = false; return part; }
    return part.replace(/[A-Za-z][A-Za-z’'.\-]*/g, (w, off) => {
      const start = first || /[:(—–]\s*$/.test(part.slice(0, off));
      first = false;
      if (/[A-Z]/.test(w.slice(1)) || /^[a-z]+\.[a-z]/.test(w)) return w;   // PDF, MusicXML, e.g.
      if (!start && SMALL.has(w.toLowerCase())) return w.toLowerCase();
      return w.split('-').map((x) => (x ? x[0].toUpperCase() + x.slice(1) : x)).join('-');
    });
  }).join('');
}
export function asIs(text) { return el('span', { 'data-asis': '' }, text); }

const TC_SEL = '.lbl, .pop-title, .mitem, .modal h2, .set-sec h3, .set-sec h4, .mbtn, .seg-b, .theme-name, .people-title, .drop-zone b';
function tcElement(e) {
  if (e.closest('[data-asis], .lib-title, .field, input, textarea')) return;
  const walker = document.createTreeWalker(e, NodeFilter.SHOW_TEXT);
  for (let n = walker.nextNode(); n; n = walker.nextNode()) {
    if (n.parentElement.closest('[data-asis], small, .hint, p')) continue; // descriptions stay in sentence case
    const t = titleCase(n.nodeValue);
    if (t !== n.nodeValue) n.nodeValue = t;
  }
}
export function startTitleCase(root = document.body) {
  const run = (node) => {
    if (node.nodeType === 3) node = node.parentElement;
    if (!node || node.nodeType !== 1) return;
    const hit = node.closest(TC_SEL);
    if (hit) tcElement(hit);
    node.querySelectorAll?.(TC_SEL).forEach(tcElement);
  };
  run(root);
  new MutationObserver((ms) => { for (const m of ms) { if (m.type === 'characterData') run(m.target); else { run(m.target); m.addedNodes.forEach(run); } } })
    .observe(root, { childList: true, subtree: true, characterData: true });
}

// A big rail button: icon + short label.
export function railBtn(iconName, label, onclick, extra = {}) {
  const b = el('button', { class: 'rbtn ' + (extra.class || ''), title: label, 'aria-label': label, type: 'button' },
    icon(iconName), el('span', { class: 'lbl' }, label));
  if (onclick) b.addEventListener('click', (e) => { e.stopPropagation(); onclick(e, b); });
  if (extra.id) b.id = extra.id;
  if (extra.disabled) b.disabled = true;
  return b;
}

let toastTimer;
export function toast(msg, ms = 2600) {
  let t = document.getElementById('toast');
  if (!t) { t = el('div', { id: 'toast', role: 'status' }); document.body.append(t); }
  t.textContent = msg;
  t.classList.add('show');
  clearTimeout(toastTimer);
  toastTimer = setTimeout(() => t.classList.remove('show'), ms);
}

// Modal sheet. Buttons sit along the bottom corners (left = cancel, right = OK)
// which are the easiest places to reach.
export function modal({ title, body, buttons = [], onClose, wide = false, noFocus = false }) {
  return new Promise((resolve) => {
    const back = el('div', { class: 'modal-back' });
    const box = el('div', { class: 'modal' + (wide ? ' wide' : ''), role: 'dialog', 'aria-modal': 'true' });
    const close = (val) => { back.remove(); onClose && onClose(val); resolve(val); };
    if (title) box.append(el('h2', {}, title));
    if (body) box.append(el('div', { class: 'modal-body' }, body));
    const bar = el('div', { class: 'modal-buttons' });
    for (const b of buttons) {
      const btn = el('button', { class: 'mbtn ' + (b.class || ''), type: 'button' }, b.label);
      btn.addEventListener('click', async () => {
        if (b.action) { const r = await b.action(); if (r === false) return; close(r === undefined ? b.value : r); }
        else close(b.value);
      });
      bar.append(btn);
    }
    if (buttons.length) box.append(bar);
    back.append(box);
    back.addEventListener('click', (e) => { if (e.target === back) close(undefined); });
    document.body.append(back);
    const first = box.querySelector('input,select,textarea');
    if (first && !noFocus) setTimeout(() => first.focus(), 50);
    back._close = close;
  });
}

export async function ask(title, defaultValue = '', { placeholder = '', okLabel = 'OK', type = 'text' } = {}) {
  const input = el('input', { type, value: defaultValue, placeholder, class: 'field' });
  let resolveVal;
  const p = modal({
    title, body: input,
    buttons: [
      { label: 'Cancel', value: null, class: 'secondary' },
      { label: okLabel, class: 'primary', action: () => input.value },
    ],
  });
  input.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') { e.preventDefault(); const b = input.closest('.modal').querySelector('.mbtn.primary'); b && b.click(); }
  });
  return p.then((v) => (v === undefined ? null : v));
}

export async function confirmBox(title, message, okLabel = 'OK', danger = false) {
  const v = await modal({
    title, body: el('p', {}, message),
    buttons: [
      { label: 'Cancel', value: false, class: 'secondary' },
      { label: okLabel, value: true, class: danger ? 'danger' : 'primary' },
    ],
  });
  return !!v;
}

// Choose from a list of big options.
export async function choose(title, options, intro = null) {
  return modal({
    title,
    body: el('div', {}, intro ? el('p', {}, intro) : null, el('div', { class: 'choices' }, options.map((o) => {
      const text = o.sub ? el('span', { class: 'pick-text' }, el('span', {}, o.label), el('small', { class: 'hint' }, o.sub)) : el('span', {}, o.label);
      const b = el('button', { class: 'choice', type: 'button' }, o.icon ? icon(o.icon) : null, text);
      b.addEventListener('click', () => { b.closest('.modal-back')._close(o.value); });
      return b;
    }))),
    buttons: [{ label: 'Cancel', value: undefined, class: 'secondary' }],
  });
}

export function busy(msg) {
  const b = el('div', { class: 'busy' }, el('div', { class: 'spinner' }), el('div', { class: 'busy-msg' }, msg || 'Working…'));
  document.body.append(b);
  return {
    set(m) { b.querySelector('.busy-msg').textContent = m; },
    done() { b.remove(); },
  };
}

export function pickFiles({ accept = '', multiple = false, capture = null } = {}) {
  return new Promise((resolve) => {
    const inp = el('input', { type: 'file', accept, style: { display: 'none' } });
    if (multiple) inp.multiple = true;
    if (capture) inp.setAttribute('capture', capture);
    inp.addEventListener('change', () => { resolve([...inp.files]); inp.remove(); });
    // iOS never fires change on cancel; resolve empty when focus returns.
    window.addEventListener('focus', () => setTimeout(() => { if (!inp.files.length) { resolve([]); inp.remove(); } }, 1500), { once: true });
    document.body.append(inp);
    inp.click();
  });
}

export function uid() {
  const a = crypto.getRandomValues(new Uint8Array(12));
  return Array.from(a, (b) => b.toString(36).padStart(2, '0')).join('').slice(0, 20);
}

export function fmtDate(ts) {
  if (!ts) return '';
  const d = new Date(ts);
  return d.toLocaleDateString(undefined, { month: 'short', day: 'numeric', year: 'numeric' });
}

export function debounce(fn, ms) {
  let t;
  return (...a) => { clearTimeout(t); t = setTimeout(() => fn(...a), ms); };
}

export async function shareOrDownload(blob, filename) {
  const file = new File([blob], filename, { type: blob.type });
  if (navigator.canShare && navigator.canShare({ files: [file] }) && /iPad|iPhone|Macintosh/.test(navigator.userAgent) && 'ontouchend' in document) {
    try { await navigator.share({ files: [file], title: filename }); return; } catch (e) { if (e.name === 'AbortError') return; }
  }
  const url = URL.createObjectURL(blob);
  const a = el('a', { href: url, download: filename });
  document.body.append(a); a.click(); a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 30000);
}

// ---------------- popover menu (used for the ⋯ buttons) ----------------
let openPop = null;
export function popMenu(anchor, items, title) {
  closePop();
  const p = el('div', { class: 'popover' });
  if (title) p.append(el('div', { class: 'pop-title' }, title));
  p.append(el('div', { class: 'menu' }, items.filter((x) => x !== undefined).map((it) => {
    if (!it) return el('hr');
    const text = it.sub ? el('span', { class: 'mtext' }, el('span', {}, it.label), el('small', {}, it.sub)) : el('span', {}, it.label);
    const b = el('button', { class: 'mitem' + (it.danger ? ' danger' : '') + (it.on ? ' on' : ''), type: 'button' }, it.icon ? icon(it.icon) : null, text);
    b.addEventListener('click', () => { closePop(); (it.action || it.onclick)(); });
    return b;
  })));
  document.body.append(p);
  const ar = anchor.getBoundingClientRect();
  const pr = p.getBoundingClientRect();
  p.style.top = Math.max(8, Math.min(window.innerHeight - pr.height - 8, ar.top + ar.height / 2 - pr.height / 2)) + 'px';
  if (ar.left > window.innerWidth / 2) p.style.right = (window.innerWidth - ar.left + 8) + 'px';
  else p.style.left = (ar.right + 8) + 'px';
  const away = (e) => { if (!p.contains(e.target) && !e.target.closest?.('.demo-layer')) { e.stopPropagation(); closePop(); } };
  setTimeout(() => document.addEventListener('pointerdown', away, true), 0);
  openPop = { p, away };
}
export function closePop() {
  if (!openPop) return;
  openPop.p.remove();
  document.removeEventListener('pointerdown', openPop.away, true);
  openPop = null;
}


// Every password box gets a big Show / Hide button, so you can check what you
// typed. Done here once, for every password box the app ever shows.
function addPeek(input) {
  if (input.dataset.peek) return;
  input.dataset.peek = '1';
  const wrap = el('span', { class: 'pw-wrap' });
  input.replaceWith(wrap);
  const btn = el('button', { class: 'pw-peek', type: 'button', 'aria-label': 'Show password', 'aria-pressed': 'false' });
  const paint = () => {
    const shown = input.type === 'text';
    btn.replaceChildren(icon(shown ? 'hide' : 'show'), el('span', { 'data-asis': '' }, shown ? 'Hide' : 'Show'));
    btn.setAttribute('aria-label', shown ? 'Hide password' : 'Show password');
    btn.setAttribute('aria-pressed', String(shown));
  };
  // keep the keyboard up and the cursor where it was
  btn.addEventListener('pointerdown', (e) => e.preventDefault());
  btn.addEventListener('click', () => {
    const pos = input.selectionStart;
    input.type = input.type === 'password' ? 'text' : 'password';
    paint();
    if (document.activeElement === input || pos != null) { input.focus(); try { input.setSelectionRange(pos, pos); } catch {} }
  });
  paint();
  wrap.append(input, btn);
}
if (typeof document !== 'undefined') {
  const scan = (root) => { if (root.querySelectorAll) root.querySelectorAll('input[type="password"]:not([data-peek])').forEach(addPeek); };
  new MutationObserver((ms) => { for (const m of ms) for (const n of m.addedNodes) if (n.nodeType === 1) { if (n.matches?.('input[type="password"]')) addPeek(n); else scan(n); } })
    .observe(document.documentElement, { childList: true, subtree: true });
  scan(document);
}
