// Settings: page turning + pedal, account, people (admin), sync, storage.
import { settings, setSetting, keyLabel, DEFAULTS, THEMES, applyTheme, applyDevice } from './settings.js';
import { api, profileKey } from './api.js';
import { syncNow, lastStatus } from './sync.js';
import * as store from './store.js';
import { el, icon, modal, ask, confirmBox, toast } from './ui.js';
import { transferDialog } from './transfer.js';

function seg(options, value, onChange) {
  const wrap = el('div', { class: 'seg', role: 'radiogroup' });
  for (const o of options) {
    const b = el('button', { class: 'seg-b' + (o.value === value ? ' on' : ''), type: 'button', role: 'radio', 'aria-checked': String(o.value === value) }, o.label);
    b.addEventListener('click', () => {
      wrap.querySelectorAll('.seg-b').forEach((x) => { x.classList.remove('on'); x.setAttribute('aria-checked', 'false'); });
      b.classList.add('on'); b.setAttribute('aria-checked', 'true');
      onChange(o.value);
    });
    wrap.append(b);
  }
  return wrap;
}
function toggle(label, key, after) {
  const b = el('button', { class: 'toggle' + (settings()[key] ? ' on' : ''), type: 'button', role: 'switch', 'aria-checked': String(!!settings()[key]) }, el('span', { class: 'knob' }));
  b.addEventListener('click', () => {
    setSetting(key, !settings()[key]);
    b.classList.toggle('on', settings()[key]);
    b.setAttribute('aria-checked', String(settings()[key]));
    after && after();
  });
  return el('div', { class: 'row' }, el('span', {}, label), b);
}
const section = (title, ...kids) => el('section', { class: 'set-sec' }, el('h3', {}, title), ...kids);

// Wait for one key press from the pedal.
function learnKey(prompt) {
  return new Promise((resolve) => {
    const onKey = (e) => {
      e.preventDefault(); e.stopPropagation();
      document.removeEventListener('keydown', onKey, true);
      back._close(e.key && e.key !== 'Unidentified' ? e.key : e.code);
    };
    const p = modal({
      title: prompt,
      body: el('p', {}, 'Press the pedal now. (Make sure the pedal is paired in Bluetooth settings.)'),
      buttons: [{ label: 'Cancel', class: 'secondary', value: null }],
    });
    const all = document.querySelectorAll('.modal-back');
    const back = all[all.length - 1];
    document.addEventListener('keydown', onKey, true);
    p.then((v) => { document.removeEventListener('keydown', onKey, true); resolve(v); });
  });
}

