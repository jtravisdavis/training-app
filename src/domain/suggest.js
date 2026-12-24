// What the app suggests without asking anyone: the load for today, a short brief before the session, a line
// or two after it, and what to do when a machine is taken. Worked out on the device, so it is there at once
// and with no connection. It only suggests: nothing here changes the plan, the sets or a target.
import { LIB, alike, apart, doneOn, fits, info, mainMuscle } from './library.js';
import { bestE } from './sets.js';
import { e1, fmt } from './util.js';

/** "Smith incline press, RDL and 2 more" */
export function names(list, most = 3) {
  const n = list.length > most ? most - 1 : list.length,
    rest = list.length - n,
    shown = list.slice(0, n);
  if (rest) return shown.join(', ') + ` and ${rest} more`;
  return shown.length > 1 ? shown.slice(0, -1).join(', ') + ' and ' + shown.at(-1) : shown[0] || '';
}

/**
 * Double progression: add load once every set hit the top of the range, else beat the reps.
 * `t` is the full sentence, `s` the same in a few words, `kg` the load to put in the box.
 * @param {string} ex
 * @param {{sets?:number, r?:string}} plan
 * @param {{sets:{kg:number, reps:number}[]}|null} last the last session with this lift
 */
export function cue(ex, plan, last) {
  const I = info(ex);
  if (I.c) return null;
  const [lo, hi] = String(plan.r || I.r.join('-'))
    .split('-')
    .map(Number);
  if (!last)
    return {
      t: 'No history. Pick a load you can lift for ' + hi + ' close to failure.',
      s: 'first time, ' + hi + ' close to failure',
      k: '',
    };
  const w = last.sets.slice(0, plan.sets || 2),
    kg = w[0].kg,
    inc = I.inc || 2.5,
    bw = !kg,
    load = bw ? 'bodyweight' : fmt(kg) + ' kg';
  if (w.every((s) => s.reps >= hi) && w.length >= Math.min(2, plan.sets || 2))
    return {
      t: bw
        ? 'Hit ' + hi + ' on every set. Add load or slow the eccentric.'
        : 'Add load: ' + fmt(kg + inc) + ' kg. Every set hit ' + hi + ' last time.',
      s: bw ? 'add load or slow it down' : 'up to ' + fmt(kg + inc) + ' kg',
      k: 'up',
      kg: bw ? 0 : kg + inc,
    };
  if (w[0].reps < lo)
    return {
      t: 'Hold ' + load + '. Set 1 was ' + w[0].reps + ', under ' + lo + '. Get back into range first.',
      s: load + ', get back to ' + lo,
      k: 'hold',
      kg,
    };
  return {
    t: 'Same ' + (bw ? 'load' : fmt(kg) + ' kg') + '. Beat ' + w[0].reps + ' reps on set 1.',
    s: load + ', beat ' + w[0].reps,
    k: '',
    kg,
  };
}

/**
 * The brief before a session. Which lifts go up, and which one needs a second look; the lifts themselves show
 * last time and today's target.
 * @param {{ex:string, cue:{k:string}|null, status:{k:string, tag:string}|null}[]} lifts still to do today
 * @returns {{line:string, watch:string}} empty strings when there is nothing to say
 */
export function brief(lifts) {
  const L = lifts.filter((x) => x.cue),
    up = L.filter((x) => x.cue.k === 'up').map((x) => x.ex),
    bad = L.filter((x) => x.status?.k === 'down' || x.status?.k === 'stall');
  if (!L.length) return { line: '', watch: '' };
  return {
    line: up.length
      ? `Add load on ${names(up)}.` + (up.length < L.length ? ' Beat the reps on the rest.' : '')
      : L.some((x) => x.cue.kg != null)
        ? 'Same loads as last time. Beat the reps.'
        : '',
    watch: bad.length
      ? 'Watch ' + names(bad.map((x) => `${x.ex} (${x.status.tag.toLowerCase()})`)) + '.'
      : '',
  };
}

