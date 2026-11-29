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
};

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
