// Sync between the local store and a private GitHub repository that holds the training data.
//
// Layout of the data repository (plain JSON, readable and editable by hand):
//   sessions/2026-12.json   every session of that month, keyed by session id
//   config.json             plan, phase, settings, VO2 readings
//   setups.json             machine setup notes per gym and exercise
//   reviews.json            saved weekly coach reviews
//   history.json            read-only history imported from TrainHeroic
//   days/2026-12.json       body log typed in the app, one entry per date
//   intake/2026-12.json     daily food totals, written by the food-log sync, read-only here
//   inbody/2026-12.json     body composition scans, one per date
//   dexa.json               DEXA scans, one per date
//
// Each document carries `_m`, the time it last changed in the app (ms). A sync first pulls any file whose
// content changed on GitHub and merges it document by document, then pushes the files that hold local
// changes. The phone normally is the only writer; the merge rules exist so that an edit made in the
// repository (for example a corrected session) is not lost or overwritten.

const API = 'https://api.github.com';
const CFG_KEY = 'tl-gh';
const SHAS_KEY = 'gh-shas';
export const HISTORY_FILE = 'history.json';

/** Collections kept one file per month, because they grow by a document or more a day. */
const MONTHLY = ['sessions', 'days', 'intake', 'inbody'];

/** Data-repository file that stores the document at `path` ("collection/id"). */
export function fileFor(path) {
  const i = path.indexOf('/');
  const col = path.slice(0, i);
  const id = path.slice(i + 1);
  if (MONTHLY.includes(col))
    return /^\d{4}-\d{2}/.test(id) ? `${col}/${id.slice(0, 7)}.json` : `${col}/other.json`;
  return `${col}.json`;
}

/** Collection that a data file belongs to, or null if the app does not own that file. */
export function collectionOf(file) {
  const monthly = /^([a-z]+)\/[^/]+\.json$/.exec(file);
  if (monthly) return MONTHLY.includes(monthly[1]) ? monthly[1] : null;
  const m = /^(config|setups|reviews|dexa)\.json$/.exec(file);
  return m ? m[1] : null;
}

export function parseFile(file, text) {
  const col = collectionOf(file);
  const out = new Map();
  if (!col || !text || !text.trim()) return out;
  const obj = JSON.parse(text);
  if (!obj || typeof obj !== 'object' || Array.isArray(obj)) throw new Error(`${file} is not a JSON object`);
  for (const [id, raw] of Object.entries(obj)) {
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) continue;
    const { _m, ...data } = raw;
    out.set(`${col}/${id}`, { data, m: Number(_m) || 0 });
  }
  return out;
}

/** Stable, diff-friendly JSON for one data file. `recs` are store records that belong to the file. */
export function serializeFile(recs) {
  const obj = {};
  for (const r of [...recs].sort((a, b) => (a.path < b.path ? -1 : 1))) {
    obj[r.path.slice(r.path.indexOf('/') + 1)] = { _m: r.m, ...r.data };
  }
  return JSON.stringify(obj, null, 1) + '\n';
}

const same = (a, b) => JSON.stringify(a) === JSON.stringify(b);

/**
 * Decide what a changed remote file means for the local records of that file.
 * @param {{path:string,data:object,m:number,dirty:boolean}[]} local records currently stored for the file
 * @param {Map<string,{data:object,m:number}>} remote documents parsed from the file on GitHub
 * @returns {{take:{path:string,data:object,m:number}[], drop:string[]}}
 */
export function mergeFile(local, remote) {
  const take = [];
  const drop = [];
  const byPath = new Map(local.map((r) => [r.path, r]));
  for (const [path, r] of remote) {
    const l = byPath.get(path);
    if (!l) take.push({ path, ...r });
    else if (!l.dirty) {
      if (!same(l.data, r.data)) take.push({ path, ...r });
    } else if (r.m > l.m) take.push({ path, ...r }); // both changed: the later change wins
  }
  // A document that was synced before and is gone from the file was deleted in the repository.
  for (const l of local) if (!remote.has(l.path) && !l.dirty) drop.push(l.path);
  return { take, drop };
}

export function encodeBase64(text) {
  const bytes = new TextEncoder().encode(text);
  let bin = '';
  for (let i = 0; i < bytes.length; i += 0x8000) bin += String.fromCharCode(...bytes.subarray(i, i + 0x8000));
  return btoa(bin);
}

export function decodeBase64(b64) {
  const bin = atob(String(b64).replace(/\s+/g, ''));
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  return new TextDecoder().decode(bytes);
}

class ApiError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

