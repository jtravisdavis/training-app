import { describe, it, expect, beforeEach } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from '../../src/platform/store.js';
import {
  createSync,
  fileFor,
  collectionOf,
  parseFile,
  serializeFile,
  mergeFile,
  encodeBase64,
  decodeBase64,
} from '../../src/platform/github.js';
import { createFakeGithub } from '../helpers/fake-github.js';

const memoryStorage = () => {
  const m = new Map();
  return {
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => m.set(k, String(v)),
    removeItem: (k) => m.delete(k),
  };
};

async function device(gh, { clock = { t: 1000 } } = {}) {
  const store = await createStore({ indexedDB: new IDBFactory(), now: () => clock.t });
  const storage = memoryStorage();
  const sync = createSync({ store, fetch: gh.fetch, storage, now: () => clock.t, debounceMs: 1e9 });
  return { store, sync, storage, clock };
}

describe('data repository layout', () => {
  it('puts sessions in one file per month and the rest in one file each', () => {
    expect(fileFor('sessions/2026-12-11-push')).toBe('sessions/2026-12.json');
    expect(fileFor('sessions/odd-id')).toBe('sessions/other.json');
    expect(fileFor('config/main')).toBe('config.json');
    expect(fileFor('setups/steel-back-squat')).toBe('setups.json');
    expect(collectionOf('sessions/2026-12.json')).toBe('sessions');
    expect(collectionOf('history.json')).toBeNull();
    expect(collectionOf('README.md')).toBeNull();
  });
  it('keeps the body log by month, next to the sessions', () => {
    expect(fileFor('days/2026-12-11')).toBe('days/2026-12.json');
    expect(fileFor('intake/2026-12-11')).toBe('intake/2026-12.json');
    expect(fileFor('inbody/2027-01-02')).toBe('inbody/2027-01.json');
    expect(fileFor('dexa/2026-12-05')).toBe('dexa.json');
    expect(fileFor('config/body')).toBe('config.json');
    expect(collectionOf('days/2026-12.json')).toBe('days');
    expect(collectionOf('intake/2026-12.json')).toBe('intake');
    expect(collectionOf('inbody/2027-01.json')).toBe('inbody');
    expect(collectionOf('dexa.json')).toBe('dexa');
    // A folder the app does not know is left alone.
    expect(collectionOf('archive/2026-12.json')).toBeNull();
    expect(collectionOf('photos/2026-12.json')).toBeNull();
  });

  it('writes stable JSON and reads it back', () => {
    const recs = [
      { path: 'sessions/2026-12-11-push', data: { date: '2026-12-11' }, m: 5, dirty: true },
      { path: 'sessions/2026-12-08-pull', data: { date: '2026-12-08' }, m: 3, dirty: false },
    ];
    const text = serializeFile(recs);
    expect(Object.keys(JSON.parse(text))).toEqual(['2026-12-08-pull', '2026-12-11-push']);
    expect(text.endsWith('\n')).toBe(true);
    const back = parseFile('sessions/2026-12.json', text);
    expect(back.get('sessions/2026-12-11-push')).toEqual({ data: { date: '2026-12-11' }, m: 5 });
  });

  it('reads a hand-edited file that has no change times', () => {
    const back = parseFile('config.json', '{"main":{"phase":"Bulk"}}');
    expect(back.get('config/main')).toEqual({ data: { phase: 'Bulk' }, m: 0 });
    expect(() => parseFile('config.json', '[1,2]')).toThrow();
    expect(parseFile('config.json', '').size).toBe(0);
  });

  it('encodes text with accents and symbols safely', () => {
    const t = 'Zürich × 5 – “set” 日本';
    expect(decodeBase64(encodeBase64(t))).toBe(t);
  });
});

describe('merge rules', () => {
  const L = (path, data, m, dirty) => ({ path, data, m, dirty });
  const R = (entries) => new Map(entries.map(([p, data, m]) => [p, { data, m }]));
  it('takes a document that is only on GitHub', () => {
    expect(mergeFile([], R([['sessions/a', { n: 1 }, 5]])).take).toHaveLength(1);
  });
  it('takes an edit made on GitHub when the device has no unsent change', () => {
    const r = mergeFile([L('sessions/a', { n: 1 }, 5, false)], R([['sessions/a', { n: 2 }, 0]]));
    expect(r.take[0].data).toEqual({ n: 2 });
  });
  it('keeps an unsent device change over an older GitHub copy, and gives way to a newer one', () => {
    const local = [L('sessions/a', { n: 9 }, 10, true)];
    expect(mergeFile(local, R([['sessions/a', { n: 2 }, 5]])).take).toEqual([]);
    expect(mergeFile(local, R([['sessions/a', { n: 2 }, 20]])).take).toHaveLength(1);
  });
  it('drops a synced document that was deleted on GitHub, but never an unsent one', () => {
    const r = mergeFile([L('sessions/a', {}, 1, false), L('sessions/b', {}, 1, true)], R([]));
    expect(r.drop).toEqual(['sessions/a']);
  });
});

