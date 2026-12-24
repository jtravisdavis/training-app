import { describe, it, expect } from 'vitest';
import { createBody, isProblem, rangeOf, inRange, BODY_DEF } from '../../src/domain/body.js';
import { add } from '../../src/domain/util.js';

// Made-up numbers throughout: a 90 kg person losing 0.5 kg a week.
const END = '2026-03-29'; // a Sunday
const scan = { date: '2026-03-01', w: 92, fat: 23, ffm: 69 };

/** A weigh-in every day for `n` days ending on END, falling `perDay` kg a day to `last`. */
function falling(last, perDay, n = 28) {
  const days = {};
  for (let i = 0; i < n; i++) days[add(END, -i)] = { w: last + perDay * i };
  return days;
}

describe('weight for a day', () => {
  it('uses the typed weight first, then the morning scan, then the food log', () => {
    const b = createBody({
      days: { '2026-03-02': { w: 90.1 }, '2026-03-03': { steps: 9000 } },
      inbody: {
        '2026-03-02': { w: 95 },
        '2026-03-03': { w: 90.4, am: true },
        '2026-03-04': { w: 91, am: false },
      },
      intake: { '2026-03-04': { w: 90.6 }, '2026-03-05': { kcal: 2000 } },
    });
    expect(b.weight('2026-03-02')).toBe(90.1);
    expect(b.weight('2026-03-03')).toBe(90.4);
    expect(b.weight('2026-03-04')).toBe(90.6); // an afternoon scan is not a morning weight
    expect(b.weight('2026-03-05')).toBeNull();
  });
});

describe('weekly average and rate', () => {
  it('needs three weigh-ins in the seven days', () => {
    const two = createBody({ days: { [END]: { w: 90 }, [add(END, -1)]: { w: 90.2 } } });
    expect(two.avgW(END)).toBeNull();
    const three = createBody({
      days: { [END]: { w: 90 }, [add(END, -1)]: { w: 90.2 }, [add(END, -3)]: { w: 90.4 } },
    });
    expect(three.avgW(END)).toBeCloseTo(90.2, 5);
  });
  it('reads the rate off the trend of the last 21 days', () => {
    const b = createBody({ days: falling(90, 0.5 / 7) });
    // Half a kilo a week, on an average weight of 90 kg plus ten days' worth.
    expect(b.perWeek(END)).toBeCloseTo(-0.5, 6);
    expect(b.rate(END)).toBeCloseTo(-0.5 / (90 + (10 * 0.5) / 7), 6);
    expect(b.rateOk(b.rate(END))).toBe(true);
  });
  it('is not thrown by one heavy morning or by missing days', () => {
    const days = falling(90, 0.5 / 7);
    days[END].w += 1.2; // salt, travel, a late dinner
    for (const i of [2, 3, 5, 8, 11, 12, 16]) delete days[add(END, -i)];
    expect(createBody({ days }).perWeek(END)).toBeCloseTo(-0.4, 0);
    expect(createBody({ days }).flags(END)).toEqual([]);
  });
  it('needs weigh-ins two weeks apart, and three of them in the last 14 days', () => {
    expect(createBody({ days: falling(90, 0.5 / 7, 13) }).perWeek(END)).toBeNull();
    expect(createBody({ days: falling(90, 0.5 / 7, 14) }).perWeek(END)).not.toBeNull();
    const old = falling(90, 0.5 / 7);
    for (let i = 0; i < 14; i++) if (i !== 3 && i !== 9) delete old[add(END, -i)];
    expect(createBody({ days: old }).perWeek(END)).toBeNull();
  });
});

