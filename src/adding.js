// Adding something other than typed text: the microphone, camera and photo buttons beside every box that
// takes words. Photos that wait for a connection are in photos.js.
//
// A place on the page registers what it does with words and with photos. The buttons are plain markup with
// data attributes, so a card can be drawn again at any time. Voice needs the browser's speech service,
// photos need the owner's key: without them those buttons are not shown.

const icon = (inner) =>
  `<svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true">${inner}</svg>`;
export const MIC = icon(
  '<rect x="9" y="3" width="6" height="11" rx="3"/><path d="M5 11a7 7 0 0 0 14 0M12 18v3"/>',
);
export const CAM = icon(
  '<path d="M4 8h3l2-3h6l2 3h3a1 1 0 0 1 1 1v9a1 1 0 0 1-1 1H4a1 1 0 0 1-1-1V9a1 1 0 0 1 1-1z"/><circle cx="12" cy="13" r="3.5"/>',
);
const PICS = icon(
  '<rect x="3" y="4" width="18" height="16" rx="2"/><circle cx="8.5" cy="9.5" r="1.5"/><path d="M4 18l5-5 3 3 4-5 5 6"/>',
);

const root = document.documentElement;
const places = new Map();
/** What the dictation service is listening for: the button's place, and what to do with the words. */
let dict = null,
  to = null,
  say = () => {};

/**
 * The buttons for one place.
 * @param {string} name the place, as given to `place()`
 * @param {string} what it in words, such as "the session note"
 * @param {string} [hint] a few words beside them, on what they are for
 */
export const addBar = (name, what, hint = '') =>
  `<div class="adds" data-add="${name}"><button type="button" ${micAttrs(name)} data-a="mic" aria-label="Speak ${what}">${MIC}</button><button type="button" class="photo" data-a="cam" aria-label="Take a photo for ${what}">${CAM}</button><button type="button" class="photo" data-a="pics" aria-label="Choose a photo for ${what}">${PICS}</button>${hint ? `<span class="small">${hint}</span>` : ''}</div>`;
/** What makes a button a microphone: hidden where nothing can listen, and lit while it does. */
export const micAttrs = (key) => `data-mic="${key}" aria-pressed="${hearing(key)}"`;

/**
 * @param {string} name
 * @param {object} p
 * @param {(from:Element)=>HTMLElement|null} [p.box] the text box, for when only the keyboard can listen
 * @param {(text:string, from:Element)=>void} [p.words]
 * @param {(files:File[], from:Element)=>void} [p.photos]
 */
export const place = (name, p) => places.set(name, p);

/** Photos can be read, because there is a key. Without one their buttons are hidden. */
export const canRead = (on) => root.classList.toggle('can-read', !!on);

// ---------- voice ----------
/** This device showed its microphone and then heard nothing. Remembered for a week, then tried again. */
const DEAF = 'tl-deaf';
const deaf = () => {
  try {
    return Date.now() - (+localStorage.getItem(DEAF) || 0) < 7 * 864e5;
  } catch {
    return false;
  }
};
const KEYBOARD = 'Voice is not working in this app on this device. ';
function useKeyboard(box) {
  // Within the tap, so that the keyboard opens.
  box?.focus();
  say(KEYBOARD + (box ? 'Tap the microphone on your keyboard and talk.' : 'Type it instead.'));
}
const hearing = (key) => to?.key === key;
function paint() {
  for (const b of document.querySelectorAll('[data-mic]'))
    b.setAttribute('aria-pressed', hearing(b.dataset.mic));
}
/**
 * Listen for one place, or stop when it is the one being listened for.
 * @param {{key:string, words:(text:string)=>void, box?:HTMLElement|null, long?:boolean, hint:string}} o
 */
export function hear(o) {
  if (!dict) return;
  if (hearing(o.key)) return stopHearing();
  if (deaf()) return useKeyboard(o.box);
  // Starting ends whatever was being listened for, and its last words still belong to the old place.
  const starting = dict.start(o.long ? { long: true } : undefined);
  to = o;
  say(o.hint);
  starting.catch((e) => {
    if (to && to !== o) return;
    to = null;
    if (e?.code === 'not_granted') {
      dict = null;
      root.classList.remove('can-hear');
      say(
        'Microphone not allowed. ' +
          (o.box ? 'Type it, or use the microphone on your keyboard.' : 'Type it instead.'),
      );
    } else if (e?.code !== 'stopped' && e?.code !== 'dismissed')
      say('Voice entry is not available right now.');
    paint();
  });
  paint();
}
export const stopHearing = () => dict?.stop().catch(() => {});

// ---------- photos from the camera or the device ----------
let picked = null;
const chooser = (attrs) => {
  const el = Object.assign(document.createElement('input'), {
    type: 'file',
    accept: 'image/*',
    hidden: true,
  });
  for (const [k, v] of Object.entries(attrs)) el.setAttribute(k, v);
  el.addEventListener('change', () => {
    const files = [...el.files],
      then = picked;
    // The same photo can be chosen twice.
    el.value = '';
    picked = null;
    if (files.length) then?.(files);
  });
  document.body.append(el);
  return el;
};
let cam, pics;
/** Open the camera, or the photos on this device. Must run within a tap. */
export function pickPhotos(camera, then) {
  // Android offers no camera from the plain chooser, so each has its own.
  cam ||= chooser({ capture: 'environment' });
  pics ||= chooser({ multiple: '' });
  picked = then;
  (camera ? cam : pics).click();
}

/** A photo made small enough to send, as a JPEG. */
export async function shrink(file, edge = 1568) {
  const bm = await createImageBitmap(file),
    k = Math.min(1, edge / Math.max(bm.width, bm.height)),
    c = document.createElement('canvas');
  c.width = Math.round(bm.width * k);
  c.height = Math.round(bm.height * k);
  c.getContext('2d').drawImage(bm, 0, 0, c.width, c.height);
  bm.close?.();
  return new Promise((res, rej) =>
    c.toBlob((b) => (b ? res(b) : rej(new Error('image'))), 'image/jpeg', 0.88),
  );
}

/**
 * @param {object} o
 * @param {(name:string)=>Promise<any>} o.use
 * @param {(text:string)=>void} o.say  a short message on screen
 */
export function startAdding(o) {
  say = o.say;
  document.addEventListener('click', (e) => {
    const b = e.target.closest?.('.adds [data-a]');
    if (!b) return;
    const name = b.parentElement.dataset.add,
      p = places.get(name);
    if (!p) return;
    if (b.dataset.a !== 'mic') return pickPhotos(b.dataset.a === 'cam', (files) => p.photos?.(files, b));
    hear({
      key: name,
      words: (t) => p.words(t, b),
      box: p.box?.(b),
      long: true,
      hint: 'Listening. Tap the microphone again to stop.',
    });
  });
  return o
    .use('dictation')
    .then((d) => {
      if (!d) return;
      dict = d;
      d.onFinal(({ text }) => {
        if (text?.trim()) to?.words(text.trim());
      });
      d.onState(({ state, silent }) => {
        if (state !== 'idle' || !to) return;
        const was = to;
        to = null;
        paint();
        if (!silent) return;
        try {
          localStorage.setItem(DEAF, String(Date.now()));
        } catch {}
        say(KEYBOARD + (was.box ? 'Tap the box, then the microphone on your keyboard.' : 'Type it instead.'));
      });
      root.classList.add('can-hear');
    })
    .catch(() => {});
}
