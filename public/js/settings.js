// Per-device settings (pedal keys, how pages turn, etc.), kept in localStorage.
const KEY = 'musicstand.settings';

export const DEFAULTS = {
  turnMode: 'both',        // 'both' | 'tap' | 'swipe' | 'none'  (rail buttons + pedal always work)
  keysNext: ['ArrowRight', 'ArrowDown', 'PageDown', ' ', 'Enter'],
  keysPrev: ['ArrowLeft', 'ArrowUp', 'PageUp'],
  fingerDraw: true,        // in annotate mode, fingers draw (turned off automatically once a Pencil is used)
  pencilSeen: false,
  perView: 1,              // 1 or 2 pages side by side
  fitMode: 'page',         // 'page' | 'width'
  railsHidden: false,
  nightMode: false,        // inverted pages for dark stages
  turnStep: 'view',        // 'view' = by the number of pages showing, 'one' = always one page
  bigButtons: true,
  theme: 'midnight',
};

// Looks the app can wear. `colors` are just for the little preview in Settings.
export const THEMES = [
  { id: 'midnight', name: 'Midnight', note: 'Deep navy with warm gold', colors: ['#0e1320', '#1a2234', '#e8b04b'] },
  { id: 'ivory', name: 'Ivory', note: 'Light, like good paper', colors: ['#f3efe6', '#fffdf8', '#8c2f39'] },
  { id: 'graphite', name: 'Graphite', note: 'Quiet neutral grey', colors: ['#161719', '#232427', '#7aa7ff'] },
  { id: 'contrast-dark', name: 'High contrast dark', note: 'Black and white, yellow highlights', colors: ['#000000', '#000000', '#ffd400'] },
  { id: 'contrast-light', name: 'High contrast light', note: 'White and black, strong blue', colors: ['#ffffff', '#ffffff', '#0038b8'] },
];

export function applyTheme(id = settings().theme) {
  const t = THEMES.find((x) => x.id === id) || THEMES[0];
  document.documentElement.dataset.theme = t.id;
  const meta = document.querySelector('meta[name=theme-color]');
  if (meta) meta.setAttribute('content', t.colors[0]);
}

let cache = null;
export function settings() {
  if (!cache) {
    try { cache = { ...DEFAULTS, ...(JSON.parse(localStorage.getItem(KEY)) || {}) }; } catch { cache = { ...DEFAULTS }; }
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
