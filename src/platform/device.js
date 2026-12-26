// Browser stand-ins for the things the hosted version gets from Claude: file downloads, voice entry and
// speech. Each factory returns null when the browser cannot do it, and the app hides that feature.

export function createDownloads() {
  return {
    async save({ filename, data, type }) {
      const mime = type || (filename.endsWith('.csv') ? 'text/csv' : 'application/json');
      const file = new File([data], filename, { type: mime });
      // On phones the share sheet ("Save to Files") is the dependable way to keep a file.
      if (matchMedia('(pointer: coarse)').matches && navigator.canShare?.({ files: [file] })) {
        try {
          await navigator.share({ files: [file], title: filename });
          return { status: 'saved' };
        } catch (e) {
          if (e?.name === 'AbortError') throw { code: 'declined' };
        }
      }
      const url = URL.createObjectURL(file);
      const a = Object.assign(document.createElement('a'), { href: url, download: filename });
      document.body.appendChild(a);
      a.click();
      a.remove();
      setTimeout(() => URL.revokeObjectURL(url), 10_000);
      return { status: 'saved' };
    },
  };
}

/** How long the browser may say nothing at all while it listens. It ends by itself long before this. */
const QUIET_MS = 12_000;
/** How long it may take to end once it was asked to. */
const STOP_MS = 1500;

/**
 * Speech to text from the browser. `start({ long })` listens until a pause; `long` is for a sentence or two
 * instead of one set. The last state says `silent` when the browser was listening and never reported
 * anything, not even an end: installed on an iPhone it can do that (WebKit bug 321436).
 */
export function createDictation({ quiet = QUIET_MS, stopping = STOP_MS } = {}) {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const finals = new Set();
  const states = new Set();
  let rec = null;
  let finish = null;
  const emit = (state, more) => states.forEach((cb) => cb({ state, ...more }));
  return {
    onFinal: (cb) => finals.add(cb),
    onState: (cb) => states.add(cb),
    start({ long = false } = {}) {
      return new Promise((resolve, reject) => {
        try {
          rec?.abort();
        } catch {
          /* nothing was listening */
        }
        finish?.();
        let started = false,
          over = false,
          tail = '',
          timer;
        const r = (rec = new SR());
        const end = (silent) => {
          if (over) return;
          over = true;
          clearTimeout(timer);
          if (rec === r) rec = finish = null;
          // Safari can end without calling its last words final.
          if (tail) finals.forEach((cb) => cb({ text: tail }));
          emit('idle', silent && !tail ? { silent: true } : {});
          if (!started) reject({ code: 'unavailable' });
        };
        const giveUp = () => {
          end(true);
          try {
            r.abort();
          } catch {
            /* it had stopped after all */
          }
        };
        const wait = (ms) => {
          clearTimeout(timer);
          if (!over) timer = setTimeout(giveUp, ms);
        };
        finish = () => end(false);
        r.lang = 'en-US';
        r.interimResults = long;
        r.maxAlternatives = 1;
        r.continuous = false;
        r.onstart = () => {
          started = true;
          wait(quiet);
          emit('listening');
          resolve();
        };
        r.onresult = (e) => {
          if (over) return;
          wait(quiet);
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finals.forEach((cb) => cb({ text: e.results[i][0].transcript }));
          }
          tail = [...e.results]
            .filter((x) => !x.isFinal)
            .map((x) => x[0].transcript)
            .join(' ')
            .trim();
        };
        r.onerror = (e) => {
          const denied = e.error === 'not-allowed' || e.error === 'service-not-allowed';
          if (!started)
            reject({ code: denied ? 'not_granted' : e.error === 'aborted' ? 'stopped' : 'unavailable' });
        };
        r.onend = () => end(false);
        r.stopSoon = () => wait(stopping);
        try {
          r.start();
        } catch {
          reject({ code: 'unavailable' });
        }
      });
    },
    async stop() {
      try {
        rec?.stop();
        rec?.stopSoon();
      } catch {
        /* already stopped */
      }
    },
  };
}

export function createTts() {
  if (!('speechSynthesis' in window) || !('SpeechSynthesisUtterance' in window)) return null;
  return {
    speak(text) {
      return new Promise((resolve, reject) => {
        try {
          speechSynthesis.cancel();
          const u = new SpeechSynthesisUtterance(String(text).slice(0, 2000));
          u.lang = 'en-US';
          u.onend = () => resolve();
          u.onerror = (e) => reject({ code: e.error === 'not-allowed' ? 'not_granted' : 'unavailable' });
          speechSynthesis.speak(u);
        } catch {
          reject({ code: 'unavailable' });
        }
      });
    },
    stop: () => speechSynthesis.cancel(),
    onState: () => {},
  };
}
