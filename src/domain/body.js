// Body tracking maths: weekly averages, rate of change, and the Anchor and Drift estimate.
//
// Anchor and Drift: the last DEXA is the anchor. Weight change since that scan is split into fat and lean
// by a fixed share `p` (the lean share), so the estimate drifts with the scale between scans. The range
// widens the further the weight is from the scan.
//
// The change is measured like for like: this 7-day average against the 7-day average of the week that
// ended on the scan day. A scan-day weight is one reading, and against an average it counts a light or
// heavy morning as tissue.
//
// The rate of change is a trend, not one week against the last: the straight line through the fasted morning
// weights of 21 days. One average against the one before it moves by more than the target band from water
// alone, so it called a normal week too slow or too fast most of the time.
//
// All inputs are passed in. Nothing here reads the clock, the screen or storage.
import { add, mean, monday, LB } from './util.js';

/** Method defaults only. Personal targets (intake, checkpoint, goal) have no default and live in the data. */
export const BODY_DEF = {
  rateMin: 0.005, // cut: share of body weight lost per week, slowest
  rateMax: 0.0075, // cut: fastest
  bulkMin: 0.25, // bulk: lb gained per week, slowest
  bulkMax: 0.4, // bulk: fastest
  pCut: 0.25, // lean share of weight lost on a cut
  pBulk: 0.4, // lean share of weight gained on a bulk
  precision: 0.52, // kg, least significant change of one DEXA fat-mass reading
  dexaDue: 1.5, // kg of estimated fat change since the scan that calls for a new one
};

/** Flags that ask for a change. The rest are information, and should not look like an alarm. */
export const isProblem = (flag) =>
  /^(Slow|Fast|Lean-loss|Weight floor|Bulk ceiling|Below floor)/.test(String(flag));

const isNum = (v) => typeof v === 'number' && isFinite(v);

/**
 * @param {object} o
 * @param {Record<string, object>} o.days     daily entries typed in the app, by date
 * @param {Record<string, object>} o.intake   daily food totals brought in by the sync, by date
 * @param {Record<string, object>} o.inbody   InBody scans, by date
 * @param {{date:string,w:number,fat:number,ffm:number}[]} o.dexa  DEXA scans, oldest first
 * @param {object} o.cfg      targets and method settings (BODY_DEF plus personal targets)
 * @param {string} o.phase    'Cut' | 'Bulk' | 'Maintenance'
 * @param {number} o.pAdj     adjustment to the lean share set at the weekly check-in
 * @param {(date:string)=>boolean} o.travel  travel mode covers this date
 */
