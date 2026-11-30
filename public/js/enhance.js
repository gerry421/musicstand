// Scan clean-up for sheet music. Everything runs on the device.
//
//   straighten  – staff lines are long and perfectly horizontal, so the tilt that
//                 makes them line up best is the page's skew; the page is rotated
//                 back by that much (fractions of a degree included)
//   flatten     – the paper's brightness is estimated around every point and divided
//                 out, removing shadows, uneven light and yellowed paper
//   levels      – faint ink is deepened, the paper stays white
//   despeckle   – tiny isolated dots (scanner dust) are removed; notation dots,
//                 which are much bigger, are kept
//   sharpen     – a gentle unsharp mask for crisper noteheads and small print
//
// Looks:
//   auto      – picks "keep colour" when the page has coloured marks, else "clean"
//   keep      – clean grey for the music, but highlighter and coloured pencil/pen
//               marks keep their colour
//   clean     – clean greyscale
//   bw        – pure black and white (smallest files, can lose very faint marks)
//   color     – everything in colour, with the paper whitened
//   original  – untouched
export const LOOKS = [
  { id: 'auto', label: 'Automatic', note: 'Best guess for this page' },
  { id: 'keep', label: 'Clean + keep colour', note: 'Grey music, highlights and coloured marks stay' },
  { id: 'clean', label: 'Clean grey', note: 'Crisp greyscale' },
  { id: 'bw', label: 'Black & white', note: 'Highest contrast' },
  { id: 'color', label: 'Full colour', note: 'Whitened paper, all colour kept' },
  { id: 'original', label: 'Untouched', note: 'No clean-up' },
];

function boxBlur(A, W, H, r) {
  const T = new Float32Array(W * H), O = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    let s = 0; const row = y * W;
    for (let x = -r; x <= r; x++) s += A[row + clamp(x, 0, W - 1)];
    for (let x = 0; x < W; x++) { T[row + x] = s / (2 * r + 1); s += A[row + clamp(x + r + 1, 0, W - 1)] - A[row + clamp(x - r, 0, W - 1)]; }
  }
  for (let x = 0; x < W; x++) {
    let s = 0;
    for (let y = -r; y <= r; y++) s += T[clamp(y, 0, H - 1) * W + x];
    for (let y = 0; y < H; y++) { O[y * W + x] = s / (2 * r + 1); s += T[clamp(y + r + 1, 0, H - 1) * W + x] - T[clamp(y - r, 0, H - 1) * W + x]; }
  }
  return O;
}
const clamp = (v, a, b) => (v < a ? a : v > b ? b : v);
const smooth = (x, a, b) => { const t = clamp((x - a) / (b - a), 0, 1); return t * t * (3 - 2 * t); };

function ctx(c) { return c.getContext('2d', { willReadFrequently: true }); }

