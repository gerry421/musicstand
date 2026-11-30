// Annotation drawing. Everything is stored as vectors in "page-width units"
// (x: 0‥1 across the page, y: 0‥height/width down it), so markings stay sharp at any
// zoom, on any screen, and line up on every device.
//
// item types:
//   pen   {pts:[x,y,pressure,…], w, c}
//   hl    highlighter, drawn translucent with multiply blending
//   stamp {x,y,s,g}  musical symbol (see STAMPS)
//   text  {x,y,s,g}  typed text

export const COLORS = [
  { c: '#1a1a1a', name: 'Black' },
  { c: '#d32f2f', name: 'Red' },
  { c: '#1565c0', name: 'Blue' },
  { c: '#2e7d32', name: 'Green' },
  { c: '#8e24aa', name: 'Purple' },
  { c: '#ef6c00', name: 'Orange' },
];
export const HL_COLORS = [
  { c: '#ffe14d', name: 'Yellow' },
  { c: '#7ee787', name: 'Green' },
  { c: '#7cc4ff', name: 'Blue' },
  { c: '#ff9bd2', name: 'Pink' },
  { c: '#ffb14d', name: 'Orange' },
];
// widths in page-width units
export const PEN_SIZES = [0.0018, 0.0032, 0.0055];
export const HL_SIZES = [0.012, 0.02, 0.032];
export const STAMP_SIZES = [0.026, 0.036, 0.05];
export const SHAPE_SIZES = [0.0022, 0.0038, 0.0065];

// Shapes: {t:'shape', k, x1,y1,x2,y2, c, w}. For box shapes (x1,y1)-(x2,y2) are opposite
// corners; for lines and arrows they are the two ends (arrowhead at x2,y2).
export const SHAPES = [
  { k: 'oval', label: 'Oval', box: true, def: [0.16, 0.06] },
  { k: 'circle', label: 'Circle', box: true, even: true, def: [0.07, 0.07] },
  { k: 'rect', label: 'Rectangle', box: true, def: [0.2, 0.08] },
  { k: 'square', label: 'Square', box: true, even: true, def: [0.08, 0.08] },
  { k: 'rbox', label: 'Rounded box', box: true, def: [0.2, 0.08] },
  { k: 'line', label: 'Line', def: [0.14, 0] },
  { k: 'arrow', label: 'Arrow', def: [0.12, 0] },
  { k: 'darrow', label: 'Two-way arrow', def: [0.14, 0] },
  { k: 'bracket', label: 'Bracket', box: true, def: [0.03, 0.12] },
];
export const SHAPE_BY_K = Object.fromEntries(SHAPES.map((x) => [x.k, x]));

const SERIF = '"Times New Roman", Georgia, "Noto Serif", serif';
const SANS = '-apple-system, "Helvetica Neue", Arial, sans-serif';

export const STAMPS = [
  { g: 'pp', label: 'pp', kind: 'dyn' }, { g: 'p', label: 'p', kind: 'dyn' }, { g: 'mp', label: 'mp', kind: 'dyn' },
  { g: 'mf', label: 'mf', kind: 'dyn' }, { g: 'f', label: 'f', kind: 'dyn' }, { g: 'ff', label: 'ff', kind: 'dyn' },
  { g: 'sfz', label: 'sfz', kind: 'dyn' }, { g: 'cresc', label: 'cresc. hairpin', kind: 'vec' },
  { g: 'dim', label: 'dim. hairpin', kind: 'vec' }, { g: '♯', label: 'sharp', kind: 'acc' },
  { g: '♭', label: 'flat', kind: 'acc' }, { g: '♮', label: 'natural', kind: 'acc' },
  { g: '0', label: 'finger 0', kind: 'fing' }, { g: '1', label: 'finger 1', kind: 'fing' }, { g: '2', label: 'finger 2', kind: 'fing' },
  { g: '3', label: 'finger 3', kind: 'fing' }, { g: '4', label: 'finger 4', kind: 'fing' }, { g: '5', label: 'finger 5', kind: 'fing' },
  { g: 'down', label: 'down-bow', kind: 'vec' }, { g: 'up', label: 'up-bow', kind: 'vec' },
  { g: 'breath', label: 'breath', kind: 'vec' }, { g: 'fermata', label: 'fermata', kind: 'vec' },
  { g: 'accent', label: 'accent', kind: 'vec' }, { g: 'caesura', label: 'caesura', kind: 'vec' },
  { g: 'circle', label: 'circle', kind: 'vec' }, { g: 'box', label: 'box', kind: 'vec' },
  { g: 'rit.', label: 'rit.', kind: 'word' }, { g: 'a tempo', label: 'a tempo', kind: 'word' },
  { g: 'watch', label: 'watch (glasses)', kind: 'vec' }, { g: 'arrow', label: 'arrow', kind: 'vec' },
];
const STAMP_BY_G = Object.fromEntries(STAMPS.map((s) => [s.g, s]));

