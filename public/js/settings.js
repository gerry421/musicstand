import { setIconSet } from './ui.js';
// Per-device settings (pedal keys, how pages turn, etc.), kept in localStorage.
const KEY = 'musicstand.settings';

export const DEFAULTS = {
  turnMode: 'both',        // 'both' | 'tap' | 'swipe' | 'none'  (rail buttons + pedal always work)
  keysNext: ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'],
  keysPrev: ['ArrowLeft', 'ArrowUp', 'PageUp'],
  fingerDraw: true,        // in annotate mode, fingers draw (turned off automatically once a Pencil is used)
  pencilSeen: false,
  perView: 'auto',         // 'auto' (two pages when the screen is wide enough), 1 or 2
  device: 'auto',          // 'auto' | 'touch' | 'computer' — how the controls are sized
  fitMode: 'page',         // 'page' | 'width'
  railsHidden: false,
  nightMode: false,        // inverted pages for dark stages
  turnStep: 'view',        // 'view' = by the number of pages showing, 'one' = always one page
  bigButtons: true,
  theme: 'light-academia',
};

// Looks the app can wear. `colors` are just for the little preview in Settings.
export const THEMES = [
  { id: 'midnight', name: 'Midnight', note: 'Deep navy with warm gold', colors: ['#0e1320', '#1a2234', '#e8b04b'] },
  { id: 'ivory', icons: 'ph-regular', name: 'Ivory', note: 'Light, like good paper', colors: ['#f3efe6', '#fffdf8', '#8c2f39'] },
  { id: 'graphite', name: 'Graphite', note: 'Quiet neutral grey', colors: ['#161719', '#232427', '#7aa7ff'] },
  { id: 'contrast-dark', name: 'High contrast dark', note: 'Black and white, yellow highlights', colors: ['#000000', '#000000', '#ffd400'] },
  { id: 'contrast-light', name: 'High contrast light', note: 'White and black, strong blue', colors: ['#ffffff', '#ffffff', '#0038b8'] },
  { id: 'utilitarian', name: 'Utilitarian', note: 'Plain, sharp and clear', colors: ['#eceef0', '#ffffff', '#0b57d0'] },
  { id: 'japandi', icons: 'ph-light', name: 'Japandi', note: 'Calm stone and sage, soft corners', colors: ['#ece6dc', '#f6f2ea', '#56664a'] },
  { id: 'bento', icons: 'ph-duotone', name: 'Bento', note: 'Tidy tiles and cards', colors: ['#eef0f4', '#ffffff', '#3d3dd6'] },
  { id: 'light-academia', icons: 'ph-regular', name: 'Light Academia', note: 'Parchment and serif titles', colors: ['#efe6d2', '#f8f1e1', '#7a3b2e'] },
  { id: 'dark-academia', icons: 'ph-duotone', name: 'Dark Academia', note: 'Charcoal with muted gold, low glare', colors: ['#121014', '#1a171b', '#c9a25e'] },
  { id: 'mid-century', icons: 'ph-fill', name: 'Mid-Century', note: 'Warm cream, orange and teal', colors: ['#f4ead8', '#fbf5ea', '#b24a22'] },
];

export function applyTheme(id = settings().theme) {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  // each style can draw its icons differently: Lucide (default) or a Phosphor weight
  const set = t.icons || 'lucide';
  if (set === 'lucide') setIconSet(null);
  else import(`./icons-${set}.js`).then((m) => { if (document.documentElement.dataset.theme === t.id) setIconSet(m.default); }).catch(() => setIconSet(null));
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', t.colors[0]);
}

let cache = null;
export function settings() {
  if (!cache) {
    try { cache = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { cache = { ...DEFAULTS }; }
    // 1.5: pages per screen follows the screen shape unless chosen since
    if (!cache.v15) { cache.v15 = true; if (cache.perView === 1) cache.perView = 'auto'; localStorage.setItem(KEY, JSON.stringify(cache)); }
    // 1.11: Light Academia is the default look; devices still on the old default (Midnight) move over once
    if (!cache.themeV2) { cache.themeV2 = true; if (!cache.theme || cache.theme === 'midnight') cache.theme = 'light-academia'; localStorage.setItem(KEY, JSON.stringify(cache)); }
  }
  return cache;
}
export function setSetting(k, v) {
  settings()[k] = v;
  localStorage.setItem(KEY, JSON.stringify(cache));
}
export function keyLabel(k) {
  const names = { ' ': 'Space', ArrowRight: '→', ArrowLeft: '←', ArrowUp: '↑', ArrowDown: '↓', PageDown: 'Page Down', PageUp: 'Page Up', Enter: 'Return' };
  return names[k] || k;
}

// Touch (tablet) or computer (mouse/trackpad) sizing. "auto" decides from the
// pointer: a fine pointer that can hover and no touch screen means computer.
const fineMQ = typeof matchMedia === 'function' ? matchMedia('(hover: hover) and (pointer: fine)') : null;
const touchMQ = typeof matchMedia === 'function' ? matchMedia('(any-pointer: coarse)') : null;
export function isComputer() {
  const d = settings().device;
  if (d === 'computer') return true;
  if (d === 'touch') return false;
  return !!(fineMQ && fineMQ.matches && !(touchMQ && touchMQ.matches));
}
export function applyDevice() {
  document.documentElement.dataset.device = isComputer() ? 'computer' : 'touch';
}
fineMQ && fineMQ.addEventListener?.('change', () => { applyDevice(); window.dispatchEvent(new Event('resize')); });
