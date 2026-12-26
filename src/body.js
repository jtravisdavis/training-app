// The Body tab: morning weight and daily habits, the weight trend, the body-fat estimate anchored to the
// last DEXA, the weeks table and the scans.
//
// Who writes what, so that two writers never share a document:
//   days/{date}      typed here on the phone
//   intake/{date}    daily food totals, written by the food-log sync, shown read-only
//   inbody/{date}    scans, added from scan photos outside the app, shown read-only
//   dexa/{date}      scans, added here or outside
//   config/body      targets, edited here
//   config/checkin   the lean-share adjustment, set at the weekly check-in, shown read-only
import { esc, ymd, pd, add, short, dated, weekday, signed, num, LB } from './domain/util.js';
import { createBody, inRange, isProblem, rangeOf } from './domain/body.js';
import { bodyLines } from './domain/review.js';
import { join, saidBack } from './domain/adding.js';
import { addBar, place } from './adding.js';

const $ = (s) => document.querySelector(s);
const f1 = (v, dp = 1) => (v == null || !isFinite(v) ? '–' : Number(v).toFixed(dp));
const int = (v) => (v == null || !isFinite(v) ? '–' : Math.round(v).toLocaleString());
const DAY_KEYS = ['w', 'steps', 'sleep', 'waist', 'cardio'];
const TARGET_KEYS = ['kcal', 'protein', 'steps', 'checkpointKg', 'goalFfm'];

let db = null,
  ctx = null,
  days = {},
  intake = {},
  inbody = {},
  dexa = [],
  cfg = {},
  checkin = {},
  date = ymd(new Date()),
  // Fields typed in since the last save, and the day the form is showing.
  touched = new Set(),
  formDate = '',
  saveT = null,
  targetsTyped = false,
  allScans = false,
  started = false,
  // Counts the changes to the daily numbers.
  version = 0;

const model = () =>
  createBody({
    days,
    intake,
    inbody,
    dexa,
    cfg,
    phase: ctx.phase().phase,
    pAdj: checkin.pAdj,
    travel: ctx.travelOn,
  });

function renderHero(b) {
  const w = b.avgW(date),
    r = b.rate(date),
    e = b.est(w, date),
    c = b.cfg,
    ph = ctx.phase().phase;
  const cell = (k, big, s) =>
    `<div><div class="small">${k}</div><div class="big num">${big}</div><div class="small">${s}</div></div>`;
  const target =
    ph === 'Cut'
      ? `Target ${signed(-c.rateMin * 100, 2)} to ${signed(-c.rateMax * 100, 2)}%`
      : ph === 'Bulk'
        ? `Target +${c.bulkMin} to +${c.bulkMax} lb`
        : 'Target ±0';
  const gap = e && c.goalFfm != null ? c.goalFfm - e.ffm : null;
  $('#bd-hero').innerHTML =
    cell(
      '7-day average',
      w == null ? '–' : f1(w) + ' kg',
      w == null ? 'Needs 3 weigh-ins' : f1(w * LB) + ' lb',
    ) +
    cell(
      'Rate, 21-day trend',
      r == null ? '–' : signed(r * 100, 2) + '% <span class="small">a week</span>',
      r == null ? 'Needs 2 weeks' : target,
    ) +
    cell(
      'Body fat, DEXA',
      e ? f1(e.pf * 100) + '%' : '–',
      e ? `± ${f1((e.pm / w) * 100)} points` : 'Needs a DEXA',
    ) +
    cell(
      'Fat-free mass',
      e ? f1(e.ffm) + ' kg' : '–',
      c.goalFfm == null
        ? e
          ? `Fat ${f1(e.fat)} kg`
          : ''
        : `Goal ${f1(c.goalFfm)}` + (gap == null ? ' kg' : gap > 0 ? `, ${f1(gap)} to go` : ', reached'),
    );
  const p = ctx.phase();
  $('#bd-phase').textContent = p.name || p.phase;
}

