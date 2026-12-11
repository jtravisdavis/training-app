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

export function createDictation() {
  const SR = window.SpeechRecognition || window.webkitSpeechRecognition;
  if (!SR) return null;
  const finals = new Set();
  const states = new Set();
  let rec = null;
  const emit = (state) => states.forEach((cb) => cb({ state }));
  return {
    onFinal: (cb) => finals.add(cb),
    onState: (cb) => states.add(cb),
    start() {
      return new Promise((resolve, reject) => {
        try {
          rec?.abort();
        } catch {
          /* nothing was listening */
        }
        let started = false;
        const r = (rec = new SR());
        r.lang = 'en-US';
        r.interimResults = false;
        r.maxAlternatives = 1;
        r.continuous = false;
        r.onstart = () => {
          started = true;
          emit('listening');
          resolve();
        };
        r.onresult = (e) => {
          for (let i = e.resultIndex; i < e.results.length; i++) {
            if (e.results[i].isFinal) finals.forEach((cb) => cb({ text: e.results[i][0].transcript }));
          }
        };
        r.onerror = (e) => {
          const denied = e.error === 'not-allowed' || e.error === 'service-not-allowed';
          if (!started)
            reject({ code: denied ? 'not_granted' : e.error === 'aborted' ? 'stopped' : 'unavailable' });
        };
        r.onend = () => {
          if (rec === r) rec = null;
          emit('idle');
          if (!started) reject({ code: 'unavailable' });
        };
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
