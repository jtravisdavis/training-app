// Everything that only exists when the app runs on its own (not inside Claude): the backup and sync card,
// the optional coach key, install and update prompts, and the storage warning.

import { use } from './platform/index.js';
import { coachKey, setCoachKey } from './platform/coach.js';

const $ = (s) => document.querySelector(s);
const clock = (ms) => new Date(ms).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
const TOKEN_URL =
  'https://github.com/settings/personal-access-tokens/new?' +
  new URLSearchParams({
    // Kept to plain letters: GitHub's token form is not known to accept accented names.
    name: 'Tap Gi',
    description: 'Lets the Tap Gi app read and write the private training-data repository.',
    expires_in: '366',
    contents: 'write',
  });

/**
 * What to show for a sync status. Pure, so it can be tested.
 * @returns {{tag:string, cls:string, line:string, today:string}} tag and colour for the status chip, a full
 *   line for the settings card, and a short line for under today's session.
 */
export function syncLine(st, { sessions = 0 } = {}) {
  if (!st || st.state === 'off') {
    const line = 'Your log is saved on this device only. Connect the data repository to back it up.';
    return {
      tag: sessions ? 'Not backed up' : '',
      cls: 'amber',
      line,
      today: sessions ? 'Saved on this device only. Set up backup on the Plan tab.' : '',
    };
  }
  const n = st.pending || 0;
  const wait = n ? `${n} change${n > 1 ? 's' : ''} waiting to upload` : '';
  if (st.state === 'syncing')
    return {
      tag: 'Syncing…',
      cls: 'amber',
      line: 'Syncing with ' + st.repo + '…',
      today: 'Saved. Backing up…',
    };
  if (st.state === 'offline') {
    const line = n
      ? `Offline. ${wait}; they go up when you are back online.`
      : 'Offline. Nothing is waiting to upload.';
    return { tag: n ? 'Offline' : '', cls: 'amber', line, today: n ? `Saved on this device. ${wait}.` : '' };
  }
  if (st.state === 'auth' || st.state === 'error') {
    return {
      tag: 'Backup failed',
      cls: 'red',
      line: st.message,
      today: 'Saved on this device. Backup failed: see the Plan tab.',
    };
  }
  if (n) return { tag: 'Saving…', cls: 'amber', line: wait + '.', today: 'Saved. ' + wait + '.' };
  const at = st.last ? clock(st.last) : '';
  return {
    tag: '',
    cls: 'green',
    line: (at ? `Backed up at ${at}` : 'Connected') + ` · ${st.repo}`,
    today: at ? 'Backed up ' + at : '',
  };
}

function wireSync(sync, hooks) {
  const card = $('#sa-sync');
  card.hidden = false;
  $('#sa-tokenlink').href = TOKEN_URL;
  const msg = (t, bad) => {
    $('#sa-msg').textContent = t || '';
    $('#sa-msg').classList.toggle('warn', !!bad);
  };

  let was = '';
  sync.onStatus((st) => {
    const v = syncLine(st);
    const on = st.state !== 'off';
    $('#sa-off').hidden = on;
    $('#sa-on').hidden = !on;
    const chip = $('#sa-state');
    chip.textContent = on ? v.tag || 'Backed up' : 'Off';
    // Quiet while all is well. Something to do about it is a filled tag.
    chip.className = 'tag ' + (!on ? 'plain grey' : v.cls === 'red' ? 'red' : 'plain ' + v.cls);
    // Setting it up, and a token that stopped working, are what this row is there for: open it.
    if (st.state !== was && (!on || st.state === 'auth')) card.open = true;
    was = st.state;
    $('#sa-line').textContent = v.line;
    $('#sa-now').disabled = st.state === 'syncing';
    hooks.onStatus?.(st);
  });
  sync.onHistory((h) => hooks.onHistory?.(h));

  $('#sa-connect').addEventListener('click', async () => {
    const b = $('#sa-connect');
    b.disabled = true;
    b.textContent = 'Connecting…';
    msg('');
    try {
      await sync.connect($('#sa-token').value, $('#sa-repo').value);
      $('#sa-token').value = '';
      msg('Connected. Your log is backed up and stays in step from now on.');
    } catch (e) {
      msg(e?.message || 'Could not connect.', true);
    }
    b.disabled = false;
    b.textContent = 'Connect';
  });
  $('#sa-now').addEventListener('click', async () => {
    msg('');
    const st = await sync.sync();
    if (st.state === 'idle') msg('Up to date.');
  });
  let armed = 0;
  $('#sa-disc').addEventListener('click', () => {
    // Two taps: the first explains, the second does it.
    if (Date.now() - armed > 6000) {
      armed = Date.now();
      return msg(
        'Tap Disconnect again to remove the access token from this device. Your data stays here and on GitHub.',
      );
    }
    armed = 0;
    sync.disconnect();
    msg('Disconnected. This device no longer backs up.');
  });

  // Pull when the app comes to the front, push when it goes to the back, and catch up when back online.
  let lastPull = 0;
  const pull = () => {
    if (!sync.connected || Date.now() - lastPull < 30_000) return;
    lastPull = Date.now();
    sync.sync();
  };
  pull();
  addEventListener('online', () => sync.connected && sync.sync());
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') pull();
    // Count what is waiting now: a set logged a moment ago may not be in `status` yet.
    else if (sync.pending) sync.sync();
  });
}

