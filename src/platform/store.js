// Local document store for the standalone app.
//
// Every document lives in memory and in IndexedDB on this device. The API mirrors the small part of the
// hosted database the app uses (doc().set, onSnapshot on a document or a collection), so the app code is
// the same in both places. Each record also carries what the sync layer needs: when it last changed here
// and whether that change has reached the data repository yet.

const DB_NAME = 'training';
const DOCS = 'docs';
const KV = 'kv';
const SPARE = 'tl-w|';

const clone = (v) => (v === undefined ? v : JSON.parse(JSON.stringify(v)));

function openIdb(factory) {
  return new Promise((resolve, reject) => {
    if (!factory) return reject(new Error('IndexedDB is not available'));
    const req = factory.open(DB_NAME, 1);
    req.onupgradeneeded = () => {
      const db = req.result;
      if (!db.objectStoreNames.contains(DOCS)) db.createObjectStore(DOCS, { keyPath: 'path' });
      if (!db.objectStoreNames.contains(KV)) db.createObjectStore(KV);
    };
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error || new Error('IndexedDB failed to open'));
    req.onblocked = () => reject(new Error('IndexedDB is blocked by another tab'));
  });
}

const done = (req) =>
  new Promise((resolve, reject) => {
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });

const txDone = (tx) =>
  new Promise((resolve, reject) => {
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
    tx.onabort = () => reject(tx.error || new Error('Transaction aborted'));
  });

/**
 * @typedef {{path:string, data:object, m:number, dirty:boolean}} Rec
 */

