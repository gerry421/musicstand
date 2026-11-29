// In-app scanner: take photos of sheet music (or pick them from Photos), find the
// page edges, straighten the perspective, clean up the paper, and save as a PDF.
import { el, icon, railBtn, toast, busy, pickFiles } from './ui.js';

const clamp = (v, a, b) => Math.max(a, Math.min(b, v));
const MAX_SRC = 4200;   // longest side of the photo we work from
const MAX_OUT = 3300;   // longest side of the finished page (~300 dpi on letter)

async function loadBitmap(file) {
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    let w = img.naturalWidth, h = img.naturalHeight;
    const s = Math.min(1, MAX_SRC / Math.max(w, h));
    w = Math.round(w * s); h = Math.round(h * s);
    const c = document.createElement('canvas');
    c.width = w; c.height = h;
    c.getContext('2d').drawImage(img, 0, 0, w, h);
    return c;
  } finally { URL.revokeObjectURL(url); }
}

// ---- page detection: largest bright region (the paper) on a small copy ----
export function detectCorners(src) {
  const S = 360;
  const sc = Math.min(1, S / Math.max(src.width, src.height));
  const w = Math.max(2, Math.round(src.width * sc)), h = Math.max(2, Math.round(src.height * sc));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = c.getContext('2d', { willReadFrequently: true });
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  const L = new Uint8Array(w * h);
  const hist = new Uint32Array(256);
  for (let i = 0; i < w * h; i++) { const v = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8; L[i] = v; hist[v]++; }
  // Otsu threshold
  let sum = 0; for (let i = 0; i < 256; i++) sum += i * hist[i];
  let sumB = 0, wB = 0, best = 0, thr = 128;
  const total = w * h;
  for (let t = 0; t < 256; t++) {
    wB += hist[t]; if (!wB) continue;
    const wF = total - wB; if (!wF) break;
    sumB += t * hist[t];
    const mB = sumB / wB, mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) ** 2;
    if (between > best) { best = between; thr = t; }
  }
  // largest bright connected region
  const lab = new Int32Array(w * h).fill(-1);
  let bestSize = 0, bestId = -1, id = 0;
  const stack = new Int32Array(w * h);
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== -1 || L[i] <= thr) continue;
    let sp = 0, size = 0;
    stack[sp++] = i; lab[i] = id;
    while (sp) {
      const p = stack[--sp]; size++;
      const x = p % w, y = (p / w) | 0;
      if (x > 0 && lab[p - 1] === -1 && L[p - 1] > thr) { lab[p - 1] = id; stack[sp++] = p - 1; }
      if (x < w - 1 && lab[p + 1] === -1 && L[p + 1] > thr) { lab[p + 1] = id; stack[sp++] = p + 1; }
      if (y > 0 && lab[p - w] === -1 && L[p - w] > thr) { lab[p - w] = id; stack[sp++] = p - w; }
      if (y < h - 1 && lab[p + w] === -1 && L[p + w] > thr) { lab[p + w] = id; stack[sp++] = p + w; }
    }
    if (size > bestSize) { bestSize = size; bestId = id; }
    id++;
  }
  const inset = [[0.04, 0.04], [0.96, 0.04], [0.96, 0.96], [0.04, 0.96]];
  if (bestSize < total * 0.15) return inset;
  let tl = [0, 0, Infinity], tr = [0, 0, -Infinity], br = [0, 0, -Infinity], bl = [0, 0, -Infinity];
  for (let i = 0; i < w * h; i++) {
    if (lab[i] !== bestId) continue;
    const x = i % w, y = (i / w) | 0;
    if (x + y < tl[2]) tl = [x, y, x + y];
    if (x - y > tr[2]) tr = [x, y, x - y];
    if (x + y > br[2]) br = [x, y, x + y];
    if (y - x > bl[2]) bl = [x, y, y - x];
  }
  return [tl, tr, br, bl].map(([x, y]) => [clamp((x + 0.5) / w, 0, 1), clamp((y + 0.5) / h, 0, 1)]);
}