describe('sync', () => {
  let gh;
  beforeEach(() => (gh = createFakeGithub()));

  it('uploads everything on first connect and leaves nothing waiting', async () => {
    const d = await device(gh);
    await d.store.put('sessions/2026-12-11-push', { date: '2026-12-11', items: [] });
    await d.store.put('sessions/2026-11-30-pull', { date: '2026-11-30', items: [] });
    await d.store.put('config/main', { phase: 'Cut' });
    const st = await d.sync.connect('github_pat_good');
    expect(st.state).toBe('idle');
    expect(st.pending).toBe(0);
    expect([...gh.files.keys()].sort()).toEqual([
      'config.json',
      'sessions/2026-11.json',
      'sessions/2026-12.json',
    ]);
    expect(gh.read('sessions/2026-12.json')['2026-12-11-push'].date).toBe('2026-12-11');
    expect(d.sync.status.repo).toBe('someone/training-data');
  });

  it('brings a second device up to date, history included', async () => {
    const a = await device(gh);
    await a.store.put('sessions/2026-12-11-push', {
      date: '2026-12-11',
      items: [{ ex: 'Smith incline press' }],
    });
    await a.sync.connect('github_pat_good');
    gh.files.set('history.json', JSON.stringify([{ d: '2020-01-01', t: 'Old', x: [] }]));

    const b = await device(gh);
    let hist = null;
    b.sync.onHistory((h) => (hist = h));
    await b.sync.connect('github_pat_good');
    expect(b.store.record('sessions/2026-12-11-push').data.items[0].ex).toBe('Smith incline press');
    expect(b.store.record('sessions/2026-12-11-push').dirty).toBe(false);
    expect(hist).toHaveLength(1);
    expect(await b.store.kv.get('history')).toHaveLength(1);
    expect(gh.writes()).toHaveLength(1); // the second device had nothing to upload
  });

  it('carries an edit from one device to the other without losing the other sessions of the month', async () => {
    const clock = { t: 1000 };
    const a = await device(gh, { clock });
    const b = await device(gh, { clock });
    await a.store.put('sessions/2026-12-08-pull', { date: '2026-12-08', n: 1 });
    await a.sync.connect('github_pat_good');
    await b.sync.connect('github_pat_good');
    clock.t = 2000;
    await b.store.put('sessions/2026-12-11-push', { date: '2026-12-11', n: 1 });
    await b.sync.sync();
    clock.t = 3000;
    await a.store.put('sessions/2026-12-08-pull', { date: '2026-12-08', n: 2 });
    await a.sync.sync();
    await b.sync.sync();
    for (const d of [a, b]) {
      expect(d.store.record('sessions/2026-12-08-pull').data.n).toBe(2);
      expect(d.store.record('sessions/2026-12-11-push').data.n).toBe(1);
    }
    expect(Object.keys(gh.read('sessions/2026-12.json')).sort()).toEqual([
      '2026-12-08-pull',
      '2026-12-11-push',
    ]);
  });

  it('picks up a correction made by hand in the repository', async () => {
    const d = await device(gh);
    await d.store.put('sessions/2026-12-11-push', { date: '2026-12-11', note: 'tpyo' });
    await d.sync.connect('github_pat_good');
    const file = gh.read('sessions/2026-12.json');
    file['2026-12-11-push'].note = 'typo fixed';
    gh.files.set('sessions/2026-12.json', JSON.stringify(file));
    await d.sync.sync();
    expect(d.store.record('sessions/2026-12-11-push').data.note).toBe('typo fixed');
    expect(d.sync.status.pending).toBe(0);
  });

  it('keeps changes while offline and uploads them later', async () => {
    const d = await device(gh);
    await d.sync.connect('github_pat_good');
    gh.state.offline = true;
    await d.store.put('sessions/2026-12-11-push', { date: '2026-12-11' });
    let st = await d.sync.sync();
    expect(st.state).toBe('offline');
    expect(st.pending).toBe(1);
    gh.state.offline = false;
    st = await d.sync.sync();
    expect(st).toMatchObject({ state: 'idle', pending: 0 });
    expect(gh.read('sessions/2026-12.json')['2026-12-11-push']).toBeTruthy();
  });

  it('counts a change as waiting the moment it is written, before the device has stored it', async () => {
    const d = await device(gh);
    await d.sync.connect('github_pat_good');
    const stored = d.store.put('sessions/2026-12-11-push', { date: '2026-12-11' });
    expect(d.sync.status.pending).toBe(0);
    expect(d.sync.pending).toBe(1);
    await stored;
    expect(d.sync.status.pending).toBe(1);
    expect((await d.sync.sync()).pending).toBe(0);
    expect(d.sync.pending).toBe(0);
  });

  it('keeps a set logged while other entries of the same month are still coming in', async () => {
    const clock = { t: 1000 };
    const d = await device(gh, { clock });
    await d.store.put('sessions/2026-12-08-pull', { date: '2026-12-08', n: 1 });
    await d.store.put('sessions/2026-12-11-push', { date: '2026-12-11', n: 1 });
    await d.sync.connect('github_pat_good');
    const file = gh.read('sessions/2026-12.json');
    for (const s of Object.values(file)) Object.assign(s, { _m: 2000, n: 2 });
    gh.files.set('sessions/2026-12.json', JSON.stringify(file));
    clock.t = 3000;
    let logged = null;
    d.store.onChange((path, { local }) => {
      if (local || logged || path !== 'sessions/2026-12-08-pull') return;
      logged = d.store.put('sessions/2026-12-11-push', { date: '2026-12-11', n: 3 });
    });
    await d.sync.sync();
    await logged;
    await d.sync.sync();
    expect(d.store.record('sessions/2026-12-08-pull').data.n).toBe(2);
    expect(d.store.record('sessions/2026-12-11-push').data.n).toBe(3);
    expect(gh.read('sessions/2026-12.json')['2026-12-11-push'].n).toBe(3);
  });

  it('tells the screen once per file, not once per entry', async () => {
    const days = {};
    for (let i = 1; i <= 28; i++) days[`2026-11-${String(i).padStart(2, '0')}`] = { _m: 1, sleep: 7 };
    gh.files.set('days/2026-11.json', JSON.stringify(days));
    const d = await device(gh);
    let told = 0;
    d.store.db.collection('days').onSnapshot(() => told++);
    await Promise.resolve();
    told = 0;
    await d.sync.connect('github_pat_good');
    expect(d.store.records()).toHaveLength(28);
    expect(told).toBe(1);
  });

  it('retries once when the file changed on GitHub during the upload', async () => {
    const d = await device(gh);
    await d.sync.connect('github_pat_good');
    await d.store.put('config/main', { phase: 'Cut' });
    gh.state.failNextWrite = 1;
    const st = await d.sync.sync();
    expect(st.state).toBe('idle');
    expect(gh.read('config.json').main.phase).toBe('Cut');
  });

  it('does not rewrite identical files after a reconnect', async () => {
    const d = await device(gh);
    await d.store.put('config/main', { phase: 'Cut' });
    await d.sync.connect('github_pat_good');
    const before = gh.writes().length;
    d.sync.disconnect();
    await d.sync.connect('github_pat_good');
    expect(gh.writes().length).toBe(before);
    expect(d.sync.status.pending).toBe(0);
  });

  it('explains a wrong token, a missing repository and a public repository', async () => {
    const d = await device(gh);
    await expect(d.sync.connect('nope')).rejects.toThrow(/did not accept/);
    await expect(d.sync.connect('github_pat_good', 'missing')).rejects.toThrow(/cannot see someone\/missing/);
    gh.state.isPrivate = false;
    await expect(d.sync.connect('github_pat_good')).rejects.toThrow(/public repository/);
    await expect(d.sync.connect('')).rejects.toThrow(/Paste/);
    expect(d.sync.connected).toBe(false);
  });

  it('says so when the token stops working, and forgets it on disconnect', async () => {
    const d = await device(gh);
    await d.sync.connect('github_pat_good');
    gh.state.token = 'rotated';
    await d.store.put('config/main', { phase: 'Bulk' });
    const st = await d.sync.sync();
    expect(st.state).toBe('auth');
    expect(st.pending).toBe(1);
    d.sync.disconnect();
    expect(d.storage.getItem('tl-gh')).toBeNull();
    expect(d.sync.status.state).toBe('off');
    expect(d.store.record('config/main').data.phase).toBe('Bulk'); // data stays on the device
  });

  it('remembers the connection after a restart', async () => {
    const d = await device(gh);
    await d.sync.connect('github_pat_good');
    const again = createSync({ store: d.store, fetch: gh.fetch, storage: d.storage, debounceMs: 1e9 });
    expect(again.connected).toBe(true);
    expect((await again.sync()).state).toBe('idle');
  });
});