export function penWidth(item, p, S) {
  if (item.t === 'hl') return item.w * S;
  return item.w * S * (0.45 + 0.9 * (p ?? 0.5));
}

function strokePath(g, item, S, from = 0) {
  const pts = item.pts;
  const n = pts.length / 3;
  g.strokeStyle = item.c;
  g.lineCap = 'round';
  g.lineJoin = 'round';
  if (item.t === 'hl') {
    g.lineWidth = item.w * S;
    g.beginPath();
    const s = Math.max(0, from - 1);
    g.moveTo(pts[s * 3] * S, pts[s * 3 + 1] * S);
    if (n === 1) g.lineTo(pts[0] * S + 0.01, pts[1] * S);
    for (let i = s + 1; i < n; i++) g.lineTo(pts[i * 3] * S, pts[i * 3 + 1] * S);
    g.stroke();
    return;
  }
  // pen: variable width, segment by segment, with midpoint smoothing
  if (n === 1) {
    g.fillStyle = item.c;
    g.beginPath();
    g.arc(pts[0] * S, pts[1] * S, penWidth(item, pts[2], S) / 2, 0, Math.PI * 2);
    g.fill();
    return;
  }
  for (let i = Math.max(1, from); i < n; i++) {
    const x0 = pts[(i - 1) * 3] * S, y0 = pts[(i - 1) * 3 + 1] * S;
    const x1 = pts[i * 3] * S, y1 = pts[i * 3 + 1] * S;
    g.lineWidth = penWidth(item, (pts[(i - 1) * 3 + 2] + pts[i * 3 + 2]) / 2, S);
    g.beginPath();
    if (i >= 2) {
      const xp = pts[(i - 2) * 3] * S, yp = pts[(i - 2) * 3 + 1] * S;
      g.moveTo((xp + x0) / 2, (yp + y0) / 2);
      g.quadraticCurveTo(x0, y0, (x0 + x1) / 2, (y0 + y1) / 2);
      if (i === n - 1) g.lineTo(x1, y1);
    } else {
      g.moveTo(x0, y0);
      g.lineTo((x0 + x1) / 2, (y0 + y1) / 2);
      if (n === 2) g.lineTo(x1, y1);
    }
    g.stroke();
  }
}