// ---- perspective warp ----
function solve(A, b) {
  const n = b.length;
  for (let i = 0; i < n; i++) {
    let m = i;
    for (let r = i + 1; r < n; r++) if (Math.abs(A[r][i]) > Math.abs(A[m][i])) m = r;
    [A[i], A[m]] = [A[m], A[i]]; [b[i], b[m]] = [b[m], b[i]];
    for (let r = i + 1; r < n; r++) {
      const f = A[r][i] / A[i][i];
      for (let c = i; c < n; c++) A[r][c] -= f * A[i][c];
      b[r] -= f * b[i];
    }
  }
  const x = new Array(n);
  for (let i = n - 1; i >= 0; i--) {
    let s = b[i];
    for (let c = i + 1; c < n; c++) s -= A[i][c] * x[c];
    x[i] = s / A[i][i];
  }
  return x;
}
function homography(dst, src) {
  const A = [], b = [];
  for (let k = 0; k < 4; k++) {
    const [u, v] = dst[k], [x, y] = src[k];
    A.push([u, v, 1, 0, 0, 0, -u * x, -v * x]); b.push(x);
    A.push([0, 0, 0, u, v, 1, -u * y, -v * y]); b.push(y);
  }
  return solve(A, b);
}

export function warp(src, cornersN) {
  const sw = src.width, sh = src.height;
  const q = cornersN.map(([x, y]) => [x * sw, y * sh]);
  const dist = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1]);
  let W = (dist(q[0], q[1]) + dist(q[3], q[2])) / 2;
  let H = (dist(q[0], q[3]) + dist(q[1], q[2])) / 2;
  const s = Math.min(1, MAX_OUT / Math.max(W, H));
  W = Math.max(16, Math.round(W * s)); H = Math.max(16, Math.round(H * s));
  const [a, b, c, d, e, f, g, h] = homography([[0, 0], [W, 0], [W, H], [0, H]], q);
  const sd = src.getContext('2d', { willReadFrequently: true }).getImageData(0, 0, sw, sh).data;
  const out = document.createElement('canvas');
  out.width = W; out.height = H;
  const og = out.getContext('2d');
  const od = og.createImageData(W, H);
  const o = od.data;
  let p = 0;
  for (let v = 0; v < H; v++) {
    for (let u = 0; u < W; u++, p += 4) {
      const den = g * u + h * v + 1;
      let x = (a * u + b * v + c) / den, y = (d * u + e * v + f) / den;
      x = clamp(x, 0, sw - 1.001); y = clamp(y, 0, sh - 1.001);
      const x0 = x | 0, y0 = y | 0, fx = x - x0, fy = y - y0;
      const i00 = (y0 * sw + x0) * 4, i10 = i00 + 4, i01 = i00 + sw * 4, i11 = i01 + 4;
      for (let k = 0; k < 3; k++) {
        const top = sd[i00 + k] + (sd[i10 + k] - sd[i00 + k]) * fx;
        const bot = sd[i01 + k] + (sd[i11 + k] - sd[i01 + k]) * fx;
        o[p + k] = top + (bot - top) * fy;
      }
      o[p + 3] = 255;
    }
  }
  og.putImageData(od, 0, 0);
  return out;
}