// ---------------- skew ----------------
// Returns the page's tilt in degrees (positive = lines run downhill to the right).
export function detectSkew(src) {
  const S = 1000;
  const k = Math.min(1, S / Math.max(src.width, src.height));
  const w = Math.max(8, Math.round(src.width * k)), h = Math.max(8, Math.round(src.height * k));
  const c = document.createElement('canvas');
  c.width = w; c.height = h;
  const g = ctx(c);
  g.drawImage(src, 0, 0, w, h);
  const d = g.getImageData(0, 0, w, h).data;
  // ink = pixels much darker than the paper around them (16-px blocks, brightest
  // nearby), so shadows, dark tables and photo backgrounds don't count
  const L = new Uint8Array(w * h);
  for (let i = 0; i < w * h; i++) L[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) >> 8;
  const B = 16, bw = Math.ceil(w / B), bh = Math.ceil(h / B);
  const bmax = new Uint8Array(bw * bh);
  for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) { const k = ((y / B) | 0) * bw + ((x / B) | 0); if (L[y * w + x] > bmax[k]) bmax[k] = L[y * w + x]; }
  const bg = new Uint8Array(bw * bh);
  for (let y = 0; y < bh; y++) for (let x = 0; x < bw; x++) {
    // a block counts as paper only if it and all its neighbours are bright, so the
    // boundary between the page and a table never counts as a line
    let m = 0, ok = true;
    for (let yy = y - 1; yy <= y + 1; yy++) for (let xx = x - 1; xx <= x + 1; xx++) {
      if (yy < 0 || xx < 0 || yy >= bh || xx >= bw) continue;
      const v = bmax[yy * bw + xx];
      if (v <= 110) ok = false;
      if (v > m) m = v;
    }
    bg[y * bw + x] = ok ? m : 0;
  }
  const xs = [], ys = [];
  const mx = Math.round(w * 0.03), my = Math.round(h * 0.03);
  for (let y = my; y < h - my; y++) for (let x = mx; x < w - mx; x++) {
    const p = bg[((y / B) | 0) * bw + ((x / B) | 0)];
    if (p > 110 && L[y * w + x] < p * 0.6) { xs.push(x - w / 2); ys.push(y - h / 2); }
  }
  const n = xs.length;
  if (n < 400) return 0;
  const step = Math.max(1, Math.floor(n / 90000));
  const bins = Math.ceil(Math.hypot(w, h)) + 4;
  const hist = new Float64Array(bins);
  const score = (deg) => {
    const a = (deg * Math.PI) / 180, s = Math.sin(a), co = Math.cos(a);
    hist.fill(0);
    for (let i = 0; i < n; i += step) {
      const r = Math.round(ys[i] * co - xs[i] * s + bins / 2);
      if (r >= 0 && r < bins) hist[r]++;
    }
    let t = 0;
    for (let i = 0; i < bins; i++) t += hist[i] * hist[i];
    return t;
  };
  let best = 0, bestS = -1;
  for (let a = -6; a <= 6.0001; a += 0.25) { const v = score(a); if (v > bestS) { bestS = v; best = a; } }
  const coarse = best;
  for (let a = coarse - 0.3; a <= coarse + 0.3001; a += 0.025) { const v = score(a); if (v > bestS) { bestS = v; best = a; } }
  // a flat profile means no real lines were found
  const flat = score(best + 3);
  if (bestS < flat * 1.08) return 0;
  return Math.round(best * 100) / 100;
}

export function rotateBy(src, deg) {
  const c = document.createElement('canvas');
  c.width = src.width; c.height = src.height;
  const g = c.getContext('2d');
  g.fillStyle = '#fff';
  g.fillRect(0, 0, c.width, c.height);
  g.translate(c.width / 2, c.height / 2);
  g.rotate((-deg * Math.PI) / 180);
  g.imageSmoothingQuality = 'high';
  g.drawImage(src, -src.width / 2, -src.height / 2);
  return c;
}

// ---------------- paper brightness ----------------
// Paper brightness around every pixel, from a 1/8-size copy: take the local maximum
// (so dark notes don't drag it down), then blur. Returns a lookup function.
function paperLevel(L, W, H) {
  const F = 8;
  const sw = Math.ceil(W / F), sh = Math.ceil(H / F);
  const small = new Float32Array(sw * sh);
  const cnt = new Uint16Array(sw * sh);
  for (let y = 0; y < H; y++) {
    const row = ((y / F) | 0) * sw;
    for (let x = 0; x < W; x++) { const k = row + ((x / F) | 0); small[k] += L[y * W + x]; cnt[k]++; }
  }
  for (let k = 0; k < small.length; k++) small[k] /= cnt[k] || 1;
  const dil = new Float32Array(sw * sh);
  const R1 = 2;
  for (let y = 0; y < sh; y++) for (let x = 0; x < sw; x++) {
    let m = 0;
    for (let yy = Math.max(0, y - R1); yy <= Math.min(sh - 1, y + R1); yy++)
      for (let xx = Math.max(0, x - R1); xx <= Math.min(sw - 1, x + R1); xx++) { const v = small[yy * sw + xx]; if (v > m) m = v; }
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
    bg[y * sw + x] = Math.max(60, s / ((x1 - x0) * (y1 - y0)));
  }
  // expand to full size with bilinear interpolation
  const full = new Float32Array(W * H);
  for (let y = 0; y < H; y++) {
    const fy = clamp(y / F - 0.5, 0, sh - 1), y0 = fy | 0, y1 = Math.min(sh - 1, y0 + 1), ay = fy - y0;
    for (let x = 0; x < W; x++) {
      const fx = clamp(x / F - 0.5, 0, sw - 1), x0 = fx | 0, x1 = Math.min(sw - 1, x0 + 1), ax = fx - x0;
      const t = bg[y0 * sw + x0] + (bg[y0 * sw + x1] - bg[y0 * sw + x0]) * ax;
      const b = bg[y1 * sw + x0] + (bg[y1 * sw + x1] - bg[y1 * sw + x0]) * ax;
      full[y * W + x] = t + (b - t) * ay;
    }
  }
  return full;
}