describe('Anchor and Drift estimate', () => {
  it('splits the weight change since the scan by the lean share', () => {
    const b = createBody({ dexa: [scan], phase: 'Cut' });
    const e = b.est(90, END); // 2 kg down from the scan
    expect(e.p).toBe(BODY_DEF.pCut);
    expect(e.fat).toBeCloseTo(23 - 0.75 * 2, 6);
    expect(e.ffm).toBeCloseTo(69 - 0.25 * 2, 6);
    expect(e.fat + e.ffm).toBeCloseTo(90, 6);
    expect(e.pf).toBeCloseTo(21.5 / 90, 6);
  });
  it('widens the range as weight moves away from the scan', () => {
    const b = createBody({ dexa: [scan] });
    expect(b.est(92, END).pm).toBeCloseTo(BODY_DEF.precision, 6);
    expect(b.est(88, END).pm).toBeGreaterThan(b.est(90, END).pm);
  });
  it('caps the check-in adjustment at 0.15 either way and uses the bulk share on a bulk', () => {
    expect(createBody({ dexa: [scan], pAdj: 0.5 }).est(90, END).p).toBeCloseTo(0.4, 6);
    expect(createBody({ dexa: [scan], pAdj: -0.5 }).est(90, END).p).toBeCloseTo(0.1, 6);
    expect(createBody({ dexa: [scan], phase: 'Bulk' }).est(93, END).p).toBe(BODY_DEF.pBulk);
  });
  it('measures the change from the 7-day average of the week that ended on the scan day', () => {
    // The scan morning was a light one: the week averaged 92.8 kg, the scan read 92.
    const week = {};
    for (const [i, w] of [93.4, 93.1, 92.9, 92.6, 92.0].entries()) week[add(scan.date, i - 4)] = { w };
    const b = createBody({ days: week, dexa: [scan] });
    expect(b.base(scan)).toBeCloseTo(92.8, 6);
    // Back at that week's average nothing has changed, so the estimate is the scan itself.
    const same = b.est(92.8, END);
    expect(same.dW).toBeCloseTo(0, 6);
    expect(same.fat).toBeCloseTo(23, 6);
    expect(same.ffm).toBeCloseTo(69, 6);
    expect(same.pf).toBeCloseTo(23 / 92, 6);
    expect(same.w0).toBeCloseTo(92.8, 6);
    // Two kilos under that average is two kilos of change, not the 1.2 the scan-day weight would give.
    const down = b.est(90.8, END);
    expect(down.dW).toBeCloseTo(-2, 6);
    expect(down.fat).toBeCloseTo(23 - 0.75 * 2, 6);
    expect(down.ffm).toBeCloseTo(69 - 0.25 * 2, 6);
    expect(down.pf).toBeCloseTo(21.5 / 90, 6);
  });
  it('falls back to the scan weight when that week has fewer than three weigh-ins', () => {
    const two = { [scan.date]: { w: 92.4 }, [add(scan.date, -2)]: { w: 93.2 } };
    const b = createBody({ days: two, dexa: [scan] });
    expect(b.base(scan)).toBe(92);
    expect(b.est(90, END).dW).toBeCloseTo(-2, 6);
    // Weigh-ins after the scan day never move the starting point.
    const after = { ...two, [add(scan.date, 1)]: { w: 95 }, [add(scan.date, 2)]: { w: 95 } };
    expect(createBody({ days: after, dexa: [scan] }).base(scan)).toBe(92);
  });
  it('counts a morning scan in the scan week like any other weigh-in', () => {
    const inbody = {};
    for (const [i, w] of [93, 92.8, 92.6].entries()) inbody[add(scan.date, i - 3)] = { w, am: true };
    inbody[add(scan.date, -5)] = { w: 99, am: false }; // an afternoon scan is not a morning weight
    expect(createBody({ inbody, dexa: [scan] }).base(scan)).toBeCloseTo(92.8, 6);
  });
  it('hangs on the latest scan on or before the day', () => {
    const later = { date: '2026-03-20', w: 90.5, fat: 21.8, ffm: 68.7 };
    const b = createBody({ dexa: [scan, later] });
    expect(b.anchor('2026-03-10')).toBe(scan);
    expect(b.anchor(END)).toBe(later);
    expect(b.anchor('2026-01-01')).toBe(scan);
    expect(createBody({}).est(90, END)).toBeNull();
  });
});

describe('energy use', () => {
  it('needs 14 logged food days in 3 weeks, then adds back the weight lost', () => {
    const days = falling(90, 0.5 / 7, 35);
    const intake = {};
    for (let i = 0; i < 13; i++) intake[add(END, -i)] = { kcal: 2200, p: 160 };
    expect(createBody({ days, intake }).tdee(END)).toBeNull();
    intake[add(END, -13)] = { kcal: 2200 };
    // 1.5 kg lost over 21 days at 7700 kcal per kg is 550 kcal a day under.
    expect(createBody({ days, intake }).tdee(END)).toBeCloseTo(2750, 0);
  });
});