// ---- clean-up filters ----
// Estimate the paper brightness around every pixel (a big blur done on a 1/8
// size copy), then divide it out: shadows and yellowed paper become white.
export function enhance(canvas, mode) {
  if (mode === 'original') return canvas;
  const W = canvas.width, H = canvas.height;
  const g = canvas.getContext('2d', { willReadFrequently: true });
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;
  const F = 8;
  const sw = Math.ceil(W / F), sh = Math.ceil(H / F);
  const small = new Float32Array(sw * sh);
  const cnt = new Uint16Array(sw * sh);
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const k = ((y / F) | 0) * sw + ((x / F) | 0);
    small[k] += (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8; cnt[k]++;
  }
  for (let k = 0; k < small.length; k++) small[k] /= cnt[k] || 1;
  // background = local max-ish: blur of a dilated copy so dark notes don't pull it down
  const dil = new Float32Array(sw * sh);
  const R1 = 2;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    let m = 0;
    for (let yy = Math.max(0, y - R1); yy <= Math.min(sh - 1, y + R1); yy++)
      for (let xx = Math.max(0, x - R1); xx <= Math.min(sw - 1, x + R1); xx++) m = Math.max(m, small[yy * sw + xx]);
    dil[y * sw + x] = m;
  }
  const I = new Float64Array((sw + 1) * (sh + 1));
  for (let y = 0; y < sh; y++) {
    let row = 0;
    for (let x = 0; x < sw; x++) { row += dil[y * sw + x]; I[(y + 1) * (sw + 1) + x + 1] = I[y * (sw + 1) + x + 1] + row; }
  }
  const R = Math.max(3, Math.round(Math.max(sw, sh) / 40));
  const bg = new Float32Array(sw * sh);
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    const x0 = Math.max(0, x - R), x1 = Math.min(sw, x + R + 1), y0 = Math.max(0, y - R), y1 = Math.min(sh, y + R + 1);
    const s = I[y1 * (sw + 1) + x1] - I[y0 * (sw + 1) + x1] - I[y1 * (sw + 1) + x0] + I[y0 * (sw + 1) + x0];
    bg[y * sw + x] = Math.max(40, s / ((x1 - x0) * (y1 - y0)));
  }
  const bgAt = (x, y) => {
    const fx = clamp(x / F - 0.5, 0, sw - 1), fy = clamp(y / F - 0.5, 0, sh - 1);
    const x0 = fx | 0, y0 = fy | 0, x1 = Math.min(sw - 1, x0 + 1), y1 = Math.min(sh - 1, y0 + 1);
    const ax = fx - x0, ay = fy - y0;
    const t = bg[y0 * sw + x0] + (bg[y0 * sw + x1] - bg[y0 * sw + x0]) * ax;
    const b = bg[y1 * sw + x0] + (bg[y1 * sw + x1] - bg[y1 * sw + x0]) * ax;
    return t + (b - t) * ay;
  };
  for (let y = 0; y < H; y++) for (let x = 0; x < W; x++) {
    const i = (y * W + x) * 4;
    const b = bgAt(x, y) * 0.94;
    if (mode === 'color') {
      for (let k = 0; k < 3; k++) d[i + k] = clamp((d[i + k] / b) * 255, 0, 255);
    } else {
      const l = (d[i] * 77 + d[i + 1] * 150 + d[i + 2] * 29) >> 8;
      let v = clamp((l / b) * 255, 0, 255);
      if (mode === 'bw') v = v < 175 ? 0 : 255;
      else v = clamp(255 - (255 - v) * 1.35, 0, 255); // 'clean' grey: deepen the ink a little
      d[i] = d[i + 1] = d[i + 2] = v;
    }
  }
  g.putImageData(img, 0, 0);
  return canvas;
}

function rotateCanvas(c, deg) {
  if (!deg) return c;
  const o = document.createElement('canvas');
  const swap = deg % 180 !== 0;
  o.width = swap ? c.height : c.width; o.height = swap ? c.width : c.height;
  const g = o.getContext('2d');
  g.translate(o.width / 2, o.height / 2);
  g.rotate((deg * Math.PI) / 180);
  g.drawImage(c, -c.width / 2, -c.height / 2);
  return o;
}

export async function processPage(p) {
  const warped = warp(p.src, p.corners);
  const cleaned = enhance(warped, p.filter);
  const out = rotateCanvas(cleaned, p.rotation);
  const blob = await new Promise((r) => out.toBlob(r, 'image/jpeg', 0.9));
  return { blob, w: out.width, h: out.height };
}