/** What each flag says in full, and how loud it is: a change is called for, a reminder, or a remark. */
function renderFlags(b) {
  const say = {
    Slow: ['Rate below target for two weeks', 'Slow', 'alert'],
    Fast: ['Rate above target for two weeks', 'Fast', 'alert'],
    'Lean-loss flag': ['Two anchor lifts down more than 5%', 'Lean loss', 'alert bad'],
    'Weight floor': ['Weight is at the floor', 'Floor', 'alert bad'],
    'Bulk ceiling': ['Body fat is at the bulk ceiling', 'Ceiling', 'alert'],
    'Cut target reached': ['Cut target reached', 'Reminder', ''],
    'DEXA due': ['DEXA due', 'Reminder', ''],
  };
  $('#bd-flags').innerHTML = b
    .flags(date, { leanLoss: date === ctx.today && ctx.leanLoss() })
    .map((x) => {
      const [text, tag, cls] = say[x] || [];
      return text == null
        ? `<p>${esc(x)}</p>`
        : `<div class="${cls}"><span>${text}</span><span class="${cls ? `tag ${/bad/.test(cls) ? 'red' : 'amber'}` : 'chip'}">${tag}</span></div>`;
    })
    .join('');
}

function renderCk(b) {
  const ck = b.checkpoint(date),
    el = $('#bd-ck');
  el.hidden = !ck;
  if (!ck) return;
  const left = ck.w == null ? 'needs 3 weigh-ins' : ck.left <= 0 ? 'reached' : f1(ck.left) + ' kg to go',
    when = ck.weeks ? `About ${ck.weeks} week${ck.weeks === 1 ? '' : 's'} at this trend. ` : '';
  el.innerHTML = `<div class="row"><span class="small">Checkpoint</span><b>${f1(ck.ck)} kg, ${left}</b></div><span class="bbar"><i style="width:${Math.round(ck.pct * 100)}%"></i></span><div class="small" style="margin-top:6px">${when}The DEXA confirms the end of the phase, not the scale.</div>`;
}

function renderChart(b) {
  const s = $('#bd-chart'),
    W = s.clientWidth,
    H = s.clientHeight;
  if (!W) return;
  const t = b.trend(date, 56),
    last = t.span - 1,
    all = [...t.pts, ...t.line].map((p) => p.v),
    ends = $('#bd-ends');
  if (!all.length) {
    s.innerHTML =
      '<text x="4" y="24" font-size="14" fill="var(--mute)">No weights in these 8 weeks yet.</text>';
    ends.innerHTML = '';
    return;
  }
  const lo = Math.floor(Math.min(...all) - 0.3),
    hi = Math.ceil(Math.max(...all) + 0.3),
    L = 30,
    R = 8,
    T = 18,
    B = 8;
  const x = (i) => L + 4 + (i / last) * (W - L - R - 4),
    y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  let g = [hi, (hi + lo) / 2, lo]
    .map(
      (v, i) =>
        `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/>${i === 1 ? '' : `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="13" fill="var(--mute)">${v}</text>`}`,
    )
    .join('');
  const ck = b.cfg.checkpointKg;
  if (ctx.phase().phase === 'Cut' && typeof ck === 'number' && ck >= lo && ck <= hi)
    g += `<line x1="${L}" x2="${W - R}" y1="${y(ck)}" y2="${y(ck)}" stroke="var(--green)" stroke-dasharray="6 4"/><text x="${W - R - 4}" y="${y(ck) - 4}" text-anchor="end" font-size="13" fill="var(--green)">Checkpoint</text>`;
  const a = b.anchor(date);
  if (a && a.date >= t.start && a.date <= date) {
    const i = Math.round((pd(a.date) - pd(t.start)) / 864e5),
      side = x(i) < L + 24 ? 'start' : x(i) > W - R - 24 ? 'end' : 'middle';
    g += `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}" stroke="var(--mute)" stroke-dasharray="4 4"/><text x="${x(i)}" y="${T - 6}" text-anchor="${side}" font-size="13" fill="var(--mute)">DEXA</text>`;
  }
  g += t.pts
    .map(
      (p) =>
        `<circle class="day" cx="${x(p.i)}" cy="${y(p.v)}" r="2.5" fill="var(--mute)" opacity=".55"><title>${esc(dated(p.date))} ${f1(p.v)}</title></circle>`,
    )
    .join('');
  const from = t.line[0],
    to = t.line.at(-1);
  if (t.line.length > 1)
    g += `<polyline points="${t.line.map((p) => x(p.i) + ',' + y(p.v)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2.5" stroke-linejoin="round"/>`;
  if (to) g += `<circle cx="${x(to.i)}" cy="${y(to.v)}" r="4.5" fill="var(--blue)"/>`;
  s.innerHTML = g;
  ends.innerHTML = to
    ? `<span>${from === to ? '' : `${f1(from.v)} kg, ${short(from.date)}`}</span><b>${f1(to.v)} kg, ${to.date === ctx.today ? 'today' : short(to.date)}</b>`
    : '';
}