export async function createStore({
  indexedDB = globalThis.indexedDB,
  storage = globalThis.localStorage,
  now = () => Date.now(),
} = {}) {
  /** @type {Map<string, Rec>} */
  const recs = new Map();
  /** @type {Map<string, any>} */
  const kvMem = new Map();
  const docSubs = new Map(); // path -> Set<cb>
  const colSubs = new Map(); // collection -> Set<cb>
  const changeSubs = new Set(); // (path, {local}) => void
  let idb = null;
  let persistent = true;

  try {
    idb = await openIdb(indexedDB);
    const tx = idb.transaction(DOCS, 'readonly');
    for (const r of await done(tx.objectStore(DOCS).getAll())) recs.set(r.path, r);
  } catch {
    // Private browsing or a locked-down browser: keep working in memory and say so in the UI.
    idb = null;
    persistent = false;
  }

  // A database write takes a moment, and the browser drops it if the app closes in that moment. So every
  // change made here is first put in localStorage, which is written at once, and taken out again when the
  // database has it. What is still there at the next start is a change the database never got.
  function keepSpare(path) {
    const text = JSON.stringify(recs.get(path));
    try {
      storage.setItem(SPARE + path, text);
    } catch {
      /* full or not allowed: the database write alone has to do */
    }
    return text;
  }
  function dropSpare(path, text) {
    try {
      if (text === undefined || storage.getItem(SPARE + path) === text) storage.removeItem(SPARE + path);
    } catch {
      /* nothing was kept */
    }
  }
  function readSpares() {
    const out = [];
    try {
      for (let i = 0; i < storage.length; i++) {
        const key = storage.key(i);
        if (key.startsWith(SPARE)) out.push([key.slice(SPARE.length), storage.getItem(key)]);
      }
    } catch {
      /* no localStorage here */
    }
    return out;
  }

  const colOf = (path) => path.slice(0, path.lastIndexOf('/'));
  const idOf = (path) => path.slice(path.lastIndexOf('/') + 1);

  const docSnap = (path) => {
    const r = recs.get(path);
    return { exists: !!r, data: () => clone(r?.data), metadata: { fromCache: false } };
  };
  const colSnap = (col) => {
    const docs = [];
    for (const r of recs.values())
      if (colOf(r.path) === col) docs.push({ id: idOf(r.path), data: () => clone(r.data) });
    return { docs, metadata: { fromCache: false } };
  };

  let queued = new Set();
  let flushing = false;
  function notify(path) {
    queued.add(path);
    if (flushing) return;
    flushing = true;
    queueMicrotask(() => {
      const paths = queued;
      queued = new Set();
      flushing = false;
      const cols = new Set();
      for (const p of paths) {
        cols.add(colOf(p));
        for (const cb of docSubs.get(p) || []) cb(docSnap(p));
      }
      for (const c of cols) for (const cb of colSubs.get(c) || []) cb(colSnap(c));
    });
  }

  async function persist(path) {
    if (!idb) return;
    const tx = idb.transaction(DOCS, 'readwrite');
    const r = recs.get(path);
    if (r) tx.objectStore(DOCS).put(r);
    else tx.objectStore(DOCS).delete(path);
    await txDone(tx);
  }

  /** Write a document. `remote` marks data that came from the data repository (already synced). */
  async function put(path, data, { remote = false, m = now() } = {}) {
    recs.set(path, { path, data: clone(data), m, dirty: !remote });
    const spare = idb && !remote ? keepSpare(path) : null;
    notify(path);
    await persist(path);
    if (spare) dropSpare(path, spare);
    for (const cb of changeSubs) cb(path, { local: !remote });
  }

  async function remove(path, { remote = false } = {}) {
    if (!recs.has(path)) return;
    recs.delete(path);
    dropSpare(path);
    notify(path);
    await persist(path);
    for (const cb of changeSubs) cb(path, { local: !remote });
  }

  /** Clear the "not yet uploaded" mark, but only if the document has not changed again since `m`. */
  async function markClean(path, m) {
    const r = recs.get(path);
    if (!r || !r.dirty || r.m !== m) return;
    r.dirty = false;
    await persist(path);
  }

  function subscribe(map, key, cb, snap) {
    if (!map.has(key)) map.set(key, new Set());
    map.get(key).add(cb);
    queueMicrotask(() => {
      if (map.get(key)?.has(cb)) cb(snap());
    });
    return () => map.get(key)?.delete(cb);
  }

  const docRef = (path) => ({
    set: (data) => put(path, data),
    get: async () => docSnap(path),
    onSnapshot: (cb) => subscribe(docSubs, path, cb, () => docSnap(path)),
  });

  const db = {
    doc: docRef,
    collection: (col) => ({
      doc: (id) => docRef(col + '/' + id),
      onSnapshot: (cb) => subscribe(colSubs, col, cb, () => colSnap(col)),
    }),
  };

  for (const [path, text] of idb ? readSpares() : []) {
    let r = null;
    try {
      r = JSON.parse(text);
    } catch {
      /* unreadable: drop it below */
    }
    if (r?.data && !(recs.get(path)?.m > r.m)) {
      recs.set(path, { path, data: r.data, m: r.m, dirty: true });
      persist(path).then(
        () => dropSpare(path, text),
        () => {}, // still in localStorage, so the next start tries again
      );
    } else dropSpare(path, text);
  }

  const kv = {
    async get(key) {
      if (kvMem.has(key)) return kvMem.get(key);
      if (!idb) return undefined;
      const v = await done(idb.transaction(KV, 'readonly').objectStore(KV).get(key));
      kvMem.set(key, v);
      return v;
    },
    async set(key, value) {
      kvMem.set(key, value);
      if (!idb) return;
      const tx = idb.transaction(KV, 'readwrite');
      tx.objectStore(KV).put(value, key);
      await txDone(tx);
    },
  };

  return {
    db,
    kv,
    put,
    remove,
    markClean,
    get persistent() {
      return persistent;
    },
    /** All records, for the sync layer and for backups. */
    records: () => [...recs.values()],
    record: (path) => recs.get(path) || null,
    onChange(cb) {
      changeSubs.add(cb);
      return () => changeSubs.delete(cb);
    },
  };
}
