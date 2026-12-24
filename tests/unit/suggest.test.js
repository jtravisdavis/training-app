import { describe, it, expect } from 'vitest';
import { names, cue, brief, finishLines, swaps, topSet } from '../../src/domain/suggest.js';
import { LIB, KITS, MIN, MUS, apart, doneOn, fits, mainMuscle, info } from '../../src/domain/library.js';

const sets = (...list) => list.map(([kg, reps]) => ({ kg, reps }));
const PRESS = 'Smith incline press'; // 6-10, steps of 2.5 kg

describe('names in a sentence', () => {
  it('stays short', () => {
    expect(names([])).toBe('');
    expect(names(['A'])).toBe('A');
    expect(names(['A', 'B'])).toBe('A and B');
    expect(names(['A', 'B', 'C'])).toBe('A, B and C');
    expect(names(['A', 'B', 'C', 'D', 'E'])).toBe('A, B and 3 more');
  });
});

describe('the target for today', () => {
  const plan = { sets: 2, r: '6-10' };
  it('adds load once every set hit the top of the range', () => {
    expect(cue(PRESS, plan, { sets: sets([60, 10], [60, 10]) })).toMatchObject({
      k: 'up',
      kg: 62.5,
      s: 'up to 62.5 kg',
      t: 'Add load: 62.5 kg. Every set hit 10 last time.',
    });
  });
  it('keeps the load and asks for one more rep otherwise', () => {
    expect(cue(PRESS, plan, { sets: sets([60, 10], [60, 9]) })).toMatchObject({
      k: '',
      kg: 60,
      s: '60 kg, beat 10',
    });
    // One set out of a planned two does not count as every set.
    expect(cue(PRESS, plan, { sets: sets([60, 10]) }).k).toBe('');
  });
  it('holds under the range', () => {
    expect(cue(PRESS, plan, { sets: sets([60, 5], [60, 4]) })).toMatchObject({
      k: 'hold',
      kg: 60,
      s: '60 kg, get back to 6',
    });
  });
  it('knows bodyweight, a first time and conditioning', () => {
    expect(cue('Pull-up', { sets: 2, r: '6-12' }, { sets: sets([0, 8], [0, 7]) }).s).toBe(
      'bodyweight, beat 8',
    );
    expect(cue('Pull-up', { sets: 2, r: '6-12' }, { sets: sets([0, 12], [0, 12]) })).toMatchObject({ kg: 0 });
    expect(cue(PRESS, plan, null).kg).toBeUndefined();
    expect(cue('Zone 2', {}, null)).toBeNull();
  });
});

describe('the brief before a session', () => {
  const lift = (ex, k, status) => ({ ex, cue: { k, kg: 50 }, status });
  it('names what goes up and what needs a look', () => {
    expect(
      brief([
        lift('T-bar row', 'up', { k: 'up', tag: 'Up 3%' }),
        lift('RDL', '', { k: 'down', tag: 'Down 6%' }),
        lift('Cable curl', '', { k: 'hold', tag: 'Holding' }),
      ]),
    ).toEqual({ line: 'Add load on T-bar row. Beat the reps on the rest.', watch: 'Watch RDL (down 6%).' });
  });
  it('is one plain line on an ordinary day, and nothing on a rest day', () => {
    expect(brief([lift('RDL', '', null)])).toEqual({
      line: 'Same loads as last time. Beat the reps.',
      watch: '',
    });
    expect(brief([lift('RDL', 'up', null)]).line).toBe('Add load on RDL.');
    expect(brief([{ ex: 'Zone 2', cue: null, status: null }])).toEqual({ line: '', watch: '' });
    expect(brief([{ ex: 'RDL', cue: { k: '' }, status: null }]).line).toBe('');
  });
});

