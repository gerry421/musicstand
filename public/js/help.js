// Help & How-To. Every topic has short written steps, and "Show me", which plays a
// narrated demonstration on the real screen: it lights up each button, says what
// it does (out loud, if the voice is on) and taps it itself, like a video playing
// over the app. Nothing needs tapping to move on; Pause, Next and Stop sit at the
// screen edges.
import { el, icon, modal, closePop, toast } from './ui.js';

let ctx = null; // set by main: { toLibrary, openPractice, viewer, features, isServer, isDrive }
export function initHelp(c) { ctx = c; }

const LS_VOICE = 'musicstand.demoVoice';
const LS_WELCOME = 'musicstand.welcomeHidden';
export const welcomeHidden = () => localStorage.getItem(LS_WELCOME) === '1';
export const hideWelcome = () => localStorage.setItem(LS_WELCOME, '1');
const voiceOn = () => localStorage.getItem(LS_VOICE) !== '0' && 'speechSynthesis' in window;

// iPad only lets a page talk if the first words start during a tap: say nothing,
// right away, to unlock the voice for the demonstration that follows.
function unlockSpeech() {
  try { if ('speechSynthesis' in window) { const u = new SpeechSynthesisUtterance(' '); u.volume = 0; speechSynthesis.cancel(); speechSynthesis.speak(u); } } catch {}
}
let voice = null;
function pickVoice() {
  if (voice || !('speechSynthesis' in window)) return voice;
  const vs = speechSynthesis.getVoices().filter((v) => /^en(-|_|$)/i.test(v.lang));
  const like = (re) => vs.find((v) => re.test(v.name));
  voice = like(/samantha|ava|allison|google us english|aria|jenny|natural/i) || vs.find((v) => /en-US/i.test(v.lang)) || vs[0] || null;
  return voice;
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const norm = (s) => String(s || '').trim().toLowerCase();
const visible = (e) => e && e.isConnected && e.getClientRects().length > 0;

// Find what a step points at. Forms: a function; 'rail:Label', 'left:Label',
// 'right:Label' (a button on the edge rails); 'menu:Text' (an item in the open
// menu); or a CSS selector.
function resolve(at) {
  if (!at) return null;
  if (typeof at === 'function') return at();
  const m = /^(rail|left|right|menu):(.*)$/.exec(at);
  if (m) {
    const want = norm(m[2]);
    if (m[1] === 'menu') return [...document.querySelectorAll('.popover .mitem')].find((b) => visible(b) && norm(b.textContent).startsWith(want)) || null;
    const sel = m[1] === 'rail' ? '.rail .rbtn' : `.rail.${m[1]} .rbtn`;
    return [...document.querySelectorAll(sel)].find((b) => visible(b) && norm(b.getAttribute('aria-label')) === want) || null;
  }
  const all = [...document.querySelectorAll(at)].filter(visible);
  return all[0] || null;
}

let running = null;
const SKIP = Symbol('skip');

class Demo {
  constructor(title, steps, { onEnd } = {}) {
    this.title = title; this.steps = steps; this.onEnd = onEnd;
    this.paused = false; this.stopped = false; this.i = 0; this.tok = {};
    this.build();
  }

  build() {
    const b = (ic, label, fn, cls = '') => {
      const x = el('button', { class: 'demo-btn ' + cls, type: 'button', 'aria-label': label }, icon(ic), el('span', { class: 'lbl', 'data-asis': '' }, label));
      x.addEventListener('click', (e) => { e.stopPropagation(); fn(); });
      return x;
    };
    this.spot = el('div', { class: 'demo-spot' });
    this.finger = el('div', { class: 'demo-finger' });
    this.capTitle = el('div', { class: 'demo-cap-title', 'data-asis': '' });
    this.capText = el('p', { class: 'demo-cap-text', 'data-asis': '' });
    this.bar = el('div', { class: 'demo-progress' }, el('i'));
    this.cap = el('div', { class: 'demo-cap', role: 'status', 'aria-live': 'polite' }, this.capTitle, this.capText, this.bar);
    this.pauseBtn = b('pause', 'Pause', () => this.togglePause());
    this.voiceBtn = b(voiceOn() ? 'volume' : 'volumeOff', voiceOn() ? 'Voice on' : 'Voice off', () => this.toggleVoice());
    if (!('speechSynthesis' in window)) this.voiceBtn.style.display = 'none';
    this.ctlL = el('div', { class: 'demo-ctl left' }, this.pauseBtn, b('replay', 'Start over', () => this.restart()), this.voiceBtn);
    this.ctlR = el('div', { class: 'demo-ctl right' }, b('right', 'Next', () => this.skip(), 'primary'), b('stop', 'Stop', () => this.stop()));
    this.layer = el('div', { class: 'demo-layer' }, this.spot, this.finger, this.cap, this.ctlL, this.ctlR);
    // tapping the dimmed screen pauses / carries on
    this.layer.addEventListener('click', (e) => { if (e.target === this.layer || e.target === this.spot) this.togglePause(); });
    document.body.append(this.layer);
    this.onResize = () => this.place(this.target);
    window.addEventListener('resize', this.onResize);
    window.addEventListener('scroll', this.onResize, true); // follow a scrolling list
  }

  togglePause() {
    this.paused = !this.paused;
    this.layer.classList.toggle('paused', this.paused);
    this.pauseBtn.replaceChildren(icon(this.paused ? 'play' : 'pause'), el('span', { class: 'lbl', 'data-asis': '' }, this.paused ? 'Play' : 'Pause'));
    if (this.paused && 'speechSynthesis' in window) speechSynthesis.cancel();
    this.wake && this.wake();
  }
  toggleVoice() {
    localStorage.setItem(LS_VOICE, voiceOn() ? '0' : '1');
    this.voiceBtn.replaceChildren(icon(voiceOn() ? 'volume' : 'volumeOff'), el('span', { class: 'lbl', 'data-asis': '' }, voiceOn() ? 'Voice on' : 'Voice off'));
    if (!voiceOn() && 'speechSynthesis' in window) speechSynthesis.cancel();
    this.wake && this.wake();
  }
  skip() { this.tok.skipped = true; if ('speechSynthesis' in window) speechSynthesis.cancel(); if (this.paused) this.togglePause(); this.wake && this.wake(); }
  restart() { this.restartReq = true; this.skip(); }
  stop() { this.stopped = true; this.skip(); }

  // wait while paused; resolves early on Next / Stop
  async hold(ms, tok = this.tok) {
    let left = ms * (window.__demoFast || 1);
    while (left > 0 && !tok.skipped && !this.stopped) {
      const t0 = Date.now();
      await new Promise((r) => { this.wake = r; setTimeout(r, Math.min(left, 150)); });
      if (!this.paused) left -= Date.now() - t0;
    }
  }

  async speak(text, tok) {
    const words = text.split(/\s+/).length;
    for (;;) {
      if (tok.skipped || this.stopped) return;
      while (this.paused && !tok.skipped && !this.stopped) await this.hold(150, tok);
      if (tok.skipped || this.stopped) return;
      if (!voiceOn()) { await this.hold(1600 + words * 330, tok); if (!this.paused) return; continue; }
      const done = await new Promise((resolve) => {
        const u = new SpeechSynthesisUtterance(text.replace(/…/g, '.'));
        const v = pickVoice(); if (v) u.voice = v;
        u.rate = 1; u.pitch = 1;
        let over = false;
        const fin = (ok) => { if (!over) { over = true; clearInterval(chk); resolve(ok); } };
        u.onend = () => fin(true); u.onerror = () => fin(false);
        // safety net (some browsers never fire onend), and notice Pause / Next / voice off
        const t0 = Date.now(), limit = 4000 + words * 650;
        const chk = setInterval(() => {
          if (tok.skipped || this.stopped || this.paused || !voiceOn()) { speechSynthesis.cancel(); fin(false); }
          else if (Date.now() - t0 > limit) fin(true);
        }, 120);
        speechSynthesis.cancel();
        speechSynthesis.speak(u);
      });
      if (done || tok.skipped || this.stopped) return;
      if (!voiceOn() && !this.paused) { await this.hold(800 + words * 200, tok); return; }
      // paused mid-sentence: say it again once playing resumes
    }
  }

  async find(at, ms = 2000) {
    const t0 = Date.now();
    for (;;) {
      const t = resolve(at);
      if (t || Date.now() - t0 > ms || this.stopped) return t;
      await sleep(100);
    }
  }

  rectOf(t) {
    if (!t) return null;
    const r = t.getBoundingClientRect();
    return { left: r.left, top: r.top, width: r.width, height: r.height, right: r.left + r.width, bottom: r.top + r.height };
  }

  place(t) {
    this.target = t;
    const W = window.innerWidth, H = window.innerHeight;
    const r = this.rectOf(t);
    const pad = 6;
    if (r) {
      Object.assign(this.spot.style, { left: r.left - pad + 'px', top: r.top - pad + 'px', width: r.width + 2 * pad + 'px', height: r.height + 2 * pad + 'px' });
      this.spot.classList.add('on');
      // the tap dot only for buttons, not for whole areas of the screen
      this.finger.classList.toggle('on', r.width * r.height < 0.06 * W * H);
      Object.assign(this.finger.style, { left: r.left + r.width / 2 + 'px', top: r.top + r.height / 2 + 'px' });
    } else {
      Object.assign(this.spot.style, { left: W / 2 + 'px', top: H / 2 + 'px', width: '0px', height: '0px' });
      this.spot.classList.remove('on');
      this.finger.classList.remove('on');
    }
    // controls sit halfway down each edge, unless that covers what we're showing
    for (const g of [this.ctlL, this.ctlR]) {
      g.classList.remove('top', 'bottom');
      if (!r) continue;
      const gr = g.getBoundingClientRect();
      const hits = (a) => !(a.right < r.left - 8 || a.left > r.right + 8 || a.bottom < r.top - 8 || a.top > r.bottom + 8);
      if (hits(gr)) g.classList.add(r.top + r.height / 2 > H / 2 ? 'top' : 'bottom');
    }
    // the caption goes beside the lit-up part, never under it
    const cw = Math.min(460, W - 2 * 130 > 280 ? W - 2 * 130 : W - 40);
    this.cap.style.width = cw + 'px';
    const ch = this.cap.offsetHeight || 160;
    let left, top;
    if (!r) { left = (W - cw) / 2; top = (H - ch) / 2; }
    else {
      const cx = r.left + r.width / 2;
      left = cx < W / 2 ? r.right + 28 : r.left - 28 - cw;
      if (left < 12 || left + cw > W - 12) left = (W - cw) / 2;
      top = r.top + r.height / 2 - ch / 2;
      // centred caption over a wide target: put it above or below instead
      if (left < r.right && left + cw > r.left) top = r.top + r.height / 2 > H / 2 ? r.top - ch - 24 : r.bottom + 24;
    }
    left = Math.max(12, Math.min(W - cw - 12, left));
    top = Math.max(12, Math.min(H - ch - 12, top));
    Object.assign(this.cap.style, { left: left + 'px', top: top + 'px' });
  }

  async tap(t, tok, how) {
    if (!tok.skipped) {
      this.finger.classList.remove('tap'); void this.finger.offsetWidth; this.finger.classList.add('tap');
      await this.hold(380, tok);
    }
    if (this.stopped) return;
    if (typeof how === 'function') await how(t); else t.click();
    if (!tok.skipped) await this.hold(750, tok); else await sleep(250);
  }

  async step(st) {
    const tok = (this.tok = {});
    if (st.when && !st.when()) return;
    if (st.do) await st.do(this);
    if (this.stopped) return;
    let t = st.at ? await this.find(st.at, st.wait ?? 2000) : null;
    if (st.at && !t && st.optional) return;
    if (t && t.scrollIntoView) {
      const r = t.getBoundingClientRect();
      if (r.top < 0 || r.bottom > window.innerHeight) { t.scrollIntoView({ block: 'center' }); await sleep(150); }
    }
    const say = typeof st.say === 'function' ? st.say() : st.say;
    this.capTitle.textContent = `${this.title} · ${this.i + 1} of ${this.steps.length}`;
    this.capText.textContent = say;
    this.bar.firstChild.style.width = ((this.i + 1) / this.steps.length) * 100 + '%';
    this.place(t);
    if (window.__demoLog) window.__demoLog.push({ title: this.title, i: this.i, at: typeof st.at === 'string' ? st.at : st.at ? 'fn' : '', found: !!t });
    if (st.action) await st.action(this, tok); // e.g. draw on the page
    await this.speak(say, tok);
    if (st.tap && t && !this.stopped) await this.tap(t, tok, st.tap);
    if (st.after && !this.stopped) await st.after(this);
    if (!tok.skipped) await this.hold(st.rest ?? 450, tok);
  }

  async run(onRestart) {
    while (!this.stopped && this.i < this.steps.length) {
      try { await this.step(this.steps[this.i]); }
      catch (e) { console.warn('demo step failed', e); }
      if (this.restartReq) {
        this.restartReq = false; this.i = 0;
        tidy(); if (onRestart) await onRestart(this);
        continue;
      }
      this.i++;
    }
    this.end();
  }

  end() {
    if ('speechSynthesis' in window) speechSynthesis.cancel();
    window.removeEventListener('resize', this.onResize);
    window.removeEventListener('scroll', this.onResize, true);
    this.layer.classList.add('leaving');
    setTimeout(() => this.layer.remove(), 300);
    if (running === this) running = null;
    if (this.onEnd) this.onEnd(!this.stopped, this);
  }
}

// close any open menu or dialog the demonstration opened
function tidy() {
  closePop();
  try { ctx?.viewer()?.closePopover(); } catch {}
  document.querySelectorAll('.modal-back').forEach((m) => m._close && m._close(undefined));
}

export function play(title, steps, opts = {}) {
  unlockSpeech();
  if (running) running.stop();
  const d = new Demo(title, steps, opts);
  running = d;
  return d.run(opts.onRestart);
}

// ---------------- topics ----------------
const isLib = () => !!document.querySelector('.library');
const viewerOpen = () => { const v = ctx.viewer(); return v && !v.closed && v.stage?.isConnected ? v : null; };

async function toLibrary() { tidy(); await ctx.toLibrary(); await sleep(300); }
async function toMusicTab() {
  await toLibrary();
  const b = resolve('rail:Library');
  if (b && !b.classList.contains('active')) { b.click(); await sleep(300); }
}
let practiceNote = '';
async function practice(page = 0) {
  tidy();
  const r = await ctx.openPractice(page);
  practiceNote = r && r.added ? 'I added a practice piece to your library to show you this. You can delete it whenever you like. ' : '';
  await sleep(400);
}
// draw a quick circle on the music, as if with a finger, so Undo has something to undo
async function drawCircle(demo) {
  const v = viewerOpen();
  if (!v) return;
  const page = document.querySelector('.viewer .page .inner');
  if (!page) return;
  const r = page.parentElement.getBoundingClientRect();
  const cx = r.left + r.width * 0.42, cy = r.top + r.height * 0.2, rx = r.width * 0.14, ry = r.height * 0.045;
  const fire = (type, x, y) => page.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 77, pointerType: 'mouse', isPrimary: true, button: 0, buttons: type === 'pointerup' ? 0 : 1, clientX: x, clientY: y }));
  demo.finger.classList.add('on', 'drawing');
  const N = 34;
  for (let k = 0; k <= N; k++) {
    const a = -Math.PI / 2 + (k / N) * Math.PI * 2.08;
    const x = cx + rx * Math.cos(a), y = cy + ry * Math.sin(a);
    demo.finger.style.left = x + 'px'; demo.finger.style.top = y + 'px';
    fire(k === 0 ? 'pointerdown' : 'pointermove', x, y);
    await sleep(28);
  }
  fire('pointerup', cx + rx * Math.cos(-Math.PI / 2 + Math.PI * 2.08), cy + ry * Math.sin(-Math.PI / 2 + Math.PI * 2.08));
  demo.finger.classList.remove('drawing');
  demo.drew = true;
}
const pageRect = (fx0, fx1) => () => {
  const p = document.querySelector('.viewer .page');
  if (!p) return null;
  const r = p.getBoundingClientRect();
  return { getBoundingClientRect: () => ({ left: r.left + r.width * fx0, top: r.top, width: r.width * (fx1 - fx0), height: r.height }) };
};
const firstPieceMore = () => document.querySelector('.lib-row:not(.folder):not(.program) .lib-more');
const settingsSection = (name) => () => [...document.querySelectorAll('.modal .set-sec')].find((s) => norm(s.querySelector('h3')?.textContent) === norm(name)) || null;