// ------------------------------------------------------------------
// Scanner UI. Resolves with [{blob,w,h}] page images, or null if cancelled.
export function openScanner({ title = 'Scan music', startWithCamera = true } = {}) {
  return new Promise((resolve) => {
    const pages = [];
    let filter = localStorage.getItem('musicstand.scanfilter') || 'clean';
    const root = el('div', { class: 'scanner viewer' });
    const left = el('nav', { class: 'rail left' });
    const right = el('nav', { class: 'rail right' });
    const stage = el('div', { class: 'stage scan-stage' });
    root.append(left, stage, right);
    document.body.append(root);

    const finish = (val) => { root.remove(); for (const p of pages) p.url && URL.revokeObjectURL(p.url); resolve(val); };

    const addFiles = async (files, editAfter) => {
      if (!files.length) return;
      const b = busy('Reading photo…');
      try {
        for (const f of files) {
          b.set(`Straightening page ${pages.length + 1}…`);
          const src = await loadBitmap(f);
          const p = { src, corners: detectCorners(src), rotation: 0, filter };
          await refresh(p);
          pages.push(p);
        }
      } catch (e) { toast('Could not read that photo: ' + (e.message || e)); }
      b.done();
      if (editAfter && pages.length) editPage(pages.length - 1);
      else showList();
    };

    const refresh = async (p) => {
      const r = await processPage(p);
      if (p.url) URL.revokeObjectURL(p.url);
      p.result = r;
      p.url = URL.createObjectURL(r.blob);
    };

    const camera = async () => addFiles(await pickFiles({ accept: 'image/*', capture: 'environment' }), true);
    const photos = async () => addFiles(await pickFiles({ accept: 'image/*', multiple: true }), false);

    function showList() {
      left.replaceChildren(
        railBtn('x', 'Cancel', () => finish(null)),
        railBtn('camera', 'Camera', camera, { class: 'big' }),
        railBtn('image', 'Photos', photos),
        el('div', { class: 'spacer' }),
      );
      const save = railBtn('check', 'Save', () => finish(pages.map((p) => p.result)), { class: 'done' });
      save.disabled = !pages.length;
      right.replaceChildren(el('div', { class: 'spacer' }), save);
      const grid = el('div', { class: 'scan-grid' });
      if (!pages.length) {
        grid.append(el('div', { class: 'empty' },
          el('h2', {}, title),
          el('p', {}, 'Tap Camera to photograph a page. Lay the music flat on a darker surface and fill the frame. Add as many pages as you like, then tap Save.')));
      }
      pages.forEach((p, i) => {
        const card = el('button', { class: 'scan-thumb', type: 'button' }, el('img', { src: p.url, alt: `Page ${i + 1}` }), el('span', {}, `Page ${i + 1}`));
        card.addEventListener('click', () => editPage(i));
        grid.append(card);
      });
      stage.replaceChildren(grid);
    }

    function editPage(i) {
      const p = pages[i];
      const wrap = el('div', { class: 'crop-wrap' });
      const view = document.createElement('canvas');
      view.className = 'crop-img';
      const overlay = document.createElement('canvas');
      overlay.className = 'crop-overlay';
      wrap.append(view, overlay);
      const handles = p.corners.map(() => el('div', { class: 'handle' }));
      wrap.append(...handles);
      stage.replaceChildren(wrap);
      let showResult = false;
      let box = null;

      const fit = () => {
        const W = stage.clientWidth - 40, H = stage.clientHeight - 40;
        const s = Math.min(W / p.src.width, H / p.src.height);
        const w = Math.round(p.src.width * s), h = Math.round(p.src.height * s);
        box = { w, h };
        for (const c of [view, overlay]) { c.style.width = w + 'px'; c.style.height = h + 'px'; }
        wrap.style.width = w + 'px'; wrap.style.height = h + 'px';
        view.width = Math.min(p.src.width, w * 2); view.height = Math.round(view.width * p.src.height / p.src.width);
        view.getContext('2d').drawImage(p.src, 0, 0, view.width, view.height);
        overlay.width = w * 2; overlay.height = h * 2;
        draw();
      };
      const draw = () => {
        const g = overlay.getContext('2d');
        const W = overlay.width, H = overlay.height;
        g.clearRect(0, 0, W, H);
        g.fillStyle = 'rgba(0,0,0,.45)';
        g.beginPath(); g.rect(0, 0, W, H);
        p.corners.forEach(([x, y], k) => (k ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H)));
        g.closePath();
        g.fill('evenodd');
        g.strokeStyle = '#f4b942'; g.lineWidth = 5;
        g.beginPath();
        p.corners.forEach(([x, y], k) => (k ? g.lineTo(x * W, y * H) : g.moveTo(x * W, y * H)));
        g.closePath(); g.stroke();
        handles.forEach((hd, k) => { hd.style.left = p.corners[k][0] * box.w + 'px'; hd.style.top = p.corners[k][1] * box.h + 'px'; });
      };
      handles.forEach((hd, k) => {
        hd.addEventListener('pointerdown', (e) => {
          e.preventDefault();
          hd.setPointerCapture(e.pointerId);
          const r = wrap.getBoundingClientRect();
          const off = [e.clientX - (r.left + p.corners[k][0] * r.width), e.clientY - (r.top + p.corners[k][1] * r.height)];
          const move = (ev) => {
            p.corners[k] = [clamp((ev.clientX - off[0] - r.left) / r.width, 0, 1), clamp((ev.clientY - off[1] - r.top) / r.height, 0, 1)];
            draw();
          };
          const up = () => { hd.removeEventListener('pointermove', move); hd.removeEventListener('pointerup', up); hd.removeEventListener('pointercancel', up); };
          hd.addEventListener('pointermove', move);
          hd.addEventListener('pointerup', up);
          hd.addEventListener('pointercancel', up);
        });
      });

      const setFilter = (f) => { p.filter = f; filter = f; localStorage.setItem('musicstand.scanfilter', f); rails(); };
      const rails = () => {
        const fb = (f, label, ic) => railBtn(ic, label, () => setFilter(f), { class: p.filter === f ? 'active' : '' });
        left.replaceChildren(
          railBtn('trash', 'Delete page', () => { pages.splice(i, 1); showList(); }),
          railBtn('camera', 'Retake', async () => { pages.splice(i, 1); await camera(); }),
          railBtn('rotate', 'Rotate', () => { p.rotation = (p.rotation + 90) % 360; toast(`Page will be turned ${p.rotation}°`, 1200); }),
          railBtn('wand', 'Find edges', () => { p.corners = detectCorners(p.src); draw(); }),
          railBtn('fit', 'Whole photo', () => { p.corners = [[0, 0], [1, 0], [1, 1], [0, 1]]; draw(); }),
          el('div', { class: 'spacer' }),
        );
        right.replaceChildren(
          fb('clean', 'Clean grey', 'sliders'),
          fb('bw', 'Black & white', 'file'),
          fb('color', 'Colour', 'palette'),
          fb('original', 'Untouched', 'image'),
          railBtn(showResult ? 'hide' : 'show', showResult ? 'Back to edges' : 'Preview', () => preview()),
          el('div', { class: 'spacer' }),
          railBtn('check', 'Use page', async () => {
            const b = busy('Cleaning up page…');
            try { await refresh(p); } finally { b.done(); }
            showList();
          }, { class: 'done' }),
        );
      };
      const preview = async () => {
        if (showResult) { showResult = false; editPage(i); return; }
        const b = busy('Cleaning up page…');
        try { await refresh(p); } finally { b.done(); }
        showResult = true;
        const img = el('img', { class: 'scan-preview', src: p.url });
        stage.replaceChildren(el('div', { class: 'crop-wrap preview' }, img));
        rails();
      };
      rails();
      requestAnimationFrame(fit);
    }

    showList();
    if (startWithCamera) camera();
  });
}