// Draw a stamp/text centred at (x,y). Size s = nominal glyph height.
export function drawStamp(g, item, S) {
  const x = item.x * S, y = item.y * S, s = item.s * S;
  const def = STAMP_BY_G[item.g];
  g.save();
  g.fillStyle = item.c; g.strokeStyle = item.c;
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.textAlign = 'center'; g.textBaseline = 'middle';
  const lw = Math.max(1, s * 0.09);
  g.lineWidth = lw;
  if (item.t === 'text') {
    g.font = `${s * 0.8}px ${SANS}`;
    g.fillText(item.g, x, y);
  } else if (!def) {
    g.font = `${s}px ${SANS}`; g.fillText(item.g, x, y);
  } else if (def.kind === 'dyn') {
    g.font = `italic bold ${s * 1.05}px ${SERIF}`; g.fillText(item.g, x, y);
  } else if (def.kind === 'word') {
    g.font = `italic ${s * 0.75}px ${SERIF}`; g.fillText(item.g, x, y);
  } else if (def.kind === 'acc') {
    g.font = `${s * 1.1}px ${SERIF}`; g.fillText(item.g, x, y);
  } else if (def.kind === 'fing') {
    g.font = `bold ${s * 0.8}px ${SANS}`; g.fillText(item.g, x, y);
  } else {
    const h = s / 2;
    g.beginPath();
    switch (item.g) {
      case 'down': // ⊓
        g.lineWidth = lw * 0.8;
        g.moveTo(x - h * 0.6, y + h * 0.55); g.lineTo(x - h * 0.6, y - h * 0.45);
        g.lineTo(x + h * 0.6, y - h * 0.45); g.lineTo(x + h * 0.6, y + h * 0.55); g.stroke();
        g.fillRect(x - h * 0.6 - lw / 2, y - h * 0.45 - lw * 0.8, h * 1.2 + lw, lw * 1.6);
        break;
      case 'up': // V
        g.moveTo(x - h * 0.45, y - h * 0.6); g.lineTo(x, y + h * 0.6); g.lineTo(x + h * 0.45, y - h * 0.6); g.stroke(); break;
      case 'breath': // comma-like tick
        g.lineWidth = lw * 1.3;
        g.moveTo(x - h * 0.1, y - h * 0.55); g.quadraticCurveTo(x + h * 0.35, y - h * 0.1, x - h * 0.25, y + h * 0.5); g.stroke();
        g.beginPath(); g.arc(x - h * 0.05, y - h * 0.45, lw * 1.3, 0, Math.PI * 2); g.fill(); break;
      case 'fermata':
        g.arc(x, y + h * 0.35, h * 0.8, Math.PI, 0); g.stroke();
        g.beginPath(); g.arc(x, y + h * 0.2, lw * 1.4, 0, Math.PI * 2); g.fill(); break;
      case 'accent':
        g.moveTo(x - h * 0.7, y - h * 0.4); g.lineTo(x + h * 0.7, y); g.lineTo(x - h * 0.7, y + h * 0.4); g.stroke(); break;
      case 'caesura':
        g.lineWidth = lw * 1.2;
        g.moveTo(x - h * 0.55, y + h * 0.6); g.lineTo(x - h * 0.05, y - h * 0.6);
        g.moveTo(x + h * 0.05, y + h * 0.6); g.lineTo(x + h * 0.55, y - h * 0.6); g.stroke(); break;
      case 'circle':
        g.lineWidth = lw * 0.8; g.arc(x, y, h * 0.95, 0, Math.PI * 2); g.stroke(); break;
      case 'box':
        g.lineWidth = lw * 0.8; g.strokeRect(x - h * 1.1, y - h * 0.8, h * 2.2, h * 1.6); break;
      case 'cresc':
        g.lineWidth = lw * 0.7; g.moveTo(x + h * 1.6, y - h * 0.45); g.lineTo(x - h * 1.6, y); g.lineTo(x + h * 1.6, y + h * 0.45); g.stroke(); break;
      case 'dim':
        g.lineWidth = lw * 0.7; g.moveTo(x - h * 1.6, y - h * 0.45); g.lineTo(x + h * 1.6, y); g.lineTo(x - h * 1.6, y + h * 0.45); g.stroke(); break;
      case 'watch': // eyeglasses
        g.lineWidth = lw * 0.8;
        g.arc(x - h * 0.55, y + h * 0.1, h * 0.38, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.arc(x + h * 0.55, y + h * 0.1, h * 0.38, 0, Math.PI * 2); g.stroke();
        g.beginPath(); g.moveTo(x - h * 0.17, y); g.quadraticCurveTo(x, y - h * 0.15, x + h * 0.17, y);
        g.moveTo(x - h * 0.93, y); g.lineTo(x - h * 1.15, y - h * 0.4);
        g.moveTo(x + h * 0.93, y); g.lineTo(x + h * 1.15, y - h * 0.4); g.stroke(); break;
      case 'arrow':
        g.lineWidth = lw * 0.9;
        g.moveTo(x - h * 0.9, y); g.lineTo(x + h * 0.9, y);
        g.moveTo(x + h * 0.4, y - h * 0.45); g.lineTo(x + h * 0.9, y); g.lineTo(x + h * 0.4, y + h * 0.45); g.stroke(); break;
      default:
        g.font = `${s}px ${SANS}`; g.fillText(item.g, x, y);
    }
  }
  g.restore();
}

export function stampExtent(item) {
  // half-width / half-height in page-width units, for hit testing
  const s = item.s;
  if (item.t === 'text') return { hw: Math.max(s * 0.4, item.g.length * s * 0.24), hh: s * 0.5 };
  if (item.g === 'cresc' || item.g === 'dim') return { hw: s * 0.85, hh: s * 0.3 };
  const def = STAMP_BY_G[item.g];
  if (def && (def.kind === 'dyn' || def.kind === 'word')) return { hw: Math.max(s * 0.4, item.g.length * s * 0.3), hh: s * 0.5 };
  return { hw: s * 0.55, hh: s * 0.5 };
}

function distSeg(px, py, ax, ay, bx, by) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  let t = l2 ? ((px - ax) * dx + (py - ay) * dy) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  const x = ax + t * dx - px, y = ay + t * dy - py;
  return Math.sqrt(x * x + y * y);
}

