// Reading and writing sets as text, plate maths and weekly set counting.

import { fmt, num, e1, LB } from './util.js';
import { info, MUS } from './library.js';

export function bestE(sets) {
  let b = null;
  for (const s of sets) {
    const v = e1(s.kg, s.reps);
    if (v != null && (b == null || v > b)) b = v;
  }
  return b;
}

export function cardioTxt(c) {
  const o = [];
  if (c.mode) o.push(c.mode);
  if (c.rounds) o.push(c.rounds + ' × 4 min');
  else if (c.min != null) o.push(c.min + ' min');
  if (c.hr) o.push('avg ' + c.hr);
  if (c.peak) o.push('peak ' + c.peak);
  if (c.peak && c.rec) o.push('1-min drop ' + (c.peak - c.rec));
  return o.join(', ') || 'done';
}
export function setTxt(s) {
  const lr = s.l != null && s.r != null ? ` (L${s.l} R${s.r})` : '';
  return (s.kg ? fmt(s.kg) + ' × ' : 'BW × ') + (s.reps ?? Math.min(s.l, s.r)) + lr;
}

export const PLATES = [25, 20, 15, 10, 5, 2.5, 1.25];
export function plateTxt(ex, kg) {
  const P = info(ex).pl;
  kg = num(String(kg ?? '').replace(/lbs?/i, ''));
  if (!P || kg == null || kg <= P[0]) return '';
  let rem = (kg - P[0]) / P[1];
  const o = [];
  for (const p of PLATES)
    while (rem >= p - 1e-6 && o.length < 12) {
      o.push(p);
      rem -= p;
    }
  return (
    (P[1] === 2 ? 'Per side: ' : 'On the sleeve: ') +
    (o.join(' + ') || '–') +
    (rem > 0.01 ? ' (+' + fmt(rem, 2) + ' not loadable)' : '') +
    (P[0] ? ' · ' + P[0] + ' kg bar' : '')
  );
}

export function volume(list) {
  const v = {};
  for (const m of MUS) v[m] = 0;
  for (const s of list)
    for (const it of s.items) {
      const m = info(it.ex).m || {},
        n = (it.sets || []).length;
      for (const [k, f] of Object.entries(m)) if (k in v) v[k] += f * n;
    }
  return v;
}

export function parseJson(t) {
  t = String(t || '');
  const a = t.indexOf('{'),
    b = t.lastIndexOf('}');
  if (a < 0 || b <= a) throw new Error('no json');
  return JSON.parse(t.slice(a, b + 1));
}

export function impSetTxt(x) {
  const ld = x.load ? String(+(+x.load).toFixed(2)) : 'BW';
  if (x.left != null && x.right != null) return ld + ' × L' + x.left + ' R' + x.right;
  return ld + ' × ' + x.reps;
}
// "54 × 5, 54x4, BW × 6, 23 × L11 R13" -> sets in the unit typed, or null when a part cannot be read
export function parseSets(t) {
  const out = [];
  for (const part of String(t || '').split(/[,;\n]+/)) {
    const q = part.trim();
    if (!q) continue;
    const m = q.match(
      /^(bw|bodyweight|\d+(?:[.,]\d+)?)\s*(?:kg|lbs?)?\s*[x×*@]\s*(?:(\d+)|\(?\s*l\s*(\d+)\s*[,/ ]?\s*r\s*(\d+)\s*\)?)(?:\s*\(?\s*l\s*(\d+)\s*[,/ ]?\s*r\s*(\d+)\s*\)?)?$/i,
    );
    if (!m) return null;
    const kg = /^b/i.test(m[1]) ? 0 : num(m[1]),
      l = m[3] ?? m[5],
      r = m[4] ?? m[6],
      reps = m[2] != null ? +m[2] : Math.min(+l, +r);
    if (kg == null || !(reps > 0) || reps > 100 || kg > 1100) return null;
    const s = { kg, reps };
    if (l != null) {
      s.l = +l;
      s.r = +r;
    }
    out.push(s);
  }
  return out.length ? out : null;
}
export const toKg = (v, u) => (u === 'lb' ? Math.round((v / LB) * 2) / 2 : v);
