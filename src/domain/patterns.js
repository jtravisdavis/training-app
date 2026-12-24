// What stands out: does a good day under the bar go with sleep, food, steps, rest or weekly sets?
//
// The questions are fixed in advance and there are only five, because a search through many of them always
// finds something. Each session gets one number: how its lifts did against the same lifts in the three
// sessions before and after, so a slow rise or a cut does not count as a pattern.
//
// Whether a pattern is real is settled by shuffling. Two things that both drift, or both follow the days of
// the week, look related when they are not. So the weekday and the two-week averages are taken out first, and
// the shuffling stays inside each two weeks. A plain shuffle called pure noise clear in up to 7% of periods;
// this one does in 1 to 4% (tests/unit/patterns.test.js repeats a small version of that check).
//
// Nothing here reads the clock, the screen or storage, and nothing is sent anywhere.
import { bestE, volume } from './sets.js';
import { mainMuscle } from './library.js';
import { add, fmt, mean, pd } from './util.js';

/** Chance of a match this good in shuffled data: at or under these it is shown. */
export const CLEAR = 0.002;
export const EARLY = 0.01;
/** Sessions a question needs before it is looked at. */
export const ENOUGH = 20;
const BLOCK = 14;
const SHUFFLES = 2000;

/** The questions. `per` is the step the effect is told in, `body` marks the ones that use the Body tab. */
export const QUESTIONS = {
  sleep: { name: 'sleep', per: 1, body: true, than: 'after a night with an hour more sleep' },
  kcal: { name: 'food', per: 500, body: true, than: 'the day after eating 500 kcal more' },
  steps: { name: 'steps', per: 5000, body: true, than: 'the day after 5,000 more steps' },
  gap: { name: 'rest days', per: 1, than: 'with one more day since that muscle was trained' },
  vol: { name: 'weekly sets', per: 2, than: 'with 2 more sets for that muscle in the 7 days before' },
};

const isNum = (v) => typeof v === 'number' && isFinite(v);
/** Whole days from one date to another. Rounded, so a clock change does not matter. */
const between = (a, b) => Math.round((pd(b) - pd(a)) / 864e5);
const median = (a) => {
  const s = [...a].sort((x, y) => x - y),
    n = s.length;
  return n % 2 ? s[(n - 1) / 2] : (s[n / 2 - 1] + s[n / 2]) / 2;
};

/**
 * One row per session with at least two lifts to judge.
 * @param {object} o
 * @param {{date:string, gym?:string, items:object[], skip?:boolean}[]} o.sessions oldest first. A session
 *   marked `skip` (a hotel gym) counts as training done, but its loads are not judged.
 * @param {(date:string)=>number|null|undefined} o.sleep hours slept in the night before `date`
 * @param {(date:string)=>number|null|undefined} o.kcal eaten on `date`
 * @param {(date:string)=>number|null|undefined} o.steps walked on `date`
 */
export function sessionRows({ sessions, sleep = () => null, kcal = () => null, steps = () => null }) {
  const n0 = sessions[0]?.date,
    at = sessions.map((s) => between(n0, s.date)),
    done = sessions.map((s) => volume([s])),
    byLift = {};
  sessions.forEach((s, i) => {
    if (s.skip) return;
    for (const it of s.items) {
      const v = bestE(it.sets || []);
      // The same lift on another gym's machine is another lift.
      if (v) (byLift[it.ex + '|' + (s.gym || '')] ??= []).push({ i, ex: it.ex, v });
    }
  });
  const lifts = sessions.map(() => []);
  for (const list of Object.values(byLift)) {
    const m = mainMuscle(list[0].ex),
      own = [];
    list.forEach((e, k) => {
      const near = [...list.slice(Math.max(0, k - 3), k), ...list.slice(k + 1, k + 4)].map((x) => x.v);
      if (near.length < 4) return;
      let gap = null,
        vol = 0;
      for (let j = e.i - 1; j >= 0; j--) {
        const days = at[e.i] - at[j];
        if (gap == null && done[j][m] >= 1) gap = days;
        if (days <= 7) vol += done[j][m] || 0;
        else if (gap != null) break;
      }
      const row = {
        // One odd number, such as a typing slip, must not decide the answer.
        y: Math.max(-0.1, Math.min(0.1, e.v / median(near) - 1)),
        gap: gap == null ? null : Math.min(gap, 10),
        vol,
      };
      own.push(row);
      lifts[e.i].push(row);
    });
    // Rest and sets against what is usual for this lift, so that lifts can be averaged over a session.
    const g = mean(own.map((r) => r.gap).filter(isNum)),
      v = mean(own.map((r) => r.vol));
    for (const r of own) {
      if (r.gap != null) r.gap -= g;
      r.vol -= v;
    }
  }
  return sessions
    .map((s, i) => {
      const L = lifts[i];
      if (L.length < 2) return null;
      const was = add(s.date, -1);
      return {
        date: s.date,
        n: at[i],
        wd: pd(s.date).getDay(),
        y: mean(L.map((r) => r.y)),
        sleep: sleep(s.date),
        kcal: kcal(was),
        steps: steps(was),
        gap: mean(L.map((r) => r.gap).filter(isNum)),
        vol: mean(L.map((r) => r.vol)),
      };
    })
    .filter(Boolean);
}