describe('the lines after Finish', () => {
  const plan = { sets: 2, r: '6-10' };
  it('says what moved and where to add load', () => {
    expect(
      finishLines([
        { ex: PRESS, plan, sets: sets([60, 10], [60, 10]), last: { sets: sets([60, 9], [60, 8]) } },
        { ex: 'RDL', plan, sets: sets([80, 6], [80, 6]), last: { sets: sets([80, 10], [80, 9]) } },
        { ex: 'Cable curl', plan, sets: sets([20, 8]), last: { sets: sets([20, 8]) } },
      ]),
    ).toEqual([
      'Up on last time: Smith incline press. Down: RDL (10%). 1 held.',
      'Next time add load: Smith incline press to 62.5 kg.',
    ]);
  });
  it('keeps an ordinary day to one line', () => {
    const same = { plan, sets: sets([60, 8], [60, 7]), last: { sets: sets([60, 8], [60, 8]) } };
    expect(
      finishLines([
        { ex: PRESS, ...same },
        { ex: 'RDL', ...same },
      ]),
    ).toEqual(['Every lift held.']);
  });
  it('does not call a rep less a drop', () => {
    const one = { ex: PRESS, plan, sets: sets([60, 7]), last: { sets: sets([60, 8]) } };
    expect(finishLines([one])).toEqual(['Every lift held.']);
  });
  it('compares only what can be compared', () => {
    expect(finishLines([{ ex: PRESS, plan, sets: sets([60, 8]), last: null }])).toEqual([
      'First time logged: Smith incline press.',
    ]);
    // Pull-ups with a plate against pull-ups without: both are the lifter plus the load.
    const pull = { ex: 'Pull-up', plan, sets: sets([5, 8]), last: { sets: sets([0, 8]) } };
    expect(finishLines([pull])).toEqual(['Up on last time: Pull-up.']);
    const leg = { ex: 'Single-leg RDL', plan, sets: sets([10, 8]), last: { sets: sets([0, 8]) } };
    expect(finishLines([leg])).toEqual(['First time logged: Single-leg RDL.']);
    expect(finishLines([{ ex: 'Zone 2', sets: [], last: null }])).toEqual([]);
  });
});

describe('swap help', () => {
  it('knows what every lift is done on', () => {
    for (const ex of ['Smith flat press', 'Bench press', 'Cable curl', 'DB curl', 'Pull-up'])
      expect(doneOn(ex)).not.toBe('own');
    expect(doneOn('Hack squat')).toBe('own');
  });
  it('gives the same muscle credit first, and never the station that is taken', () => {
    const s = swaps(PRESS);
    expect(s).toHaveLength(3);
    for (const x of s) {
      expect(doneOn(x.ex)).not.toBe('smith');
      expect(apart(PRESS, x.ex)).toBe(0);
      expect(x.same).toBe(true);
    }
    expect(swaps('Back squat').map((x) => x.ex)).toEqual(['Smith squat', 'Hack squat', 'Leg press']);
  });
  it('puts a lift with a history before an equal one without', () => {
    const last = (ex) => (ex === 'Pendulum squat' ? { sets: sets([80, 10]) } : null);
    expect(swaps('Back squat', { last })[0]).toMatchObject({
      ex: 'Pendulum squat',
      last: { sets: [{ kg: 80 }] },
    });
  });
  it('leaves out what is already in the session', () => {
    expect(swaps('Back squat', { today: ['Smith squat'] }).map((x) => x.ex)).not.toContain('Smith squat');
  });
  it('has something for every muscle in a hotel gym, with dumbbells or nothing', () => {
    for (const m of MUS) {
      const lifts = Object.keys(LIB).filter((ex) => mainMuscle(ex) === m && !fits(ex, 'Hotel gym'));
      for (const ex of lifts) {
        const s = swaps(ex, { kit: 'Hotel gym' });
        expect(s.length, ex).toBeGreaterThan(0);
        for (const x of s) expect(['dumbbells', 'body']).toContain(doneOn(x.ex));
        expect(info(s[0].ex).m[m], `${ex} to ${s[0].ex}`).toBeGreaterThanOrEqual(0.5);
      }
    }
  });
  it('agrees with the minimum sessions about what each kit allows', () => {
    for (const day of Object.values(MIN))
      for (const row of day)
        row.forEach((ex, k) => expect(fits(ex, KITS[k]), `${ex}, ${KITS[k]}`).toBe(true));
  });
  it('has nothing to say about conditioning or an unknown lift', () => {
    expect(swaps('Zone 2')).toEqual([]);
    expect(swaps('Mystery machine')).toEqual([]);
  });
});

it('picks the best set', () => expect(topSet(sets([60, 8], [65, 7], [60, 9]))).toEqual({ kg: 65, reps: 7 }));