export async function openSettings({ onHelp, onTour, session, version, onSignOut, onSwitch, onReconnect, refresh, people = [], onCopied }) {
  const s = settings();
  const body = el('div', { class: 'settings' });
  let leaving = false; // set when an action takes us away (sign out, switch…)

  // ---- page turning ----
  const keysLine = el('div', { class: 'keys' });
  const drawKeys = () => {
    keysLine.replaceChildren(
      el('div', {}, el('b', {}, 'Next page: '), settings().keysNext.map(keyLabel).join(', ')),
      el('div', {}, el('b', {}, 'Previous page: '), settings().keysPrev.map(keyLabel).join(', ')));
  };
  drawKeys();
  const learn = el('button', { class: 'mbtn', type: 'button' }, icon('pedal'), ' Set up my pedal');
  learn.addEventListener('click', async () => {
    const n = await learnKey('Press the pedal for NEXT page');
    if (!n) return;
    const p = await learnKey('Now press the pedal for PREVIOUS page');
    const next = [n, ...settings().keysNext.filter((k) => k !== n && k !== p)];
    const prev = p ? [p, ...settings().keysPrev.filter((k) => k !== p && k !== n)] : settings().keysPrev.filter((k) => k !== n);
    setSetting('keysNext', next); setSetting('keysPrev', prev);
    drawKeys();
    toast('Pedal set up');
  });
  const resetKeys = el('button', { class: 'mbtn secondary', type: 'button' }, 'Reset keys');
  resetKeys.addEventListener('click', () => { setSetting('keysNext', DEFAULTS.keysNext); setSetting('keysPrev', DEFAULTS.keysPrev); drawKeys(); });

  // ---- help ----
  if (onHelp) {
    const go = (label, ic, fn, cls = '') => {
      const b = el('button', { class: 'mbtn ' + cls, type: 'button' }, icon(ic), ' ' + label);
      b.addEventListener('click', () => { b.closest('.modal-back')._close(); fn(); });
      return b;
    };
    body.append(section('Help & How-To',
      el('p', { class: 'hint' }, 'See how to do anything: MusicStand shows you on the real screen, out loud.'),
      el('div', { class: 'btn-row' }, go('Help & How-To', 'help', onHelp, 'primary'), go('Watch the quick tour', 'play', onTour))));
  }

  body.append(section('Turning pages',
    el('p', { class: 'hint' }, 'The edge buttons and a Bluetooth pedal always work. Choose what touching the music does:'),
    seg([
      { label: 'Taps & swipes', value: 'both' }, { label: 'Taps only', value: 'tap' },
      { label: 'Swipes only', value: 'swipe' }, { label: 'Neither', value: 'none' },
    ], s.turnMode, (v) => setSetting('turnMode', v)),
    el('p', { class: 'hint' }, 'Tap the left third of the music to go back, the right third to go forward. Swipe left for the next page.'),
    el('div', { class: 'row' }, el('span', {}, 'With two pages showing, turn by'),
      seg([{ label: 'Two pages', value: 'view' }, { label: 'One page', value: 'one' }], s.turnStep, (v) => setSetting('turnStep', v))),
    el('h4', {}, 'Foot pedal'),
    keysLine,
    el('div', { class: 'btn-row' }, learn, resetKeys),
  ));

  const themes = el('div', { class: 'theme-grid', role: 'radiogroup', 'aria-label': 'Theme' });
  for (const t of THEMES) {
    // the card wears its own style, so its name shows in that style's lettering
    const card = el('button', { class: 'theme-card' + (settings().theme === t.id ? ' on' : ''), type: 'button', role: 'radio', 'aria-checked': String(settings().theme === t.id), 'data-theme': t.id },
      el('span', { class: 'theme-swatch', style: { background: t.colors[0] } },
        el('span', { class: 'ts-rail', style: { background: t.colors[1] } }),
        el('span', { class: 'ts-accent', style: { background: t.colors[2] } }),
        el('span', { class: 'ts-page' })),
      el('span', { class: 'theme-name' }, t.name),
      el('span', { class: 'theme-note' }, t.note));
    card.addEventListener('click', () => {
      setSetting('theme', t.id);
      applyTheme(t.id);
      themes.querySelectorAll('.theme-card').forEach((c) => { c.classList.remove('on'); c.setAttribute('aria-checked', 'false'); });
      card.classList.add('on'); card.setAttribute('aria-checked', 'true');
    });
    themes.append(card);
  }
  const pv = settings().perView;
  body.append(section('Appearance', themes,
    el('h4', {}, 'Buttons and layout'),
    seg([{ label: 'Automatic', value: 'auto' }, { label: 'Touch screen', value: 'touch' }, { label: 'Computer', value: 'computer' }], settings().device,
      (v) => { setSetting('device', v); applyDevice(); window.dispatchEvent(new Event('resize')); refresh && refresh(); }),
    el('p', { class: 'hint' }, 'Computer is more compact, for a mouse or trackpad, and shows the library as a grid. Automatic picks for you.'),
    el('h4', {}, 'Pages on screen'),
    seg([{ label: 'Automatic', value: 'auto' }, { label: 'One', value: 1 }, { label: 'Two', value: 2 }], pv === 1 || pv === 2 ? pv : 'auto',
      (v) => { setSetting('perView', v); window.dispatchEvent(new Event('resize')); }),
    el('p', { class: 'hint' }, 'Automatic shows two pages side by side when the screen is wide (a computer, or a tablet turned sideways with room), and one when it’s upright.'),
  ));

  body.append(section('Display & markings',
    toggle('Trim white margins (bigger music)', 'trim', refresh),
    toggle('Night mode (light notes on dark)', 'nightMode', () => document.querySelector('.viewer')?.classList.toggle('night', settings().nightMode)),
    toggle('Fingers draw when marking up (turns off automatically when an Apple Pencil is used)', 'fingerDraw'),
  ));

  // ---- account ----
  if (session.local) {
    const b = el('button', { class: 'mbtn', type: 'button' }, icon('drive'), ' Connect an account');
    b.addEventListener('click', () => { leaving = true; back()._close(); onSwitch(); });
    body.append(section('Account', el('p', {}, 'You’re using MusicStand on this device only. Connect Google Drive (or a MusicStand server) to keep your music safe and use it on your other devices. You’ll be offered to bring this music along.'), b));
  } else {
    const st = el('div', { class: 'hint' }, `Sync: ${lastStatus.state}${lastStatus.msg ? ' — ' + lastStatus.msg : ''}`);
    const syncB = el('button', { class: 'mbtn', type: 'button' }, icon('sync'), ' Sync now');
    syncB.addEventListener('click', async () => { st.textContent = 'Syncing…'; await syncNow(); st.textContent = `Sync: ${lastStatus.state}${lastStatus.msg ? ' — ' + lastStatus.msg : ''}`; });
    const sw = el('button', { class: 'mbtn', type: 'button' }, icon('users'), ' Switch person');
    sw.addEventListener('click', () => { leaving = true; back()._close(); onSwitch(); });
    const so = el('button', { class: 'mbtn danger', type: 'button' }, icon('logout'), ' Sign out');
    so.addEventListener('click', async () => {
      const wipe = await confirmBox('Sign out', `Also remove your downloaded music from this device? (It stays safe in ${session.mode === 'drive' ? 'your Google Drive' : 'your account on the server'}.)`, 'Remove from device', true);
      leaving = true; back()._close(); onSignOut(wipe);
    });
    if (session.mode === 'drive') {
      const rc = el('button', { class: 'mbtn', type: 'button' }, icon('drive'), ' Reconnect Google');
      rc.addEventListener('click', () => { leaving = true; back()._close(); onReconnect(); });
      body.append(section('Account',
        el('p', {}, 'Your music is kept in ', el('b', {}, 'Google Drive'), ' (', session.user.username, '), in a folder called ', el('b', {}, 'MusicStand'), '. The pieces are ordinary PDFs in its “Music” folder, so you can open them anywhere.'),
        el('p', { class: 'hint' }, 'Google asks you to reconnect about once an hour while syncing; the music on this device keeps working either way.'),
        st,
        el('div', { class: 'btn-row' }, syncB, rc),
        el('div', { class: 'btn-row' }, sw, so)));
    } else {
      const pw = el('button', { class: 'mbtn', type: 'button' }, icon('key'), ' Change my password');
      pw.addEventListener('click', async () => {
        const oldp = await ask('Current password', '', { type: 'password' }); if (oldp == null) return;
        const newp = await ask('New password (at least 6 characters)', '', { type: 'password' }); if (!newp) return;
        try { await api('/api/me/password', { method: 'POST', body: { old: oldp, new: newp } }); toast('Password changed'); }
        catch (e) { toast(e.message); }
      });
      body.append(section('Account',
        el('p', {}, `Signed in as `, el('b', {}, session.user.display || session.user.username), session.user.admin ? ' (administrator)' : '', ` on ${new URL(session.server || location.origin).host}`),
        st,
        el('div', { class: 'btn-row' }, syncB, pw),
        el('div', { class: 'btn-row' }, sw, so)));
    }

    if (session.mode !== 'drive' && session.user.admin) body.append(await peopleSection(session));
  }

  // ---- moving music between accounts ----
  {
    const cp = el('button', { class: 'mbtn', type: 'button' }, icon('copy'), ' Copy Music Between Accounts…');
    cp.addEventListener('click', () => transferDialog({ session, people, onCopied }));
    body.append(section('Other accounts',
      el('p', {}, 'Copy your pieces, with their markings, folders and programs, to another account, or bring them in from one. It works between Google Drive, a MusicStand server and this device, in any direction.'),
      el('div', { class: 'btn-row' }, cp)));
  }

  // ---- storage ----
  if (navigator.storage && navigator.storage.estimate) {
    const est = await navigator.storage.estimate().catch(() => null);
    if (est) body.append(section('This device', el('p', { class: 'hint' }, `Using ${(est.usage / 1e6).toFixed(0)} MB of storage for music on this device. MusicStand ${version}.`)));
  }

  const back = () => document.querySelector('.modal-back');
  await modal({ title: 'Settings', body, wide: true, buttons: [{ label: 'Done', class: 'primary' }] });
  if (!leaving && refresh) refresh();
}