function renderForm(b) {
  const d = days[date] || {},
    f = $('#bd-f').elements,
    isToday = date === ctx.today;
  $('#bd-logt').textContent = isToday ? 'Log today' : 'Log ' + weekday(date);
  const other = formDate !== date;
  // Never write over a box that is being typed in.
  const mine = (k) => other || (!touched.has(k) && document.activeElement !== f[k]);
  for (const k of [...DAY_KEYS, 'note']) if (mine(k)) f[k].value = d[k] ?? '';
  if (mine('travel')) f.travel.checked = !!d.travel;
  // A morning scan already gives the day its weight: show it, and let a typed weight replace it.
  const scan = d.w == null ? b.weight(date) : null;
  f.w.placeholder = scan == null ? '' : f1(scan);
  $('#bd-scan').hidden = scan == null;
  $('#bd-scan').textContent =
    scan == null
      ? ''
      : `Weight ${f1(scan)} kg came from ${inbody[date] ? 'the morning scan' : 'the food log'}.`;
  if (other) $('#bd-msg').textContent = '';
  formDate = date;
}

function renderFood(b) {
  const i = intake[date],
    c = b.cfg,
    kcalT = (i?.type && c.kcalByType?.[i.type]) || c.kcal,
    steps = days[date]?.steps;
  // A target is a range: landing anywhere in it is on target. The day itself is still running, so today
  // says how far it is and does not call it low.
  const say = (kind, v, t, unit) => {
    const r = rangeOf(kind, t),
      at = inRange(v, r),
      word =
        !at || (at === 'under' && date === ctx.today)
          ? ''
          : { in: 'in range', under: 'under', over: 'over' }[at];
    return `<div class="fr"><b>${int(v)}${unit}</b>${r ? `<span class="small">${int(r.lo)} to ${int(r.hi)}</span>` : ''}${word ? `<span class="tag plain ${at === 'in' ? 'green' : 'grey'}">${word}</span>` : ''}</div>`;
  };
  let h = `<span class="small">${date === ctx.today ? "Today's food" : 'Food, ' + weekday(date)}${i?.type ? `, ${esc(i.type)} day` : ''}</span>`;
  h += i
    ? say('kcal', i.kcal, kcalT, ' kcal') +
      say('protein', i.p, c.protein, ' g protein') +
      `<span class="small">Carbs ${int(i.c)} g, fat ${int(i.fat)} g. From Ăn Gì.</span>`
    : '<span class="small">No total for this day yet. Ăn Gì sends it once a day, after the day has ended.</span>';
  if (steps != null) h += say('steps', steps, c.steps, ' steps');
  $('#bd-food').innerHTML = h;
}

