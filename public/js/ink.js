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

export function drawItem(g, item, S) {
  if (item.t === 'pen' || item.t === 'hl') strokePath(g, item, S);
  else drawStamp(g, item, S);
}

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