export function hitTest(item, x, y, r) {
  if (item.t === 'shape') {
    const rr = r + item.w / 2;
    for (const pl of shapePolylines(item)) {
      if (pl.length === 2 && Math.hypot(pl[0] - x, pl[1] - y) <= rr) return true;
      for (let i = 2; i < pl.length; i += 2) if (distSeg(x, y, pl[i - 2], pl[i - 1], pl[i], pl[i + 1]) <= rr) return true;
    }
    return false;
  }
  if (item.t === 'stamp' || item.t === 'text') {
    const { hw, hh } = stampExtent(item);
    return Math.abs(x - item.x) <= hw + r && Math.abs(y - item.y) <= hh + r;
  }
  const p = item.pts;
  const rr = r + item.w / 2;
  if (p.length === 3) return Math.hypot(p[0] - x, p[1] - y) <= rr;
  for (let i = 3; i < p.length; i += 3) if (distSeg(x, y, p[i - 3], p[i - 2], p[i], p[i + 1]) <= rr) return true;
  return false;
}

// Outline of a shape as path commands in page-width units:
// ['M',x,y] ['L',x,y] ['C',c1x,c1y,c2x,c2y,x,y] ['Z']. Used for screen and PDF alike.
export function shapeCommands(it) {
  const { x1, y1, x2, y2 } = it;
  const l = Math.min(x1, x2), r = Math.max(x1, x2), t = Math.min(y1, y2), b = Math.max(y1, y2);
  const cmds = [];
  const k = 0.5523;
  switch (it.k) {
    case 'oval': case 'circle': {
      const cx = (l + r) / 2, cy = (t + b) / 2, rx = (r - l) / 2, ry = (b - t) / 2;
      cmds.push(['M', cx + rx, cy],
        ['C', cx + rx, cy + ry * k, cx + rx * k, cy + ry, cx, cy + ry],
        ['C', cx - rx * k, cy + ry, cx - rx, cy + ry * k, cx - rx, cy],
        ['C', cx - rx, cy - ry * k, cx - rx * k, cy - ry, cx, cy - ry],
        ['C', cx + rx * k, cy - ry, cx + rx, cy - ry * k, cx + rx, cy], ['Z']);
      break;
    }
    case 'rect': case 'square':
      cmds.push(['M', l, t], ['L', r, t], ['L', r, b], ['L', l, b], ['Z']);
      break;
    case 'rbox': {
      const rr = Math.min((r - l) / 2, (b - t) / 2, 0.02), q = rr * (1 - k);
      cmds.push(['M', l + rr, t], ['L', r - rr, t], ['C', r - q, t, r, t + q, r, t + rr], ['L', r, b - rr], ['C', r, b - q, r - q, b, r - rr, b],
        ['L', l + rr, b], ['C', l + q, b, l, b - q, l, b - rr], ['L', l, t + rr], ['C', l, t + q, l + q, t, l + rr, t], ['Z']);
      break;
    }
    case 'bracket': {
      const lip = Math.min(r - l, (b - t) / 3);
      cmds.push(['M', l + lip, t], ['L', l, t], ['L', l, b], ['L', l + lip, b]);
      break;
    }
    case 'line': case 'arrow': case 'darrow': {
      cmds.push(['M', x1, y1], ['L', x2, y2]);
      const len = Math.hypot(x2 - x1, y2 - y1) || 1e-6;
      const hs = Math.min(len * 0.45, Math.max(0.014, it.w * 4.5));
      const head = (hx, hy, dx, dy) => {
        const ux = dx / len, uy = dy / len;
        cmds.push(['M', hx - ux * hs - uy * hs * 0.55, hy - uy * hs + ux * hs * 0.55], ['L', hx, hy], ['L', hx - ux * hs + uy * hs * 0.55, hy - uy * hs - ux * hs * 0.55]);
      };
      if (it.k !== 'line') head(x2, y2, x2 - x1, y2 - y1);
      if (it.k === 'darrow') head(x1, y1, x1 - x2, y1 - y2);
      break;
    }
  }
  return cmds;
}