// Remove specks: small isolated dark blobs. Tiny ones always go; slightly bigger
// ones go only if they're faint (dust and paper texture), so real notation dots,
// which are solid black, stay. A thin halo around a removed speck goes too.
function despeckle(G, W, H, maxArea, wiped) {
  const T = 160, cap = maxArea * 2;
  const seen = new Uint8Array(W * H);
  const stack = new Int32Array(Math.min(W * H, 1 << 20));
  const blob = new Int32Array(cap + 1);
  let removed = 0;
  for (let i = 0; i < W * H; i++) {
    if (seen[i] || G[i] >= T) continue;
    let sp = 0, n = 0, min = 255;
    stack[sp++] = i; seen[i] = 1;
    while (sp) {
      const p = stack[--sp];
      if (n <= cap) blob[n] = p;
      n++;
      if (G[p] < min) min = G[p];
      const x = p % W, y = (p / W) | 0;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if ((!dx && !dy) || nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (!seen[q] && G[q] < T) { seen[q] = 1; if (sp < stack.length) stack[sp++] = q; }
      }
    }
    if (n <= maxArea || (n <= cap && min > 85)) {
      for (let k = 0; k < n; k++) {
        const p = blob[k], x = p % W, y = (p / W) | 0;
        for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
          const nx = x + dx, ny = y + dy;
          if (nx >= 0 && ny >= 0 && nx < W && ny < H) { G[ny * W + nx] = 255; wiped[ny * W + nx] = 2; }
        }
      }
      removed++;
    }
  }
  return removed;
}

// Whiten shadows and bits of table left along the page edges: anything not
// white that is connected to the edge, within a narrow band around the border.
function cleanBorder(G, W, H, wiped, R, Gc, B) {
  // Two sweeps in from the edges:
  //  1. table / copier lid: solid dark areas that touch the image edge directly,
  //     up to 14% in. They must connect to the edge WITHOUT crossing white, so the
  //     music (always inside a white margin) is never touched: bold titles, clefs
  //     and braces near the edge stay solid.
  //  2. margins and shadows: white and grey (never ink) up to 8% in.
  const m = Math.min(W, H);
  const band = Math.max(4, Math.round(m * 0.03)), deep = Math.max(8, Math.round(m * 0.08)), solidDeep = Math.round(m * 0.14);
  const r = Math.max(2, Math.round(W / 450));
  const avg = boxBlur(G, W, H, r);
  const depth = (x, y) => Math.min(x, y, W - 1 - x, H - 1 - y);
  const coloured = (q) => {
    if (G[q] < 150) return false;
    const a = R[q], b = Gc[q], c = B[q], mx = Math.max(a, b, c), ch = mx - Math.min(a, b, c);
    return ch > 24 && ch / (mx || 1) > 0.14;
  };
  const sweep = (ok) => {
    const seen = new Uint8Array(W * H);
    const stack = [];
    const push = (x, y) => { const q = y * W + x; if (!seen[q] && ok(q, depth(x, y))) { seen[q] = 1; stack.push(q); } };
    for (let x = 0; x < W; x++) { push(x, 0); push(x, H - 1); }
    for (let y = 0; y < H; y++) { push(0, y); push(W - 1, y); }
    while (stack.length) {
      const p = stack.pop();
      if (G[p] < 235) { G[p] = 255; wiped[p] = 1; }
      const x = p % W, y = (p / W) | 0;
      if (x > 0) push(x - 1, y);
      if (x < W - 1) push(x + 1, y);
      if (y > 0) push(x, y - 1);
      if (y < H - 1) push(x, y + 1);
    }
  };
  // 1. dark things joined to the edge (anything in the outer 3%, solid dark beyond)
  sweep((q, dp) => G[q] < 235 && (dp < band || (!coloured(q) && dp < solidDeep && avg[q] < 110 && G[q] < 160)));
  // 2. white margin and grey shadow, never ink. Shadows are smooth; the grey
  // edge of a letter or note sits next to black, so it isn't smooth and stays.
  // (In the outermost strip, light coloured streaks from a table or the scanner
  // lid go too; further in, light colour is treated as highlighter and kept.)
  sweep((q, dp) => dp < deep && (G[q] >= 235 || (G[q] >= 120 && (dp < band || (!coloured(q) && Math.abs(G[q] - avg[q]) < 22)))));
  // Long thin lines lying wholly in the border zone (paper edges, fold lines).
  // Anything reaching further in, and short marks like page numbers, stay.
  const lab = new Uint8Array(W * H);
  const comp = [];
  for (let y0 = 0; y0 < H; y0++) for (let x0 = 0; x0 < W; x0++) {
    const i0 = y0 * W + x0;
    if (lab[i0] || G[i0] >= 215 || depth(x0, y0) >= deep) continue;
    comp.length = 0;
    let inside = true, minx = x0, maxx = x0, miny = y0, maxy = y0;
    const st = [i0]; lab[i0] = 1;
    while (st.length) {
      const p = st.pop(); comp.push(p);
      const x = p % W, y = (p / W) | 0;
      if (depth(x, y) >= deep) inside = false;
      if (x < minx) minx = x; if (x > maxx) maxx = x; if (y < miny) miny = y; if (y > maxy) maxy = y;
      for (let dy = -1; dy <= 1; dy++) for (let dx = -1; dx <= 1; dx++) {
        const nx = x + dx, ny = y + dy;
        if (nx < 0 || ny < 0 || nx >= W || ny >= H) continue;
        const q = ny * W + nx;
        if (!lab[q] && G[q] < 215) { lab[q] = 1; st.push(q); }
      }
    }
    const len = Math.max(maxx - minx, maxy - miny);
    if (inside && len > m * 0.12 && comp.length / len < r * 3) for (const p of comp) { G[p] = 255; wiped[p] = 1; }
  }
}