/** The best set of a list as one number. A bodyweight lift counts 80 kg of the lifter plus what was added. */
export function score(ex, sets) {
  if (info(ex).bw) return Math.max(...sets.map((s) => (80 + (s.kg || 0)) * (1 + s.reps / 30)));
  return bestE(sets) ?? Math.max(...sets.map((s) => s.reps));
}

/**
 * One or two lines after Finish: what moved since last time, and where the next session adds load.
 * @param {{ex:string, plan:object, sets:object[], last:{sets:object[]}|null}[]} lifts done in the session
 * @returns {string[]}
 */
export function finishLines(lifts) {
  const up = [],
    down = [],
    more = [],
    fresh = [];
  let same = 0;
  for (const { ex, plan, sets, last } of lifts) {
    if (!sets?.length || info(ex).c) continue;
    const next = cue(ex, plan || {}, { sets });
    if (next?.k === 'up') more.push(ex + (next.kg ? ` to ${fmt(next.kg)} kg` : ''));
    // A loaded set and one without load are not two numbers on one scale.
    const like = last?.sets?.length && (info(ex).bw || !sets[0].kg === !last.sets[0].kg);
    if (!like) {
      fresh.push(ex);
      continue;
    }
    const change = score(ex, sets) / score(ex, last.sets) - 1;
    if (change > 0.005) up.push(ex);
    // Two reps on a set of eight is 5%: less than that is an ordinary day.
    else if (change < -0.05) down.push(`${ex} (${fmt(-change * 100, 0)}%)`);
    else same++;
  }
  const n = up.length + down.length + same,
    first = [];
  if (up.length) first.push(`Up on last time: ${names(up)}.`);
  if (down.length) first.push(`Down: ${names(down)}.`);
  if (same && n) first.push(same === n ? 'Every lift held.' : `${same} held.`);
  if (!n && fresh.length) first.push(`First time logged: ${names(fresh)}.`);
  return [first.join(' '), more.length ? `Next time add load: ${names(more)}.` : ''].filter(Boolean);
}

/**
 * What to do when a machine is taken or the gym is a hotel: the lifts closest in muscle credit that this
 * equipment allows, never one on the same station, the ones with a history first.
 * @param {string} ex
 * @param {object} o
 * @param {string} o.kit one of KITS
 * @param {string[]} [o.today] lifts already in today's session
 * @param {(ex:string)=>object|null} [o.last] the last session with a lift
 * @returns {{ex:string, last:object|null, same:boolean}[]} `same`: the muscle credit is the same
 */
export function swaps(ex, { kit = 'Gym', today = [], last = () => null, most = 3 } = {}) {
  const main = mainMuscle(ex);
  if (!main || info(ex).c) return [];
  const on = doneOn(ex),
    // There is more than one pair of dumbbells, and nobody takes the floor.
    taken = kit === 'Gym' && !['dumbbells', 'body', 'own'].includes(on) ? on : null;
  return alike(ex)
    .same.concat(
      // Few lifts are mainly for, say, the rear delts. One that counts half a set for it is the next best.
      Object.keys(LIB).filter((n) => mainMuscle(n) !== main && (info(n).m?.[main] || 0) >= 0.5),
    )
    .filter((n) => n !== ex && fits(n, kit) && !today.includes(n) && !(taken && doneOn(n) === taken))
    .map((n) => {
      const l = last(n);
      return { ex: n, last: l, same: apart(ex, n) === 0, far: apart(ex, n) - (l ? 0.2 : 0) };
    })
    .sort((a, b) => a.far - b.far)
    .slice(0, most)
    .map(({ far: _far, ...x }) => x);
}

/** The best set of a session in a few words: "60 × 8". */
export const topSet = (sets) =>
  sets.reduce((a, b) => ((e1(b.kg, b.reps) ?? b.reps) > (e1(a.kg, a.reps) ?? a.reps) ? b : a));
