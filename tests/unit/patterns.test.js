import { describe, it, expect } from 'vitest';
import { patterns, sessionRows, shuffleTest, ENOUGH } from '../../src/domain/patterns.js';
import { DEF_TPL, LIB } from '../../src/domain/library.js';
import { add } from '../../src/domain/util.js';

// Made-up training: the default plan, loads that go up when the top of the range is hit, and noise.
const START = '2026-01-05'; // a Monday

/** Seeded random numbers, so that a run is the same everywhere. */
function luck(seed) {
  let s = seed;
  const u = () => (s = (s * 48271) % 2147483647) / 2147483647;
  return { u, g: () => Math.sqrt(-2 * Math.log(u() + 1e-12)) * Math.cos(2 * Math.PI * u()) };
}

/** `perHour` is how much stronger one more hour of sleep really makes this lifter (0.01 is 1%). */
function lifter({ seed, days = 180, perHour = 0, habits = 0, drift = 0 }) {
  const { u, g } = luck(seed),
    sleep = {},
    kcal = {},
    steps = {},
    sessions = [],
    base = {},
    load = {},
    wdS = Array.from({ length: 7 }, () => g() * habits * 0.6),
    wdY = Array.from({ length: 7 }, () => g() * habits * 0.012);
  let carry = 0;
  for (let i = 0; i < days; i++) {
    const d = add(START, i),
      day = DEF_TPL.days[i % 7];
    sleep[d] = 7 + 0.8 * g() + wdS[i % 7] - (drift * i) / days;
    kcal[d] = 2300 + 250 * g() - (drift * 400 * i) / days;
    steps[d] = 9000 + 2500 * g();
    carry = 0.5 * carry + 0.87 * g();
    if (day.name === 'Rest' || u() < 0.15) continue;
    const form = 1 + 0.012 * carry + wdY[i % 7] + perHour * (sleep[d] - 7);
    sessions.push({
      date: d,
      gym: 'Steel',
      items: day.items
        .filter((p) => !LIB[p.ex].c && !LIB[p.ex].bw)
        .map((p) => {
          const inc = LIB[p.ex].inc || 2.5,
            [lo, hi] = p.r.split('-').map(Number);
          base[p.ex] ??= 40 + 60 * u();
          load[p.ex] ??= Math.round(base[p.ex] / (1 + (lo + 1) / 30) / inc) * inc;
          const max = base[p.ex] * (1 + (drift ? -1 : 1) * 0.0006 * i) * (form + 0.025 * g()),
            sets = Array.from({ length: p.sets }, (_, j) => ({
              kg: load[p.ex],
              reps: Math.max(1, Math.floor(30 * ((max * (1 - 0.02 * j)) / load[p.ex] - 1))),
            }));
          if (sets.every((s) => s.reps >= hi)) load[p.ex] += inc;
          else if (sets[0].reps < lo - 2) load[p.ex] -= inc;
          return { ex: p.ex, sets };
        }),
    });
  }
  return {
    today: add(START, days - 1),
    sessions,
    sleep: (d) => sleep[d],
    kcal: (d) => kcal[d],
    steps: (d) => steps[d],
  };
}

describe('what stands out', () => {
  it('seldom calls pure noise a pattern, whatever the noise looks like', () => {
    let clear = 0,
      any = 0,
      n = 0;
    for (const kind of [{}, { habits: 1 }, { drift: 1 }, { habits: 1, drift: 1 }])
      for (let i = 0; i < 40; i++) {
        const { found } = patterns(lifter({ seed: 7001 + 97 * n, ...kind }));
        n++;
        if (found.length) any++;
        if (found.some((f) => f.level === 'clear')) clear++;
      }
    // Measured on thousands: a false Clear in 1 to 4% of periods, a false Early sign or better in 5 to 12%.
    expect(clear / n).toBeLessThan(0.06);
    expect(any / n).toBeLessThan(0.16);
  }, 30_000);

  it('finds a real effect, and gets its direction and size about right', () => {
    let seen = 0,
      sum = 0;
    for (let i = 0; i < 20; i++) {
      const f = patterns(lifter({ seed: 5 + 31 * i, perHour: 0.015, habits: 1 })).found.find(
        (x) => x.key === 'sleep',
      );
      if (!f) continue;
      seen++;
      sum += f.effect;
      expect(f.text).toMatch(
        /^Your lifts run about [\d.]+% stronger after a night with an hour more sleep\.$/,
      );
    }
    expect(seen).toBeGreaterThanOrEqual(17);
    expect(sum / seen).toBeGreaterThan(1);
    expect(sum / seen).toBeLessThan(2.2);
  }, 30_000);

  it('gives the same answer on every look', () => {
    const l = lifter({ seed: 5, perHour: 0.015 });
    expect(patterns(l)).toEqual(patterns(l));
  });

  it('says what it is still waiting for instead of guessing', () => {
    const l = lifter({ seed: 9 }),
      short = add(l.today, -20),
      r = patterns({ ...l, sleep: (d) => (d > short ? l.sleep(d) : undefined), kcal: () => null });
    expect(r.found.some((f) => f.key === 'sleep' || f.key === 'kcal')).toBe(false);
    expect(r.waiting.find((w) => w.key === 'kcal')).toEqual({ key: 'kcal', name: 'food', have: 0 });
    expect(r.waiting.find((w) => w.key === 'sleep').have).toBeLessThan(ENOUGH);
    expect(patterns({ today: START, sessions: [] })).toMatchObject({ found: [] });
  });
});

describe('one number for a session', () => {
  const press = (date, kg, more = {}) => ({
    date,
    gym: 'Steel',
    items: ['Smith incline press', 'Back squat'].map((ex) => ({ ex, sets: [{ kg, reps: 6 }] })),
    ...more,
  });
  const run = (n, f = () => ({})) => Array.from({ length: n }, (_, i) => press(add(START, 3 * i), 60, f(i)));

  it('compares a lift with the sessions around it and looks the right days up', () => {
    const list = run(9);
    list[4] = press(list[4].date, 63);
    const rows = sessionRows({ sessions: list, sleep: (d) => d.length, kcal: (d) => +d.slice(8) });
    const r = rows.find((x) => x.date === list[4].date);
    expect(r.y).toBeCloseTo(0.05, 6);
    expect(r.kcal).toBe(+add(list[4].date, -1).slice(8));
    // Every session came three days after the last one, so none had more rest than usual.
    expect(r.gap).toBeCloseTo(0, 6);
  });
  it('leaves out hotel gyms, and does not compare one gym with another', () => {
    const list = run(9, (i) => (i === 4 ? { skip: true, gym: 'Hotel' } : {}));
    expect(sessionRows({ sessions: list }).some((r) => r.date === list[4].date)).toBe(false);
    const split = run(8, (i) => ({ gym: i % 2 ? 'Steel' : 'SSC' }));
    // Four sessions at each gym: none has four others of its own to stand against.
    expect(sessionRows({ sessions: split })).toEqual([]);
  });
  it('does not let one typing slip decide', () => {
    const list = run(9);
    list[4] = press(list[4].date, 600);
    expect(sessionRows({ sessions: list }).find((r) => r.date === list[4].date).y).toBe(0.1);
  });
  it('needs enough sessions and something that varies', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({ n: 2 * i, wd: i % 7, y: (i % 5) / 100, sleep: 7 }));
    expect(shuffleTest(rows, 'sleep')).toBeNull();
    expect(shuffleTest(rows.slice(0, ENOUGH - 1), 'n')).toBeNull();
  });
});