/**
 * @param {object} o
 * @param {Awaited<ReturnType<import('./store.js').createStore>>} o.store
 */
export function createSync({
  store,
  fetch: fetchFn = (...a) => globalThis.fetch(...a),
  storage = globalThis.localStorage,
  now = () => Date.now(),
  debounceMs = 8000,
} = {}) {
  const statusSubs = new Set();
  const historySubs = new Set();
  let cfg = null;
  let status = { state: 'off', last: null, pending: 0, message: '', repo: '' };
  let running = null;
  let again = false;
  let timer = null;

  try {
    cfg = JSON.parse(storage?.getItem(CFG_KEY) || 'null');
  } catch {
    cfg = null;
  }

  const pending = () => store.records().filter((r) => r.dirty && collectionOf(fileFor(r.path))).length;
  function setStatus(patch) {
    status = { ...status, ...patch, pending: pending(), repo: cfg ? `${cfg.owner}/${cfg.repo}` : '' };
    for (const cb of statusSubs) cb(status);
  }

  async function call(url, { method = 'GET', body, token = cfg?.token } = {}) {
    let res;
    try {
      res = await fetchFn(url, {
        method,
        cache: 'no-store',
        headers: {
          Accept: 'application/vnd.github+json',
          Authorization: `Bearer ${token}`,
          'X-GitHub-Api-Version': '2022-11-28',
          ...(body ? { 'Content-Type': 'application/json' } : {}),
        },
        body: body ? JSON.stringify(body) : undefined,
      });
    } catch {
      throw new ApiError(0, 'offline');
    }
    if (res.status === 204) return null;
    const json = await res.json().catch(() => null);
    if (!res.ok) throw new ApiError(res.status, json?.message || `GitHub answered ${res.status}`);
    return json;
  }
  const repoUrl = (p) => `${API}/repos/${cfg.owner}/${cfg.repo}/${p}`;

  /** Map of file path -> blob sha for every file in the data repository. Empty repository gives {}. */
  async function listRemote() {
    try {
      const t = await call(repoUrl(`git/trees/${encodeURIComponent(cfg.branch)}?recursive=1`));
      const out = {};
      for (const e of t?.tree || []) if (e.type === 'blob') out[e.path] = e.sha;
      return out;
    } catch (e) {
      if (e.status === 404 || e.status === 409) return {}; // no commits yet
      throw e;
    }
  }

  const readBlob = async (sha) => decodeBase64((await call(repoUrl(`git/blobs/${sha}`))).content);

  async function writeFile(file, text, sha) {
    const r = await call(repoUrl(`contents/${file.split('/').map(encodeURIComponent).join('/')}`), {
      method: 'PUT',
      body: {
        message: `app: update ${file}`,
        content: encodeBase64(text),
        branch: cfg.branch,
        ...(sha ? { sha } : {}),
      },
    });
    return r.content.sha;
  }

  const localFor = (file) => store.records().filter((r) => fileFor(r.path) === file);

  async function syncFile(file, remoteSha, shas) {
    let remoteText = null;
    if (remoteSha && remoteSha !== shas[file]) {
      remoteText = await readBlob(remoteSha);
      const { take, drop } = mergeFile(localFor(file), parseFile(file, remoteText));
      // All of them in one go, before anything else can run: a set logged between two entries would be
      // written over by the copy that was decided on before it existed. It also redraws once, not per entry.
      await Promise.all([
        ...take.map((t) => store.put(t.path, t.data, { remote: true, m: t.m || now() })),
        ...drop.map((p) => store.remove(p, { remote: true })),
      ]);
      shas[file] = remoteSha;
    }
    const recs = localFor(file);
    const dirty = recs.filter((r) => r.dirty).map((r) => ({ path: r.path, m: r.m }));
    if (!dirty.length) return;
    const text = serializeFile(recs);
    // After a reconnect everything counts as unsent; do not write a file that is already identical.
    if (text !== remoteText) shas[file] = await writeFile(file, text, remoteSha);
    for (const d of dirty) await store.markClean(d.path, d.m);
  }

  async function runOnce() {
    const shas = (await store.kv.get(SHAS_KEY)) || {};
    let tree = await listRemote();
    const files = new Set(Object.keys(tree).filter(collectionOf));
    for (const r of store.records()) if (r.dirty && collectionOf(fileFor(r.path))) files.add(fileFor(r.path));
    for (const file of files) {
      try {
        await syncFile(file, tree[file], shas);
      } catch (e) {
        if (e.status !== 409 && e.status !== 422) throw e;
        // The file changed on GitHub between our read and our write: read the tree again and retry once.
        tree = await listRemote();
        await syncFile(file, tree[file], shas);
      }
    }
    if (tree[HISTORY_FILE] && tree[HISTORY_FILE] !== shas[HISTORY_FILE]) {
      const h = JSON.parse(await readBlob(tree[HISTORY_FILE]));
      if (Array.isArray(h)) {
        await store.kv.set('history', h);
        for (const cb of historySubs) cb(h);
      }
      shas[HISTORY_FILE] = tree[HISTORY_FILE];
    }
    await store.kv.set(SHAS_KEY, shas);
  }

  function describe(e) {
    if (e.status === 0)
      return { state: 'offline', message: 'No connection. Changes stay on this device and upload later.' };
    if (e.status === 401)
      return {
        state: 'auth',
        message: 'GitHub no longer accepts the access token. Create a new one and connect again.',
      };
    if (e.status === 403 || e.status === 429)
      return { state: 'error', message: `GitHub refused the request: ${e.message}` };
    if (e.status === 404)
      return {
        state: 'error',
        message: 'The data repository was not found with this token. Check its name and the token access.',
      };
    return { state: 'error', message: `Sync failed: ${e.message}` };
  }

  /** Pull then push. Safe to call at any time; calls made while one is running are folded into one more run. */
  function sync() {
    if (!cfg) return Promise.resolve(status);
    if (running) {
      again = true;
      return running;
    }
    clearTimeout(timer);
    setStatus({ state: 'syncing', message: '' });
    running = (async () => {
      try {
        do {
          again = false;
          await runOnce();
        } while (again);
        setStatus({ state: 'idle', last: now(), message: '' });
      } catch (e) {
        setStatus(describe(e));
      } finally {
        running = null;
      }
      return status;
    })();
    return running;
  }

  function schedule(ms = debounceMs) {
    if (!cfg) return;
    clearTimeout(timer);
    timer = setTimeout(sync, ms);
  }

  store.onChange((_path, { local }) => {
    if (!local) return;
    setStatus({});
    schedule();
  });

  /** Check a token, find the data repository, remember both, and run the first sync. */
  async function connect(token, repoName = '') {
    token = String(token || '').trim();
    if (!token) throw new Error('Paste the access token first.');
    let owner, repo;
    try {
      if (repoName.includes('/')) [owner, repo] = repoName.trim().split('/');
      else {
        owner = (await call(`${API}/user`, { token })).login;
        repo = repoName.trim() || 'training-data';
      }
      const info = await call(`${API}/repos/${owner}/${repo}`, { token });
      if (!info.private)
        throw new Error(`${owner}/${repo} is a public repository. Training data belongs in a private one.`);
      cfg = { token, owner, repo, branch: info.default_branch || 'main' };
    } catch (e) {
      if (e instanceof ApiError) {
        if (e.status === 0) throw new Error('No connection. Try again when you are online.', { cause: e });
        if (e.status === 401)
          throw new Error('GitHub did not accept that token. Copy it again, in full.', { cause: e });
        if (e.status === 404)
          throw new Error(`The token cannot see ${owner}/${repo}. Give it access to that repository.`, {
            cause: e,
          });
        throw new Error(`GitHub answered: ${e.message}`, { cause: e });
      }
      throw e;
    }
    storage?.setItem(CFG_KEY, JSON.stringify(cfg));
    await store.kv.set(SHAS_KEY, {});
    // Nothing on this device is known to be in this repository yet. Treat every document as unsent, so a
    // first sync uploads what is here instead of reading "missing on GitHub" as "deleted on GitHub".
    for (const r of store.records()) await store.put(r.path, r.data, { m: r.m });
    const s = await sync();
    if (s.state === 'error' || s.state === 'auth') throw new Error(s.message);
    return s;
  }

  /** Forget the token on this device. Data already on the device stays. */
  function disconnect() {
    cfg = null;
    clearTimeout(timer);
    storage?.removeItem(CFG_KEY);
    setStatus({ state: 'off', last: null, message: '' });
  }

  setStatus({ state: cfg ? 'idle' : 'off' });

  return {
    sync,
    schedule,
    connect,
    disconnect,
    get status() {
      return status;
    },
    get connected() {
      return !!cfg;
    },
    /** Changes not yet uploaded, counted now. `status.pending` only catches up once the device has stored a change. */
    get pending() {
      return cfg ? pending() : 0;
    },
    onStatus(cb) {
      statusSubs.add(cb);
      cb(status);
      return () => statusSubs.delete(cb);
    },
    onHistory(cb) {
      historySubs.add(cb);
      return () => historySubs.delete(cb);
    },
  };
}