const openWeeks = new Set();
function renderWeeks(b) {
  const below = ctx.belowFloor;
  // Five columns fit a phone. The rest of a week opens under its row; a problem is always in view.
  let h =
    '<thead><tr><th>Week</th><th>Avg kg</th><th>Rate</th><th>kcal</th><th>Protein</th></tr></thead><tbody>';
  for (const r of b.weeks(date, 10)) {
    const n = add(r.m, 6) < ctx.today ? below(r.m) : null,
      flags = n == null ? r.flags : [...r.flags, `Below floor (${n})`],
      twoWeeks = flags.some((x) => /^(Slow|Fast)$/.test(x)),
      bad = flags.filter((x) => isProblem(x) && !/^(Slow|Fast)$/.test(x)),
      on = openWeeks.has(r.m);
    h += `<tr><td><button type="button" class="wkb" data-m="${r.m}" aria-expanded="${on}" aria-label="Week of ${short(r.m)}, ${on ? 'show less' : 'show more'}">${short(r.m)}</button></td><td class="num">${f1(r.w)}</td><td class="num ${twoWeeks ? 'warn' : ''}">${r.r == null ? '–' : signed(r.r * 100, 2) + '%'}${r.off ? ` <span class="off">${r.off.toLowerCase()}</span>` : ''}</td><td class="num">${int(r.kcal)}</td><td class="num">${r.p == null ? '–' : int(r.p) + ' g'}</td></tr>`;
    if (bad.length) h += `<tr class="bad"><td colspan="5" class="warn">${esc(bad.join(' · '))}</td></tr>`;
    if (on) {
      const info = flags.filter((x) => !isProblem(x)),
        more = [
          r.est && `Est. fat ${f1(r.est.pf * 100)}%`,
          r.steps != null && `Steps ${f1(r.steps / 1000)}k`,
          r.sleep != null && `Sleep ${f1(r.sleep)} h`,
          r.tdee != null && `Energy use ${int(r.tdee)} kcal`,
          `Weigh-ins ${r.nW}`,
          `Food days ${r.nK}`,
          ...info.filter((x) => !/weigh-ins/.test(x)),
        ].filter(Boolean);
      h += `<tr class="more"><td colspan="5"><div>${more.map((x) => `<span>${esc(x)}</span>`).join('')}</div></td></tr>`;
    }
  }
  $('#bd-weeks').innerHTML = h + '</tbody>';
}

function renderScans() {
  $('#bd-dexa').innerHTML =
    dexa
      .slice()
      .reverse()
      .map(
        (x) =>
          `<li><div class="row"><span>${esc(dated(x.date))}</span><span class="small">${f1((x.fat / x.w) * 100)}% fat</span></div><span class="num">${f1(x.w)} kg · fat ${f1(x.fat)} · fat-free ${f1(x.ffm)}</span></li>`,
      )
      .join('') || '<li class="small">No DEXA yet.</li>';
  const list = Object.entries(inbody)
    .map(([d, x]) => ({ date: d, ...x }))
    .sort((a, b) => (a.date < b.date ? 1 : -1));
  $('#bd-inb').innerHTML =
    list
      .slice(0, allScans ? list.length : 5)
      .map(
        (x) =>
          `<li><div class="row"><span>${esc(dated(x.date))}${x.time ? ', ' + esc(x.time) : ''}</span><span class="small">${x.score == null ? '' : 'score ' + esc(x.score)}</span></div><span class="num">${f1(x.w)} kg · fat ${f1(x.pbf)}% · muscle ${f1(x.smm)} · water ${f1(x.tbw)}</span>${
            x.lean
              ? `<div class="small">Lean kg: arms L ${f1(x.lean.la, 2)} R ${f1(x.lean.ra, 2)} · trunk ${f1(x.lean.tr)} · legs L ${f1(x.lean.ll, 2)} R ${f1(x.lean.rl, 2)}</div>`
              : ''
          }${x.note ? `<div class="small">${esc(x.note)}</div>` : ''}</li>`,
      )
      .join('') || '<li class="small">No InBody scans yet. Send a scan photo to Claude to add one.</li>';
  const more = $('#bd-inbmore');
  more.hidden = list.length <= 5;
  more.textContent = allScans ? 'Show the latest 5' : `Show all ${list.length} scans`;
}

function renderTargets() {
  const f = $('#bd-cf').elements;
  if (!targetsTyped && !$('#bd-cf').contains(document.activeElement))
    for (const k of TARGET_KEYS) f[k].value = cfg[k] ?? '';
  const p = Number(checkin.pAdj) || 0;
  $('#bd-padj').textContent =
    `Lean share adjustment: ${signed(p, 2)}` +
    (checkin.date
      ? `, set at the check-in on ${dated(checkin.date)}.`
      : '. It is set at the weekly check-in.');
}

/** Draw the tab. A box in the entry form is left alone while it holds unsaved typing. */
export function renderBody() {
  if (!started) return;
  const b = model();
  $('#bd-date').value = date;
  $('#bd-day').textContent = weekday(date);
  $('#bd-date').max = ctx.today;
  $('#bd-next').disabled = date >= ctx.today;
  renderHero(b);
  renderCk(b);
  renderFlags(b);
  renderChart(b);
  renderForm(b);
  renderFood(b);
  renderWeeks(b);
  renderScans();
  renderTargets();
}