// ---------------- the whole clean-up ----------------
// src: canvas. Returns {canvas, look (the one used), angle}.
export function enhanceCanvas(src, { look = 'auto', straighten = true, strength = 0.6 } = {}) {
  if (look === 'original') {
    const angle = straighten ? detectSkew(src) : 0;
    return { canvas: Math.abs(angle) > 0.08 ? rotateBy(src, angle) : src, look, angle };
  }
  // the page is cleaned first and turned last, so table edges and shadows along
  // the border are removed while they still run straight along the edges, and the
  // corners the turn uncovers come out white
  const angle = straighten ? detectSkew(src) : 0;
  const c = document.createElement('canvas'); c.width = src.width; c.height = src.height; c.getContext('2d').drawImage(src, 0, 0);
  const W = c.width, H = c.height, N = W * H;
  const g = ctx(c);
  const img = g.getImageData(0, 0, W, H);
  const d = img.data;

  // 1. flatten: divide out the paper brightness (per channel, using the grey level)
  const L = new Float32Array(N);
  for (let i = 0; i < N; i++) L[i] = (d[i * 4] * 77 + d[i * 4 + 1] * 150 + d[i * 4 + 2] * 29) / 256;
  const P = paperLevel(L, W, H);
  const rn = new Uint8ClampedArray(N), gn = new Uint8ClampedArray(N), bn = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) {
    const f = 255 / (P[i] * 0.96);
    rn[i] = d[i * 4] * f; gn[i] = d[i * 4 + 1] * f; bn[i] = d[i * 4 + 2] * f;
    L[i] = clamp(L[i] * f, 0, 255);
  }
  // white balance: make the paper neutral (yellowed or tinted paper → white)
  {
    let sr = 0, sg = 0, sb = 0, n = 0;
    for (let i = 0; i < N; i += 7) if (L[i] > 215) { sr += rn[i]; sg += gn[i]; sb += bn[i]; n++; }
    if (n > 100) {
      const m = (sr + sg + sb) / 3;
      const kr = m / sr, kg = m / sg, kb = m / sb;
      for (let i = 0; i < N; i++) { rn[i] *= kr; gn[i] *= kg; bn[i] *= kb; }
    }
  }

  // 2. how "coloured" each pixel is (highlighter, coloured pencil/pen) — 0..1
  let colourW = null, colouredPx = 0;
  if (look === 'auto' || look === 'keep') {
    colourW = new Float32Array(N);
    // chroma measured on a 5×5 average so camera noise doesn't count as colour
    const chroma = new Float32Array(N), mxa = new Float32Array(N);
    for (let i = 0; i < N; i++) {
      const r = rn[i], gg = gn[i], b = bn[i];
      const mx = r > gg ? (r > b ? r : b) : (gg > b ? gg : b);
      const mn = r < gg ? (r < b ? r : b) : (gg < b ? gg : b);
      chroma[i] = mx - mn; mxa[i] = mx;
    }
    const cB = boxBlur(chroma, W, H, 2), mB = boxBlur(mxa, W, H, 2);
    for (let i = 0; i < N; i++) {
      const c = cB[i];
      const w = smooth(c / (mB[i] || 1), 0.07, 0.17) * smooth(c, 12, 26);
      colourW[i] = w;
      if (w > 0.5) colouredPx++;
    }
    if (look === 'auto') look = colouredPx / N > 0.0015 ? 'keep' : 'clean';
  }

  // 3. levels: deepen faint ink, keep paper white
  const gamma = 1 / (1 + strength * 0.9);
  const curve = new Uint8ClampedArray(256);
  for (let v = 0; v < 256; v++) {
    const u = clamp((250 - v) / 215, 0, 1); // how much "ink" (0 paper … 1 full black)
    curve[v] = 255 - 255 * Math.pow(u, gamma);
  }
  const G = new Uint8ClampedArray(N);
  for (let i = 0; i < N; i++) G[i] = curve[L[i] | 0];

  // 4. remove specks (scaled to resolution: ~6 px at 300 dpi letter width)
  // (a staccato dot is ~0.6 mm across; the size limit stays well below that)
  const wiped = new Uint8Array(N);
  despeckle(G, W, H, Math.max(4, Math.round(8 * Math.pow(W / 1440, 2))), wiped);
  cleanBorder(G, W, H, wiped, rn, gn, bn);

  // 5. gentle sharpening of the grey image
  const amt = 0.25 + strength * 0.55;
  if (amt > 0) {
    const B = new Uint8ClampedArray(N);
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) {
      const i = y * W + x;
      B[i] = (G[i - W - 1] + G[i - W] + G[i - W + 1] + G[i - 1] + G[i] + G[i + 1] + G[i + W - 1] + G[i + W] + G[i + W + 1]) / 9;
    }
    for (let y = 1; y < H - 1; y++) for (let x = 1; x < W - 1; x++) { const i = y * W + x; if (G[i] < 252) G[i] = G[i] + amt * (G[i] - B[i]); }
  }

  // 6. compose the chosen look
  if (look === 'bw') {
    const t = 150 + strength * 40;
    for (let i = 0; i < N; i++) { const v = G[i] < t ? 0 : 255; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  } else if (look === 'clean') {
    for (let i = 0; i < N; i++) { const v = G[i]; d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; d[i * 4 + 3] = 255; }
  } else if (look === 'color') {
    for (let i = 0; i < N; i++) {
      const v = G[i];
      if (wiped[i] === 1) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = 255; d[i * 4 + 3] = 255; continue; }
      const r = rn[i], gg = gn[i], b = bn[i], l = (r * 77 + gg * 150 + b * 29) / 256;
      const k = 1.1 * Math.min(1, (255 - v) / 40 + 0.35); // less colour noise on clean paper
      d[i * 4] = v + (r - l) * k; d[i * 4 + 1] = v + (gg - l) * k; d[i * 4 + 2] = v + (b - l) * k; d[i * 4 + 3] = 255;
    }
  } else { // keep: grey music, coloured marks keep their colour
    for (let i = 0; i < N; i++) {
      const v = G[i], w = wiped[i] === 1 ? 0 : colourW[i];
      if (w < 0.02) { d[i * 4] = d[i * 4 + 1] = d[i * 4 + 2] = v; }
      else {
        // the mark's own colour, a little richer (so blue pen stays blue, and
        // notes under a highlighter stay dark because their pixels are dark)
        let r = rn[i], gg = gn[i], b = bn[i];
        if (wiped[i] === 2) { // a removed speck inside a highlight: use the colour around it
          const x = i % W, y = (i / W) | 0; let sr = 0, sg = 0, sb = 0, n = 0;
          for (let dy = -4; dy <= 4; dy += 2) for (let dx = -4; dx <= 4; dx += 2) {
            const q = clamp(y + dy, 0, H - 1) * W + clamp(x + dx, 0, W - 1);
            if (!wiped[q]) { sr += rn[q]; sg += gn[q]; sb += bn[q]; n++; }
          }
          if (n) { r = sr / n; gg = sg / n; b = sb / n; }
        }
        const l = (r * 77 + gg * 150 + b * 29) / 256;
        const k = 1.18;
        d[i * 4] = v + (l + (r - l) * k - v) * w;
        d[i * 4 + 1] = v + (l + (gg - l) * k - v) * w;
        d[i * 4 + 2] = v + (l + (b - l) * k - v) * w;
      }
      d[i * 4 + 3] = 255;
    }
  }
  g.putImageData(img, 0, 0);
  return { canvas: Math.abs(angle) > 0.08 ? rotateBy(c, angle) : c, look, angle };
}