function drawShape(g, it, S) {
  g.save();
  g.strokeStyle = it.c;
  g.lineWidth = Math.max(1, it.w * S);
  g.lineCap = 'round'; g.lineJoin = 'round';
  g.beginPath();
  for (const c of shapeCommands(it)) {
    if (c[0] === 'M') g.moveTo(c[1] * S, c[2] * S);
    else if (c[0] === 'L') g.lineTo(c[1] * S, c[2] * S);
    else if (c[0] === 'C') g.bezierCurveTo(c[1] * S, c[2] * S, c[3] * S, c[4] * S, c[5] * S, c[6] * S);
    else g.closePath();
  }
  g.stroke();
  g.restore();
}

// Shape outline as a list of polylines (for hit testing).
function shapePolylines(it) {
  const out = [];
  let cur = null, px = 0, py = 0, sx = 0, sy = 0;
  for (const c of shapeCommands(it)) {
    if (c[0] === 'M') { cur = [c[1], c[2]]; out.push(cur); px = sx = c[1]; py = sy = c[2]; }
    else if (c[0] === 'L') { cur.push(c[1], c[2]); px = c[1]; py = c[2]; }
    else if (c[0] === 'C') {
      for (let i = 1; i <= 10; i++) {
        const t = i / 10, u = 1 - t;
        const x = u * u * u * px + 3 * u * u * t * c[1] + 3 * u * t * t * c[3] + t * t * t * c[5];
        const y = u * u * u * py + 3 * u * u * t * c[2] + 3 * u * t * t * c[4] + t * t * t * c[6];
        cur.push(x, y);
      }
      px = c[5]; py = c[6];
    } else cur.push(sx, sy);
  }
  return out;
}

export function drawItem(g, item, S) {
  if (item.t === 'pen' || item.t === 'hl') strokePath(g, item, S);
  else if (item.t === 'shape') drawShape(g, item, S);
  else drawStamp(g, item, S);
}