function topics() {
  const f = ctx.features();
  return [
    {
      id: 'tour', icon: 'sparkles', title: 'A quick look around', sub: 'One minute: what the buttons on the main screen do.',
      steps: ['The buttons are along the left edge, within reach of your thumb.', 'Library is your music. Programs are set lists, in concert order.', 'Import adds PDFs, photos, MusicXML or MIDI files. Scan photographs printed music.', 'New folder keeps things tidy. Each piece’s ⋮ button has everything else you can do with it.', 'Settings has the look, the pedal, and this Help.'],
      demo: () => [
        { do: toMusicTab, say: 'Welcome to MusicStand! Here’s a one-minute look around. All the buttons sit along the edges of the screen, where your thumbs can reach them.' },
        { at: 'rail:Library', say: 'Library is all your music.' },
        { at: 'rail:Programs', say: 'Programs are set lists: pieces, or just some pages of them, in the order you’ll play them at a concert.' },
        { at: 'rail:Import', say: 'Import adds music: PDFs, photos, MusicXML or MIDI files, from this device or from Google Drive. On a computer, you can also drag files right onto the screen.' },
        { at: 'rail:Scan', say: 'Scan uses the camera to photograph printed music. It straightens the pages and cleans them up for you.' },
        { at: 'rail:New folder', say: 'New folder keeps your music organised. To move a piece into a folder, drag it there. On the iPad, press and hold the piece until it lifts, then slide it.' },
        { at: firstPieceMore, optional: true, say: 'Every piece has this button at the right edge. It has everything else: rename, move, add to a program, clean up the pages, export, and more.' },
        { at: 'rail:Search', say: 'Search finds a piece by name, and this button next to it switches between most recent first, and A to Z.' },
        { at: '#syncBtn', optional: true, say: 'Sync shows your music is saved, and the same on your other devices. It happens by itself.' },
        { at: 'rail:Settings', say: 'Settings is where you choose the look, set up a page-turning pedal, and manage your account.' },
        { at: 'rail:Help', say: 'And Help shows you how to do anything, any time, just like this. Tap a piece to open it. Enjoy playing!' },
      ],
    },
    {
      id: 'read', icon: 'bookOpen', title: 'Reading music and turning pages', sub: 'Next and Back, tapping the page, Go to Page, View, zoom.',
      steps: ['Next and Back are at the bottom of both edges.', 'Or tap the right side of the music to go forward, the left side to go back, or swipe.', 'Go to Page jumps straight to any page.', 'View: one page or two, fit the width, trim white margins, night mode.', 'Hide Controls gives the music the whole screen; tap near an edge to bring them back.', 'A Bluetooth pedal works too: set it up in Settings.'],
      demo: () => [
        { do: () => practice(0), say: () => `${practiceNote}Here’s a piece of music. Let’s turn some pages.` },
        { at: 'right:Next', tap: true, say: 'Next, at the bottom of either edge, turns to the next page.' },
        { at: 'left:Back', tap: true, say: 'Back goes to the page before.' },
        { at: pageRect(0.6, 1), say: 'You can also just tap the right side of the music to go forward, and the left side to go back. Or swipe. Choose which in Settings.' },
        { at: 'rail:Go to page', tap: true, say: 'Go to Page shows every page number, so you can jump straight to one.' },
        { do: tidy, at: 'rail:View', tap: true, say: 'View chooses one page or two side by side, fitting the whole page or the width.' },
        { at: 'menu:Trim white margins', say: 'Trim white margins makes the music bigger by cutting off empty paper. And night mode makes the pages dark.' },
        { do: tidy, at: 'rail:Zoom in', say: 'Zoom in and zoom out make the music bigger or smaller. Fit puts it back.' },
        { at: 'rail:Hide controls', say: 'Hide Controls gives the music the whole screen. Tap near an edge to bring the buttons back.' },
        { say: 'A Bluetooth page-turning pedal works too. Set it up in Settings, under Turning Pages. That’s it!' },
      ],
    },
    {
      id: 'markup', icon: 'pen', title: 'Writing on the music', sub: 'Pen, highlighter, symbols, text, undo.',
      steps: ['Open a piece and tap Mark Up.', 'Pick Pen, Highlight, Shapes, Symbols or Text, then write on the music.', 'Color & Size changes the color and thickness.', 'Eraser rubs out; Select picks a mark to move, copy or delete it.', 'Undo takes back the last change.', 'Tap Done. Markings save by themselves.'],
      demo: () => [
        { do: () => practice(0), at: 'rail:Mark up', tap: true, say: () => `${practiceNote}To write on the music, tap Mark Up.` },
        { at: 'left:Pen', say: 'The buttons change to writing tools. Pen is ready. Watch.' },
        { at: pageRect(0.2, 0.65), action: (d) => drawCircle(d), say: 'Here’s a circle around a tricky spot.' },
        { at: () => resolve('rail:Finger draws') || resolve('rail:Pencil only'), optional: true, say: 'With an Apple Pencil you can write straight away, and fingers still turn pages. This button lets your finger draw too.' },
        { at: 'left:Highlight', say: 'Highlight marks a passage in see-through color.' },
        { at: 'left:Symbols', tap: true, say: 'Symbols adds fingerings, dynamics, breath marks and more. Tap one, then tap the music where it goes.' },
        { do: tidy, at: 'left:Text', say: 'Text types words onto the page.' },
        { at: 'left:Color & size', say: 'Color and Size changes the color and thickness of whatever tool you’re using.' },
        { at: 'left:Eraser', say: 'The eraser rubs out a mark. Select picks one up, to move it, copy it or delete it.' },
        { at: 'right:Undo', tap: (b) => { b.click(); }, say: 'Undo takes back the last change. There goes the circle.', after: (d) => { d.drew = false; } },
        { at: 'left:Done', tap: true, say: 'Done puts the music back to normal. Your markings save by themselves, and they show up on your other devices.' },
      ],
      cleanup: (d) => { const v = viewerOpen(); if (v) { if (d.drew) v.undo(); if (v.tool !== 'none') v.setTool('none'); } },
    },
    {
      id: 'add', icon: 'upload', title: 'Adding music', sub: 'Import files, scan with the camera, drag and drop.',
      steps: ['Tap Import, then choose where the music is: this device, or Google Drive.', 'On a computer, drag PDF or image files straight onto the screen.', 'To photograph printed music, tap Scan, take a picture of each page, then Done.', 'Scans are straightened and cleaned up; you can choose how strong the clean-up is.', 'If you’re inside a folder, new music goes into that folder.'],
      demo: () => [
        { do: toMusicTab, at: 'rail:Import', say: () => (ctx.features().drive
          ? 'To add music, tap Import, then choose where it is: on this device, in Google Drive, or new in your Drive Music folder. PDFs, photos, MusicXML and MIDI files all work.'
          : 'To add music, tap Import, then pick the files. PDFs, photos, MusicXML and MIDI files all work.') },
        { say: 'On a computer, you can simply drag files onto the screen.' },
        { at: 'rail:Scan', say: 'To photograph printed music, tap Scan. Take a picture of each page, then tap Done. MusicStand straightens the pages, cleans off shadows and specks, and makes them into one piece.' },
        { at: 'rail:New folder', say: 'Tip: open a folder first, and new music goes straight into it.' },
      ],
    },
    {
      id: 'folders', icon: 'folder', title: 'Folders', sub: 'Make folders and move pieces into them.',
      steps: ['Tap New folder and give it a name.', 'Drag a piece onto a folder to move it. On the iPad, press and hold the piece until it lifts, then slide it onto the folder.', 'Or use the piece’s ⋮ button, then Move to folder.', 'To move something back out, drag it onto a name in the path at the top.'],
      demo: () => [
        { do: toMusicTab, at: 'rail:New folder', say: 'New folder makes a folder. Give it a name, like Jazz Band, or Spring Concert.' },
        { at: () => document.querySelector('.lib-row:not(.folder):not(.program)'), optional: true, say: 'To move a piece into a folder, drag it onto the folder. On the iPad, press and hold the piece until it lifts, then slide it over.' },
        { at: firstPieceMore, optional: true, tap: true, say: 'Or tap the piece’s button at the right edge…' },
        { at: 'menu:Move to folder', optional: true, say: 'and choose Move to Folder.' },
        { do: tidy, at: '.crumbs', optional: true, say: 'The path at the top shows where you are. Drag a piece onto a name there to move it back out.' },
      ],
    },
    {
      id: 'programs', icon: 'listMusic', title: 'Programs (set lists)', sub: 'Pieces in concert order, played straight through.',
      steps: ['Tap Programs, then New program, and name it.', 'Add pieces, or just some of their pages, in the order you’ll play them.', 'Or, from any piece: ⋮, then Add to a program.', 'Play the program and the pages run straight through from one piece to the next.'],
      demo: () => [
        { do: toLibrary, at: 'rail:Programs', tap: true, say: 'Programs are set lists. Tap Programs.' },
        { at: 'rail:New program', say: 'New Program makes one. Name it, then add pieces, or just some of their pages, in the order you’ll play them.' },
        { say: 'When you play a program, the pages run straight through, from one piece to the next, so you never have to stop and find the next one.' },
        { at: 'rail:Library', tap: true, say: 'You can also add a piece from its own menu: Add to a Program.' },
      ],
    },
    {
      id: 'cleanup', icon: 'wand', title: 'Cleaning up scanned pages', sub: 'Straighten, whiten and sharpen pages you already have.',
      steps: ['Open the piece, tap More, then Clean Up Pages.', 'Choose the look and strength; Show Original compares.', 'Apply to this page or all pages.', 'Changed your mind? More, then Put back original pages.'],
      demo: () => [
        { do: () => practice(0), at: 'rail:More', tap: true, say: () => `${practiceNote}Pages that came from a photo or a copier can be cleaned up. Open the piece, and tap More.` },
        { at: 'menu:Clean up pages', optional: true, say: 'Clean Up Pages straightens crooked pages, whitens the paper, darkens faint notes and removes specks and dark edges. You can compare with the original before you apply it, and put the original back any time.' },
        { do: tidy, say: 'This practice piece is already clean, so there’s nothing to fix here. Try it on a scanned piece.' },
      ],
    },
    f.playalong ? {
      id: 'playalong', icon: 'play', title: 'Play Along', sub: 'Hear the music played, and play along with it.',
      steps: ['Open a piece, tap More, then Play Along.', 'Choose which pages: this page, this and the next, chosen pages, or the whole score.', 'PlayAlong reads the notes (about a minute) and opens by itself when ready.', 'It works best with one piece at a time.'],
      demo: () => [
        { do: () => practice(0), at: 'rail:More', tap: true, say: () => `${practiceNote}Play Along plays the music for you, so you can hear it and play along. Open a piece and tap More.` },
        { at: 'menu:Play Along', say: 'Then Play Along. It asks which pages to send: just this page, this page and the next, pages you choose, or the whole score. One piece at a time works best.' },
        { do: tidy, say: 'PlayAlong reads the notes, which takes about a minute, then opens by itself in a new tab.' },
      ],
    } : null,
    {
      id: 'settings', icon: 'settings', title: 'Pedal, look and settings', sub: 'Page-turn pedal, themes, button size, account.',
      steps: ['Tap Settings.', 'Turning Pages: choose taps, swipes, or edge buttons only, and set up a Bluetooth pedal.', 'Appearance: pick a theme and button size.', 'Account: sign out, switch person, or copy music between accounts.'],
      demo: () => [
        { do: toLibrary, at: 'rail:Settings', tap: true, say: 'Tap Settings.' },
        { at: settingsSection('Turning pages'), say: 'Turning Pages chooses what touching the music does, and sets up a Bluetooth page-turning pedal: press Set Up My Pedal, then press the pedal.' },
        { at: settingsSection('Appearance'), say: 'Appearance changes the look: themes, button size, and how many pages show at once.' },
        { at: settingsSection('Account'), optional: true, say: 'Account is where you sign out, switch to another person, or copy music between accounts.' },
        { do: tidy, say: 'Help and How-To is in Settings too, any time.' },
      ],
    },
  ].filter(Boolean);
}

