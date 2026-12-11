// Turning a spoken set ("54 for 6", "bodyweight 8", "12 left 11 right 13") into numbers.

export const WN = {
  zero: 0,
  oh: 0,
  one: 1,
  two: 2,
  three: 3,
  four: 4,
  five: 5,
  six: 6,
  seven: 7,
  eight: 8,
  nine: 9,
  ten: 10,
  eleven: 11,
  twelve: 12,
  thirteen: 13,
  fourteen: 14,
  fifteen: 15,
  sixteen: 16,
  seventeen: 17,
  eighteen: 18,
  nineteen: 19,
  twenty: 20,
  thirty: 30,
  forty: 40,
  fifty: 50,
  sixty: 60,
  seventy: 70,
  eighty: 80,
  ninety: 90,
};
export function spokenNums(t) {
  t = ' ' + String(t).toLowerCase().replace(/[-–]/g, ' ').replace(/,/g, ' ') + ' ';
  t = t.replace(/\band a half\b/g, ' point five ').replace(/\ba half\b/g, ' point five ');
  const out = [];
  let cur = null,
    dec = false,
    any = false;
  const push = () => {
    if (any) out.push(cur);
    cur = null;
    dec = false;
    any = false;
  };
  for (const w of t.split(/\s+/)) {
    if (!w) continue;
    const c = w.replace(/[^a-z0-9.]/g, '');
    if (/^\d+(\.\d+)?$/.test(c)) {
      if (dec && any) {
        cur = +(cur + '.' + c);
        dec = false;
      } else {
        push();
        cur = +c;
        any = true;
      }
      continue;
    }
    if (c === 'point' && any) {
      dec = true;
      continue;
    }
    if (c in WN) {
      const v = WN[c];
      if (dec && any) {
        cur = +(cur + '.' + v);
        dec = false;
      } else if (any && v < 10 && cur % 10 === 0 && cur >= 20 && cur < 1000 && String(cur).indexOf('.') < 0)
        cur += v;
      else if (any && v >= 10 && cur >= 100 && cur % 100 === 0) cur += v;
      else {
        push();
        cur = v;
        any = true;
      }
      continue;
    }
    if (c === 'hundred' && any && cur < 10) {
      cur *= 100;
      continue;
    }
    if (c === 'and' && any && cur >= 100) continue;
    push();
  }
  push();
  return out;
}
export function parseSpoken(text, uni) {
  const t = String(text).toLowerCase(),
    bw = /body ?weight|\bbw\b/.test(t),
    n = spokenNums(t);
  let kg = null,
    reps = null,
    l = null,
    r = null;
  if (uni) {
    const li = t.search(/\bleft\b/),
      ri = t.search(/\bright\b/);
    if (li >= 0 && ri >= 0) {
      const first = Math.min(li, ri),
        pre = spokenNums(t.slice(0, first)),
        a = spokenNums(t.slice(first, Math.max(li, ri))),
        b = spokenNums(t.slice(Math.max(li, ri)));
      if (!a.length || !b.length) return null;
      if (li < ri) {
        l = a[0];
        r = b[0];
      } else {
        r = a[0];
        l = b[0];
      }
      if (pre.length) kg = pre[0];
    } else if (bw) {
      if (!n.length) return null;
      l = n[0];
      r = n[1] ?? n[0];
    } else if (n.length >= 3) {
      kg = n[0];
      l = n[1];
      r = n[2];
    } else if (n.length === 2) {
      kg = n[0];
      l = r = n[1];
    } else if (n.length === 1) {
      l = r = n[0];
    } else return null;
  } else {
    const rf = t.match(/reps?\s+(at|with|of)\b/) || t.match(/\btimes\s+(at|with)\b/);
    if (bw) {
      if (!n.length) return null;
      reps = n[0];
    } else if (n.length >= 2) {
      if (rf) {
        reps = n[0];
        kg = n[1];
      } else {
        kg = n[0];
        reps = n[1];
      }
    } else if (n.length === 1) reps = n[0];
    else return null;
  }
  if (bw) kg = 0;
  const okR = (v) => v == null || (Number.isInteger(v) && v > 0 && v <= 100);
  if (!okR(reps) || !okR(l) || !okR(r) || (kg != null && (kg < 0 || kg > 500))) return null;
  return { kg, reps, l, r };
}