// ---------- selecting & editing ----------
export function bbox(it) {
  if (it.t === 'stamp' || it.t === 'text') {
    const { hw, hh } = stampExtent(it);
    return { x0: it.x - hw, y0: it.y - hh, x1: it.x + hw, y1: it.y + hh };
  }
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  const add = (x, y) => { x0 = Math.min(x0, x); y0 = Math.min(y0, y); x1 = Math.max(x1, x); y1 = Math.max(y1, y); };
  if (it.t === 'shape') { add(it.x1, it.y1); add(it.x2, it.y2); }
  else for (let i = 0; i < it.pts.length; i += 3) add(it.pts[i], it.pts[i + 1]);
  const p = (it.w || 0) / 2;
  return { x0: x0 - p, y0: y0 - p, x1: x1 + p, y1: y1 + p };
}

const r4 = (v) => Math.round(v * 10000) / 10000;

// Map an item from one box to another (move and/or resize).
export function transform(it, a, b) {
  const sx = (b.x1 - b.x0) / Math.max(1e-6, a.x1 - a.x0);
  const sy = (b.y1 - b.y0) / Math.max(1e-6, a.y1 - a.y0);
  const mx = (x) => r4(b.x0 + (x - a.x0) * sx), my = (y) => r4(b.y0 + (y - a.y0) * sy);
  if (it.t === 'stamp' || it.t === 'text') return { ...it, x: mx(it.x), y: my(it.y), s: r4(Math.max(0.008, it.s * Math.sqrt(sx * sy))) };
  if (it.t === 'shape') return { ...it, x1: mx(it.x1), y1: my(it.y1), x2: mx(it.x2), y2: my(it.y2) };
  const pts = it.pts.slice();
  for (let i = 0; i < pts.length; i += 3) { pts[i] = mx(pts[i]); pts[i + 1] = my(pts[i + 1]); }
  return { ...it, pts };
}

export function isLineShape(it) { return it.t === 'shape' && !SHAPE_BY_K[it.k]?.box; }

// One page's ink: a highlighter canvas (translucent, multiplied onto the music)
// under a regular ink canvas.
export class PageInk {
  constructor(pageEl) {
    this.hl = document.createElement('canvas');
    this.hl.className = 'ink hl';
    this.ink = document.createElement('canvas');
    this.ink.className = 'ink pen';
    pageEl.append(this.hl, this.ink);
    this.S = 1;
  }
  resize(cssW, cssH) {
    let dpr = window.devicePixelRatio || 1;
    const max = 9_000_000;
    if (cssW * cssH * dpr * dpr > max) dpr = Math.sqrt(max / (cssW * cssH));
    const w = Math.round(cssW * dpr), h = Math.round(cssH * dpr);
    for (const c of [this.hl, this.ink]) {
      if (c.width !== w || c.height !== h) { c.width = w; c.height = h; }
    }
    this.S = w; // pixels per page-width unit
  }
  redraw(items) {
    const gh = this.hl.getContext('2d');
    const gi = this.ink.getContext('2d');
    gh.clearRect(0, 0, this.hl.width, this.hl.height);
    gi.clearRect(0, 0, this.ink.width, this.ink.height);
    for (const it of items) drawItem(it.t === 'hl' ? gh : gi, it, this.S);
  }
  drawLive(item, fromPoint) {
    const g = (item.t === 'hl' ? this.hl : this.ink).getContext('2d');
    strokePath(g, item, this.S, fromPoint);
  }
}

// Rasterise one stamp/text item into a canvas (used for PDF export).
export function stampCanvas(item, pxPerUnit) {
  const { hw, hh } = stampExtent(item);
  const pad = item.s * 0.3;
  const wU = (hw + pad) * 2, hU = (hh + pad) * 2;
  const c = document.createElement('canvas');
  c.width = Math.max(4, Math.ceil(wU * pxPerUnit));
  c.height = Math.max(4, Math.ceil(hU * pxPerUnit));
  const g = c.getContext('2d');
  drawStamp(g, { ...item, x: wU / 2, y: hU / 2 }, pxPerUnit);
  return { canvas: c, wU, hU };
}