export async function runTopic(id) {
  const t = topics().find((x) => x.id === id);
  if (!t) return;
  practiceNote = '';
  return play(t.title, t.demo(), {
    onEnd: (finished, d) => {
      tidy();
      try { t.cleanup && t.cleanup(d); } catch {}
      if (finished && id === 'tour') { hideWelcome(); document.querySelector('.welcome')?.remove(); }
      if (finished) toast('Help is always there: tap Help, or Settings.', 3500);
    },
    onRestart: async (d) => { try { t.cleanup && t.cleanup(d); d.drew = false; } catch {} },
  });
}

// The Help & How-To list
export function openHelp() {
  closePop();
  const list = el('div', { class: 'help-list' }, topics().map((t) => {
    const steps = el('ol', { class: 'help-steps', hidden: '' }, t.steps.map((s) => el('li', {}, s)));
    const show = el('button', { class: 'help-show', type: 'button' }, icon(t.icon),
      el('span', { class: 'pick-text' }, el('span', {}, t.title), el('small', { class: 'hint' }, t.sub)),
      el('span', { class: 'help-go' }, icon('play'), el('span', { 'data-asis': '' }, 'Show me')));
    show.addEventListener('click', () => { unlockSpeech(); show.closest('.modal-back')._close(); runTopic(t.id); });
    const how = el('button', { class: 'help-how', type: 'button', 'aria-expanded': 'false' }, icon('menu'), el('span', { class: 'lbl' }, 'Steps'));
    how.addEventListener('click', () => {
      const open = steps.hasAttribute('hidden');
      steps.toggleAttribute('hidden', !open);
      how.setAttribute('aria-expanded', String(open));
    });
    return el('div', { class: 'help-topic' }, el('div', { class: 'help-row' }, show, how), steps);
  }));
  return modal({
    title: 'Help & How-To',
    wide: true,
    body: el('div', { class: 'help' },
      el('p', { class: 'hint' }, 'Tap a topic and MusicStand shows you, on the real screen, out loud. Pause or stop any time with the buttons at the edges. “Steps” lists them to read instead.'),
      list),
    buttons: [{ label: 'Close', class: 'primary' }],
  });
}

// The welcome strip at the top of the library, for someone new.
export function welcomeCard(onHidden) {
  const b = (ic, label, fn, cls = '') => {
    const x = el('button', { class: 'mbtn ' + cls, type: 'button' }, icon(ic), ' ' + label);
    x.addEventListener('click', fn);
    return x;
  };
  const card = el('section', { class: 'welcome' },
    el('div', { class: 'welcome-text' },
      el('h2', {}, 'Welcome to MusicStand'),
      el('p', {}, 'New here? Watch a one-minute tour. It plays right here on the screen and shows you where everything is.')),
    el('div', { class: 'welcome-btns' },
      b('play', 'Watch the tour', () => runTopic('tour'), 'primary'),
      b('bookOpen', 'Try the practice piece', async () => { const r = await ctx.openPractice(0); if (r && r.added) toast('Added “Practice Piece” to your library. Delete it whenever you like.', 4000); }),
      b('help', 'Help & How-To', () => openHelp()),
      b('x', 'Hide this', () => { hideWelcome(); card.remove(); onHidden && onHidden(); }, 'secondary')));
  return card;
}
