// One entry point for everything the app needs from its surroundings.
//
// The same app code runs in two places. Hosted inside Claude, `window.claude.use(name)` provides the
// database, downloads, voice and the coach. As a standalone web app, this module provides the same
// interfaces from the browser itself: IndexedDB for data, a private GitHub repository for sync, the Web
// Speech APIs for voice, and (only if the owner adds a key) the Anthropic API for the coach.

import { createStore } from './store.js';
import { createSync } from './github.js';
import { createDownloads, createDictation, createTts } from './device.js';
import { createSample } from './coach.js';

export const standalone = typeof globalThis.window?.claude?.use !== 'function';

let booted = null;
function boot() {
  booted ||= (async () => {
    const store = await createStore();
    const sync = createSync({ store });
    return { store, sync, downloads: createDownloads(), dictation: createDictation(), tts: createTts() };
  })();
  return booted;
}

/** Resolve a capability by name, or null when it is not available here. */
export async function use(name) {
  if (!standalone) return window.claude.use(name);
  const b = await boot();
  switch (name) {
    case 'db':
      return b.store.db;
    case 'sync':
      return b.sync;
    case 'storage':
      return { persistent: b.store.persistent };
    case 'downloads':
      return b.downloads;
    case 'dictation':
      return b.dictation;
    case 'tts':
      return b.tts;
    case 'sample':
      return createSample();
    case 'kept':
      // Photos that wait for a connection. They stay on this device and are never uploaded with the log.
      return { get: () => b.store.kv.get('photos'), set: (v) => b.store.kv.set('photos', v) };
    default:
      return null;
  }
}

/** The read-only TrainHeroic history: a bundled file when hosted, the synced copy when standalone. */
export async function loadHistory() {
  if (!standalone) {
    const r = await fetch('history.json');
    return r.ok ? r.json() : [];
  }
  const b = await boot();
  return (await b.store.kv.get('history')) || [];
}