describe('flags', () => {
  it('flags a cut that is too slow or too fast', () => {
    expect(createBody({ days: falling(90, 0.5 / 7) }).flags(END)).toEqual([]);
    expect(createBody({ days: falling(90, 0.2 / 7) }).flags(END)).toEqual(['Slow']);
    expect(createBody({ days: falling(90, 1 / 7) }).flags(END)).toEqual(['Fast']);
  });
  it('waits for two weeks off target in the same direction before it says so', () => {
    // On target until ten days ago, then no loss at all: the trend is slow now but was fine a week ago.
    const days = falling(90, 0.6 / 7, 42);
    for (let i = 0; i < 10; i++) days[add(END, -i)] = { w: days[add(END, -10)].w };
    const b = createBody({ days });
    expect(b.rateOk(b.rate(END))).toBe(false);
    expect(b.rateOk(b.rate(add(END, -7)))).toBe(true);
    expect(b.flags(END)).toEqual([]);
    expect(b.flags(add(END, 0))).not.toContain('Slow');
    // A week later it is still slow, and now it counts.
    for (let i = 1; i <= 7; i++) days[add(END, i)] = { w: days[END].w };
    expect(createBody({ days }).flags(add(END, 7))).toEqual(['Slow']);
  });
  it('does not count a travel week as a week off target', () => {
    const days = falling(90, 0.2 / 7, 42);
    for (const i of [8, 9, 10]) days[add(END, -i)].travel = true;
    expect(createBody({ days }).flags(END)).toEqual([]);
  });
  it('flags a bulk by pounds a week', () => {
    const gain = (lb) => createBody({ days: falling(90, -lb / 2.20462 / 7), phase: 'Bulk' }).flags(END);
    expect(gain(0.1)).toEqual(['Slow']);
    expect(gain(0.3)).toEqual([]);
    expect(gain(0.8)).toEqual(['Fast']);
  });
  it('mentions the weigh-ins only when there are too few for an average', () => {
    const three = falling(90, 0.5 / 7);
    for (const i of [0, 2, 4, 6]) delete three[add(END, -i)];
    expect(createBody({ days: three }).flags(END)).toEqual([]);
    delete three[add(END, -1)];
    expect(createBody({ days: three }).flags(END)).toEqual(['2 of 7 weigh-ins']);
  });
  it('knows which flags are problems, so only those are red', () => {
    for (const f of ['Slow', 'Fast', 'Weight floor', 'Lean-loss flag', 'Bulk ceiling', 'Below floor (1)'])
      expect(isProblem(f), f).toBe(true);
    for (const f of ['2 of 7 weigh-ins', 'Travel week: maintenance', 'DEXA due', 'Cut target reached'])
      expect(isProblem(f), f).toBe(false);
  });
  it('is right about a normal, noisy cut most weeks', () => {
    // Made-up mornings: on target at 0.625% a week, 0.4 kg of day-to-day noise, four weigh-ins a week.
    let seed = 11;
    const rnd = () => (seed = (seed * 16807) % 2147483647) / 2147483647;
    const noise = () => 0.4 * Math.sqrt(-2 * Math.log(rnd())) * Math.cos(2 * Math.PI * rnd());
    const share = (perWeek) => {
      let bad = 0;
      for (let n = 0; n < 300; n++) {
        const days = {};
        for (let i = 0; i < 28; i++)
          if ([0, 2, 4, 5].includes(i % 7)) days[add(END, -i)] = { w: 88 + (perWeek * i) / 7 + noise() };
        if (createBody({ days }).flags(END).length) bad++;
      }
      return bad / 300;
    };
    expect(share(0.55)).toBeLessThan(0.2); // false alarms
    expect(share(0.22)).toBeGreaterThan(0.8); // a cut at well under half speed is still caught
  });
  it('calls a week with three travel days a maintenance week, from day ticks or travel mode', () => {
    const days = falling(90, 0.2 / 7);
    for (const i of [0, 1, 2]) days[add(END, -i)].travel = true;
    expect(createBody({ days }).flags(END)).toEqual(['Travel week: maintenance']);
    const b = createBody({ days: falling(90, 0.2 / 7), travel: (d) => d >= add(END, -3) });
    expect(b.flags(END)).toEqual(['Travel week: maintenance']);
  });
  it('raises the personal flags only when their targets are set', () => {
    const days = falling(89, 0.5 / 7);
    const plain = createBody({ days, dexa: [scan] }).flags(END);
    expect(plain).toEqual(['DEXA due']); // about 2.1 kg of fat down since the scan
    const set = createBody({ days, dexa: [scan], cfg: { cutEnd: 0.25, floorLb: 200, dexaDue: 5 } }).flags(
      END,
    );
    expect(set).toEqual(['Cut target reached', 'Weight floor']);
    expect(createBody({ days }).flags(END, { leanLoss: true })).toEqual(['Lean-loss flag']);
  });
});