function go(d) {
  if (!/^\d{4}-\d\d-\d\d$/.test(d)) return;
  saveDay(true);
  touched.clear();
  date = d > ctx.today ? ctx.today : d;
  renderBody();
}

/** The date moved on while the app was open. A day opened on purpose stays open. */
export function bodyNewDay(was) {
  if (started && date === was) go(ctx.today);
}

/**
 * Write what was typed for the day on screen. It runs by itself when typing pauses, and at once (`done`)
 * when the day, the tab or the app is left, so there is nothing to lose.
 */
async function saveDay(done = false) {
  clearTimeout(saveT);
  if (!touched.size) return;
  const f = $('#bd-f').elements,
    m = $('#bd-msg'),
    d = date,
    o = { ...(days[d] || {}) },
    keys = [];
  for (const k of touched) {
    if (k === 'travel') {
      if (f.travel.checked) o.travel = true;
      else delete o.travel;
    } else if (k === 'note') {
      const note = f.note.value.trim();
      if (note) o.note = note;
      else delete o.note;
    } else {
      const text = f[k].value.trim(),
        n = num(text),
        wrong =
          text && n == null
            ? 'Not saved: type numbers only.'
            : k === 'w' && n != null && (n < 30 || n > 250)
              ? 'Not saved: that weight looks wrong.'
              : '';
      if (wrong) {
        // A number still being typed is only wrong once the box is left.
        if (done || document.activeElement !== f[k]) m.textContent = wrong;
        continue;
      }
      if (n == null) delete o[k];
      else o[k] = n;
    }
    keys.push(k);
  }
  if (!keys.length) return;
  for (const k of keys) touched.delete(k);
  o.saved = new Date().toISOString();
  days[d] = o;
  version++;
  try {
    await db.collection('days').doc(d).set(o);
    if (date === d && !touched.size)
      m.textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch (err) {
    if (date === d) for (const k of keys) touched.add(k);
    m.textContent = 'Not saved (' + (err?.code || 'error') + ').';
  }
}

// ---------- filling the boxes in from a photo or from what he said ----------
const DAY_BOXES = [
  { k: 'w', say: 'body weight in kg, one decimal, also from a scan sheet', min: 30, max: 250, dp: 1 },
  { k: 'steps', say: 'steps that day', min: 0, max: 99999 },
  { k: 'sleep', say: 'hours slept', min: 0, max: 24, dp: 1 },
  { k: 'waist', say: 'waist in cm', min: 40, max: 200, dp: 1 },
  { k: 'cardio', say: 'minutes of cardio', min: 0, max: 600 },
];
const DAY_NAMES = { w: 'weight', cardio: 'cardio min', note: 'note' };
/** Put values in the boxes of the day on screen and save them, with one way back. */
function fillDay(values, note) {
  const f = $('#bd-f').elements,
    d = date,
    all = { ...values, ...(note ? { note: join(f.note.value, note) } : {}) },
    was = Object.fromEntries(Object.keys(all).map((k) => [k, f[k].value])),
    put = (o) => {
      for (const [k, v] of Object.entries(o)) {
        f[k].value = v;
        touched.add(k);
      }
      return saveDay(true);
    };
  put(all);
  ctx.toast('Filled in ' + saidBack({ ...values, ...(note ? { note } : {}) }, DAY_NAMES) + '.', () => {
    if (date === d) put(was);
  });
}
async function readDay(o) {
  const d = date,
    say = (t) => ($('#bd-msg').textContent = t),
    got = await ctx.read({ ...o, what: 'his day on ' + d, fields: DAY_BOXES, note: true, say });
  if (!got) return;
  // He moved to another day while it was being read.
  if (date !== d) return ctx.toast(`Not filled in: that was for ${short(d)}. Open that day and try again.`);
  say('');
  fillDay(got.values, got.note);
}
const DEXA_BOXES = [
  { k: 'date', say: 'the date of the scan', is: 'date' },
  { k: 'w', say: 'total body mass in kg', min: 30, max: 250, dp: 2 },
  { k: 'fat', say: 'total fat mass in kg', min: 1, max: 150, dp: 2 },
  {
    k: 'ffm',
    say: 'fat-free mass in kg, which is lean mass plus bone mineral content',
    min: 20,
    max: 150,
    dp: 2,
  },
];
async function readDexa(o) {
  const say = (t) => ($('#bd-dmsg').textContent = t),
    got = await ctx.read({ ...o, what: 'a DEXA body composition scan', fields: DEXA_BOXES, say });
  if (!got) return;
  for (const [k, v] of Object.entries(got.values)) $('#bd-df').elements[k].value = v;
  say('Filled in. Check the numbers, then tap Add DEXA.');
}
function wireAdding() {
  place('body', {
    box: () => {
      $('#bd-f details').open = true;
      return $('#bd-f').elements.note;
    },
    // Without a key the words still make a note.
    words: (t) => (ctx.canRead() ? readDay({ said: t }) : fillDay({}, t)),
    photos: (files) => readDay({ files }),
  });
  place('dexa', { words: (t) => readDexa({ said: t }), photos: (files) => readDexa({ files }) });
  $('#bd-adds').innerHTML = addBar(
    'body',
    'the numbers and notes for this day',
    'What you add here goes to Claude to read',
  );
  $('#bd-dadds').innerHTML = addBar('dexa', 'the scan');
}

async function addDexa(e) {
  e.preventDefault();
  const f = e.target.elements,
    m = $('#bd-dmsg'),
    d = f.date.value,
    w = num(f.w.value),
    fat = num(f.fat.value),
    ffm = num(f.ffm.value);
  if (!d || w == null || fat == null || ffm == null) {
    m.textContent = 'Enter the date and all three numbers.';
    return;
  }
  if (Math.abs(fat + ffm - w) > 2) {
    m.textContent = 'Fat and fat-free should add up to the weight.';
    return;
  }
  try {
    await db.collection('dexa').doc(d).set({ w, fat, ffm });
    e.target.reset();
    m.textContent = 'Added. Estimates now hang on this scan.';
  } catch (err) {
    m.textContent = 'Not saved (' + (err?.code || 'error') + ').';
  }
}

async function saveTargets(e) {
  e.preventDefault();
  const f = e.target.elements,
    m = $('#bd-cmsg'),
    o = { ...cfg };
  for (const k of TARGET_KEYS) {
    const n = num(f[k].value);
    if (n == null) delete o[k];
    else o[k] = n;
  }
  try {
    await db.doc('config/body').set(o);
    targetsTyped = false;
    m.textContent = 'Saved.';
  } catch (err) {
    m.textContent = 'Not saved (' + (err?.code || 'error') + ').';
  }
}

/** The Body tab in words, for the coach. The caller checks that this was switched on. */
export const bodyForCoach = () =>
  started ? bodyLines({ body: model(), dexa, inbody, today: ctx.today }) : 'Body data: none on this device.';
/** Sleep, food and steps by date, to look for patterns with the lifts. Stays on the device. */
export const bodyDaily = () => ({
  version,
  sleep: (d) => days[d]?.sleep,
  kcal: (d) => intake[d]?.kcal,
  steps: (d) => days[d]?.steps,
});
/** Everything the Body tab holds, for the JSON backup. */
export const bodyBackup = () => ({ days, intake, inbody, dexa, config: cfg, checkin });

/** Put a backup's body data back. Entries already on this device are replaced by the backup's. */
export async function restoreBody(store, b) {
  if (!b || typeof b !== 'object') return 0;
  let n = 0;
  const isDate = (k) => /^\d{4}-\d\d-\d\d$/.test(k);
  for (const col of ['days', 'intake', 'inbody'])
    for (const [k, v] of Object.entries(b[col] || {}))
      if (isDate(k) && v && typeof v === 'object') {
        await store.collection(col).doc(k).set(v);
        n++;
      }
  for (const x of Array.isArray(b.dexa) ? b.dexa : [])
    if (x && isDate(x.date)) {
      await store.collection('dexa').doc(x.date).set({ w: x.w, fat: x.fat, ffm: x.ffm });
      n++;
    }
  if (b.config && Object.keys(b.config).length) await store.doc('config/body').set(b.config);
  if (b.checkin && Object.keys(b.checkin).length) await store.doc('config/checkin').set(b.checkin);
  return n;
}

/**
 * @param {object} store the app's database
 * @param {object} c
 * @param {string} c.today          the training day now; read each time, it changes while the app is open
 * @param {() => {phase:string,name:string}} c.phase
 * @param {(date:string) => boolean} c.travelOn
 * @param {() => boolean} c.leanLoss       two anchor lifts are down more than 5%
 * @param {(monday:string) => number|null} c.belowFloor  sessions that week when under the floor, else null
 * @param {() => boolean} c.isOn           the Body tab is on screen
 * @param {(o:object) => Promise<{values:object, note:string}|null>} c.read  boxes from a photo or from words
 * @param {() => boolean} c.canRead        there is a key to read them with
 * @param {(text:string, undo?:() => void) => void} c.toast
 * @param {(e:any) => void} c.fail
 */
export function startBody(store, c) {
  db = store;
  ctx = c;
  date = c.today;
  started = true;
  $('#tab-body').hidden = false;
  const redraw = () => {
    if (ctx.isOn()) renderBody();
  };
  const byId = (set) => (s) => {
    const o = {};
    for (const d of s.docs) o[d.id] = d.data();
    set(o);
    version++;
    redraw();
  };
  db.collection('days').onSnapshot(
    byId((o) => (days = o)),
    c.fail,
  );
  db.collection('intake').onSnapshot(
    byId((o) => (intake = o)),
    c.fail,
  );
  db.collection('inbody').onSnapshot(
    byId((o) => (inbody = o)),
    c.fail,
  );
  db.collection('dexa').onSnapshot((s) => {
    dexa = s.docs
      .map((d) => ({ date: d.id, ...d.data() }))
      .filter((x) => x.w > 0 && x.fat != null && x.ffm != null)
      .sort((a, b) => (a.date < b.date ? -1 : 1));
    redraw();
  }, c.fail);
  db.doc('config/body').onSnapshot((s) => {
    cfg = s.exists ? s.data() : {};
    redraw();
  }, c.fail);
  db.doc('config/checkin').onSnapshot((s) => {
    checkin = s.exists ? s.data() : {};
    redraw();
  }, c.fail);

  wireAdding();
  $('#bd-prev').addEventListener('click', () => go(add(date, -1)));
  $('#bd-next').addEventListener('click', () => go(add(date, 1)));
  $('#bd-weeks').addEventListener('click', (e) => {
    const m = e.target.closest('button[data-m]')?.dataset.m;
    if (!m) return;
    if (!openWeeks.delete(m)) openWeeks.add(m);
    renderWeeks(model());
    $(`#bd-weeks [data-m="${m}"]`).focus();
  });
  $('#bd-date').addEventListener('change', (e) => go(e.target.value || ctx.today));
  $('#bd-f').addEventListener('input', (e) => {
    touched.add(e.target.name);
    $('#bd-msg').textContent = 'Not saved yet';
    clearTimeout(saveT);
    saveT = setTimeout(saveDay, 700);
  });
  $('#bd-f').addEventListener('change', () => saveDay());
  $('#bd-f').addEventListener('submit', (e) => {
    e.preventDefault();
    if (touched.size) saveDay(true);
    else $('#bd-msg').textContent = 'Saved';
  });
  addEventListener('hashchange', () => saveDay(true));
  addEventListener('pagehide', () => saveDay(true));
  // Listening on the window, on the way down, puts this ahead of the backup, which looks for waiting
  // changes at the same moment.
  addEventListener('visibilitychange', () => document.visibilityState === 'hidden' && saveDay(true), true);
  $('#bd-df').addEventListener('submit', addDexa);
  $('#bd-cf').addEventListener('input', () => {
    targetsTyped = true;
    $('#bd-cmsg').textContent = 'Not saved yet';
  });
  $('#bd-cf').addEventListener('submit', saveTargets);
  $('#bd-inbmore').addEventListener('click', () => {
    allScans = !allScans;
    renderScans();
  });
  new ResizeObserver(() => {
    if (ctx.isOn()) renderChart(model());
  }).observe($('#bd-fig'));
}