function wireCoachKey(hooks) {
  $('#sa-ai').hidden = false;
  const paint = (t) => {
    const has = !!coachKey();
    $('#sa-keystate').textContent = has ? 'On' : 'Off';
    $('#sa-keystate').className = 'tag plain ' + (has ? 'green' : 'grey');
    $('#sa-keydel').hidden = !has;
    $('#sa-key').placeholder = has ? 'Key saved on this device' : 'sk-ant-…';
    $('#sa-keymsg').textContent = t || '';
  };
  paint();
  $('#sa-keysave').addEventListener('click', () => {
    const k = $('#sa-key').value.trim();
    if (!/^sk-ant-\S{20,}$/.test(k))
      return paint('That does not look like an Anthropic API key. It starts with sk-ant-.');
    setCoachKey(k);
    $('#sa-key').value = '';
    paint('Saved. The Coach tab and the photo buttons are on.');
    hooks.onCoachKey?.();
  });
  $('#sa-keydel').addEventListener('click', () => {
    setCoachKey('');
    paint('Key removed from this device.');
    hooks.onCoachKey?.();
  });
}

function wireInstall(storage) {
  $('#sa-app').hidden = false;
  const installed = matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  const ios =
    /iphone|ipad|ipod/i.test(navigator.userAgent) ||
    (navigator.maxTouchPoints > 1 && /Macintosh/.test(navigator.userAgent));
  const line = $('#sa-install');
  const done = () => {
    $('#sa-appt').textContent = 'This app';
    $('#sa-appv').textContent = 'Installed';
  };
  if (installed) {
    done();
    line.textContent = 'Installed on this device. It opens full screen and works with no connection.';
  } else if (ios)
    line.textContent =
      'To install on an iPhone or iPad: open this page in Safari, tap Share, then Add to Home Screen. Installed, it opens full screen, works with no connection, and iOS keeps its data.';
  else
    line.textContent =
      'Install it from the browser menu (Install app or Add to Home screen) to open it full screen and use it with no connection.';
  addEventListener('beforeinstallprompt', (e) => {
    e.preventDefault();
    const b = $('#sa-installgo');
    b.hidden = false;
    b.onclick = async () => {
      b.hidden = true;
      await e.prompt();
    };
  });
  addEventListener('appinstalled', () => {
    $('#sa-installgo').hidden = true;
    done();
    line.textContent = 'Installed on this device.';
  });

  const st = $('#sa-store');
  if (!storage?.persistent) {
    st.textContent =
      'This browser is not keeping data between visits (private browsing?). Anything logged here is lost when the tab closes.';
    st.classList.add('warn');
  } else {
    // Ask the browser not to clear this site's data when the device runs low on space.
    navigator.storage?.persist?.().then(
      (ok) => (st.textContent = ok ? "The browser has agreed to keep this app's data." : ''),
      () => {},
    );
  }
  $('#sa-ver').textContent = typeof __BUILD__ === 'string' ? 'Version ' + __BUILD__ : '';
}

async function wireUpdates() {
  if (!import.meta.env.PROD || !('serviceWorker' in navigator)) return;
  let asked = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (asked) location.reload();
  });
  const reg = await navigator.serviceWorker.register('./sw.js', { scope: './' });
  const offer = (worker) => {
    // No controller means this is the first install, not an update.
    if (!worker || !navigator.serviceWorker.controller) return;
    const b = $('#sa-upd');
    b.hidden = false;
    b.onclick = () => {
      asked = true;
      b.disabled = true;
      worker.postMessage('skip-waiting');
    };
  };
  offer(reg.waiting);
  reg.addEventListener('updatefound', () => {
    const w = reg.installing;
    w?.addEventListener('statechange', () => w.state === 'installed' && offer(w));
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible') reg.update().catch(() => {});
  });
}

/**
 * @param {{onStatus?:(st:object)=>void, onHistory?:(h:object[])=>void, onCoachKey?:()=>void}} hooks
 */
export async function initStandalone(hooks = {}) {
  document.documentElement.dataset.standalone = '';
  const [sync, storage] = await Promise.all([use('sync'), use('storage')]);
  $('#b-restore').hidden = false;
  wireSync(sync, hooks);
  wireCoachKey(hooks);
  wireInstall(storage);
  wireUpdates().catch(() => {});
}