describe('weeks table and checkpoint', () => {
  it('lists Monday-to-Sunday weeks newest first and skips empty ones', () => {
    const days = falling(90, 0.5 / 7, 14);
    days['2026-02-02'] = { w: 94 }; // one stray weigh-in seven weeks back
    const rows = createBody({ days, intake: { [END]: { kcal: 2100, p: 150 } } }).weeks(END, 10);
    expect(rows.map((r) => r.m)).toEqual(['2026-03-23', '2026-03-16', '2026-02-02']);
    expect(rows[0].nW).toBe(7);
    expect(rows[0].nK).toBe(1);
    expect(rows[0].kcal).toBe(2100);
    expect(rows[0].r).toBeCloseTo(createBody({ days }).rate(END), 9);
    expect(rows[1].r).toBeNull(); // the week before had no trend yet
    expect(rows[2].w).toBeNull(); // fewer than three weigh-ins
  });
  it('measures the checkpoint from the scan week and estimates the weeks left', () => {
    const b = createBody({ days: falling(90, 0.5 / 7), dexa: [scan], cfg: { checkpointKg: 88 } });
    const ck = b.checkpoint(END);
    expect(ck.left).toBeCloseTo(b.avgW(END) - 88, 6);
    expect(ck.weeks).toBe(Math.ceil(ck.left / 0.5));
    expect(ck.pct).toBeCloseTo((92 - b.avgW(END)) / 4, 6);
    expect(
      createBody({ days: falling(87, 0.5 / 7), dexa: [scan], cfg: { checkpointKg: 88 } }).checkpoint(END).pct,
    ).toBe(1);
    expect(createBody({ days: falling(90, 0.5 / 7) }).checkpoint(END)).toBeNull();
    // With weigh-ins in the scan week the bar starts from that week's average, not the scan-day weight.
    const days = falling(90, 0.5 / 7);
    for (const i of [0, 1, 2]) days[add(scan.date, -i)] = { w: 93 };
    const wk = createBody({ days, dexa: [scan], cfg: { checkpointKg: 88 } });
    expect(wk.checkpoint(END).pct).toBeCloseTo((93 - wk.avgW(END)) / 5, 6);
  });
  it('gives the chart daily dots and the running average', () => {
    const t = createBody({ days: falling(90, 0.5 / 7, 10) }).trend(END, 56);
    expect(t.start).toBe(add(END, -55));
    expect(t.pts).toHaveLength(10);
    expect(t.pts.at(-1)).toMatchObject({ i: 55, date: END, v: 90 });
    expect(t.line.at(-1).v).toBeCloseTo(90 + (0.5 / 7) * 3, 6);
  });
});

describe('targets as ranges', () => {
  it('rounds to numbers a person would say', () => {
    expect(rangeOf('kcal', 2400)).toEqual({ lo: 2300, hi: 2500 });
    expect(rangeOf('protein', 170)).toEqual({ lo: 160, hi: 185 });
    expect(rangeOf('steps', 10000)).toEqual({ lo: 9000, hi: 11000 });
  });
  it('has no range without a target', () => {
    for (const t of [undefined, null, 0, NaN, '2400']) expect(rangeOf('kcal', t)).toBeNull();
    expect(rangeOf('carbs', 200)).toBeNull();
    expect(inRange(2400, null)).toBe('');
  });
  it('counts both ends as in', () => {
    const r = rangeOf('kcal', 2400);
    expect([2299, 2300, 2500, 2501, null].map((v) => inRange(v, r))).toEqual([
      'under',
      'in',
      'in',
      'over',
      '',
    ]);
  });
});
