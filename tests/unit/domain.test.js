import { describe, it, expect } from 'vitest';
import {
  ymd,
  pd,
  add,
  monday,
  short,
  dated,
  weekday,
  signed,
  fmt,
  num,
  slug,
  e1,
  esc,
} from '../../src/domain/util.js';
import { info, MUS, DEF_TPL, BANDS, LIB, alike, byMuscle } from '../../src/domain/library.js';
import {
  setTxt,
  cardioTxt,
  bestE,
  plateTxt,
  volume,
  parseSets,
  impSetTxt,
  toKg,
  parseJson,
} from '../../src/domain/sets.js';
import { parseSpoken } from '../../src/domain/speech.js';

describe('dates', () => {
  it('adds days across month and year ends', () => {
    expect(add('2026-12-31', 1)).toBe('2027-01-01');
    expect(add('2027-03-01', -1)).toBe('2027-02-28');
  });
  it('finds the Monday of any day, Sunday included', () => {
    expect(monday('2026-12-11')).toBe('2026-12-07'); // Friday
    expect(monday('2026-12-13')).toBe('2026-12-07'); // Sunday
    expect(monday('2026-12-07')).toBe('2026-12-07');
  });
  it('round-trips a date string', () => expect(ymd(pd('2026-02-09'))).toBe('2026-02-09'));
});

describe('numbers and text', () => {
  it('formats loads without a trailing .0', () => {
    expect(fmt(54)).toBe('54');
    expect(fmt(28.5)).toBe('28.5');
    expect(fmt(null)).toBe('–');
  });
  it('reads a decimal comma', () => {
    expect(num('28,5')).toBe(28.5);
    expect(num('')).toBeNull();
    expect(num('abc')).toBeNull();
  });
  it('makes ids', () => expect(slug('Legs heavy')).toBe('legs-heavy'));
  it('escapes HTML', () => expect(esc('<b a="1">')).toBe('&lt;b a=&quot;1&quot;&gt;'));
  it('estimates a 1RM with Epley and ignores bodyweight sets', () => {
    expect(e1(60, 30)).toBe(120);
    expect(e1(54, 6)).toBeCloseTo(64.8, 5);
    expect(e1(0, 10)).toBeNull();
  });
});

describe('exercise library', () => {
  it('gives fractional set credit', () => {
    expect(info('Smith incline press').m.Chest).toBe(1);
    expect(info('T-bar row').m['Upper back']).toBe(1);
  });
  it('works out an unknown exercise from its name', () => {
    expect(info('Seated cable row').m).toEqual({ 'Upper back': 1, Lats: 0.5, Biceps: 0.5 });
    expect(info('Lying leg curl').m).toEqual({ Hamstrings: 1 });
    expect(info('Farmer carry').m).toEqual({});
  });
  it('has a seven-day default plan and a set range for every phase', () => {
    expect(DEF_TPL.days).toHaveLength(7);
    for (const [lo, hi] of Object.values(BANDS)) expect(lo).toBeLessThan(hi);
  });
});

describe('sets', () => {
  it('writes a set', () => {
    expect(setTxt({ kg: 54, reps: 5 })).toBe('54 × 5');
    expect(setTxt({ kg: 0, reps: 8 })).toBe('BW × 8');
    expect(setTxt({ kg: 23, reps: 11, l: 11, r: 13 })).toBe('23 × 11 (L11 R13)');
    expect(setTxt({ kg: 23, l: 12, r: 10 })).toBe('23 × 10 (L12 R10)');
  });
  it('writes cardio', () => {
    expect(cardioTxt({ mode: 'Bike', rounds: 4, peak: 172, rec: 140 })).toBe(
      'Bike, 4 × 4 min, peak 172, 1-min drop 32',
    );
    expect(cardioTxt({ min: 40, hr: 124 })).toBe('40 min, avg 124');
    expect(cardioTxt({})).toBe('done');
  });
  it('picks the best set by estimated 1RM', () => {
    expect(
      bestE([
        { kg: 50, reps: 10 },
        { kg: 60, reps: 3 },
      ]),
    ).toBeCloseTo(66.67, 1);
    expect(bestE([{ kg: 0, reps: 10 }])).toBeNull();
  });
  it('reads typed sets, and refuses what it cannot read', () => {
    expect(parseSets('54 × 5, 54x4')).toEqual([
      { kg: 54, reps: 5 },
      { kg: 54, reps: 4 },
    ]);
    expect(parseSets('BW × 6')).toEqual([{ kg: 0, reps: 6 }]);
    expect(parseSets('23 × L11 R13')).toEqual([{ kg: 23, reps: 11, l: 11, r: 13 }]);
    expect(parseSets('119 lb x 5')).toEqual([{ kg: 119, reps: 5 }]);
    expect(parseSets('54 x five')).toBeNull();
    expect(parseSets('54 × 0')).toBeNull();
    expect(parseSets('')).toBeNull();
  });
  it('round-trips an imported set through its text', () => {
    expect(parseSets(impSetTxt({ load: 62.8, reps: 8 }))).toEqual([{ kg: 62.8, reps: 8 }]);
    expect(impSetTxt({ load: 0, reps: 9, left: 9, right: 10 })).toBe('BW × L9 R10');
  });
  it('converts pounds to the nearest half kilo', () => {
    expect(toKg(119, 'lb')).toBe(54);
    expect(toKg(62.8, 'lb')).toBe(28.5);
    expect(toKg(60, 'kg')).toBe(60);
  });
  it('finds the JSON in a model answer', () => {
    expect(parseJson('Here it is:\n```json\n{"a":1}\n```')).toEqual({ a: 1 });
    expect(() => parseJson('no braces')).toThrow();
  });
  it('counts weekly sets per muscle with fractional credit', () => {
    const v = volume([
      {
        items: [
          { ex: 'Smith incline press', sets: [{}, {}] },
          { ex: 'T-bar row', sets: [{}, {}] },
        ],
      },
    ]);
    expect(v.Chest).toBe(2);
    expect(v['Upper back']).toBe(2);
    expect(v.Biceps).toBe(1);
    expect(Object.keys(v)).toEqual(MUS);
  });
  it('works out plates only for lifts that load plates', () => {
    const lift = Object.keys({ 'Back squat': 1, 'Smith incline press': 1 }).find((n) => info(n).pl);
    expect(lift).toBeTruthy();
    const [bar, sides] = info(lift).pl;
    expect(plateTxt(lift, bar + 20 * sides)).toContain('20');
    expect(plateTxt(lift, bar)).toBe('');
    expect(plateTxt('Cable curl', 30)).toBe('');
  });
});