/** Random numbers that are the same every time, so the answer does not change from one look to the next. */
function dice(seed) {
  let s = seed >>> 0 || 1;
  return () => {
    s = (Math.imul(s ^ (s >>> 15), 0x2c1b3c6d) + 0x9e3779b9) | 0;
    s = s ^ (s >>> 12);
    return (s >>> 0) / 4294967296;
  };
}

/** Take the average of each group out of a list, for both groupings, until neither is left. */
function levelled(list, groupings) {
  let out = list;
  for (let round = 0; round < 6; round++)
    for (const g of groupings) {
      const sum = {},
        n = {};
      out.forEach((v, i) => {
        sum[g[i]] = (sum[g[i]] || 0) + v;
        n[g[i]] = (n[g[i]] || 0) + 1;
      });
      out = out.map((v, i) => v - sum[g[i]] / n[g[i]]);
    }
  return out;
}
const dot = (a, b) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

/**
 * How often shuffled data matches the lifts at least as well as the real data.
 * @returns {{n:number, p:number, slope:number}|null} `slope` is the change in the lifts (0.01 is 1%) for one
 *   more of `key`; null with too few sessions or nothing that varies.
 */
export function shuffleTest(rows, key, { shuffles = SHUFFLES } = {}) {
  const A = rows.filter((r) => isNum(r[key]));
  if (A.length < ENOUGH) return null;
  const block = A.map((r) => Math.floor((r.n - A[0].n) / BLOCK)),
    groupings = [A.map((r) => r.wd), block],
    x = levelled(
      A.map((r) => r[key]),
      groupings,
    ),
    y = levelled(
      A.map((r) => r.y),
      groupings,
    ),
    xx = dot(x, x);
  if (!(xx / A.length > 1e-12) || !(dot(y, y) / A.length > 1e-18)) return null;
  const real = dot(x, y),
    want = Math.abs(real) - 1e-12,
    groups = Object.values(
      block.reduce((o, b, i) => {
        (o[b] ??= []).push(i);
        return o;
      }, {}),
    ),
    rnd = dice(A.length * 7919 + 13),
    z = x.slice();
  let hits = 0,
    t = 0;
  // Once 25 shuffles did as well there is nothing to find, however many more are tried.
  while (t < shuffles && hits < 25) {
    for (const id of groups)
      for (let i = id.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1)),
          v = z[id[i]];
        z[id[i]] = z[id[j]];
        z[id[j]] = v;
      }
    if (Math.abs(dot(z, y)) >= want) hits++;
    t++;
  }
  return { n: A.length, p: (hits + 1) / (t + 1), slope: real / xx };
}

/**
 * The five questions, answered over the last `span` days.
 * @returns {{found:{key:string, level:'clear'|'early', n:number, effect:number, text:string, body:boolean}[],
 *   waiting:{key:string, name:string, have:number}[]}} `effect` is in percent. `waiting` lists the questions
 *   with too few sessions so far.
 */
export function patterns({ today, span = 180, ...data }) {
  const all = sessionRows(data),
    upTo = (end) => all.filter((r) => r.date <= end && r.date > add(end, -span)),
    now = upTo(today),
    before = upTo(add(today, -28)),
    found = [],
    waiting = [];
  for (const [key, q] of Object.entries(QUESTIONS)) {
    const have = now.filter((r) => isNum(r[key])).length;
    if (have < ENOUGH) {
      waiting.push({ key, name: q.name, have });
      continue;
    }
    const t = shuffleTest(now, key);
    if (!t || t.p > EARLY) continue;
    // Clear has to have shown four weeks ago too. With a look every week, one lucky week comes sooner or later.
    const held = t.p <= CLEAR && (shuffleTest(before, key)?.p ?? 1) <= EARLY,
      effect = t.slope * q.per * 100;
    found.push({
      key,
      level: held ? 'clear' : 'early',
      n: t.n,
      effect,
      body: !!q.body,
      text: `Your lifts run about ${fmt(Math.abs(effect))}% ${effect > 0 ? 'stronger' : 'weaker'} ${q.than}.`,
    });
  }
  found.sort(
    (a, b) =>
      (a.level === 'clear' ? 0 : 1) - (b.level === 'clear' ? 0 : 1) ||
      Math.abs(b.effect) - Math.abs(a.effect),
  );
  return { found, waiting };
}