async function peopleSection(session) {
  const box = el('div', { class: 'people-admin' });
  const draw = async () => {
    let users = [];
    try { users = (await api('/api/users')).users; } catch (e) { box.replaceChildren(el('p', { class: 'hint' }, 'Can’t load people while offline.')); return; }
    box.replaceChildren();
    for (const u of users) {
      const reset = el('button', { class: 'mini', type: 'button', 'aria-label': 'Reset password for ' + u.username }, icon('key'));
      reset.addEventListener('click', async () => {
        const p = await ask(`New password for ${u.display || u.username}`, '', { type: 'password' });
        if (!p) return;
        try { await api(`/api/users/${u.id}/password`, { method: 'POST', body: { password: p } }); toast('Password reset'); } catch (e) { toast(e.message); }
      });
      const del = el('button', { class: 'mini danger', type: 'button', 'aria-label': 'Remove ' + u.username }, icon('trash'));
      del.disabled = u.username === session.user.username;
      del.addEventListener('click', async () => {
        if (!(await confirmBox(`Remove ${u.display || u.username}?`, 'Their account and all of their music on the server will be deleted.', 'Remove', true))) return;
        try { await api(`/api/users/${u.id}`, { method: 'DELETE' }); draw(); } catch (e) { toast(e.message); }
      });
      box.append(el('div', { class: 'row person-row' }, el('span', {}, icon('user'), ' ', u.display || u.username, u.admin ? ' (admin)' : '', u.display && u.display !== u.username ? el('span', { class: 'hint' }, ` · signs in as “${u.username}”`) : null), el('span', {}, reset, del)));
    }
  };
  const add = el('button', { class: 'mbtn', type: 'button' }, icon('plus'), ' Add a person');
  add.addEventListener('click', async () => {
    const name = await ask('Their sign-in name', '', { placeholder: 'e.g. philomena' }); if (!name) return;
    const display = await ask('Name to show', name.charAt(0).toUpperCase() + name.slice(1)); if (display == null) return;
    const pass = await ask(`Password for ${display}`, '', { type: 'password' }); if (!pass) return;
    try { await api('/api/users', { method: 'POST', body: { username: name.trim(), display: display.trim(), password: pass, admin: false } }); toast(`${display} added`); draw(); }
    catch (e) { toast(e.message); }
  });
  await draw();
  return section('People', el('p', { class: 'hint' }, 'Everyone gets their own library and markings. They can sign in on the iPad, a Chromebook, or any browser.'), box, add);
}
