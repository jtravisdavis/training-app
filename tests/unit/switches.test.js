import { beforeEach, describe, expect, it, vi } from 'vitest';

const store = new Map();
beforeEach(() => {
  store.clear();
  vi.resetModules();
  vi.stubGlobal('localStorage', {
    getItem: (k) => (store.has(k) ? store.get(k) : null),
    setItem: (k, v) => store.set(k, String(v)),
  });
});
const load = () => import('../../src/switches.js');

describe('the quick switches', () => {
  it('start with Body data off and the rest on', async () => {
    const { SWITCHES, isOn } = await load();
    expect(Object.fromEntries(Object.keys(SWITCHES).map((k) => [k, isOn(k)]))).toEqual({
      fold: true,
      motion: true,
      review: true,
      body: false,
    });
  });

  it('keep what was chosen, and only that', async () => {
    const { flip } = await load();
    expect(flip('body')).toBe(true);
    vi.resetModules();
    const again = await load();
    expect(again.isOn('body')).toBe(true);
    expect(again.isOn('fold')).toBe(true);
    expect(again.flip('body')).toBe(false);
    expect(again.isOn('body')).toBe(false);
  });

  it('keep Body data off when what was stored cannot be read', async () => {
    store.set('tl-switches', '{broken');
    expect((await load()).isOn('body')).toBe(false);
    store.set('tl-switches', '{"body":"yes"}');
    vi.resetModules();
    expect((await load()).isOn('body')).toBe(false);
  });
});
