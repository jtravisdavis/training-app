import { describe, it, expect } from 'vitest';
import { IDBFactory } from 'fake-indexeddb';
import { createStore } from '../../src/platform/store.js';

const tick = () => new Promise((r) => setTimeout(r, 0));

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
});
