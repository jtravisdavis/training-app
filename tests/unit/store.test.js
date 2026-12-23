import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from '../../src/platform/store.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

/** localStorage, small enough to copy: `from` starts it with what another one held at that moment. */
function memStorage(from) {
  const m = new Map(from ? from.entries() : []);
  return {
    entries: () => [...m],
    get length() {
      return m.size;
    },
    key: (i) => [...m.keys()][i] ?? null,
    getItem: (k) => m.get(k) ?? null,
    setItem: (k, v) => void m.set(k, String(v)),
    removeItem: (k) => void m.delete(k),
  };
}

describe('local store', () => {
  it('keeps documents across a restart', async () => {
    const indexedDB = new IDBFactory();
    const a = await createStore({ indexedDB });
    await a.db.collection('sessions').doc('2026-12-11-push').set({ date: '2026-12-11', items: [] });
    await a.db.doc('config/main').set({ phase: 'Cut' });
    const b = await createStore({ indexedDB });
    expect(
      b
        .records()
        .map((r) => r.path)
        .sort(),
    ).toEqual(['config/main', 'sessions/2026-12-11-push']);
    expect((await b.db.doc('config/main').get()).data()).toEqual({ phase: 'Cut' });
    expect(b.persistent).toBe(true);
  });

  it('tells document and collection listeners, once per burst of writes', async () => {
    const s = await createStore({ indexedDB: new IDBFactory() });
    const seen = [];
    const docSeen = [];
    s.db.collection('sessions').onSnapshot((snap) => seen.push(snap.docs.map((d) => d.id)));
    s.db.doc('config/main').onSnapshot((snap) => docSeen.push(snap.exists ? snap.data() : null));
    await tick();
    expect(seen).toEqual([[]]);
    expect(docSeen).toEqual([null]);
    s.put('sessions/a', { n: 1 });
    s.put('sessions/b', { n: 2 });
    await s.put('config/main', { phase: 'Bulk' });
    await tick();
    expect(seen.at(-1).sort()).toEqual(['a', 'b']);
    expect(seen).toHaveLength(2);
    expect(docSeen.at(-1)).toEqual({ phase: 'Bulk' });
  });

  it('hands out copies, so callers cannot change stored data by accident', async () => {
    const s = await createStore({ indexedDB: new IDBFactory() });
    const data = { items: [1] };
    await s.put('sessions/a', data);
    data.items.push(2);
    const got = (await s.db.doc('sessions/a').get()).data();
    got.items.push(3);
    expect(s.record('sessions/a').data).toEqual({ items: [1] });
  });

  it('marks local writes as unsent and remote writes as sent', async () => {
    let t = 100;
    const s = await createStore({ indexedDB: new IDBFactory(), now: () => t });
    await s.put('sessions/a', { n: 1 });
    await s.put('sessions/b', { n: 1 }, { remote: true, m: 50 });
    expect(s.record('sessions/a')).toMatchObject({ dirty: true, m: 100 });
    expect(s.record('sessions/b')).toMatchObject({ dirty: false, m: 50 });
    // A document that changed again while its upload was running stays unsent.
    t = 200;
    await s.put('sessions/a', { n: 2 });
    await s.markClean('sessions/a', 100);
    expect(s.record('sessions/a').dirty).toBe(true);
    await s.markClean('sessions/a', 200);
    expect(s.record('sessions/a').dirty).toBe(false);
  });

  it('still works, in memory, when the browser has no IndexedDB', async () => {
    const s = await createStore({ indexedDB: undefined });
    expect(s.persistent).toBe(false);
    await s.put('sessions/a', { n: 1 });
    await s.kv.set('k', 1);
    expect(s.records()).toHaveLength(1);
    expect(await s.kv.get('k')).toBe(1);
  });

  describe('when the app closes before the database has finished writing', () => {
    it('brings the change back, still marked as unsent', async () => {
      const storage = memStorage();
      const a = await createStore({ indexedDB: new IDBFactory(), storage, now: () => 100 });
      const writing = a.put('setups/gym-row', { t: 'Pin 4' });
      // The page is gone at this instant: nothing reached the database.
      const left = memStorage(storage);
      const indexedDB = new IDBFactory();
      const b = await createStore({ indexedDB, storage: left });
      expect(b.record('setups/gym-row')).toMatchObject({ data: { t: 'Pin 4' }, dirty: true, m: 100 });
      // From there it is in the database like any other document, and the spare copy is gone.
      await expect.poll(() => left.length).toBe(0);
      const c = await createStore({ indexedDB, storage: left });
      expect(c.record('setups/gym-row')).toMatchObject({ data: { t: 'Pin 4' }, dirty: true });
      await writing;
    });

    it('keeps the last of two quick changes, even within one millisecond', async () => {
      const indexedDB = new IDBFactory();
      const storage = memStorage();
      const a = await createStore({ indexedDB, storage, now: () => 100 });
      await a.put('config/vo2', { list: [] });
      const writing = a.put('config/vo2', { list: [38] });
      const left = memStorage(storage);
      await writing;
      const older = new IDBFactory();
      const seed = await createStore({ indexedDB: older, storage: memStorage(), now: () => 100 });
      await seed.put('config/vo2', { list: [] });
      const b = await createStore({ indexedDB: older, storage: left });
      expect(b.record('config/vo2').data).toEqual({ list: [38] });
    });

    it('never puts an old change over a newer document', async () => {
      const storage = memStorage();
      const a = await createStore({ indexedDB: new IDBFactory(), storage, now: () => 100 });
      const writing = a.put('sessions/a', { n: 'old' });
      const left = memStorage(storage);
      await writing;
      const indexedDB = new IDBFactory();
      const other = await createStore({ indexedDB, storage: memStorage(), now: () => 200 });
      await other.put('sessions/a', { n: 'new' });
      const b = await createStore({ indexedDB, storage: left });
      expect(b.record('sessions/a').data).toEqual({ n: 'new' });
      expect(left.length).toBe(0);
    });
  });

  it('leaves no spare copies once a write is done, and makes none for data that came from the backup', async () => {
    const storage = memStorage();
    const s = await createStore({ indexedDB: new IDBFactory(), storage });
    s.put('sessions/a', { n: 1 });
    await s.put('sessions/a', { n: 2 });
    expect(storage.length).toBe(0);
    const pulling = s.put('sessions/b', { n: 1 }, { remote: true, m: 50 });
    expect(storage.length).toBe(0);
    await pulling;
  });

  it('still saves when the spare copy cannot be written or read', async () => {
    const full = memStorage(
      [['tl-w|sessions/x', '{broken']].reduce((s, [k, v]) => (s.setItem(k, v), s), memStorage()),
    );
    full.setItem = () => {
      throw new Error('QuotaExceededError');
    };
    const indexedDB = new IDBFactory();
    const s = await createStore({ indexedDB, storage: full });
    await s.put('sessions/a', { n: 1 });
    expect((await createStore({ indexedDB, storage: full })).record('sessions/a').data).toEqual({ n: 1 });
  });
});