describe('spoken sets', () => {
  const p = (t, uni = false) => parseSpoken(t, uni);
  it('reads load then reps', () => {
    expect(p('54 for 6')).toMatchObject({ kg: 54, reps: 6 });
    expect(p('fifty four for six')).toMatchObject({ kg: 54, reps: 6 });
    expect(p('twenty seven and a half for eight')).toMatchObject({ kg: 27.5, reps: 8 });
  });
  it('reads reps then load', () => expect(p('6 reps at 54')).toMatchObject({ kg: 54, reps: 6 }));
  it('reads bodyweight', () => expect(p('bodyweight 8')).toMatchObject({ kg: 0, reps: 8 }));
  it('reads left and right', () => {
    expect(p('12 left 11 right 13', true)).toMatchObject({ kg: 12, l: 11, r: 13 });
    expect(p('23 for 10', true)).toMatchObject({ kg: 23, l: 10, r: 10 });
  });
  it('refuses nonsense', () => {
    expect(p('hello there')).toBeNull();
    expect(p('54 for 600')).toBeNull();
  });
});

describe('one way to write a date and a change', () => {
  it('writes dates the same on every phone, whatever its region', () => {
    expect(short('2026-12-05')).toBe('5 Dec');
    expect(dated('2026-12-05')).toBe('5 Dec 2026');
    expect(weekday('2026-12-05')).toBe('Sat 5 Dec');
  });
  it('signs a change with a real minus, and leaves zero without a sign', () => {
    expect(signed(3.94)).toBe('+3.9');
    expect(signed(-0.557, 2)).toBe('−0.56');
    expect(signed(-0.5, 2)).toBe('−0.50');
    expect(signed(0)).toBe('0');
    expect(signed(-0.01)).toBe('0');
  });
});

describe('finding an exercise in the list', () => {
  const top = (ex) => Object.entries(info(ex).m).sort((a, b) => b[1] - a[1])[0][0];
  it('puts the lifts for the same muscle first, the most alike at the top', () => {
    const { same, other } = alike('T-bar row');
    expect(same.every((x) => top(x) === 'Upper back')).toBe(true);
    // Another row trains the same four muscles; a shrug only the first of them.
    expect(info(same[0]).m).toEqual(info('T-bar row').m);
    expect(same.indexOf('Seated row')).toBeLessThan(same.indexOf('Kelso shrug'));
    expect(same).not.toContain('T-bar row');
    expect(other).toContain('Smith incline press');
    expect(new Set([...same, ...other]).size).toBe(Object.keys(LIB).filter((x) => !LIB[x].c).length - 1);
  });
  it('swaps conditioning for conditioning only', () => {
    expect(alike('Zone 2')).toEqual({ same: ['Norwegian 4x4'], other: [] });
  });
  it('still offers every lift for one that is not in the library', () => {
    const { same, other } = alike('Mystery machine');
    expect(same).toEqual([]);
    expect(other).toHaveLength(Object.keys(LIB).filter((x) => !LIB[x].c).length);
  });
  it('groups the whole library by muscle, with every exercise in one place', () => {
    const g = byMuscle();
    expect(g.map(([m]) => m)).toEqual([...MUS, 'Cardio']);
    expect(g.flatMap(([, x]) => x).sort()).toEqual(Object.keys(LIB).sort());
    expect(g.find(([m]) => m === 'Glutes')[1]).toEqual(['Hip thrust']);
  });
});