export function createBody({
  days = {},
  intake = {},
  inbody = {},
  dexa = [],
  cfg = {},
  phase = 'Cut',
  pAdj = 0,
  travel = () => false,
} = {}) {
  const c = { ...BODY_DEF, ...cfg };

  /** Morning weight for a date: typed in the app, else the fasted morning scan, else the food log's. */
  function weight(d) {
    const a = days[d]?.w;
    if (isNum(a)) return a;
    const s = inbody[d];
    if (s && s.am !== false && isNum(s.w)) return s.w;
    const f = intake[d]?.w;
    return isNum(f) ? f : null;
  }
  const getters = {
    w: weight,
    kcal: (d) => intake[d]?.kcal,
    p: (d) => intake[d]?.p,
    steps: (d) => days[d]?.steps,
    sleep: (d) => days[d]?.sleep,
  };
  function vals(from, to, k) {
    const out = [];
    for (let d = from; d <= to; d = add(d, 1)) {
      const v = getters[k](d);
      if (isNum(v)) out.push(v);
    }
    return out;
  }
  /** 7-day average ending on `end`; needs 3 weigh-ins. */
  function avgW(end) {
    const v = vals(add(end, -6), end, 'w');
    return v.length >= 3 ? mean(v) : null;
  }
  /** The scan the estimate hangs on: the last one on or before `date`, else the first. */
  function anchor(date) {
    const a = dexa.filter((x) => x.date <= date);
    return a.length ? a[a.length - 1] : dexa[0] || null;
  }
  /**
   * The weight a scan's change is measured from: the average of the weigh-ins in the seven days ending on
   * the scan day, so an average is set against an average. With fewer than three weigh-ins that week
   * there is no average, and the scan's own weight stands.
   */
  function base(a) {
    const v = vals(add(a.date, -6), a.date, 'w');
    return v.length >= 3 ? mean(v) : a.w;
  }
  function est(w, date) {
    const a = anchor(date);
    if (!a || w == null) return null;
    const p = (phase === 'Bulk' ? c.pBulk : c.pCut) + Math.max(-0.15, Math.min(0.15, Number(pAdj) || 0));
    const w0 = base(a);
    const dW = w - w0;
    const fat = a.fat + (1 - p) * dW;
    const ffm = a.ffm + p * dW;
    // The share is of the weight on the scan's own scale (scan weight plus the change), so with no
    // change the estimate is the scan itself.
    return {
      fat,
      ffm,
      pf: fat / (a.w + dW),
      pm: Math.sqrt(c.precision ** 2 + (0.15 * dW) ** 2),
      dW,
      p,
      a,
      w0,
    };
  }
  /** Energy use from 3 weeks of intake and weight change; needs 14 logged food days. */
  function tdee(end) {
    const k = vals(add(end, -20), end, 'kcal');
    const w1 = avgW(end);
    const w0 = avgW(add(end, -21));
    if (k.length < 14 || w1 == null || w0 == null) return null;
    return mean(k) - ((w1 - w0) * 7700) / 21;
  }
  function travelDays(from, to) {
    let n = 0;
    for (let d = from; d <= to; d = add(d, 1)) if (days[d]?.travel || travel(d)) n++;
    return n;
  }
  /**
   * The trend in kg a week: the least-squares line through the weigh-ins of the 21 days ending on `end`.
   * Null without three weigh-ins in the last 14 days, or when the weigh-ins span less than two weeks.
   */
  function perWeek(end) {
    const pts = [];
    for (let i = -20; i <= 0; i++) {
      const v = weight(add(end, i));
      if (v != null) pts.push([i, v]);
    }
    if (pts.filter(([i]) => i > -14).length < 3 || pts[pts.length - 1][0] - pts[0][0] < 13) return null;
    const mx = mean(pts.map((q) => q[0]));
    const my = mean(pts.map((q) => q[1]));
    let up = 0;
    let down = 0;
    for (const [x, y] of pts) {
      up += (x - mx) * (y - my);
      down += (x - mx) ** 2;
    }
    return (up / down) * 7;
  }
  /** The same trend as a share of body weight a week. */
  function rate(end) {
    const k = perWeek(end);
    return k == null ? null : k / mean(vals(add(end, -20), end, 'w'));
  }
  const travelWeek = (end) => travelDays(add(end, -6), end) >= 3;
  /** Which way the trend is off target on a day: 'Slow', 'Fast' or ''. A travel week never counts. */
  function off(end) {
    const k = perWeek(end);
    if (k == null || travelWeek(end)) return '';
    if (phase === 'Cut') {
      const r = -rate(end);
      return r < c.rateMin ? 'Slow' : r > c.rateMax ? 'Fast' : '';
    }
    if (phase === 'Bulk') return k * LB < c.bulkMin ? 'Slow' : k * LB > c.bulkMax ? 'Fast' : '';
    return '';
  }
  function rateOk(r) {
    if (r == null) return null;
    if (phase === 'Cut') return -r >= c.rateMin && -r <= c.rateMax;
    return null;
  }
  function flags(end, { leanLoss = false } = {}) {
    const f = [];
    const w = avgW(end);
    const n = vals(add(end, -6), end, 'w').length;
    if (n < 3) f.push(n + ' of 7 weigh-ins');
    if (travelWeek(end)) f.push('Travel week: maintenance');
    else {
      // Off target two weeks running, in the same direction, before it is worth a change.
      const o = off(end);
      if (o && o === off(add(end, -7))) f.push(o);
    }
    const e = est(w, end);
    if (e) {
      if (phase === 'Cut' && isNum(c.cutEnd) && e.pf <= c.cutEnd) f.push('Cut target reached');
      if (phase === 'Bulk' && isNum(c.bulkCeil) && e.pf >= c.bulkCeil) f.push('Bulk ceiling');
      if (Math.abs(e.fat - e.a.fat) >= c.dexaDue) f.push('DEXA due');
    }
    if (w != null && isNum(c.floorLb) && w * LB <= c.floorLb) f.push('Weight floor');
    if (leanLoss) f.push('Lean-loss flag');
    return f;
  }
  /** One row per week, newest first, Monday to Sunday. Empty past weeks are left out. */
  function weeks(date, n = 10) {
    const cur = monday(date);
    const rows = [];
    for (let i = 0; i < n; i++) {
      const m = add(cur, -7 * i);
      const e = add(m, 6);
      const upTo = e < date ? e : date;
      const ws = vals(m, e, 'w');
      const k = vals(m, e, 'kcal');
      if (!ws.length && !k.length && i > 0) continue;
      const w = ws.length >= 3 ? mean(ws) : null;
      const r = w == null ? null : rate(upTo);
      rows.push({
        m,
        w,
        r,
        ok: rateOk(r),
        off: w == null ? '' : off(upTo),
        est: est(w, e),
        kcal: mean(k),
        p: mean(vals(m, e, 'p')),
        steps: mean(vals(m, e, 'steps')),
        sleep: mean(vals(m, e, 'sleep')),
        tdee: tdee(upTo),
        nW: ws.length,
        nK: k.length,
        flags: w == null ? [] : flags(upTo),
      });
    }
    return rows;
  }
  /** Progress from the scan week's weight (see `base`) to the checkpoint weight, or null when none is set. */
  function checkpoint(date) {
    const ck = c.checkpointKg;
    if (!isNum(ck) || phase !== 'Cut') return null;
    const w = avgW(date);
    if (w == null) return { ck, w: null, left: null, weeks: null, pct: 0 };
    const a = anchor(date);
    const start = a ? base(a) : null;
    const left = w - ck;
    const k = perWeek(date);
    return {
      ck,
      w,
      left,
      weeks: left > 0 && k != null && k < -0.05 ? Math.ceil(left / -k) : null,
      pct:
        left <= 0
          ? 1
          : start != null && start > ck
            ? Math.max(0, Math.min(1, (start - w) / (start - ck)))
            : 0,
    };
  }
  /** Daily weights and the running 7-day average for a chart of `span` days ending on `end`. */
  function trend(end, span = 56) {
    const start = add(end, -(span - 1));
    const pts = [];
    const line = [];
    for (let d = start, i = 0; d <= end; d = add(d, 1), i++) {
      const v = weight(d);
      if (v != null) pts.push({ i, date: d, v });
      const a = avgW(d);
      if (a != null) line.push({ i, date: d, v: a });
    }
    return { start, span, pts, line };
  }
  return {
    cfg: c,
    weight,
    vals,
    avgW,
    anchor,
    base,
    est,
    tdee,
    perWeek,
    rate,
    rateOk,
    flags,
    weeks,
    checkpoint,
    trend,
  };
}

// How wide a target is: below and above it, as a share for energy and steps and in grams for protein, and
// what the ends are rounded to. No day needs to hit a number exactly.
const WIDTH = {
  kcal: { lo: 0.05, hi: 0.05, step: 50 },
  steps: { lo: 0.1, hi: 0.1, step: 500 },
  protein: { less: 10, more: 15, step: 5 },
};
/** A saved target as the range to land in, or null without a target. The saved target does not change. */
export function rangeOf(kind, target) {
  const w = WIDTH[kind];
  if (!w || !isNum(target) || target <= 0) return null;
  const round = (v) => Math.round(v / w.step) * w.step;
  return {
    lo: round(target - (w.less ?? target * w.lo)),
    hi: round(target + (w.more ?? target * w.hi)),
  };
}
/** 'under', 'in' or 'over' the range; '' without a value or a range. */
export const inRange = (v, range) =>
  !isNum(v) || !range ? '' : v < range.lo ? 'under' : v > range.hi ? 'over' : 'in';
