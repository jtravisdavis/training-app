import { use, loadHistory, standalone } from './platform/index.js';
import { initStandalone, syncLine } from './standalone.js';
import {
  renderBody,
  startBody,
  bodyNewDay,
  bodyBackup,
  restoreBody,
  bodyForCoach,
  bodyDaily,
} from './body.js';
import { aiUse } from './platform/coach.js';
import {
  esc,
  pad,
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
  mean,
  slug,
  e1,
  LB,
} from './domain/util.js';
import {
  MUS,
  LIB,
  info,
  mainMuscle,
  alike,
  byMuscle,
  DEF_TPL,
  KITS,
  MIN,
  GYMS,
  ANCH,
  BANDS,
  WD,
  fits,
} from './domain/library.js';
import { brief, cue, finishLines, swaps, topSet } from './domain/suggest.js';
import {
  coachRules,
  explainTask,
  noteFor,
  readReview,
  reviewDue,
  reviewTask,
  shown,
} from './domain/review.js';
import { ENOUGH, patterns } from './domain/patterns.js';
import { flip, isOn } from './switches.js';
import {
  bestE,
  cardioTxt,
  setTxt,
  plateTxt,
  volume,
  parseJson,
  impSetTxt,
  parseSets,
  toKg,
} from './domain/sets.js';
import { parseSpoken } from './domain/speech.js';
import {
  formTask,
  join,
  machineFor,
  machineTask,
  noteTask,
  readForm,
  readMachine,
  readNote,
  saidBack,
  setupLines,
} from './domain/adding.js';
import {
  addBar,
  CAM,
  canRead,
  hear,
  MIC,
  micAttrs,
  pickPhotos,
  place,
  shrink,
  startAdding,
  stopHearing,
} from './adding.js';
import { blobsOf, createLine } from './photos.js';

const $ = (s) => document.querySelector(s);
const plural = (n, word) => n + ' ' + word + (n === 1 ? '' : 's');
const CHEVRON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M9 6l6 6-6 6"/></svg>';
/** A labelled group of exercises for a select, or nothing when the group is empty. */
const exGroup = (label, names, now) =>
  names.length
    ? `<optgroup label="${esc(label)}">${names.map((n) => `<option${n === now ? ' selected' : ''}>${esc(n)}</option>`).join('')}</optgroup>`
    : '';
const exByMuscle = (now, lifts = false) =>
  byMuscle()
    .filter(([m]) => !lifts || m !== 'Cardio')
    .map(([m, names]) => exGroup(m, names, now))
    .join('');
/** What to swap an exercise for: the same muscle first. */
function swapGroups(ex) {
  const { same, other } = alike(ex);
  return (
    exGroup(info(ex).c ? 'Cardio' : 'Same muscle: ' + (mainMuscle(ex) || '').toLowerCase(), same) +
    exGroup('Other muscles', other)
  );
}

const DEF_CFG = { phase: 'Cut', name: 'Cut', endDexa: '', midDexa: '', rest: 120 };
let db = null,
  saStatus = null,
  loaded = false,
  tpl = structuredClone(DEF_TPL),
  cfg = { ...DEF_CFG },
  sessions = {},
  setups = {},
  setupsIn = false,
  hist = [],
  view = 'today';
// The training day. It moves on while the app stays open: see rollDay().
let today = ymd(new Date());
let wd = today,
  editSet = null;
let wk = monday(today),
  dayPick = null,
  kit = ls('kit') || 'Gym',
  gym = ls('gym') || 'Steel',
  anchGym = 'All',
  pex = null;
function ls(k, v) {
  try {
    if (v === undefined) return localStorage.getItem('tl-' + k);
    localStorage.setItem('tl-' + k, v);
  } catch (e) {
    return null;
  }
}
// Typed but not saved yet. Kept on this phone, so a redraw, another day or a restart cannot lose it.
const typed = (() => {
  try {
    const o = JSON.parse(ls('typed') || '{}') || {};
    for (const k of Object.keys(o)) if (!(Date.now() - o[k].t < 30 * 864e5)) delete o[k];
    return o;
  } catch (e) {
    return {};
  }
})();
const typedOf = (k) => typed[k]?.v;
function keepTyped(k, v) {
  if (v == null) {
    if (!(k in typed)) return;
    delete typed[k];
  } else typed[k] = { v, t: Date.now() };
  ls('typed', JSON.stringify(typed));
}
function banner(t) {
  const b = $('#banner');
  b.textContent = t || '';
  b.style.display = t ? 'block' : 'none';
}

// Unified session list: TrainHeroic history (read-only) plus sessions logged here
function allSessions() {
  const a = hist.map((h) => ({
    id: 'th-' + h.d + '-' + slug(h.t),
    date: h.d,
    day: h.t,
    gym: h.g || '',
    src: 'TrainHeroic',
    items: h.x.map((x) => ({ ex: x.e, note: x.n || '', sets: x.s.map(([kg, reps]) => ({ kg, reps })) })),
  }));
  for (const s of Object.values(sessions)) a.push({ ...s, src: 'Log' });
  return a.sort((x, y) => (x.date < y.date ? -1 : x.date > y.date ? 1 : 0));
}
const hasSets = (s) => s.items?.some((i) => i.sets?.length || i.cardio);
function lastPerf(ex, g, excl) {
  const all = allSessions().filter((s) => s.id !== excl && s.date <= wd);
  let any = null;
  for (let i = all.length - 1; i >= 0; i--) {
    const s = all[i],
      it = s.items.find((x) => x.ex === ex && x.sets?.length);
    if (!it) continue;
    const r = { date: s.date, gym: s.gym, sets: it.sets, note: it.note, src: s.src };
    if (!g || s.gym === g) return r;
    any = any || r;
  }
  return any;
}
// lift status: best set of each of the last 3 sessions of a lift, at the usual gym, hotel gyms left out
function liftRuns(ex, g, excl) {
  const B = info(ex).bw ? 80 : 0,
    sc = (x) => (B ? (B + (x.kg || 0)) * (1 + x.reps / 30) : (e1(x.kg, x.reps) ?? x.reps));
  let rows = allSessions()
    .filter((s) => s.id !== excl && s.date <= wd && s.gym !== 'Hotel')
    .map((s) => {
      const it = s.items.find((i) => i.ex === ex && i.sets?.length);
      if (!it) return null;
      const top = it.sets.reduce((a, b) => (sc(b) > sc(a) ? b : a));
      return { date: s.date, gym: s.gym, v: sc(top), bw: !B && !top.kg, kg: top.kg, top };
    })
    .filter(Boolean);
  if (g) {
    const same = rows.filter((r) => r.gym === g);
    if (same.length >= 3) rows = same;
  }
  if (rows.length) {
    const bw = rows[rows.length - 1].bw;
    rows = rows.filter((r) => r.bw === bw);
  }
  return rows;
}
function liftStatus(ex, g, excl) {
  if (info(ex).c) return null;
  const r = liftRuns(ex, g, excl),
    n = r.length;
  if (n < 3 || r[n - 3].date < add(wd, -84)) return null;
  const a = r[n - 3].v,
    best = Math.max(r[n - 2].v, r[n - 1].v),
    cut = cfg.phase === 'Cut',
    inc = info(ex).inc || 2.5,
    kg = r[n - 1].kg,
    runs = r.slice(-3);
  if (best > a * 1.005) return { k: 'up', c: 'green', tag: 'Up ' + fmt((best / a - 1) * 100) + '%', runs };
  if (best < a * 0.95)
    return {
      k: 'down',
      c: 'red',
      tag: 'Down ' + fmt((1 - best / a) * 100) + '%',
      runs,
      tip: cut
        ? 'Down more than 5% over 3 sessions. Keep the load and repeat it. If it drops again, bring it to the Monday check-in.'
        : 'Down more than 5% over 3 sessions. Repeat the load next time and check sleep and food before changing the lift.',
    };
  if (cut) return { k: 'hold', c: 'grey', tag: 'Holding', runs };
  return {
    k: 'stall',
    c: 'amber',
    tag: 'Stalled',
    runs,
    tip:
      'No gain in 3 sessions. Change one thing: ' +
      (kg
        ? 'drop to ' +
          fmt(Math.round((kg * 0.9) / inc) * inc) +
          ' kg and rebuild to the top of the rep range.'
        : 'add a 2 second pause or slow the lowering.'),
  };
}
// ---------- cardio and VO2 ----------
const HR4 = [166, 175],
  HRZ2 = [112, 130],
  VO2GOAL = 42;
function cardioList(ex) {
  const o = [];
  for (const s of allSessions())
    for (const it of s.items)
      if (it.cardio && (!ex || it.ex === ex)) o.push({ date: s.date, id: s.id, ex: it.ex, c: it.cardio });
  return o;
}
function lastCardio(ex, excl) {
  const l = cardioList(ex).filter((x) => x.id !== excl && x.date <= wd);
  return l[l.length - 1] || null;
}
function cardioFb(ex, c) {
  if (ex === 'Norwegian 4x4') {
    const o = [];
    let k = '';
    if (c.rounds < 4) {
      o.push(c.rounds + ' of 4 rounds.');
      k = 'hold';
    }
    if (c.peak) {
      if (c.peak < HR4[0]) {
        o.push('Peak ' + c.peak + ' is under ' + HR4[0] + '. Push harder from minute 2 of each round.');
        k = 'hold';
      } else if (c.peak > HR4[1])
        o.push('Peak ' + c.peak + ' is over ' + HR4[1] + '. Ease the first minute so all 4 rounds hold.');
      else {
        o.push('Peak ' + c.peak + ', inside ' + HR4[0] + ' to ' + HR4[1] + '.');
        k = k || 'up';
      }
    } else o.push('No peak HR entered, so intensity cannot be checked.');
    if (c.peak && c.rec) o.push('Dropped ' + (c.peak - c.rec) + ' bpm in 1 minute.');
    return { t: o.join(' '), k };
  }
  if (ex === 'Zone 2') {
    if (!c.hr) return { t: c.min + ' min logged. Add average HR to check the zone.', k: '' };
    return c.hr < HRZ2[0]
      ? { t: 'Avg ' + c.hr + ' is under ' + HRZ2[0] + '. Raise the pace a little.', k: 'hold' }
      : c.hr > HRZ2[1]
        ? { t: 'Avg ' + c.hr + ' is over ' + HRZ2[1] + '. Too hard for Zone 2: slow down.', k: 'hold' }
        : { t: c.min + ' min at avg ' + c.hr + ', inside ' + HRZ2[0] + ' to ' + HRZ2[1] + '.', k: 'up' };
  }
  return null;
}
/** Horizontal lines of a chart, with a label on the first and the last. */
const gridlines = (vs, L, x2, y) =>
  vs
    .map(
      (v, i) =>
        `<line x1="${L}" x2="${x2}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/>${i && i < vs.length - 1 ? '' : `<text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="13" fill="var(--mute)">${fmt(v)}</text>`}`,
    )
    .join('');
let vo2 = [];
{
  try {
    vo2 = JSON.parse(localStorage.getItem('tl-vo2') || '[]') || [];
  } catch (e) {}
}
function saveVo2() {
  vo2.sort((a, b) => (a.date < b.date ? -1 : a.date > b.date ? 1 : 0));
  const t = Date.now();
  try {
    localStorage.setItem('tl-vo2', JSON.stringify(vo2));
    localStorage.setItem('tl-vo2t', String(t));
  } catch (e) {}
  if (db)
    db.doc('config/vo2')
      .set({ list: vo2, t })
      .catch(() => banner('VO2 reading kept on this phone. It will save when the connection returns.'));
}
function vo2Chart(svg) {
  const W = svg.clientWidth,
    H = svg.clientHeight;
  if (!W) return;
  if (!vo2.length) {
    svg.innerHTML = '<text x="4" y="24" font-size="14" fill="var(--mute)">No readings yet.</text>';
    return;
  }
  const L = 30,
    R = 8,
    T = 10,
    B = 22,
    t0 = Math.min(pd(vo2[0].date).getTime(), pd(add(today, -90)).getTime()),
    t1 = pd(today).getTime(),
    vs = vo2.map((q) => q.v),
    lo = Math.floor(Math.min(30, ...vs) - 1),
    hi = Math.ceil(Math.max(VO2GOAL + 2, ...vs) + 1),
    x = (d) => L + ((pd(d).getTime() - t0) / (t1 - t0 || 1)) * (W - L - R),
    y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  let g = gridlines([Math.ceil(lo / 2) * 2], L, W - R, y);
  g += `<line x1="${L}" x2="${W - R}" y1="${y(VO2GOAL)}" y2="${y(VO2GOAL)}" stroke="var(--green)" stroke-width="2" stroke-dasharray="6 4"/><text x="${W - R}" y="${y(VO2GOAL) - 5}" text-anchor="end" font-size="13" font-weight="600" fill="var(--green)">Goal ${VO2GOAL}</text>`;
  const w = vo2.filter((q) => q.src !== 'Lab'),
    lab = vo2.filter((q) => q.src === 'Lab');
  if (w.length > 1)
    g += `<polyline points="${w.map((q) => x(q.date) + ',' + y(q.v)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2"/>`;
  g +=
    w
      .map(
        (q) =>
          `<circle cx="${x(q.date)}" cy="${y(q.v)}" r="3.5" fill="var(--blue)"><title>${esc(dated(q.date))} Watch ${fmt(q.v)}</title></circle>`,
      )
      .join('') +
    lab
      .map(
        (q) =>
          `<rect x="${x(q.date) - 5}" y="${y(q.v) - 5}" width="10" height="10" fill="var(--ink)"><title>${esc(dated(q.date))} Lab ${fmt(q.v)}</title></rect><text x="${Math.min(x(q.date) + 9, W - R - 24)}" y="${y(q.v) + 4}" font-size="13" font-weight="600" fill="var(--ink)">${fmt(q.v)}</text>`,
      )
      .join('');
  g += `<text x="${L}" y="${H - 5}" font-size="13" fill="var(--mute)">${esc(short(ymd(new Date(t0))))}</text><text x="${W - R}" y="${H - 5}" text-anchor="end" font-size="13" fill="var(--mute)">today</text>`;
  svg.innerHTML = g;
}
const VSRC = ['Watch', 'Lab'];
let vSrc = 'Watch';
function renderCardio() {
  const w = vo2.filter((q) => q.src !== 'Lab'),
    lab = vo2.filter((q) => q.src === 'Lab'),
    lw = w[w.length - 1],
    ll = lab[lab.length - 1],
    old = lw && w.filter((q) => q.date <= add(lw.date, -49)).pop();
  // The lab number is the one that counts. Until there is one, the Watch shows the direction.
  const big = ll ? 'Lab ' + fmt(ll.v) : lw ? 'Watch ' + fmt(lw.v) : 'No reading',
    was = lw && old ? `Watch ${signed(lw.v - old.v)} since ${short(old.date)}` : '';
  $('#v-now').innerHTML =
    `<div class="vo2"><h2>VO2 max</h2><span class="big num">${big}</span><span class="small">${
      ll
        ? esc(short(ll.date)) + (ll.v >= VO2GOAL ? ', goal met' : `, ${fmt(VO2GOAL - ll.v)} to go`)
        : 'No lab test yet'
    }</span><span class="small">${ll && lw ? `Watch ${fmt(lw.v)}, ${esc(short(lw.date))}` : `Goal ${VO2GOAL} on a lab test`}</span></div>${was ? `<p class="small" style="margin:2px 0 0">${esc(was)}</p>` : ''}`;
  vo2Chart($('#v-chart'));
  $('#v-src').innerHTML = VSRC.map(
    (x) => `<button type="button" aria-pressed="${x === vSrc}">${x}</button>`,
  ).join('');
  if (!$('#v-date').value) $('#v-date').value = today;
  $('#v-date').max = today;
  $('#v-list').innerHTML = vo2
    .slice(-5)
    .reverse()
    .map(
      (q) =>
        `<li class="row"><span>${esc(dated(q.date))} · ${esc(q.src)}</span><span><b class="num">${fmt(q.v)}</b> <button type="button" data-vd="${esc(q.date + '|' + q.src)}" aria-label="Delete the ${esc(q.src)} reading of ${esc(dated(q.date))}">✕</button></span></li>`,
    )
    .join('');
  const f = cardioList('Norwegian 4x4').slice(-6).reverse(),
    wkz = (m) =>
      cardioList('Zone 2')
        .filter((q) => q.date >= m && q.date <= add(m, 6))
        .reduce((a, q) => a + (q.c.min || 0), 0),
    m0 = monday(today);
  $('#v-44').innerHTML = f.length
    ? '<table><tr><th>4x4</th><th>Mode</th><th>Rounds</th><th>Peak</th><th>1-min drop</th></tr>' +
      f
        .map(
          (q) =>
            `<tr><td>${esc(short(q.date))}</td><td>${esc(q.c.mode || '')}</td><td>${esc(q.c.rounds ?? '–')}</td><td class="${q.c.peak && q.c.peak < HR4[0] ? 'warn' : ''}">${esc(q.c.peak ?? '–')}</td><td>${q.c.peak && q.c.rec ? q.c.peak - q.c.rec : '–'}</td></tr>`,
        )
        .join('') +
      '</table>'
    : '<p class="small" style="margin:0">No 4x4 logged yet. It is on Wednesday after legs: log rounds, peak HR and HR 1 minute after.</p>';
  $('#v-z2').textContent =
    'Zone 2 minutes: this week ' +
    wkz(m0) +
    ', last week ' +
    wkz(add(m0, -7)) +
    '. 4x4 sessions in the last 4 weeks: ' +
    cardioList('Norwegian 4x4').filter((q) => q.date >= add(today, -28)).length +
    '.';
}

// ---------- travel mode: the week becomes the two minimum sessions ----------
const trv = () => cfg.travel || null;
function travelOn(d = today) {
  const t = trv();
  return !!(t && t.on && d >= t.from && (!t.to || d <= t.to));
}
function floorNow() {
  const m = monday(today),
    n = weekCount(m),
    left = 7 - ((pd(today).getDay() + 6) % 7),
    need = Math.max(0, 2 - n),
    doneToday = weekSessions(m).some((s) => s.date === today && s.items.some((i) => i.sets?.length));
  return { n, left, need, doneToday, urgent: need > 0 && !doneToday && left <= need };
}
function nextMin() {
  const done = weekSessions(monday(today)).map((s) => s.day);
  return done.includes('Min A') && !done.includes('Min B')
    ? 'Min B'
    : done.includes('Min B') && !done.includes('Min A')
      ? 'Min A'
      : done.length % 2
        ? 'Min B'
        : 'Min A';
}
function saveCfg() {
  try {
    localStorage.setItem('tl-travel', JSON.stringify(cfg.travel || null));
  } catch (e) {}
  if (db)
    db.doc('config/main')
      .set({ tpl, ...cfg })
      .catch(() => banner('Travel setting kept on this phone. It will save when the connection returns.'));
}
function setTravel(patch) {
  cfg.travel = {
    on: false,
    from: today,
    to: '',
    kit: 'Hotel gym',
    ...(cfg.travel || {}),
    ...patch,
    t: Date.now(),
  };
  saveCfg();
  if (wd === today && !curSession()) {
    dayPick = null;
    draft = null;
    resetEnt();
  }
  render();
}
{
  try {
    const t = JSON.parse(localStorage.getItem('tl-travel') || 'null');
    if (t) cfg.travel = t;
  } catch (e) {}
}

// ---------- Today ----------
function tplFor(date) {
  return tpl.days[(pd(date).getDay() + 6) % 7];
}
function curId() {
  return wd + '-' + slug(dayPick);
}
function curSession() {
  return sessions[curId()] || null;
}
function buildItems() {
  if (MIN[dayPick]) {
    const ki = KITS.indexOf(kit);
    return MIN[dayPick].map((x) => ({ ex: x[ki], sets: 2, r: (info(x[ki]).r || [8, 12]).join('-') }));
  }
  const d = tpl.days.find((x) => x.name === dayPick);
  return d ? structuredClone(d.items) : [];
}
let draft = null,
  openI = null,
  showPick = false,
  menuI = null,
  // The lift whose machine note is open.
  machX = null,
  ent = {},
  scrollTo = null,
  undoSnap = null,
  // The lift that was finished just now: its check mark moves once.
  justDone = -1;
/** A stored session opened for editing, with any note that was typed but not saved yet. */
function opened(s) {
  const d = structuredClone(s),
    n = typedOf('note|' + s.id);
  if (n != null) d.note = n;
  return d;
}
function ensureDraft() {
  const s = curSession();
  if (draft && draft.id === curId() && (s || draft.kit === (MIN[dayPick] ? kit : null))) return;
  if (s) {
    draft = opened(s);
    return;
  }
  draft = {
    id: curId(),
    date: wd,
    day: dayPick,
    gym: wd === today && travelOn() && MIN[dayPick] && kit !== 'Gym' ? 'Hotel' : gym,
    kit: MIN[dayPick] ? kit : null,
    items: buildItems().map((p) => ({
      ex: p.ex,
      plan: { sets: p.sets, r: p.r },
      sets: [],
      ...(p.ss ? { ss: 1 } : {}),
    })),
    note: typedOf('note|' + curId()) || '',
  };
}
const planOf = (it) => it.plan || { sets: 2, r: (info(it.ex).r || [8, 12]).join('-') };
const isDone = (it) => (info(it.ex).c ? !!it.cardio : it.sets.length >= planOf(it).sets);
/**
 * Whether a lift shows its whole card. Always so for the next one, its superset partner and a lift that has
 * sets but not all of them: logging in order never takes a tap to open something.
 */
const mustOpen = (it, i, next) =>
  !isDone(it) && (!isOn('fold') || i === next || !!it.sets?.length || (next >= 0 && partner(next) === i));
const showsCard = (it, i, next) => i === openI || mustOpen(it, i, next);
/** The equipment at hand, for what to swap to. */
const kitNow = () =>
  draft.kit && draft.kit !== 'Gym' ? draft.kit : draft.gym === 'Hotel' ? 'Hotel gym' : 'Gym';
// What stands in the entry boxes, by exercise (and its count, when a day has it twice), so that removing or
// adding another exercise does not disturb it.
function entKey(it, i) {
  return draft.id + '|' + it.ex + '|' + draft.items.slice(0, i).filter((x) => x.ex === it.ex).length;
}
/** Work the suggested numbers out again, but leave alone what was typed. */
function resetEnt() {
  for (const k of Object.keys(ent)) if (!ent[k].typed) delete ent[k];
}
function entOf(it, i) {
  const k = entKey(it, i);
  if (ent[k]) return ent[k];
  const pl = planOf(it),
    last = lastPerf(it.ex, draft.gym, draft.id),
    c = cue(it.ex, pl, last),
    t = it.sets[it.sets.length - 1];
  const lo = +String(pl.r).split('-')[0] || 8,
    ls = last?.sets?.[Math.min(it.sets.length, last.sets.length - 1)];
  const reps = t ? t.reps : Math.max(ls ? ls.reps : lo, lo),
    kg = t ? t.kg : c && c.kg != null ? c.kg : '';
  return (ent[k] = { kg, reps, l: t?.l ?? reps, r: t?.r ?? reps });
}
function renderToday() {
  const dn = tplFor(wd).name;
  if (!dayPick) {
    const ex =
      Object.values(sessions).find((s) => s.date === wd && hasSets(s)) ||
      Object.values(sessions).find((s) => s.date === wd);
    dayPick = ex ? ex.day : dn;
    if (!ex && wd === today && travelOn() && floorNow().need > 0) {
      dayPick = nextMin();
      kit = trv().kit || 'Hotel gym';
    }
  }
  ensureDraft();
  $('#t-title').textContent = dayPick;
  $('#t-sub').textContent = weekday(wd) + (dayPick === dn ? '' : ' · plan says ' + dn);
  const past = wd !== today;
  $('#t-date').value = wd;
  $('#t-date').max = today;
  $('#t-next').disabled = !past;
  $('#t-past').hidden = !past;
  if (past) {
    const o = Object.values(sessions)
        .filter((s) => s.date === wd && s.id !== draft.id && hasSets(s))
        .map((s) => s.day),
      th = hist.some((h) => h.d === wd);
    $('#t-pastx').textContent =
      (curSession()
        ? 'Editing a past day. Changes save as you make them.'
        : 'Nothing logged here for ' + dayPick + '. Log sets to add it.') +
      (o.length ? ' Also logged: ' + o.join(', ') + ' (tap Change to open).' : '') +
      (th ? ' TrainHeroic history for this day is read-only.' : '');
  }
  {
    const on = wd === today && travelOn(),
      el = $('#t-trv');
    el.hidden = !on;
    if (on) {
      const f = floorNow(),
        go = $('#t-trvgo'),
        nm = nextMin();
      el.classList.toggle('urgent', f.urgent);
      $('#t-trvx').textContent =
        'Travel mode. ' +
        f.n +
        ' of 2 minimum sessions this week. ' +
        (f.need === 0
          ? 'Floor met. Anything more is a bonus.'
          : f.doneToday
            ? f.need +
              ' to go, ' +
              (f.left - 1) +
              ' day' +
              (f.left - 1 === 1 ? '' : 's') +
              ' left after today.'
            : f.urgent
              ? 'Train today to stay above the floor: ' +
                f.need +
                ' needed, ' +
                f.left +
                ' day' +
                (f.left === 1 ? '' : 's') +
                ' left.'
              : f.need + ' to go, ' + f.left + ' days left.');
      go.hidden = !(f.need > 0 && !MIN[dayPick] && !hasSets(draft));
      go.textContent = 'Open ' + nm;
      go.dataset.day = nm;
    }
  }
  $('#t-sum').textContent = draft.gym + (MIN[dayPick] ? ' · ' + kit : '');
  syncUI();
  $('#t-change').textContent = showPick ? 'Done' : 'Change';
  $('#t-pickwrap').hidden = !showPick;
  $('#t-change').setAttribute('aria-expanded', showPick);
  const names = [...new Set(tpl.days.map((d) => d.name)), 'Min A', 'Min B'];
  $('#t-day').innerHTML = names
    .map((n) => `<button type="button" aria-pressed="${n === dayPick}">${esc(n)}</button>`)
    .join('');
  $('#t-gym').innerHTML = GYMS.map(
    (g) => `<button type="button" aria-pressed="${g === draft.gym}">${esc(g)}</button>`,
  ).join('');
  $('#t-kit').hidden = !MIN[dayPick];
  $('#t-kit').innerHTML = KITS.map(
    (k) =>
      `<button type="button" aria-pressed="${k === kit}" ${curSession() ? 'disabled' : ''}>${esc(k)}</button>`,
  ).join('');
  let p = 0,
    d = 0;
  for (const it of draft.items) {
    if (info(it.ex).c) continue;
    const n = planOf(it).sets;
    p += n;
    d += Math.min(n, it.sets.length);
  }
  $('#t-prog').hidden = !p;
  $('#t-pn').textContent = d + ' of ' + p + ' sets';
  $('#t-pbar').style.width = (p ? (d / p) * 100 : 0) + '%';
  const next = draft.items.findIndex((it) => !isDone(it)),
    back = focusSpot();
  $('#t-list').innerHTML = draft.items.length
    ? draft.items
        .map((it, i) =>
          showsCard(it, i, next) ? card(it, i, next) : isDone(it) ? mini(it, i) : ahead(it, i),
        )
        .join('')
    : '<div class="empty">Rest day on the plan. Tap Change to train anyway, or add Zone 2 below.</div>';
  justDone = -1;
  back?.();
  renderBrief();
  $('#t-add').innerHTML = '<option value="">Add an exercise…</option>' + exByMuscle();
  if (document.activeElement !== $('#t-note')) $('#t-note').value = draft.note || '';
  $('#t-photos').innerHTML = noteRows();
  $('#t-finish').textContent =
    wd !== today
      ? 'Save session'
      : draft.end
        ? 'Finished ' +
          new Date(draft.end).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }) +
          ' · update'
        : next < 0 && draft.items.length
          ? 'Finish session'
          : 'Finish session early';
  {
    const done = draft.end && hasSets(draft) ? finishLines(draft.items.map(liftOf)) : [];
    $('#t-fin').hidden = !done.length;
    $('#t-fin').innerHTML = done.map((x) => `<p>${esc(x)}</p>`).join('');
  }
  if (scrollTo != null) {
    const el = $(`#t-list [data-i="${scrollTo}"]`);
    scrollTo = null;
    if (el)
      requestAnimationFrame(() =>
        el.scrollIntoView({
          block: 'start',
          behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
        }),
      );
  }
}
const liftOf = (it) => ({
  ex: it.ex,
  plan: planOf(it),
  sets: it.sets,
  last: lastPerf(it.ex, draft.gym, draft.id),
});
/**
 * What this session is about, above the first lift. It covers the whole session and stays as it is until
 * Finish, so logging a set moves nothing on the page.
 */
function renderBrief() {
  const el = $('#t-brief'),
    b =
      wd === today && !draft.end
        ? brief(
            draft.items.map(liftOf).map((x) => ({
              ex: x.ex,
              cue: cue(x.ex, x.plan, x.last),
              status: liftStatus(x.ex, draft.gym, draft.id),
            })),
          )
        : { line: '', watch: '' };
  el.hidden = !(b.line || b.watch);
  el.innerHTML = `${esc(b.line)}${b.watch ? ` <b>${esc(b.watch)}</b>` : ''}`;
}
/**
 * A redraw replaces the button that was just used, and a keyboard or screen reader would be sent back to the
 * top of the page. Returns a function that puts the focus on the same control again, or on the next Log.
 */
function focusSpot() {
  const a = document.activeElement,
    ex = a?.closest?.('#t-list .ex');
  if (!ex) return null;
  const { act, f, j, k } = a.dataset,
    key =
      (act ? `[data-act="${act}"]` : `[data-f="${f}"]`) +
      (j ? `[data-j="${j}"]` : '') +
      (k ? `[data-k="${k}"]` : ''),
    i = ex.dataset.i;
  return () =>
    (
      $(`#t-list .ex[data-i="${i}"] ${key}`) ||
      (act === 'open' && $(`#t-list .ex[data-i="${i}"] :is([data-act=close], [data-act=log])`)) ||
      (act === 'close' && $(`#t-list .ex[data-i="${i}"] [data-act=open]`)) ||
      $('#t-list .ex.next [data-act=log]') ||
      $('#t-list [data-act=log]')
    )?.focus({
      preventScroll: true,
    });
}
/** Redraw without letting one thing on the page move, whatever opened, closed or arrived above it. */
function redrawAround(sel) {
  const top = () => $(sel)?.getBoundingClientRect().top,
    was = top();
  renderToday();
  const now = top();
  if (was != null && now != null) window.scrollBy({ top: now - was, behavior: 'instant' });
}
/** A lift still to come, on one line: what to do today and what was done last time. One tap opens it. */
function ahead(it, i) {
  const I = info(it.ex),
    ssl = ssLabel(i);
  let line, tag;
  if (I.c) {
    const prev = lastCardio(it.ex, draft.id);
    line = prev ? 'Last ' + esc(cardioTxt(prev.c)) : esc(I.note);
  } else {
    const { plan, last } = liftOf(it),
      c = cue(it.ex, plan, last);
    tag = liftStatus(it.ex, draft.gym, draft.id);
    line = `<b class="${c.k}">${esc(c.s[0].toUpperCase() + c.s.slice(1))}</b>${last ? ' · last ' + last.sets.map((s) => esc(setTxt(s))).join(', ') : ''}`;
  }
  return `<div class="ex mini ahead" data-i="${i}"><button type="button" data-act="open" aria-expanded="false" aria-label="Open ${esc(it.ex)}"><span><b>${ssl ? `<span class="tag blue">${ssl}</span> ` : ''}${esc(it.ex)}</b>${tag?.tip ? ` <span class="tag ${tag.c}">${esc(tag.tag)}</span>` : ''}<br><span class="small">${line}</span></span></button></div>`;
}
/** Up to three lifts for the same muscles that this gym allows, each one tap away. */
function swapRows(it, title) {
  const list = swaps(it.ex, {
    kit: kitNow(),
    today: draft.items.map((x) => x.ex),
    last: (n) => lastPerf(n, draft.gym, draft.id),
  });
  if (!list.length) return '';
  return `<div class="swp"><span class="small">${title}</span>${list
    .map(
      (x) =>
        `<button type="button" data-act="swapto" data-ex="${esc(x.ex)}"><span>${esc(x.ex)}</span><span class="small">${[x.same ? 'same muscles' : '', x.last ? 'last ' + esc(setTxt(topSet(x.last.sets))) : ''].filter(Boolean).join(', ')}</span></button>`,
    )
    .join('')}</div>`;
}
function mini(it, i) {
  return `<div class="ex mini" data-i="${i}"><button type="button" data-act="open" aria-expanded="false" aria-label="Show ${esc(it.ex)}"><span class="ck${i === justDone ? ' pop' : ''}">✓</span><span><b>${esc(it.ex)}</b><br><span class="small">${it.cardio ? esc(cardioTxt(it.cardio)) : it.sets.map((s) => esc(setTxt(s))).join(', ')}</span></span></button></div>`;
}
const stp = (k, lab, v, mode) =>
  `<div class="fld"><span class="small">${lab}</span><div class="stp"><button type="button" data-act="dec" data-k="${k}" aria-label="Less ${lab}">−</button><input data-f="${k}" inputmode="${mode}" enterkeyhint="done" value="${esc(v)}" aria-label="${lab}"><button type="button" data-act="inc" data-k="${k}" aria-label="More ${lab}">+</button></div></div>`;
function partner(i) {
  const its = draft.items;
  if (its[i]?.ss && its[i + 1]) return i + 1;
  if (i > 0 && its[i - 1]?.ss) return i - 1;
  return -1;
}
function ssLabel(i) {
  let k = 0;
  for (let j = 0; j < i; j++) if (draft.items[j].ss && draft.items[j + 1]) k++;
  const its = draft.items;
  if (its[i]?.ss && its[i + 1]) return String.fromCharCode(65 + k) + '1';
  if (i > 0 && its[i - 1]?.ss) return String.fromCharCode(64 + k) + '2';
  return '';
}
function card(it, i, next) {
  const I = info(it.ex),
    isNext = i === next,
    plan = planOf(it),
    menu = menuI === i ? ' on' : '';
  const swapOpts = swapGroups(it.ex),
    ssl = ssLabel(i),
    pi = partner(i),
    // Everything used now and then sits behind the ⋯ button, so the card holds only what a set needs.
    more = I.c
      ? ''
      : `${it.sets.length ? `<select data-f="rename" aria-label="Move the logged sets to another exercise"><option value="">Logged on the wrong lift? Move sets to…</option>${swapOpts}</select>` : ''}
     <div class="mrow"><span>Sets today</span><span class="sc"><button type="button" data-act="sdec" aria-label="One less set" ${plan.sets <= 1 ? 'disabled' : ''}>−</button><b>${esc(plan.sets)}</b><button type="button" data-act="sinc" aria-label="One more set">+</button></span></div>
     <label class="small">Setup at ${esc(draft.gym)}<input data-f="setup" value="${esc(setupOf(it))}" placeholder="Seat, angle, machine, grip" enterkeyhint="done"></label>${addBar('setup', 'the setup note')}
     ${pi >= 0 ? `<p class="small">Superset with ${esc(draft.items[pi].ex)}: alternate sets, rest after the pair.</p>` : ''}${I.note ? `<p class="small">${esc(I.note)}.</p>` : ''}`,
    head = (
      sub,
    ) => `<div class="top"><div><h3>${ssl ? `<span class="tag blue">${ssl}</span> ` : ''}${esc(it.ex)}</h3><div class="tgt">${sub}</div></div>${i === openI && !mustOpen(it, i, next) ? `<button type="button" class="close arrow" data-act="close" aria-expanded="true" aria-label="Close ${esc(it.ex)}"></button>` : ''}${I.c ? '' : `<button type="button" class="more photo" data-act="snap" aria-label="Photo of the machine for ${esc(it.ex)}">${CAM}</button>`}<button type="button" class="more arrow" data-act="more" aria-expanded="${menuI === i}" aria-label="Options for ${esc(it.ex)}">⋯</button></div>
   <div class="menu${menu}">${menu ? swapRows(it, 'Machine taken? Swap for:') : ''}<select data-f="swap" aria-label="Swap exercise"><option value="">Swap for…</option>${swapOpts}</select><button type="button" data-act="rm">Remove from today</button>${more}</div>`;
  if (I.c) {
    const c = { ...it.cardio, ...typedOf(cardioKey(it)) },
      v4 = it.ex === 'Norwegian 4x4',
      fb = it.cardio ? cardioFb(it.ex, it.cardio) : null,
      prev = lastCardio(it.ex, draft.id),
      inp = (f, lab, val, mode) =>
        `<label class="fld"><span class="small">${lab}</span><input data-f="${f}" ${mode ? 'inputmode="numeric"' : ''} value="${esc(val ?? '')}"></label>`;
    return `<div class="ex ${it.cardio ? 'done' : ''} ${isNext ? 'next' : ''}" data-i="${i}">${head(esc(I.note))}
   ${prev ? `<div class="last"><span class="small">Last · ${esc(short(prev.date))}</span><br><b class="num" style="font-size:18px">${esc(cardioTxt(prev.c))}</b></div>` : ''}
   ${fb ? `<div class="cue ${fb.k}">${esc(fb.t)}</div>` : ''}
   <div class="entry ${v4 ? 'c4' : 'c3'}">${inp('mode', 'Mode', c.mode || prev?.c.mode || 'Bike')}${v4 ? inp('rounds', 'Rounds done', c.rounds ?? 4, 1) + inp('peak', 'Peak HR', c.peak, 1) + inp('rec', 'HR 1 min after', c.rec, 1) : inp('min', 'Minutes', c.min, 1) + inp('hr', 'Avg HR', c.hr, 1)}<button class="primary log" type="button" data-act="cardio">${it.cardio ? 'Update' : 'Log ' + esc(it.ex)}</button></div>
   ${addBar('cardio', 'the numbers')}
   ${v4 ? '<div class="small" style="margin-top:6px">Peak = highest heart rate in the session. Then read it again 1 minute after the last round ends, standing still.</div>' : ''}</div>`;
  }
  const last = lastPerf(it.ex, draft.gym, draft.id),
    c = cue(it.ex, plan, last),
    st = liftStatus(it.ex, draft.gym, draft.id),
    pb =
      st && !st.runs[0].bw && !I.bw
        ? Math.max(...liftRuns(it.ex, draft.gym, draft.id).map((x) => x.v))
        : null,
    sb = pb ? bestE(it.sets) : null,
    setup = setupOf(it),
    e = entOf(it, i),
    n = it.sets.length + 1,
    extra = n > plan.sets,
    note = wd === today ? noteFor(it.ex, reviews, today) : '',
    away = !menu && !it.sets.length && !fits(it.ex, kitNow()) && !seenHere(it);
  const row = (s, j) =>
    editSet && editSet.i === i && editSet.j === j
      ? `<li class="ed"><span class="n">${j + 1}</span><input data-f="ekg" inputmode="decimal" value="${esc(s.kg)}" aria-label="Set ${j + 1} kg">kg ×${I.u ? `<input data-f="el" inputmode="numeric" value="${esc(s.l ?? s.reps)}" aria-label="Left reps">L <input data-f="er" inputmode="numeric" value="${esc(s.r ?? s.reps)}" aria-label="Right reps">R` : `<input data-f="ereps" inputmode="numeric" value="${esc(s.reps)}" aria-label="Set ${j + 1} reps">`}<button type="button" class="primary" data-act="esave" data-j="${j}">Save</button><button type="button" data-act="ecancel">Cancel</button></li>`
      : `<li><span class="n">${j + 1}</span><span class="v"><button type="button" data-act="edit" data-j="${j}" aria-label="Edit set ${j + 1}: ${esc(setTxt(s))}">${esc(setTxt(s))}</button></span><span class="e">${s.kg ? 'e1RM ' + fmt(e1(s.kg, s.reps)) : ''}${pb && sb > pb * 1.001 && e1(s.kg, s.reps) === sb ? ' <span class="tag green">Best</span>' : ''}</span><button type="button" data-act="del" data-j="${j}" aria-label="Delete set ${j + 1}">✕</button></li>`;
  // The sets done are listed under Log, not above it, so Log stays in the same place from set to set.
  return `<div class="ex ${isNext ? 'next' : ''} ${isDone(it) ? 'done' : ''}" data-i="${i}">${head(`<b>${esc(plan.sets)} set${plan.sets > 1 ? 's' : ''} × ${esc(plan.r)}</b>${I.u ? ' · each side' : ''}${pi >= 0 ? ' · with ' + esc(draft.items[pi].ex) : ''}`)}
   ${last ? `<div class="last"><span class="small">Last · ${esc(short(last.date))}${last.gym ? ' · ' + esc(last.gym) : ''}${!last.gym ? ' · gym not recorded' : last.gym !== draft.gym ? ' (other gym)' : ''}</span>${st ? ` <span class="tag ${st.c}" title="Best set, last 3 sessions">${esc(st.tag)}</span>` : ''}<br><span class="num" style="font-size:19px">${last.sets.map((s) => esc(setTxt(s))).join(', ')}</span>${last.note ? '<br><span class="small">' + esc(last.note) + '</span>' : ''}</div>` : ''}
   ${c ? `<div class="cue ${c.k}">${esc(c.t)}</div>` : ''}${st?.tip ? `<div class="stip ${st.c}">${esc(st.tip)}</div>` : ''}${note ? `<div class="stip blue"><b>Coach:</b> ${esc(note)}</div>` : ''}
   ${away ? swapRows(it, 'Often missing in a hotel gym. Swap for:') : ''}
   <div class="setl small" ${setup ? '' : 'hidden'}>${esc(setup)}</div>
   ${machLine(it)}
   <div class="entry ${I.u ? 'uni' : ''}">${stp('kg', kgLabel(I), e.kg, 'decimal')}${I.u ? stp('l', 'Left reps', e.l, 'numeric') + stp('r', 'Right reps', e.r, 'numeric') : stp('reps', 'Reps', e.reps, 'numeric')}
    ${I.pl ? `<div class="plates small" aria-live="polite">${esc(plateTxt(it.ex, e.kg))}</div>` : ''}
    <div class="logrow">${wd === today ? `<button class="mic" type="button" data-act="mic" ${micAttrs('set|' + i)} aria-label="Speak the set">${MIC}</button>` : ''}<button class="primary log" type="button" data-act="log">${extra ? 'Log extra set ' + n : 'Log set ' + n + ' of ' + plan.sets}</button></div></div>
   ${machLoad(it)}
   ${it.sets.length ? `<ol class="sets">${it.sets.map(row).join('')}</ol>` : ''}</div>`;
}
/** What the weight box counts, where the plain word kg would leave a doubt. */
const kgLabel = (I) =>
  I.bw
    ? 'kg added'
    : /plates only/i.test(I.note || '')
      ? 'kg, plates only'
      : /per dumbbell/i.test(I.note || '')
        ? 'kg per dumbbell'
        : 'kg';
const setupOf = (it) => setups[slug(draft.gym + '|' + it.ex)]?.t || '';
/** He took a photo of the machine for this lift here, so it is not missing. */
const seenHere = (it) => machineFor(setups, draft.gym, it.ex, today)?.old === false || !!snapsOf(it).length;
const snapsOf = (it) => photos.find('machine', (a) => a.gym === draft.gym && a.ex === it.ex);
/** What Claude noted from a photo of the machine, one line until it is opened, and photos still being read. */
function machLine(it) {
  const m = machineFor(setups, draft.gym, it.ex, today),
    on = machX === it.ex,
    waiting = snapsOf(it);
  return `<div class="mach" ${m || waiting.length ? '' : 'hidden'}>${
    m
      ? `<button type="button" class="arrow" data-act="mach" aria-expanded="${on}"><span>${m.old ? `<span class="tag plain amber">${esc(short(m.at))}, maybe another gym</span> ` : ''}<b>${esc(m.name)}.</b> ${esc(m.key)}</span></button>${
          on
            ? `<div>${m.text ? `<p class="small">${esc(m.text)}</p>` : ''}<p class="small">From a photo on ${esc(short(m.at))}${m.of === it.ex ? '' : ', taken for ' + esc(m.of)}. Claude can be wrong: check it against the machine.</p><button type="button" data-act="machrm">Remove this note</button></div>`
            : ''
        }`
      : ''
  }${waiting.map(photoRow).join('')}</div>`;
}
/** A load worked out from the photo, for the session it was taken in. Under Log, so that Log stays in view. */
function machLoad(it) {
  const m = machineFor(setups, draft.gym, it.ex, today),
    kg = m?.of === it.ex && m.at === today && wd === today && !it.sets.length && m.kg;
  return `<div class="machload" ${kg ? '' : 'hidden'}>${kg ? `<button type="button" data-act="usekg" data-kg="${kg}">Use ${kg} kg</button><span class="small">${esc(m.why)}</span>` : ''}</div>`;
}
// local-first saving: every change is written to this phone, then synced to the database with retries
const PK = 'tl-pending';
function pend() {
  try {
    return JSON.parse(localStorage.getItem(PK) || '{}');
  } catch (e) {
    return {};
  }
}
function setPend(o) {
  try {
    localStorage.setItem(PK, JSON.stringify(o));
    return true;
  } catch (e) {
    return false;
  }
}
let saving = false,
  again = false,
  retryT = null,
  retryN = 0,
  lastSync = null;
function bump(k) {
  try {
    localStorage.setItem('tl-' + k, String((+localStorage.getItem('tl-' + k) || 0) + 1));
  } catch (e) {}
}
/** Write the open session. Any change except the one Undo belongs to makes that Undo out of date. */
function save(undoable = false) {
  if (!undoable) dropUndo();
  const d = structuredClone(draft),
    id = d.id;
  delete d.id;
  d.saved = new Date().toISOString();
  const p = pend();
  p[id] = d;
  const local = setPend(p);
  sessions[id] = { id, ...d };
  keepTyped('note|' + id, null);
  if (!local) bump('nolocal');
  syncUI();
  flush();
}
let flushP = Promise.resolve();
/** Settles once everything waiting has been written, or could not be. */
function flush() {
  if (saving) {
    again = true;
    return flushP;
  }
  return (flushP = doFlush());
}
async function doFlush() {
  const ids = Object.keys(pend());
  if (!ids.length || !db) {
    syncUI();
    return;
  }
  saving = true;
  let ok = true;
  for (const id of ids) {
    const d = pend()[id];
    if (!d) continue;
    try {
      await db.collection('sessions').doc(id).set(d);
      const q = pend();
      if (q[id] && q[id].saved === d.saved) {
        delete q[id];
        setPend(q);
      }
    } catch (e) {
      ok = false;
      bump('fails');
      break;
    }
  }
  saving = false;
  if (ok) {
    retryN = 0;
    lastSync = new Date();
  } else {
    retryN++;
    clearTimeout(retryT);
    retryT = setTimeout(flush, Math.min(60000, 4000 * 2 ** Math.min(retryN, 4)));
  }
  syncUI();
  if (again) {
    again = false;
    if (ok) await flush();
  }
}
function unsavedSets() {
  return Object.values(pend()).reduce(
    (a, d) => a + (d.items || []).reduce((b, it) => b + (it.sets?.length || 0), 0),
    0,
  );
}
function syncUI() {
  const n = Object.keys(pend()).length,
    el = $('#t-sync');
  if (!el) return;
  if (standalone && db && !n) {
    // Standalone: the local write always succeeds, so what matters is whether it reached the backup.
    const v = syncLine(saStatus, { sessions: Object.keys(sessions).length });
    el.hidden = !v.tag;
    el.className = 'tag ' + v.cls;
    el.textContent = v.tag;
    $('#t-msg').textContent = v.today;
    return;
  }
  if (n) {
    el.hidden = false;
    el.className = 'tag ' + (db ? 'amber' : 'red');
    el.textContent = db ? (saving ? 'Syncing…' : 'On phone, syncing') : 'Saved on this phone only';
    $('#t-msg').textContent =
      (n > 1 ? n + ' sessions' : 'This session') +
      ' (' +
      unsavedSets() +
      ' sets) saved on this phone, uploading when the connection returns.';
  } else {
    el.hidden = true;
    $('#t-msg').textContent = lastSync
      ? 'Synced ' + lastSync.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
      : '';
  }
}
addEventListener('online', () => {
  retryN = 0;
  flush();
  photos.run();
  autoSoon();
});
document.addEventListener('visibilitychange', () => {
  if (document.visibilityState !== 'visible') return;
  checkDay();
  flush();
  photos.run();
  autoSoon();
});
addEventListener('pageshow', () => checkDay());
setInterval(() => typing() || checkDay(), 30000);

// ---------- a new day while the app is open ----------
/**
 * The training day now. A session still running at midnight keeps its own day until three hours after its
 * last set, so training late stays one session.
 */
function dayNow() {
  const now = ymd(new Date()),
    was = add(now, -1),
    recent = (x) => x.t && Date.now() - Date.parse(x.t) < 3 * 36e5,
    late = Object.values(sessions).some(
      (s) => s.date === was && !s.end && s.items?.some((i) => i.sets?.some(recent)),
    );
  return late ? was : now;
}
/** Move on when the date has changed. A day opened on purpose stays open. True when the day changed. */
function rollDay() {
  const was = today,
    now = dayNow();
  if (now === was) return false;
  today = now;
  if (wk === monday(was)) wk = monday(now);
  if (wd === was) setDay(now);
  bodyNewDay(was);
  return true;
}
function checkDay() {
  if (rollDay()) render();
}
/** `undo` is true for the snapshot taken of the session, or a function that puts something else back. */
let undoFn = null;
function toast(t, undo) {
  const el = $('#toast');
  el.querySelector('span').textContent = t;
  el.querySelector('button').hidden = !undo;
  undoFn = typeof undo === 'function' ? undo : null;
  el.classList.add('on');
  clearTimeout(toast.h);
  toast.h = setTimeout(() => {
    dropUndo();
  }, 6000);
}
/** Anything new on screen makes the last message, and its Undo, out of date. */
function dropUndo() {
  undoSnap = undoFn = null;
  $('#toast').classList.remove('on');
}
$('#toast button').addEventListener('click', () => {
  if (undoFn) {
    const back = undoFn;
    dropUndo();
    back();
    return;
  }
  if (!undoSnap) return;
  draft = { ...undoSnap, note: draft.note };
  dropUndo();
  // Nothing logged yet: there is no session to write, only the plan on screen.
  if (curSession()) save();
  renderToday();
});
function snap() {
  undoSnap = structuredClone(draft);
}
$('#t-change').addEventListener('click', () => {
  showPick = !showPick;
  renderToday();
});
/** Put another day (and session) on the Today tab. */
function setDay(d, day) {
  // A note still being typed belongs to the day that is closing: leaving the box saves it there.
  if (document.activeElement === $('#t-note')) $('#t-note').blur();
  dropUndo();
  wd = d;
  dayPick = day || null;
  draft = null;
  openI = menuI = editSet = null;
  showPick = false;
  resetEnt();
  stopTimer();
}
function openDay(d, day) {
  rollDay();
  setDay(!d || d > today ? today : d, day);
  if (location.hash !== '#today') location.hash = '#today';
  else renderToday();
  scrollTo0();
}
function scrollTo0() {
  requestAnimationFrame(() => window.scrollTo(0, 0));
}
$('#t-trvgo').addEventListener('click', (e) => {
  kit = trv()?.kit || 'Hotel gym';
  openDay(today, e.currentTarget.dataset.day);
});
$('#t-prev').addEventListener('click', () => openDay(add(wd, -1)));
$('#t-next').addEventListener('click', () => openDay(add(wd, 1)));
$('#t-back').addEventListener('click', () => openDay(today));
$('#t-date').addEventListener('change', (e) => {
  if (e.target.value) openDay(e.target.value);
});
$('#t-day').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  dropUndo();
  dayPick = b.textContent;
  draft = null;
  openI = menuI = editSet = null;
  showPick = false;
  resetEnt();
  renderToday();
});
$('#t-gym').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  gym = b.textContent;
  ls('gym', gym);
  draft.gym = gym;
  restamp();
  resetEnt();
  showPick = false;
  if (curSession()) save();
  renderToday();
});
$('#t-kit').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || curSession()) return;
  kit = b.textContent;
  ls('kit', kit);
  draft = null;
  renderToday();
});
let wake = null;
function keepAwake() {
  try {
    if (!wake && navigator.wakeLock)
      navigator.wakeLock
        .request('screen')
        .then((w) => {
          wake = w;
          w.addEventListener('release', () => {
            wake = null;
          });
        })
        .catch(() => {});
  } catch (e) {}
}
/** The app was left open and nobody noticed the date: show the new day instead of saving to the old one. */
function newDayFirst() {
  const was = wd;
  if (!rollDay() || wd === was) return false;
  render();
  scrollTo0();
  toast('It is a new day. Check the session, then log again.');
  return true;
}
function logSet(el, i) {
  if (newDayFirst()) return;
  const it = draft.items[i],
    I = info(it.ex),
    e = entOf(it, i);
  let raw = String(e.kg ?? '').trim(),
    kg = /lb/i.test(raw) ? Math.round((num(raw.replace(/lbs?/i, '')) / LB) * 2) / 2 : num(raw);
  if (kg == null) {
    // An empty box is not zero, except on a bodyweight lift, where the box holds added load.
    if (raw || !I.bw) {
      flash(el, 'Enter the weight, 0 for none');
      return el.querySelector('[data-f=kg]')?.focus();
    }
    kg = 0;
  }
  let reps,
    l = null,
    r = null;
  if (I.u) {
    l = num(e.l);
    r = num(e.r);
    if (l == null && r == null) return flash(el, 'Enter reps');
    if (l == null) l = r;
    if (r == null) r = l;
    reps = Math.min(l, r);
  } else reps = num(e.reps);
  if (reps == null || reps <= 0 || reps > 100) return flash(el, 'Enter reps');
  if (kg < 0 || kg > 500) return flash(el, 'Load looks wrong');
  const s = { kg, reps, t: new Date().toISOString() };
  if (l != null) {
    s.l = l;
    s.r = r;
  }
  if (wd === today) {
    if (!draft.start) draft.start = s.t;
  } else delete s.t;
  it.sets.push(s);
  stampMachine(it);
  e.kg = kg;
  if (wd === today) keepAwake();
  const pi = partner(i),
    first = pi > i,
    pt = pi >= 0 ? draft.items[pi] : null,
    ptLeft = pt && !isDone(pt);
  if (isDone(it) && it.sets.length === planOf(it).sets) {
    openI = null;
    justDone = i;
    const nx = draft.items.findIndex((x) => !isDone(x));
    if (nx >= 0) scrollTo = nx;
  }
  if (ptLeft && (first || !isDone(it) || pt.sets.length < it.sets.length)) scrollTo = pi;
  save();
  renderToday();
  if (ptLeft && first && pt.sets.length < it.sets.length) {
    stopTimer();
    toast('Now ' + pt.ex + ', no rest');
  } else if (wd === today) startTimer(+String(planOf(it).r).split('-')[0] <= 6);
}
$('#t-list').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const el = b.closest('.ex'),
    i = +el.dataset.i,
    it = draft.items[i],
    act = b.dataset.act;
  if (act === 'open' || act === 'close') {
    openI = act === 'open' ? i : null;
    menuI = editSet = null;
    redrawAround(`#t-list [data-i="${i}"]`);
    return;
  }
  if (act === 'more') {
    menuI = menuI === i ? null : i;
    renderToday();
    return;
  }
  if (act === 'swapto') {
    swapTo(i, b.dataset.ex);
    return;
  }
  if (act === 'rm') {
    snap();
    draft.items.splice(i, 1);
    menuI = openI = null;
    if (curSession()) save(true);
    renderToday();
    toast(it.ex + ' removed', true);
    return;
  }
  if (act === 'sinc' || act === 'sdec') {
    it.plan = { ...planOf(it) };
    it.plan.sets = Math.max(1, (+it.plan.sets || 2) + (act === 'sinc' ? 1 : -1));
    openI = i;
    if (curSession()) save();
    renderToday();
    return;
  }
  if (act === 'mic')
    return hear({
      key: 'set|' + i,
      words: (t) => heard(i, t),
      hint: 'Listening. Say load then reps, like 54 for 6.',
    });
  if (act === 'snap') return pickPhotos(true, (files) => snapMachine(it.ex, files));
  if (act === 'mach') {
    machX = machX === it.ex ? null : it.ex;
    paintMach();
    return el.querySelector('[data-act=mach]')?.focus({ preventScroll: true });
  }
  if (act === 'machrm') return dropMachine(it.ex);
  if (act === 'usekg') {
    const en = entOf(it, i);
    en.kg = +b.dataset.kg;
    en.typed = true;
    el.querySelector('[data-f=kg]').value = en.kg;
    const pl = el.querySelector('.plates');
    if (pl) pl.textContent = plateTxt(it.ex, en.kg);
    return;
  }
  if (act === 'edit') {
    editSet = { i, j: +b.dataset.j };
    openI = i;
    renderToday();
    $(`#t-list [data-i="${i}"] [data-f=ekg]`)?.focus();
    return;
  }
  if (act === 'ecancel') {
    editSet = null;
    renderToday();
    return;
  }
  if (act === 'esave') {
    const j = +b.dataset.j,
      v = (f) => el.querySelector(`[data-f="${f}"]`)?.value,
      old = it.sets[j];
    let kg = num(v('ekg'));
    if (kg == null) {
      if (String(v('ekg')).trim() || !info(it.ex).bw) return toast('Enter the weight, or 0 for none');
      kg = 0;
    }
    let reps,
      l = null,
      r = null;
    if (info(it.ex).u) {
      l = num(v('el'));
      r = num(v('er'));
      if (l == null) l = r;
      if (r == null) r = l;
      reps = l == null ? null : Math.min(l, r);
    } else reps = num(v('ereps'));
    if (reps == null || reps <= 0 || reps > 100 || kg < 0 || kg > 500) {
      toast('Check kg and reps');
      return;
    }
    snap();
    const ns = { ...old, kg, reps };
    if (l != null) {
      ns.l = l;
      ns.r = r;
    }
    it.sets[j] = ns;
    editSet = null;
    delete ent[entKey(it, i)];
    save(true);
    renderToday();
    toast('Set ' + (j + 1) + ' updated', true);
    return;
  }
  if (act === 'del') {
    editSet = null;
    snap();
    it.sets.splice(+b.dataset.j, 1);
    save(true);
    renderToday();
    toast('Set deleted', true);
    return;
  }
  if (act === 'cardio') {
    if (newDayFirst()) return;
    const v = (f) => el.querySelector(`[data-f="${f}"]`)?.value,
      n = (f) => {
        const x = num(v(f));
        return x != null && x > 0 ? x : null;
      };
    const c = { mode: (v('mode') || '').trim() };
    if (it.ex === 'Norwegian 4x4') {
      c.rounds = n('rounds');
      c.peak = n('peak');
      c.rec = n('rec');
      if (!c.rounds || c.rounds > 10) return flash(b, 'Enter rounds');
      if (c.peak && (c.peak < 80 || c.peak > 230)) return flash(b, 'Check peak HR');
      if (c.rec && (!c.peak || c.rec >= c.peak || c.rec < 50)) return flash(b, 'Check the 1 min HR');
      c.min = c.rounds * 4;
    } else {
      c.min = n('min');
      c.hr = n('hr');
      if (!c.min || c.min > 600) return flash(b, 'Enter minutes');
      if (c.hr && (c.hr < 50 || c.hr > 230)) return flash(b, 'Check HR');
    }
    it.cardio = c;
    keepTyped(cardioKey(it), null);
    if (wd === today && !draft.start) draft.start = new Date().toISOString();
    save();
    renderToday();
    return;
  }
  const en = entOf(it, i);
  if (act === 'inc' || act === 'dec') {
    const k = b.dataset.k,
      st = k === 'kg' ? info(it.ex).inc || 2.5 : 1,
      cur = num(String(en[k] ?? '').replace(/lbs?/i, '')) || 0;
    en[k] = Math.max(0, Math.round((cur + (act === 'inc' ? st : -st)) * 100) / 100);
    en.typed = true;
    el.querySelector(`[data-f="${k}"]`).value = en[k];
    if (k === 'kg') {
      const pl = el.querySelector('.plates');
      if (pl) pl.textContent = plateTxt(it.ex, en.kg);
    }
    return;
  }
  if (act === 'log') logSet(el, i);
});
// Tapping a number selects it, so typing replaces it instead of adding digits to it. Safari puts the cursor
// back at the end of the tap, which drops the selection, so there the first tap in a box selects once more.
const NUMS = '.entry .stp input, .ed input, .entry input[inputmode]';
let tapped = null;
$('#t-list').addEventListener('focusin', (e) => {
  if (e.target.matches(NUMS)) e.target.select();
});
$('#t-list').addEventListener('pointerdown', (e) => {
  tapped = e.target.matches(NUMS) && e.target !== document.activeElement ? e.target : null;
});
$('#t-list').addEventListener('click', (e) => {
  const box = tapped;
  tapped = null;
  if (!box || e.target !== box) return;
  // After the browser has handled the tap itself. A selection someone made by dragging is left alone.
  setTimeout(() => {
    if (document.activeElement === box && box.selectionStart === box.selectionEnd) box.select();
  });
});
const CARDIO_F = ['mode', 'rounds', 'peak', 'rec', 'min', 'hr'];
const cardioKey = (it) => 'cardio|' + draft.id + '|' + it.ex;
$('#t-list').addEventListener('input', (e) => {
  const f = e.target.dataset.f,
    el = e.target.closest('.ex');
  if (el && CARDIO_F.includes(f)) {
    const k = cardioKey(draft.items[+el.dataset.i]);
    return keepTyped(k, { ...typedOf(k), [f]: e.target.value });
  }
  if (!el || !['kg', 'reps', 'l', 'r'].includes(f)) return;
  const i = +el.dataset.i,
    en = entOf(draft.items[i], i);
  en[f] = e.target.value;
  en.typed = true;
  if (f === 'kg') {
    const pl = el.querySelector('.plates');
    if (pl) pl.textContent = plateTxt(draft.items[i].ex, e.target.value);
  }
});
$('#t-list').addEventListener('keydown', (e) => {
  if (e.key !== 'Enter') return;
  const el = e.target.closest('.ex');
  if (!el) return;
  const f = e.target.dataset.f;
  e.preventDefault();
  if (f === 'setup') e.target.blur();
  else if (['ekg', 'ereps', 'el', 'er'].includes(f)) el.querySelector('[data-act=esave]')?.click();
  else if (['kg', 'reps', 'l', 'r'].includes(f)) {
    e.target.blur();
    logSet(el, +el.dataset.i);
  }
});
function flash(el, t) {
  const b = el.matches('button') ? el : el.querySelector('[data-act=log]');
  const o = b.textContent;
  b.textContent = t;
  setTimeout(() => {
    if (b.isConnected) b.textContent = o;
  }, 1800);
}
$('#t-list').addEventListener('change', (e) => {
  const f = e.target.dataset.f,
    el = e.target.closest('.ex');
  if (!el) return;
  const i = +el.dataset.i,
    it = draft.items[i],
    to = e.target.value;
  if (f === 'setup') {
    // Only the line on the card changes. A redraw here would swallow the tap that left the box.
    saveSetup(it, to);
    showSetup(it);
  }
  if (f === 'swap' && to) swapTo(i, to);
  if (f === 'rename' && to) {
    snap();
    it.ex = to;
    delete it.on;
    menuI = null;
    save(true);
    renderToday();
    toast('Sets moved to ' + to, true);
  }
});
/** Do another lift instead. Sets already logged stay on the lift they were done on. */
function swapTo(i, to) {
  snap();
  const it = draft.items[i],
    was = it.ex,
    n = it.cardio ? 1 : it.sets.length;
  menuI = null;
  openI = i;
  if (n) openI = splitSwap(it, i, to, n);
  else {
    it.note = (it.note ? it.note + '; ' : '') + 'swapped from ' + was;
    it.ex = to;
  }
  if (curSession()) save(true);
  renderToday();
  toast(
    n
      ? (it.cardio ? 'What you logged stays' : n + ' set' + (n > 1 ? 's stay' : ' stays')) +
          ' on ' +
          was +
          '. ' +
          to +
          ' added.'
      : 'Swapped to ' + to,
    true,
  );
}
/** Swap part-way through: the sets done stay with the lift they were done on, the rest go to the new one. */
function splitSwap(it, i, to, n) {
  const pl = planOf(it),
    nu = {
      ex: to,
      plan: { ...pl, sets: Math.max(1, pl.sets - n) },
      sets: [],
      note: 'swapped from ' + it.ex,
    };
  it.plan = { ...pl, sets: n };
  // The new lift takes over the superset: it stands next to the partner, whichever side that is.
  const second = !it.ss && i > 0 && draft.items[i - 1].ss;
  if (it.ss) {
    delete it.ss;
    nu.ss = 1;
  }
  const j = second ? i : i + 1;
  draft.items.splice(j, 0, nu);
  return (scrollTo = j);
}
function saveSetup(it, t) {
  t = t.trim();
  if (setupOf(it) !== t) putSetup(draft.gym, it.ex, { t });
}
/** His setup note on the card, changed in place. */
function showSetup(it) {
  const at = `#t-list [data-i="${draft.items.indexOf(it)}"] `,
    line = $(at + '.setl'),
    box = $(at + '[data-f=setup]');
  if (!line) return;
  line.textContent = setupOf(it);
  line.hidden = !setupOf(it);
  if (box && box !== document.activeElement) box.value = setupOf(it);
}
/** Change part of what is kept for a lift at a gym: his own words `t`, or the machine note `m`. */
function putSetup(gym, ex, part) {
  const k = slug(gym + '|' + ex),
    d = { t: '', ...setups[k], gym, ex, ...part };
  if (!d.m) delete d.m;
  setups[k] = d;
  if (db)
    db.collection('setups')
      .doc(k)
      .set(d)
      .catch(() => banner('Setup note not saved'));
}

// ---------- photos of machines and for notes: read in the background, kept here until there is a connection ----------
const photos = createLine({
  read: readPhoto,
  done: photoDone,
  changed: paintPhotos,
  // What was stored has to be in first, or it would arrive on top of the new note.
  ready: () => standalone && !!sample && loaded && setupsIn && navigator.onLine !== false,
  explain: photoErr,
});
const PHOTO_ERR = {
  offline: 'No connection. Try again when you are online.',
  refused: 'No answer came back for that photo.',
  error: 'That photo could not be read. Try a closer or sharper one.',
};
function photoErr(e) {
  return PHOTO_ERR[e?.code || 'error'] || coachErr(e);
}
const photoRow = (s) =>
  `<div class="photorow small"><span role="status">${
    s.st === 'fail'
      ? esc(s.msg)
      : s.st === 'read'
        ? 'Claude is reading the photo. Keep logging.'
        : 'Photo kept on this device. Claude reads it when there is a connection.'
  }</span>${s.st === 'fail' ? `<button type="button" data-photo="again" data-id="${s.id}">Try again</button>` : ''}${s.st === 'read' ? '' : `<button type="button" data-photo="drop" data-id="${s.id}">Remove</button>`}</div>`;
document.addEventListener('click', (e) => {
  const b = e.target.closest?.('[data-photo]');
  if (b) photos[b.dataset.photo](b.dataset.id);
});
function paintPhotos() {
  if (!draft) return;
  paintMach();
  $('#t-photos').innerHTML = noteRows();
}
const noteRows = () =>
  photos
    .find('note', (a) => a.id === draft.id)
    .map(photoRow)
    .join('');
/** Put the machine notes on the cards as they are. No box is redrawn, and Log stays where it is. */
function paintMach() {
  if (view !== 'today' || !draft) return;
  const log = () => $('#t-list .ex.next [data-act=log]')?.getBoundingClientRect().top,
    was = log();
  for (const el of document.querySelectorAll('#t-list :is(.mach, .machload)')) {
    const it = draft.items[+el.closest('.ex').dataset.i],
      t = document.createElement('template');
    if (!it) continue;
    t.innerHTML = el.className === 'mach' ? machLine(it) : machLoad(it);
    // One that has not changed stays, with the tap that may be on it.
    if (seenHere(it)) el.parentElement.querySelector(':scope > .swp')?.remove();
    if (!el.isEqualNode(t.content.firstChild)) el.replaceWith(t.content);
  }
  const now = log();
  if (was != null && now != null && now !== was) window.scrollBy({ top: now - was, behavior: 'instant' });
}
/** Photos he picked, sent off to be read. A photo that is no photo is said at once. */
async function addPhotos(kind, about, files, edge) {
  try {
    const small = [];
    for (const f of files.slice(0, 4)) small.push(await shrink(f, edge));
    await photos.add(kind, about, small);
  } catch (e) {
    toast('That photo could not be opened. Try another one.');
  }
}
// Small print on a machine is worth the larger picture.
const snapMachine = (ex, files) => addPhotos('machine', { gym: draft.gym, ex }, files, 2000);
const liftNames = () =>
  [
    ...new Set([
      ...draft.items.map((x) => x.ex),
      ...tpl.days.flatMap((d) => d.items.map((x) => x.ex)),
      ...Object.keys(LIB),
    ]),
  ].filter((x) => !info(x).c);
async function readPhoto({ kind, about, images, ...s }) {
  const pics = { images: blobsOf({ images, ...s }), cache: false };
  if (kind === 'note') {
    const d = draft?.id === about.id ? draft : sessions[about.id] || {},
      r = await sample(
        noteTask({
          day: about.day,
          gym: d.gym || '',
          lifts: (d.items || []).filter((i) => i.sets?.length || i.cardio).map((i) => i.ex),
          note: d.note,
        }),
        forTask('read', pics),
      );
    return readNote(r?.text);
  }
  const { ex, gym } = about,
    lifts = liftNames().filter((x) => x !== ex),
    own = setups[slug(gym + '|' + ex)],
    it = draft?.gym === gym ? draft.items.find((x) => x.ex === ex) : null,
    c = it && cue(ex, planOf(it), lastPerf(ex, gym, draft.id)),
    r = await sample(
      machineTask({
        ex,
        gym,
        lifts,
        counts: kgLabel(info(ex)),
        setup: own?.t,
        next: c?.kg ? c.kg + ' kg' : '',
        past: allSessions()
          .filter((x) => x.items.some((i) => i.ex === ex && i.sets?.length))
          .slice(-4)
          .reverse()
          .map((x) => sessLine({ ...x, day: '', note: '', items: x.items.filter((i) => i.ex === ex) })),
        before: own?.m?.at === today ? `${own.m.name}. ${join(own.m.key, own.m.text)}` : '',
      }),
      forTask('read', { ...pics, web: true }),
    );
  return readMachine(r?.text, { ex, lifts });
}
function photoDone({ kind, about }, r) {
  if (kind === 'note') {
    paintPhotos();
    if (!r) return toast('Nothing in that photo for the note.');
    addToNote(about.id, r);
    return toast('Added to the session note.', () => cutFromNote(about.id, r));
  }
  const { ex, gym } = about;
  if (!r) {
    paintPhotos();
    return toast('No gym equipment found in that photo.');
  }
  const was = setups[slug(gym + '|' + ex)]?.m;
  putSetup(gym, ex, { m: { at: today, ...r } });
  restamp();
  paintPhotos();
  // On an open card the note itself says it, and a message would cover the load it suggests.
  const i = draft?.gym === gym && view === 'today' ? draft.items.findIndex((x) => x.ex === ex) : -1;
  if (!was && i >= 0 && $(`#t-list [data-i="${i}"] [data-act=mach]`)) return;
  toast(`Noted for ${ex}: ${r.name}.`, () => {
    putSetup(gym, ex, { m: was });
    restamp();
    paintMach();
  });
}
/** Which machine the sets were done on goes with the session, because the note changes at the next gym. */
function stampMachine(it) {
  if (wd !== today || !setupsIn) return false;
  const m = machineFor(setups, draft.gym, it.ex, today),
    on = m && !m.old ? m.name : undefined;
  if (it.on === on) return false;
  if (on) it.on = on;
  else delete it.on;
  return true;
}
/** The note changed after sets were done: today's sets go with what it says now. */
function restamp() {
  if (draft?.items.filter((x) => x.sets?.length && stampMachine(x)).length) save(true);
}
/** Take the machine note off a lift. One that came with another lift's photo stays with that lift. */
function dropMachine(ex) {
  const m = machineFor(setups, draft.gym, ex, today),
    from = m && setups[m.id];
  if (!from) return;
  const was = from.m;
  putSetup(from.gym, from.ex, {
    m: from.ex === ex ? undefined : { ...was, also: was.also.filter((x) => x !== ex) },
  });
  machX = null;
  restamp();
  paintMach();
  toast('Machine note removed.', () => {
    putSetup(from.gym, from.ex, { m: was });
    restamp();
    paintMach();
  });
}
/** Change a session's note, also when another day is open by now. */
function editNote(id, change) {
  if (draft?.id === id) {
    const box = $('#t-note'),
      was = draft.note || '',
      now = change(was);
    draft.note = now;
    keepTyped('note|' + id, now);
    // Words at the end are added without moving the cursor of someone who is typing.
    if (now.startsWith(was) && box.value === was)
      box.setRangeText(now.slice(was.length), was.length, was.length, 'preserve');
    else box.value = now;
    if (curSession()) save(true);
    return;
  }
  const s = sessions[id],
    now = change(typedOf('note|' + id) ?? s?.note ?? '');
  if (!s) return keepTyped('note|' + id, now);
  const d = { ...structuredClone(s), note: now, saved: new Date().toISOString() };
  delete d.id;
  setPend({ ...pend(), [id]: d });
  sessions[id] = { id, ...d };
  keepTyped('note|' + id, null);
  syncUI();
  flush();
}
const addToNote = (id, text) => editNote(id, (was) => join(was, text));
const cutFromNote = (id, text) =>
  editNote(id, (was) => (was.endsWith(text) ? was.slice(0, -text.length).trimEnd() : was));

place('setup', {
  box: (b) => b.closest('.ex').querySelector('[data-f=setup]'),
  words(t, b) {
    const it = draft.items[+b.closest('.ex').dataset.i],
      box = $(`#t-list [data-i="${b.closest('.ex').dataset.i}"] [data-f=setup]`);
    if (!it) return;
    saveSetup(it, join(box?.value ?? setupOf(it), t, ', '));
    if (box) box.value = setupOf(it);
    showSetup(it);
  },
  photos: (files, b) => snapMachine(draft.items[+b.closest('.ex').dataset.i].ex, files),
});
place('note', {
  box: () => $('#t-note'),
  words: (t) => addToNote(draft.id, t),
  photos: (files) => addPhotos('note', { id: draft.id, day: draft.day }, files),
});
$('#t-noteadd').innerHTML = addBar('note', 'the session note');

/**
 * Numbers for the boxes of a form, read from photos or from what he said. Unlike the photos above, this
 * waits for the answer, because he is looking at the boxes.
 * @param {object} o
 * @param {string} o.what
 * @param {import('./domain/adding.js').Field[]} o.fields
 * @param {File[]} [o.files]
 * @param {string} [o.said]
 * @param {boolean} [o.note]
 * @param {(text:string)=>void} o.say
 * @returns {Promise<{values:object, note:string}|null>} null when there was nothing to fill in, and it was said
 */
async function readBoxes({ what, fields, files = [], said = '', note = false, say }) {
  say(files.length ? 'Reading the photo…' : 'Working out “' + said.slice(0, 60) + '”…');
  try {
    if (navigator.onLine === false) throw { code: 'offline' };
    const images = [];
    for (const f of files.slice(0, 4)) images.push(await shrink(f));
    const r = await sample(
        formTask({ what, fields, said, today, note }),
        forTask('read', { images, cache: false }),
      ),
      got = readForm(r?.text, fields, today);
    if (Object.keys(got.values).length || got.note) return got;
    say(files.length ? 'No numbers for these boxes in that photo.' : 'No numbers heard for these boxes.');
  } catch (e) {
    say(files.length ? photoErr(e) : coachErr(e));
  }
  return null;
}
const CARDIO_BOXES = [
  {
    k: 'mode',
    say: 'the machine or activity',
    is: ['Bike', 'Run', 'Treadmill', 'Row', 'Elliptical', 'Stairs', 'Walk', 'Ski'],
  },
  { k: 'min', say: 'minutes in total', min: 1, max: 600 },
  { k: 'hr', say: 'average heart rate', min: 50, max: 230 },
];
const HARD_BOXES = [
  CARDIO_BOXES[0],
  { k: 'rounds', say: 'hard rounds of 4 minutes done', min: 1, max: 10 },
  { k: 'peak', say: 'highest heart rate', min: 80, max: 230 },
  { k: 'rec', say: 'heart rate 1 minute after the last round', min: 50, max: 230 },
];
/** Fill in the cardio boxes. Nothing is logged until he taps Log. */
async function fillCardio(b, o) {
  const { id } = draft,
    it = draft.items[+b.closest('.ex').dataset.i];
  if (!it) return;
  const k = cardioKey(it),
    got = await readBoxes({
      ...o,
      what: 'his ' + it.ex + ' cardio session',
      fields: it.ex === 'Norwegian 4x4' ? HARD_BOXES : CARDIO_BOXES,
      say: (t) => toast(t),
    });
  if (!got) return;
  keepTyped(k, { ...typedOf(k), ...got.values });
  if (view === 'today' && draft?.id === id)
    for (const [f, v] of Object.entries(got.values)) {
      const box = $(`#t-list [data-i="${draft.items.findIndex((x) => x.ex === it.ex)}"] [data-f="${f}"]`);
      if (box) box.value = v;
    }
  toast(
    'Filled in: ' +
      saidBack(got.values, { min: 'minutes', hr: 'heart rate', rec: '1 min after' }) +
      '. Check it, then log.',
  );
}
place('cardio', {
  words: (t, b) => fillCardio(b, { said: t }),
  photos: (files, b) => fillCardio(b, { files }),
});
$('#t-add').addEventListener('change', (e) => {
  const ex = e.target.value;
  if (!ex) return;
  const I = info(ex);
  draft.items.push({ ex, plan: { sets: I.c ? 1 : 2, r: (I.r || [8, 12]).join('-') }, sets: [] });
  scrollTo = openI = draft.items.length - 1;
  if (curSession()) save();
  renderToday();
});
$('#t-note').addEventListener('input', (e) => {
  draft.note = e.target.value;
  keepTyped('note|' + draft.id, draft.note);
});
$('#t-note').addEventListener('change', (e) => {
  draft.note = e.target.value.trim();
  if (curSession()) save();
});
$('#t-finish').addEventListener('click', () => {
  if (!hasSets(draft)) {
    $('#t-msg').textContent = 'Log at least one set first';
    return;
  }
  draft.note = $('#t-note').value.trim();
  if (wd === today || !draft.end) draft.end = wd === today ? new Date().toISOString() : draft.end || null;
  save();
  stopTimer();
  renderToday();
  sayBackup();
});
/** After Finish: try the backup now and say what really happened to it. */
async function sayBackup() {
  const first = 'Session saved on this device.';
  toast(first);
  let t;
  await flush();
  if (!standalone || !db)
    t = !db
      ? 'Session saved on this phone only.'
      : Object.keys(pend()).length
        ? 'Session kept on this phone. It uploads when the connection returns.'
        : "Session saved. It counts toward this week's floor.";
  else {
    const sync = await use('sync');
    if (!sync.connected) t = first + ' Backup is off.';
    else {
      const st = await Promise.race([sync.sync(), new Promise((done) => setTimeout(done, 8000))]);
      t = !st
        ? first + ' The backup is still running.'
        : st.state === 'idle'
          ? 'Session saved and backed up.'
          : st.state === 'offline'
            ? first + ' It uploads when you are back online.'
            : first + ' Backup failed: see the Plan tab.';
    }
  }
  // Another message, such as an Undo, may have come up while the upload ran. Leave that one alone.
  if ($('#toast span').textContent === first) toast(t);
}

// rest timer: compounds (range starting at 6 or lower) get 60 s more
let tEnd = 0,
  tInt = null,
  buzzed = false;
const tb = $('#timer');
// rest-over signal: a tone scheduled on the audio clock when the set is logged (so it still fires if the page timer is slowed), or a spoken line
let ac = null,
  beeps = [],
  sig = ls('sig') || 'Tone',
  tts = null;
const SIGS = ['Off', 'Tone', 'Voice'];
function disarm() {
  for (const o of beeps) {
    try {
      o.stop();
    } catch (e) {}
    try {
      o.disconnect();
    } catch (e) {}
  }
  beeps = [];
}
function armSound(sec) {
  disarm();
  if (sig === 'Off' || (sig === 'Voice' && tts)) return;
  try {
    const AC = window.AudioContext || window.webkitAudioContext;
    if (!AC) return;
    ac = ac || new AC();
    if (ac.state === 'suspended') ac.resume().catch(() => {});
    const t0 = ac.currentTime + Math.max(0.05, sec);
    for (let k = 0; k < 3; k++) {
      const o = ac.createOscillator(),
        g = ac.createGain(),
        t = t0 + k * 0.3;
      o.type = 'sine';
      o.frequency.value = k === 2 ? 1175 : 880;
      g.gain.setValueAtTime(0.0001, t);
      g.gain.exponentialRampToValueAtTime(0.6, t + 0.02);
      g.gain.exponentialRampToValueAtTime(0.0001, t + 0.24);
      o.connect(g);
      g.connect(ac.destination);
      o.start(t);
      o.stop(t + 0.26);
      beeps.push(o);
    }
  } catch (e) {}
}
function sayOver() {
  if (sig === 'Voice' && tts) tts.speak('Rest over.').catch(() => {});
}
function startTimer(heavy) {
  runTimer(Date.now() + ((cfg.rest || 120) + (heavy ? 60 : 0)) * 1000);
}
/** Count down to `end`. The time is kept on the phone, so closing the app does not lose the rest. */
function runTimer(end) {
  tEnd = end;
  ls('rest', String(end));
  buzzed = end <= Date.now();
  sure = 0;
  clearInterval(tInt);
  tb.classList.add('on');
  if (!buzzed) armSound((end - Date.now()) / 1000);
  tick();
  tInt = setInterval(tick, 500);
}
function tick() {
  const s = Math.round((tEnd - Date.now()) / 1000),
    a = Math.abs(s),
    t = (s <= 0 ? 'Go · +' : 'Rest ') + Math.floor(a / 60) + ':' + pad(a % 60),
    asking = s > 0 && performance.now() < sure;
  tb.textContent = asking ? 'Stop rest?' : t;
  tb.setAttribute(
    'aria-label',
    asking ? 'Stop rest? ' + t + '. Tap again to stop' : t + (s > 0 ? '. Stop' : '. Clear'),
  );
  tb.classList.toggle('over', s <= 0);
  if (s <= 0 && !buzzed) {
    buzzed = true;
    sayOver();
    $('#sr').textContent = 'Rest over';
    try {
      navigator.vibrate?.([200, 100, 200]);
    } catch (e) {}
  }
  if (s < -300) stopTimer();
}
function stopTimer() {
  clearInterval(tInt);
  disarm();
  ls('rest', '');
  tb.classList.remove('on', 'over');
}
// A stray tap must not end a rest that is still running: the first tap asks, the second stops it.
let sure = 0;
tb.addEventListener('click', () => {
  if (Date.now() >= tEnd || performance.now() < sure) return stopTimer();
  sure = performance.now() + 4000;
  tick();
});
{
  const end = +(ls('rest') || 0);
  if (end > Date.now() - 300000) runTimer(end);
}

// ---------- Week ----------
function weekSessions(m) {
  const e = add(m, 6);
  return allSessions().filter((s) => s.date >= m && s.date <= e && hasSets(s));
}
function weekCount(m) {
  return new Set(
    weekSessions(m)
      .filter((s) => s.items.some((i) => i.sets?.length))
      .map((s) => s.date),
  ).size;
}
function planVol(t = tpl) {
  const v = {};
  for (const m of MUS) v[m] = 0;
  for (const d of t.days)
    for (const it of d.items) {
      const m = info(it.ex).m || {};
      for (const [k, f] of Object.entries(m)) if (k in v) v[k] += f * (+it.sets || 0);
    }
  return v;
}
/** The planned sets of the days of a week that are over. A travel day asks for nothing. */
const planBy = (m) => planVol({ days: tpl.days.filter((_, i) => add(m, i) < today && !travelOn(add(m, i))) });
/** Too few sets: under the band, and under what the plan had by now when that is known. */
const tooFew = (n, by) => n < Math.min((BANDS[cfg.phase] || BANDS.Cut)[0], by ?? Infinity) - 0.01;
/** The end of the scale: past the band, and past the longest bar and plan. */
function volTop(v, pv) {
  const hi = (BANDS[cfg.phase] || BANDS.Cut)[1];
  return Math.ceil(Math.max(hi + 4, ...Object.values(v), ...Object.values(pv || {})) / 2) * 2;
}
/**
 * One muscle a row. `pv` is the plan for the whole week, `by` the plan up to yesterday, and `open` says that
 * the week is still running, so what is missing is "to go" and not a shortfall.
 */
function volRows(v, pv, by, open) {
  const [lo, hi] = BANDS[cfg.phase] || BANDS.Cut,
    mx = volTop(v, pv),
    n2 = (x) => String(+x.toFixed(2));
  return MUS.map((m) => {
    const few = tooFew(v[m], by?.[m]),
      left = Math.min(lo, pv?.[m] ?? lo) - v[m],
      note = few
        ? `<span class="small warn">${n2(Math.min(lo, by?.[m] ?? lo) - v[m])} ${pv ? 'behind' : 'under'}</span>`
        : open && left > 0.01
          ? `<span class="small">${n2(left)} to go</span>`
          : '';
    return `<div><span>${esc(m)}</span>${note}<span class="num">${n2(v[m])}${pv ? '/' + fmt(pv[m], 1) : ''}</span><span class="meter"><span class="band" style="left:${(lo / mx) * 100}%;width:${((hi - lo) / mx) * 100}%"></span><i class="${few ? 'lo' : ''}" style="width:${Math.min(100, (v[m] / mx) * 100)}%"></i>${pv ? `<span class="pl" style="left:${Math.min(99.5, (pv[m] / mx) * 100)}%"></span>` : ''}</span></div>`;
  }).join('');
}
/** Where the week stands in the phase: the next DEXA and how far off it is. */
function phaseLine() {
  const name = cfg.name || cfg.phase,
    wks = (d) => (d ? Math.ceil((pd(d) - pd(today)) / (7 * 864e5)) : null),
    wm = wks(cfg.midDexa),
    we = wks(cfg.endDexa),
    to = (n, which, d) =>
      `${name}, ${plural(n, 'week')} to the ${which} DEXA (${short(d).replace(' ', '\u00a0')})`;
  return wm > 0
    ? to(wm, 'mid', cfg.midDexa)
    : we > 0
      ? to(we, 'end', cfg.endDexa)
      : we != null
        ? name + '. The end DEXA date has passed: set the next phase in Plan.'
        : name;
}
const setCount = (s) => s.items.reduce((a, it) => a + (it.sets?.length || 0), 0);
/** A session name short enough for a day tile. The list of sessions has it in full. */
const tileName = (n) => (n.length > 5 ? n.split(' ')[0] : n);
// Sessions left open in the list, so a redraw does not close them.
const openSess = new Set();
function renderWeek() {
  const m = wk,
    list = weekSessions(m),
    n = weekCount(m),
    cur = m === monday(today);
  $('#w-title').textContent = cur ? 'This week' : 'Week of ' + short(m);
  $('#w-phase').textContent = phaseLine();
  const left = cur ? 7 - ((pd(today).getDay() + 6) % 7) : 0,
    need = Math.max(0, 2 - n);
  $('#w-floor').innerHTML =
    `<b>${need ? n + ' of 2' : n} session${n === 1 && !need ? '' : 's'}</b> ` +
    (need === 0
      ? '<span class="tag green">Floor of 2 met</span>'
      : cur
        ? left <= need
          ? `<span class="warn">${need} needed with ${left} day${left > 1 ? 's' : ''} left. Do Min A or Min B today.</span>`
          : `<span class="small">${need} to go, ${left} days left</span>`
        : '<span class="tag amber">Below the floor of 2</span>');
  {
    const t = trv(),
      on = travelOn(),
      sched = t && t.on && !on && today < t.from,
      box = $('#w-trv');
    // Off, it is one of the quiet rows at the end. On, it changes the week, so it comes first.
    if (on || sched) $('#v-week .cols').before(box);
    else $('#w-more').prepend(box);
    box.classList.toggle('on', !!(on || sched));
    box.innerHTML =
      on || sched
        ? `<div class="row"><b>Travel mode ${sched ? 'starts ' + esc(short(t.from)) : 'on'}${t.to ? ' until ' + esc(short(t.to)) : ''}</b><button type="button" data-tv="off">End travel mode</button></div>
     <div class="small">Each week away is Min A and Min B, 2 hard sets per lift. Pick what you have:</div><div class="chips" aria-label="Equipment while away">${KITS.map((k) => `<button type="button" data-tk="${esc(k)}" aria-pressed="${k === (t.kit || 'Hotel gym')}">${esc(k)}</button>`).join('')}</div>
     <label class="small">Home on (optional, travel mode ends by itself)<input type="date" id="w-trvto" min="${today}" value="${esc(t.to ? add(t.to, 1) : '')}"></label>`
        : `<button type="button" class="qrow" data-tv="on"><span>Start travel mode</span>${CHEVRON}</button>`;
  }
  let dots = '';
  const counts = [];
  for (let i = 7; i >= 0; i--) {
    const wm = add(monday(today), -7 * i),
      c = weekCount(wm);
    counts.push(c);
    dots += `<i class="${i === 0 ? 'now' + (c >= 2 ? ' hit' : '') : c >= 2 ? 'hit' : 'miss'}" title="Week of ${esc(short(wm))}: ${c}"></i>`;
  }
  $('#w-dots').innerHTML = dots;
  $('#w-dots').setAttribute('aria-label', 'Sessions in the last 8 weeks, oldest first: ' + counts.join(', '));
  $('#w-next').disabled = cur;
  $('#w-strip').innerHTML = WD.map((w, i) => {
    const d = add(m, i),
      ss = list.filter((s) => s.date === d),
      sets = ss.reduce((a, s) => a + setCount(s), 0),
      name = ss.length ? ss[0].day : tpl.days[i].name,
      body = `${w}<i>${esc(tileName(name))}</i><b>${ss.length ? sets : '–'}</b>`;
    return d > today
      ? `<div>${body}</div>`
      : `<button type="button" data-d="${d}" data-day="${esc(ss.find((x) => x.src === 'Log')?.day || '')}" class="${ss.length ? 'hit' : ''} ${d === today ? 'today' : ''}" aria-label="${esc(weekday(d))}: ${esc(ss.length ? name + ', ' + plural(sets, 'set') : 'nothing logged')}. Open to view or edit">${body}</button>`;
  }).join('');
  const logged = (s) => {
    const key = s.date + '|' + s.day,
      now = s.date === today;
    return `<details class="fold day ${now ? 'now' : ''}" data-k="${esc(key)}" ${openSess.has(key) ? 'open' : ''}><summary><span class="dd">${esc(WD[(pd(s.date).getDay() + 6) % 7])}</span><span class="fl">${esc(s.day)}${now ? ' (today)' : ''}</span><span class="small">${esc(s.src === 'TrainHeroic' ? 'TrainHeroic' : s.gym || '')}</span><span class="num">${plural(setCount(s), 'set')}</span></summary><div><ul class="hist">${s.items
      .filter((i) => i.sets?.length || i.cardio)
      .map(
        (i) =>
          `<li>${esc(i.ex)}<br><span class="num">${i.cardio ? esc(cardioTxt(i.cardio)) : i.sets.map((x) => esc(setTxt(x))).join(', ')}</span></li>`,
      )
      .join(
        '',
      )}</ul>${s.note ? `<p class="small" style="margin:8px 0 0">${esc(s.note)}</p>` : ''}${s.src === 'Log' ? `<button type="button" class="link" data-edit="${esc(s.date)}" data-day="${esc(s.day)}">Edit this session</button>` : ''}</div></details>`;
  };
  // This week shows every day, with what the plan has for the ones not logged. An earlier week was made with
  // whatever the plan was then, so it only shows what was done.
  const idle = (d, i) => {
    const away = travelOn(d),
      p = away ? 'Away' : tpl.days[i].name,
      none = away || p === 'Rest';
    return `<div class="fold day flat ${d === today ? 'now' : ''}"><span class="dd">${WD[i]}</span><span class="fl">${esc(p)}${d === today ? ' (today)' : ''}</span><span class="small">${none ? '–' : d < today ? 'Not logged' : 'Planned'}</span></div>`;
  };
  $('#w-sess').innerHTML = cur
    ? WD.map((w, i) => {
        const d = add(m, i),
          ss = list.filter((s) => s.date === d);
        return ss.length ? ss.map(logged).join('') : idle(d, i);
      }).join('')
    : list.map(logged).join('') || '<p class="small" style="margin:0">No sessions logged this week.</p>';
  const [lo, hi] = BANDS[cfg.phase] || BANDS.Cut;
  const v = volume(list),
    by = planBy(m),
    pv = planVol(),
    few = MUS.filter((x) => tooFew(v[x], by[x]));
  $('#w-band').textContent = `Target ${lo}–${hi} · Scale 0–${volTop(v, pv)}`;
  $('#w-key').innerHTML =
    `<span><i></i>Done</span><span><i class="band"></i>${lo}–${hi} target</span><span><i class="pl"></i>Planned</span>`;
  $('#w-vol').innerHTML = volRows(v, pv, by, cur && !travelOn(today));
  $('#w-q').textContent = few.length
    ? `Behind${cur ? ' so far' : ''}: ${few.join(', ')}.`
    : MUS.some((x) => by[x])
      ? `Nothing ${cur ? 'is behind so far' : 'was behind'}.`
      : '';
  renderBackup();
  const f = +(ls('fails') || 0);
  $('#b-msg').textContent = f ? f + ' sync retries on this phone so far.' : '';
}
/** The state of the backup that runs by itself, or the age of the last downloaded file when there is none. */
function renderBackup() {
  const lb = ls('lastBackup'),
    days = lb ? Math.floor((pd(today) - pd(lb)) / 864e5) : null,
    on = standalone && saStatus && saStatus.state !== 'off';
  if (on) {
    const v = syncLine(saStatus);
    $('#b-last').innerHTML =
      `<span class="${v.cls === 'red' ? 'warn' : ''}">${esc(v.tag || v.today || 'Backed up')}</span>`;
    return;
  }
  $('#b-last').innerHTML =
    days == null
      ? '<span class="warn">No backup yet</span>'
      : days > 30
        ? `<span class="warn">Last backup ${days} days ago</span>`
        : 'Last backup ' + esc(short(lb));
}
let dl = null;
const csvq = (v) => {
  v = String(v ?? '');
  return /[",\n]/.test(v) ? '"' + v.replace(/"/g, '""') + '"' : v;
};
async function backup(kind) {
  const m = $('#b-msg');
  dl = dl || (await use('downloads'));
  if (!dl) {
    m.textContent = 'Downloads are not available in this view. Open the page on claude.ai in a browser.';
    return;
  }
  let data, fn;
  if (kind === 'csv') {
    const rows = [
      [
        'date',
        'session',
        'gym',
        'source',
        'exercise',
        'set',
        'kg',
        'reps',
        'left',
        'right',
        'muscle_credit',
        'note',
      ],
    ];
    for (const s of allSessions())
      for (const it of s.items) {
        if (it.cardio) {
          rows.push(
            [
              s.date,
              s.day,
              s.gym,
              s.src,
              it.ex,
              '',
              it.cardio.min ?? '',
              '',
              it.cardio.hr ?? '',
              '',
              '',
              '',
              cardioTxt(it.cardio),
            ].map(csvq),
          );
          continue;
        }
        const mc = Object.entries(info(it.ex).m || {})
          .map(([k, v]) => k + ' ' + v)
          .join('; ');
        (it.sets || []).forEach((x, j) =>
          rows.push(
            [
              s.date,
              s.day,
              s.gym,
              s.src,
              it.ex,
              j + 1,
              x.kg,
              x.reps,
              x.l ?? '',
              x.r ?? '',
              mc,
              j ? '' : it.note || s.note || '',
            ].map(csvq),
          ),
        );
      }
    data = rows.map((r) => r.join(',')).join('\n');
    fn = 'training-log-' + today + '.csv';
  } else {
    data = JSON.stringify(
      {
        exported: new Date().toISOString(),
        config: { tpl, ...cfg },
        sessions: Object.values(sessions),
        setups,
        vo2,
        reviews,
        ...(standalone ? { body: bodyBackup() } : {}),
      },
      null,
      1,
    );
    fn = 'training-log-' + today + '.json';
  }
  try {
    await dl.save({ filename: fn, data });
    ls('lastBackup', today);
    m.textContent = 'Saved ' + fn;
    renderWeek();
  } catch (e) {
    m.textContent =
      e?.code === 'declined' ? 'Download cancelled.' : 'Download failed (' + (e?.code || 'error') + ').';
  }
}
$('#b-csv').addEventListener('click', () => backup('csv'));
$('#b-json').addEventListener('click', () => backup('json'));
// Restore from a JSON backup made by the button above (standalone app only).
let restoreData = null;
function readBackup(text) {
  const j = JSON.parse(text),
    list = (Array.isArray(j.sessions) ? j.sessions : []).filter(
      (x) =>
        x && typeof x.id === 'string' && /^\d{4}-\d\d-\d\d$/.test(x.date || '') && Array.isArray(x.items),
    );
  const body = j.body && typeof j.body === 'object' ? j.body : null;
  if (!list.length && !j.config && !j.setups && !body) throw new Error('empty');
  return {
    sessions: list,
    setups: j.setups && typeof j.setups === 'object' ? j.setups : {},
    config: j.config && typeof j.config === 'object' ? j.config : null,
    vo2: Array.isArray(j.vo2) ? j.vo2 : null,
    reviews: j.reviews && typeof j.reviews === 'object' ? j.reviews : {},
    body,
  };
}
$('#b-rest').addEventListener('click', () => $('#b-restf').click());
$('#b-restf').addEventListener('change', async (e) => {
  const f = e.target.files[0];
  e.target.value = '';
  if (!f) return;
  const m = $('#b-msg');
  try {
    restoreData = readBackup(await f.text());
  } catch (err) {
    restoreData = null;
    $('#b-restc').hidden = true;
    m.textContent = 'That file is not a backup from this app.';
    return;
  }
  const d = restoreData.sessions.map((x) => x.date).sort(),
    clash = restoreData.sessions.filter((x) => sessions[x.id]).length;
  m.textContent = '';
  $('#b-restx').textContent =
    `${f.name}: ${restoreData.sessions.length} sessions` +
    (d.length ? ` from ${dated(d[0])} to ${dated(d.at(-1))}` : '') +
    (restoreData.config ? ', plus the plan and settings' : '') +
    (restoreData.body && standalone ? ', plus the body log' : '') +
    '. ' +
    (clash ? `${clash} of them replace a session already here. ` : '') +
    'Sessions that are only on this device stay.';
  $('#b-restc').hidden = false;
  $('#b-fold').open = true;
});
$('#b-restno').addEventListener('click', () => {
  restoreData = null;
  $('#b-restc').hidden = true;
});
$('#b-restgo').addEventListener('click', async () => {
  const r = restoreData,
    m = $('#b-msg');
  if (!r || !db) return;
  restoreData = null;
  $('#b-restc').hidden = true;
  try {
    for (const x of r.sessions) {
      const d = { ...x };
      delete d.id;
      delete d.src;
      await db.collection('sessions').doc(x.id).set(d);
    }
    for (const [k, v] of Object.entries(r.setups)) await db.collection('setups').doc(k).set(v);
    for (const [k, v] of Object.entries(r.reviews)) await db.collection('reviews').doc(k).set(v);
    if (r.config) await db.doc('config/main').set(r.config);
    if (r.vo2) await db.doc('config/vo2').set({ list: r.vo2, t: Date.now() });
    const nb = r.body && standalone ? await restoreBody(db, r.body) : 0;
    m.textContent = `Restored ${r.sessions.length} sessions` + (nb ? ` and ${nb} body log entries.` : '.');
  } catch (err) {
    m.textContent = 'Restore stopped part way (' + (err?.message || 'error') + '). Run it again.';
  }
});
$('#w-strip').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-d]');
  if (b) openDay(b.dataset.d, b.dataset.day || null);
});
$('#w-sess').addEventListener(
  'toggle',
  (e) => (e.target.open ? openSess.add(e.target.dataset.k) : openSess.delete(e.target.dataset.k)),
  true,
);
$('#w-sess').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-edit]');
  if (b) openDay(b.dataset.edit, b.dataset.day);
});
$('#w-trv').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  if (b.dataset.tv === 'on') setTravel({ on: true, from: today, to: '' });
  else if (b.dataset.tv === 'off') setTravel({ on: false });
  else if (b.dataset.tk) {
    kit = b.dataset.tk;
    setTravel({ kit });
  }
});
$('#w-trv').addEventListener('change', (e) => {
  if (e.target.id === 'w-trvto') {
    const v = e.target.value;
    setTravel({ to: v && v > today ? add(v, -1) : v ? today : '' });
  }
});
$('#w-prev').onclick = () => {
  wk = add(wk, -7);
  renderWeek();
};
$('#w-next').onclick = () => {
  if (wk < monday(today)) {
    wk = add(wk, 7);
    renderWeek();
  }
};
$('#w-copy').addEventListener('click', async () => {
  const list = weekSessions(wk),
    v = volume(list);
  const t =
    `Training week of ${wk} (${cfg.phase}): ${weekCount(wk)} sessions\n` +
    list
      .map(
        (s) =>
          `${s.date} ${s.day}${s.gym ? ' @' + s.gym : ''}: ` +
          s.items
            .filter((i) => i.sets?.length || i.cardio)
            .map((i) => i.ex + ' ' + (i.cardio ? cardioTxt(i.cardio) : i.sets.map(setTxt).join(', ')))
            .join('; ') +
          (s.note ? ` | note: ${s.note}` : ''),
      )
      .join('\n') +
    '\nSets per muscle: ' +
    MUS.map((m) => m + ' ' + fmt(v[m], 2)).join(', ');
  try {
    await navigator.clipboard.writeText(t);
    $('#w-copyt').textContent = 'Copied';
  } catch (e) {
    $('#w-copyt').textContent = 'Copy blocked here';
  }
  setTimeout(() => {
    $('#w-copyt').textContent = 'Copy week summary';
  }, 2000);
});

// ---------- Progress ----------
function series(ex, g) {
  return allSessions()
    .filter((s) => (g === 'Steel' ? s.gym === 'Steel' : s.gym !== 'Hotel'))
    .map((s) => {
      const it = s.items.find((i) => i.ex === ex && i.sets?.length);
      return it ? { date: s.date, v: bestE(it.sets), gym: s.gym } : null;
    })
    .filter((x) => x && x.v);
}
function chg(sr) {
  const a = sr.filter((x) => x.date > add(today, -28)).map((x) => x.v),
    b = sr.filter((x) => x.date > add(today, -56) && x.date <= add(today, -28)).map((x) => x.v);
  return a.length && b.length
    ? { a: mean(a), p: (mean(a) / mean(b) - 1) * 100 }
    : { a: a.length ? mean(a) : null, p: null };
}
/** The shape of the last 6 months, beside the number it belongs to. Each point is the mean of three sessions. */
function spark(svg, list) {
  if (list.length < 2) return;
  const p = list.map((q, i) => ({
    date: q.date,
    v: mean(list.slice(Math.max(0, i - 2), i + 1).map((s) => s.v)),
  }));
  const W = 46,
    H = 24,
    t0 = pd(add(today, -182)).getTime(),
    t1 = pd(today).getTime(),
    vs = p.map((q) => q.v),
    lo = Math.min(...vs),
    hi = Math.max(...vs),
    x = (d) => 2 + ((pd(d).getTime() - t0) / (t1 - t0)) * (W - 4),
    y = (v) => (hi === lo ? H / 2 : H - 3 - ((v - lo) / (hi - lo)) * (H - 6));
  svg.innerHTML = `<polyline points="${p.map((q) => x(q.date) + ',' + y(q.v)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2" stroke-linejoin="round" stroke-linecap="round"/>`;
}
/** One line over time with the last point marked. The ends are written under it. */
function chart(svg, p) {
  const W = svg.clientWidth,
    H = svg.clientHeight;
  if (!W) return;
  if (!p.length) {
    svg.innerHTML = '<text x="4" y="24" font-size="14" fill="var(--mute)">No sets with a load yet.</text>';
    return;
  }
  const t0 = pd(p[0].date).getTime(),
    t1 = pd(p.at(-1).date).getTime(),
    vs = p.map((q) => q.v),
    lo = Math.floor(Math.min(...vs) * 0.97),
    hi = Math.ceil(Math.max(...vs) * 1.02),
    L = 34,
    R = 8,
    T = 8,
    B = 8,
    x = (d) => (t1 === t0 ? W - R : L + 4 + ((pd(d).getTime() - t0) / (t1 - t0)) * (W - L - R - 4)),
    y = (v) => T + ((hi - v) / (hi - lo || 1)) * (H - T - B),
    end = p.at(-1);
  svg.innerHTML =
    gridlines([hi, (hi + lo) / 2, lo], L, W - R, y) +
    `<polyline points="${p.map((q) => x(q.date) + ',' + y(q.v)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="2" stroke-linejoin="round"/><circle cx="${x(end.date)}" cy="${y(end.v)}" r="4.5" fill="var(--blue)"/>`;
}
// Two anchor lifts down more than 5% against the prior four weeks: the sign that a cut is costing muscle.
function leanLoss() {
  const cs = ANCH.map((a) => chg(series(a, anchGym))).filter((c) => c.p != null);
  return cs.length >= 2 && cs.filter((c) => c.p < -5).length >= 2;
}
function renderProgress() {
  renderCardio();
  $('#p-gymf').innerHTML = ['All', 'Steel']
    .map(
      (g) =>
        `<button type="button" aria-pressed="${g === anchGym}">${g === 'All' ? 'No hotels' : 'Steel only'}</button>`,
    )
    .join('');
  const S = ANCH.map((a) => series(a, anchGym));
  // One verdict per lift, the same one as in Plan lifts and on the Today card. The 4-week averages only serve
  // the lean-loss check below the cards.
  const cs = S.map(chg);
  $('#p-anch').innerHTML = ANCH.map((a, k) => {
    const st = liftStatus(a, 'Steel');
    return `<div><span>${esc(a)}</span><svg data-k="${k}" viewBox="0 0 46 24" role="img" aria-label="${esc(a)}, the last 6 months"></svg><span class="big num">${cs[k].a == null ? '–' : fmt(cs[k].a) + ' kg'}</span>${st ? `<span class="tag plain ${st.c}">${esc(st.tag)}</span>` : '<span class="small">too few</span>'}</div>`;
  }).join('');
  {
    // Names only: a second percentage beside the verdict above read as a second verdict.
    const seen = ANCH.filter((a, k) => cs[k].p != null),
      down = ANCH.filter((a, k) => cs[k].p != null && cs[k].p < -5);
    $('#p-lean').textContent =
      'Muscle-loss check, the last 4 weeks against the 4 before: ' +
      (seen.length < 2
        ? 'not enough sessions yet.'
        : (down.length ? down.join(' and ') : 'no anchor lift') +
          (down.length > 1 ? ' are' : ' is') +
          ' down more than 5%. Two or more is the flag.');
  }
  document.querySelectorAll('#p-anch svg').forEach((sv) =>
    spark(
      sv,
      S[+sv.dataset.k].filter((q) => q.date >= add(today, -182)),
    ),
  );
  $('#p-sub').textContent = leanLoss() ? 'Two anchors down more than 5%' : '';
  renderOut();
  const freq = {};
  for (const s of allSessions())
    for (const i of s.items) if (i.sets?.length) freq[i.ex] = (freq[i.ex] || 0) + 1;
  const names = Object.keys(freq).sort((a, b) => freq[b] - freq[a]);
  if (!pex || !freq[pex]) pex = names.includes('Smith incline press') ? 'Smith incline press' : names[0];
  const pl = [...new Set(tpl.days.flatMap((d) => d.items.map((i) => i.ex)))].filter((x) => !info(x).c),
    ord = { down: 0, stall: 1, hold: 2, up: 3 };
  $('#p-lifts').innerHTML =
    pl
      .map((x) => ({ x, st: liftStatus(x, 'Steel') }))
      .sort((a, b) => (a.st ? ord[a.st.k] : 9) - (b.st ? ord[b.st.k] : 9))
      .map(
        ({ x, st }) =>
          `<li><button type="button" data-ex="${esc(x)}" aria-pressed="${x === pex}" aria-label="${esc(x)}: ${esc(st ? st.tag : 'not enough history')}. Show history"><span>${esc(x)}</span>${st ? `<span class="tag ${st.c}">${esc(st.tag)}</span>` : '<span class="small">under 3 sessions in 12 weeks</span>'}</button></li>`,
      )
      .join('') || '<li class="small">No lifts in the plan.</li>';
  $('#p-liftnote').textContent =
    'Best set of each of the last 3 sessions in the past 12 weeks, at Steel when there are 3 there, hotel gyms left out. Bodyweight lifts count about 80 kg of you plus any added load. ' +
    (cfg.phase === 'Cut'
      ? 'On a cut, holding is the target. Down more than 5% is the flag.'
      : 'No gain across 3 sessions counts as stalled.');
  $('#p-hist').hidden = !names.length;
  $('#p-ex').innerHTML = names
    .map((n) => `<option ${n === pex ? 'selected' : ''}>${esc(n)}</option>`)
    .join('');
  const rows = allSessions()
    .map((s) => ({ s, it: s.items.find((i) => i.ex === pex && i.sets?.length) }))
    .filter((x) => x.it)
    .reverse();
  const sr = rows
    .map((x) => ({ date: x.s.date, v: bestE(x.it.sets) }))
    .filter((x) => x.v)
    .reverse();
  chart($('#p-echart'), sr);
  $('#p-ends').innerHTML = sr.length
    ? `<span>${sr.length > 1 ? `${fmt(sr[0].v)} kg, ${esc(dated(sr[0].date))}` : ''}</span><b>${fmt(sr.at(-1).v)} kg, ${esc(short(sr.at(-1).date))}</b>`
    : '';
  const st = pex ? liftStatus(pex, 'Steel') : null;
  $('#p-last').innerHTML = rows.length
    ? `<span class="small">${esc(short(rows[0].s.date))}:</span> ${rows[0].it.sets.map((x) => esc(setTxt(x))).join(', ')}` +
      (st
        ? `<div class="small">${esc(st.tag)}. Best sets: ${st.runs.map((q) => `<span class="nb">${esc(short(q.date))} ${esc(setTxt(q.top))}</span>`).join(' → ')}</div>`
        : '')
    : '';
  $('#p-alls').hidden = !rows.length;
  $('#p-list').innerHTML =
    rows
      .slice(0, 25)
      .map(
        ({ s, it }) =>
          `<li><div class="row"><span>${esc(dated(s.date))}${s.gym ? ' · ' + esc(s.gym) : ''}</span><span class="small">best e1RM ${fmt(bestE(it.sets))}</span></div><span class="num">${it.sets.map((x) => esc(setTxt(x))).join(', ')}</span>${it.note ? '<div class="small">' + esc(it.note) + '</div>' : ''}</li>`,
      )
      .join('') || '<li class="small">No history yet.</li>';
}

// ---------- What stands out: patterns the app finds and tests by itself ----------
let outKey = '',
  out = null,
  // What Claude made of a pattern, by its sentence. Kept until the app closes.
  why = {},
  whyBusy = '';
/** Worked out again only when something was logged: Progress is redrawn often. */
function standsOut() {
  const b = standalone ? bodyDaily() : null,
    S = allSessions().filter((s) => s.date <= today && hasSets(s)),
    key = [today, S.length, S.reduce((a, s) => (s.saved > a ? s.saved : a), ''), b?.version].join('|');
  if (key !== outKey) {
    outKey = key;
    out = patterns({
      today,
      sessions: S.map((s) => ({ ...s, skip: s.gym === 'Hotel' })),
      sleep: b?.sleep,
      kcal: b?.kcal,
      steps: b?.steps,
    });
  }
  return out;
}
/** Whether the coach may read the Body tab. Off until it is switched on, and never inside Claude. */
const seesBody = () => standalone && isOn('body');
function renderOut() {
  const { found, waiting } = standsOut(),
    // The Body tab is not there inside Claude, so its questions are not either.
    wait = waiting.filter((w) => standalone || ['gap', 'vol'].includes(w.key));
  $('#p-outl').innerHTML =
    found
      .map((x) => {
        const w = why[x.text],
          ask =
            !sample || w
              ? ''
              : x.body && !seesBody()
                ? '<button type="button" class="link" data-act="bodysw">To ask the coach about this, switch on Body data in Settings</button>'
                : `<button type="button" data-act="why" data-key="${x.key}" ${whyBusy ? 'disabled' : ''}>${whyBusy === x.key ? 'Asking the coach…' : 'Ask the coach why'}</button>`;
        return `<div class="find"><p><span class="tag ${x.level === 'clear' ? 'green' : 'amber'}">${x.level === 'clear' ? 'Clear' : 'Early sign'}</span> ${esc(x.text)}</p>${w ? `<p class="why">${esc(w)}</p>` : ''}${ask}</div>`;
      })
      .join('') ||
    `<p>${wait.length === 5 || (!standalone && wait.length === 2) ? 'Not enough sessions yet.' : 'Nothing stands out in the last 6 months. That is the usual result.'}</p>`;
  $('#p-outw').textContent = wait.length
    ? `Too early to tell for ${wait.map((w) => `${w.name} (${w.have} of ${ENOUGH} sessions)`).join(', ')}.`
    : '';
  $('#p-outw').hidden = !wait.length;
}
async function askWhy(key) {
  const x = out?.found.find((y) => y.key === key);
  if (!x || whyBusy || !sample || (x.body && !seesBody())) return;
  whyBusy = key;
  $('#p-outm').textContent = '';
  renderOut();
  try {
    const r = await sample(
      [{ role: 'user', content: coachPrompt(coachCtx(), explainTask(x)) }],
      forTask('explain', { cache: false }),
    );
    if (r?.text?.trim()) why[x.text] = r.text.trim();
    else $('#p-outm').textContent = 'No answer came back. Try again.';
  } catch (e) {
    $('#p-outm').textContent = coachErr(e);
  }
  whyBusy = '';
  if (view === 'progress') renderOut();
}
$('#p-outl').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (b?.dataset.act === 'why') askWhy(b.dataset.key);
  if (b?.dataset.act === 'bodysw') toSettings();
});
$('#p-gymf').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  anchGym = b.textContent === 'No hotels' ? 'All' : 'Steel';
  renderProgress();
});
$('#p-ex').addEventListener('change', (e) => {
  pex = e.target.value;
  renderProgress();
});
$('#p-lifts').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-ex]');
  if (!b) return;
  pex = b.dataset.ex;
  renderProgress();
  $('#p-hist').scrollIntoView({
    block: 'start',
    behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'auto' : 'smooth',
  });
});

// ---------- Plan ----------
// Edits wait for Save, and are kept on this phone until then.
const SET_F = {
  '#s-phase': 'phase',
  '#s-name': 'name',
  '#s-mid': 'midDexa',
  '#s-end': 'endDexa',
  '#s-rest': 'rest',
};
let ptpl = typedOf('plan')?.tpl || null,
  pset = typedOf('plan')?.set || {};
const planDirty = () => typedOf('plan') != null;
// Days left open on the Plan tab. It starts with today's.
let openDays = null,
  planT = 0;
/** The line under the title: a note while nothing waits, the tag and the two buttons while an edit does. */
function planBar(msg = '', cls = 'amber') {
  const wait = planDirty();
  clearTimeout(planT);
  $('#pl-bar').classList.toggle('wait', wait);
  $('#pl-undo').hidden = $('#pl-save').hidden = !wait;
  $('#pl-hint').hidden = wait || !!msg;
  $('#pl-msg').textContent = msg || (wait ? 'Unsaved changes' : '');
  $('#pl-msg').className = 'tag ' + (msg ? cls : 'amber');
  if (msg && !wait) planT = setTimeout(planBar, 6000);
}
function planEdited() {
  keepTyped('plan', { tpl: ptpl, set: pset });
  planBar();
}
function planClean(msg) {
  keepTyped('plan', null);
  ptpl = null;
  pset = {};
  planBar(msg, 'green');
}
/** What a closed row of the Plan tab says about its inside. */
function planValues() {
  const val = (k) => pset[k] ?? cfg[k] ?? '',
    v = planVol(ptpl),
    few = MUS.filter((m) => tooFew(v[m]));
  $('#s-phv').textContent = val('name') || val('phase');
  $('#s-rsv').textContent = `${val('rest') || 120} seconds, ${sigNow()}`;
  $('#pl-volv').textContent = few.length ? `${few.length} under target` : 'All in target';
  $('#pl-vol').innerHTML = volRows(v);
}
const daySets = (d) => d.items.reduce((a, it) => a + (info(it.ex).c ? 0 : +it.sets || 0), 0);
const BIN =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M4 7h16M9 7V4h6v3M6 7l1 13h10l1-13M10 11v5M14 11v5"/></svg>';
const LINK =
  '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M10 7H7a5 5 0 0 0 0 10h3M14 7h3a5 5 0 0 1 0 10h-3M8.5 12h7"/></svg>';
function renderPlan() {
  if (!ptpl) ptpl = structuredClone(tpl);
  if (planDirty() !== $('#pl-bar').classList.contains('wait') || !$('#pl-msg').textContent) planBar();
  openDays ??= new Set([(pd(today).getDay() + 6) % 7]);
  $('#pl-days').innerHTML = ptpl.days
    .map(
      (
        d,
        i,
      ) => `<details class="fold day pday" data-d="${i}" ${openDays.has(i) ? 'open' : ''}><summary><span class="dd">${WD[i]}</span><span class="fl">${esc(d.name)}</span><span class="num">${plural(daySets(d), 'set')}</span></summary><div>
    <label class="dn">Session name<input data-f="name" value="${esc(d.name)}"></label>
    ${d.items.map((it, j) => `<div class="it" data-j="${j}"><div class="ex1"><select data-f="ex" aria-label="Exercise">${LIB[it.ex] ? '' : `<option selected>${esc(it.ex)}</option>`}${exByMuscle(it.ex)}</select><label class="rp"><input data-f="r" value="${esc(it.r)}" aria-label="Rep range of ${esc(it.ex)}">reps</label><button type="button" data-act="rm" aria-label="Remove ${esc(it.ex)}">${BIN}</button></div><div class="pst"><button type="button" data-act="pdec" aria-label="One less set of ${esc(it.ex)}">−</button><span>${plural(+it.sets || 0, 'set')}</span><button type="button" data-act="pinc" aria-label="One more set of ${esc(it.ex)}">+</button></div><button type="button" data-act="ss" aria-pressed="${!!it.ss}" aria-label="Superset ${esc(it.ex)} with the next exercise" ${j === d.items.length - 1 ? 'disabled' : ''}>${LINK}Superset</button></div>`).join('')}
    <button type="button" class="add" data-act="add">+ Add exercise</button></div></details>`,
    )
    .join('');
  for (const [id, k] of Object.entries(SET_F)) $(id).value = pset[k] ?? cfg[k] ?? '';
  renderSig();
  renderSwitches();
  planValues();
}
// ---------- quick switches ----------
/** Each one is a plain sentence of what happens while it is on. The last two need the coach's own key. */
const SW = [
  ['fold', 'Fold lifts still to come', 'Today shows the next lift in full and the rest on one line each.'],
  ['motion', 'Icon motion', 'Small movements when you tap a tab or finish a lift.'],
  [
    'review',
    'Write the Monday review by itself',
    'Last week, once a week, the first time the app is open and online. Needs the coach key.',
  ],
  [
    'body',
    'Let the coach see Body data',
    'Sends weekly averages of weight, sleep, steps and food, and your scans, to Claude with each question and review. Anthropic keeps requests for 30 days.',
  ],
];
function renderSwitches() {
  $('#s-sw').innerHTML = SW.filter(([k]) => standalone || k === 'fold' || k === 'motion')
    .map(
      ([k, name, what]) =>
        `<button type="button" class="qrow sw" role="switch" data-k="${k}" aria-checked="${isOn(k)}"><span><b>${name}</b><span class="small">${what}</span></span><i aria-hidden="true"></i></button>`,
    )
    .join('');
  const u = standalone ? aiUse() : null,
    el = $('#s-cost');
  el.hidden = !u || !(sample || u.calls);
  if (!u) return;
  const of = (k) => u.by[k] || 0,
    usd = (v) => '$' + v.toFixed(2);
  el.textContent = u.calls
    ? `Claude this month on this device: about ${usd(u.cost)} for ${plural(u.calls, 'request')} (reviews ${usd(of('review'))}, questions ${usd(of('ask') + of('explain'))}, photos ${usd(of('photos'))}).` +
      (u.safe ? ` The older model answered ${u.safe} of them.` : '')
    : 'Claude this month on this device: nothing yet.';
}
function still() {
  document.documentElement.classList.toggle('still', !isOn('motion'));
}
still();
$('#s-sw').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-k]');
  if (!b) return;
  const on = flip(b.dataset.k);
  b.setAttribute('aria-checked', on);
  still();
  // Earlier answers may quote Body numbers and would go along with the next question.
  if (b.dataset.k === 'body') clearCoach();
  if (b.dataset.k === 'review' && on) autoSoon();
});
function toSettings() {
  location.hash = '#plan';
  requestAnimationFrame(() =>
    requestAnimationFrame(() => $('#s-title').scrollIntoView({ block: 'start', behavior: 'instant' })),
  );
}
$('#pl-days').addEventListener(
  'toggle',
  (e) => (e.target.open ? openDays.add(+e.target.dataset.d) : openDays.delete(+e.target.dataset.d)),
  true,
);
$('#pl-days').addEventListener('input', (e) => {
  const d = e.target.closest('[data-d]'),
    j = e.target.closest('[data-j]'),
    f = e.target.dataset.f;
  if (!d || !f) return;
  const day = ptpl.days[+d.dataset.d];
  if (f === 'name') {
    day.name = e.target.value.trim() || 'Session';
    d.querySelector('.fl').textContent = day.name;
  } else if (j) {
    const it = day.items[+j.dataset.j];
    if (f === 'sets') it.sets = num(e.target.value) ?? 0;
    else if (f === 'ex') {
      it.ex = e.target.value;
      it.r = (info(it.ex).r || [8, 12]).join('-');
    } else it[f] = e.target.value.trim();
  }
  planEdited();
  planValues();
  if (f === 'ex') renderPlan();
});
$('#pl-days').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-act]');
  if (!b) return;
  const day = ptpl.days[+b.closest('[data-d]').dataset.d],
    // The same button after the redraw, so a keyboard or a screen reader keeps its place.
    at = b.dataset.act !== 'rm' && [...$('#pl-days').querySelectorAll('button[data-act]')].indexOf(b);
  if (b.dataset.act === 'add') day.items.push({ ex: 'Leg extension', sets: 2, r: '10-15' });
  else if (b.dataset.act === 'pinc' || b.dataset.act === 'pdec') {
    const it = day.items[+b.closest('[data-j]').dataset.j];
    it.sets = Math.max(1, (+it.sets || 2) + (b.dataset.act === 'pinc' ? 1 : -1));
  } else if (b.dataset.act === 'ss') {
    const it = day.items[+b.closest('[data-j]').dataset.j];
    if (it.ss) delete it.ss;
    else it.ss = 1;
  } else {
    const j = +b.closest('[data-j]').dataset.j,
      [gone] = day.items.splice(j, 1);
    toast(gone.ex + ' removed', () => {
      // The plan may have been discarded or replaced since.
      if (!ptpl?.days.includes(day)) return;
      day.items.splice(j, 0, gone);
      planEdited();
      renderPlan();
    });
  }
  planEdited();
  renderPlan();
  if (b.dataset.act === 'pinc' || b.dataset.act === 'pdec' || b.dataset.act === 'ss')
    $('#pl-days').querySelectorAll('button[data-act]')[at]?.focus({ preventScroll: true });
});
$('#pl-reset').addEventListener('click', () => {
  ptpl = structuredClone(DEF_TPL);
  planEdited();
  renderPlan();
  toast('Default plan loaded. Save to keep it.');
});
for (const [id, k] of Object.entries(SET_F))
  $(id).addEventListener('input', (e) => {
    pset[k] = e.target.value;
    planEdited();
    planValues();
  });
$('#pl-undo').addEventListener('click', () => {
  planClean('Changes discarded');
  renderPlan();
});
$('#pl-save').addEventListener('click', async () => {
  if (!db) {
    planBar('Saving is not available in this view', 'red');
    return;
  }
  const c = {
      ...cfg,
      phase: $('#s-phase').value,
      name: $('#s-name').value.trim() || $('#s-phase').value,
      midDexa: $('#s-mid').value || '',
      endDexa: $('#s-end').value || '',
      rest: num($('#s-rest').value) || 120,
      travel: cfg.travel || null,
    },
    t = structuredClone(ptpl);
  try {
    await db.doc('config/main').set({ tpl: t, ...c });
    tpl = t;
    cfg = c;
    planClean('Saved');
    renderPlan();
    draft = null;
  } catch (e) {
    planBar('Not saved (' + (e?.code || 'error') + ')', 'red');
  }
});

// ---------- voice entry ----------
function heard(i, text) {
  if (!draft?.items[i]) return;
  const it = draft.items[i],
    I = info(it.ex),
    p = parseSpoken(text, !!I.u),
    said = String(text).trim().slice(0, 60);
  if (!p) {
    toast('Heard "' + said + '". Say load then reps, like 54 for 6.');
    return;
  }
  const e = entOf(it, i);
  if (p.kg != null) e.kg = p.kg;
  if (I.u) {
    e.l = p.l;
    e.r = p.r;
  } else e.reps = p.reps;
  stopHearing();
  renderToday();
  toast(
    'Heard ' +
      (e.kg ? fmt(e.kg) + ' kg × ' : 'bodyweight × ') +
      (I.u ? 'L' + e.l + ' R' + e.r : e.reps) +
      '. Tap Log to save.',
  );
}
startAdding({ use, say: (t) => toast(t) });

// ---------- Coach: asks Claude with this log as context ----------
let sample,
  cMsgs = [],
  // Photos that go with the next question.
  cPics = [],
  cCtx = '',
  cBusy = false,
  cAbort = null,
  reviews = {};
const CQ = [
  'Review this week against the plan',
  'What should I aim for in my next session?',
  'Which lifts are stalling, and what should change?',
  'Am I above the floor and in range for every muscle?',
];
const sessLine = (s) =>
  `${s.date}${s.day && s.day !== s.date ? ' ' + s.day : ''}${s.gym ? ' @' + s.gym : ''}: ` +
  s.items
    .filter((i) => i.sets?.length || i.cardio)
    .map(
      (i) =>
        i.ex +
        ' ' +
        (i.cardio ? cardioTxt(i.cardio) : i.sets.map(setTxt).join(', ')) +
        (i.on ? ' (on ' + i.on + ')' : '') +
        (i.note ? ' [' + i.note + ']' : ''),
    )
    .join('; ') +
  (s.note ? ` | note: ${s.note}` : '');
/** Reviews that may go to Claude: one written with Body data in it stays here while that switch is off. */
const openReviews = () => Object.values(reviews).filter((r) => !r.body || seesBody());
function coachCtx() {
  const [lo, hi] = BANDS[cfg.phase] || BANDS.Cut,
    wks = (d) => (d ? Math.ceil((pd(d) - pd(today)) / (7 * 864e5)) : null),
    m0 = monday(today),
    L = [];
  L.push(
    `Today is ${today} (${WD[(pd(today).getDay() + 6) % 7]}). Phase: ${cfg.name} (${cfg.phase}). Target ${lo} to ${hi} weekly sets per muscle in this phase.` +
      (cfg.midDexa ? ` Mid DEXA ${cfg.midDexa} (in ${wks(cfg.midDexa)} wk).` : '') +
      (cfg.endDexa ? ` End DEXA ${cfg.endDexa} (in ${wks(cfg.endDexa)} wk).` : ''),
  );
  if (travelOn())
    L.push(
      'Travel mode is ON' +
        (trv().to ? ' until ' + trv().to : '') +
        ': each week away is the two minimum sessions (Min A, Min B) with ' +
        (trv().kit || 'Hotel gym') +
        ' equipment. The floor of 2 sessions still applies.',
    );
  L.push(
    'Weekly plan (sets x rep range):\n' +
      tpl.days
        .map(
          (d, i) =>
            WD[i] +
            ' ' +
            d.name +
            ': ' +
            (d.items
              .map((it) => it.ex + ' ' + it.sets + 'x' + it.r + (it.ss ? ' (superset with next)' : ''))
              .join('; ') || 'none'),
        )
        .join('\n'),
  );
  const pv = planVol();
  L.push('Planned weekly sets per muscle: ' + MUS.map((m) => m + ' ' + fmt(pv[m], 2)).join(', '));
  L.push(
    'Last 8 weeks, sessions and sets per muscle (week starting Monday):\n' +
      [7, 6, 5, 4, 3, 2, 1, 0]
        .map((i) => {
          const m = add(m0, -7 * i),
            v = volume(weekSessions(m));
          return (
            m +
            (i === 0 ? ' (this week, in progress)' : '') +
            ': ' +
            weekCount(m) +
            ' sessions; ' +
            MUS.map((x) => x + ' ' + fmt(v[x], 2)).join(', ')
          );
        })
        .join('\n'),
  );
  const gear = setupLines(setups);
  if (gear.length)
    L.push(
      'Equipment, by lift and gym, from his setup notes and photos. Loads on different machines do not compare one to one: a counterweight, the angle of the path or a pulley changes what the number means.\n' +
        gear.join('\n'),
    );
  const from = add(m0, -35);
  L.push(
    'Sessions since ' +
      from +
      ' (kg x reps; L/R are per-side reps):\n' +
      (allSessions()
        .filter((s) => s.date >= from && s.date <= today && hasSets(s))
        .map(sessLine)
        .join('\n') || 'none'),
  );
  L.push(
    'Anchor lifts, best-set e1RM (Epley) per session, last 12 weeks, hotel gyms excluded:\n' +
      ANCH.map(
        (a) =>
          a +
          ': ' +
          (series(a, 'All')
            .filter((q) => q.date >= add(today, -84))
            .map((q) => q.date.slice(5) + ' ' + fmt(q.v))
            .join(', ') || 'no data'),
      ).join('\n'),
  );
  L.push(
    'Cardio. VO2 max goal: ' +
      VO2GOAL +
      ' on a lab test. Readings (the Apple Watch reads about 6 lower than a lab for him, unconfirmed; use it for trend only): ' +
      (vo2
        .slice(-12)
        .map((q) => q.date + ' ' + q.src + ' ' + fmt(q.v))
        .join(', ') || 'none logged') +
      '.\nNorwegian 4x4 target peak HR ' +
      HR4.join(' to ') +
      ', Zone 2 target ' +
      HRZ2.join(' to ') +
      '. Cardio sessions, last 12 weeks: ' +
      (cardioList()
        .filter((q) => q.date >= add(today, -84))
        .map((q) => q.date + ' ' + q.ex + ' (' + cardioTxt(q.c) + ')')
        .join('; ') || 'none logged'),
  );
  {
    const rv = openReviews()
      .sort((a, b) => (a.week < b.week ? 1 : -1))
      .slice(0, 3);
    if (rv.length)
      L.push(
        'Your own earlier weekly reviews, newest first (follow up on what they asked for):\n' +
          rv.map((r) => 'Week of ' + r.week + ': ' + String(r.text || '').slice(0, 1400)).join('\n---\n'),
      );
  }
  if (seesBody()) L.push(bodyForCoach());
  const f = {};
  for (const s of allSessions())
    for (const it of s.items) if (it.sets?.length) f[it.ex] = (f[it.ex] || 0) + 1;
  L.push(
    'Exercises with history (sessions): ' +
      Object.entries(f)
        .filter(([, n]) => n >= 3)
        .sort((a, b) => b[1] - a[1])
        .map(([k, n]) => k + ' ' + n)
        .join(', '),
  );
  return L.join('\n\n');
}
/** Everything Claude gets in one message: the rules, the log and the question. */
const coachPrompt = (ctx, q) =>
  coachRules({ body: seesBody() }) + '\n\n=== HIS DATA ===\n' + ctx + '\n\n=== QUESTION ===\n' + q;
/** On its own the app picks the model by the job. Inside Claude, Claude does. */
const forTask = (task, o) => (standalone ? { ...o, task } : o);
const cTools = [
  {
    name: 'exercise_history',
    description:
      'Every logged session of one exercise (date, gym, sets as kg x reps, note), newest first, up to 25. Use the exact exercise name from the data.',
    inputSchema: { type: 'object', properties: { exercise: { type: 'string' } }, required: ['exercise'] },
    execute: ({ exercise }) => {
      const q = String(exercise || '')
          .toLowerCase()
          .trim(),
        all = allSessions(),
        names = [...new Set(all.flatMap((s) => s.items.map((i) => i.ex)))],
        nm = names.find((n) => n.toLowerCase() === q) || names.find((n) => n.toLowerCase().includes(q));
      if (!nm) throw new Error('No exercise with that name');
      return {
        exercise: nm,
        sessions: all
          .filter((s) => s.items.some((i) => i.ex === nm && i.sets?.length))
          .reverse()
          .slice(0, 25)
          .map((s) => {
            const it = s.items.find((i) => i.ex === nm && i.sets?.length);
            return (
              s.date +
              (s.gym ? ' @' + s.gym : '') +
              ': ' +
              it.sets.map(setTxt).join(', ') +
              (it.on ? ' (on ' + it.on + ')' : '') +
              (it.note ? ' [' + it.note + ']' : '')
            );
          }),
      };
    },
  },
];
/** Saved reviews as rows that open. What was open stays open. */
function reviewList(box, list, openWeek = '') {
  const open = new Set([...box.querySelectorAll('details[open]')].map((d) => d.dataset.wk));
  box.textContent = '';
  for (const r of list) {
    const d = document.createElement('details'),
      sm = document.createElement('summary'),
      tx = document.createElement('div');
    d.className = 'fold';
    d.dataset.wk = r.week;
    d.open = open.has(r.week) || r.week === openWeek;
    sm.append(Object.assign(document.createElement('span'), { className: 'fl' }));
    sm.firstChild.textContent = 'Week of ' + dated(r.week);
    tx.textContent = r.text || '';
    d.append(sm, tx);
    box.appendChild(d);
  }
}
/** A review that wrote itself and has not been looked at yet puts a dot on the Coach tab. */
const unseen = (r) => !!r?.auto && (ls('seenrev') || '') < r.week;
function seen(week) {
  if ((ls('seenrev') || '') < week) ls('seenrev', week);
  coachDot();
}
function coachDot() {
  const on = view !== 'coach' && Object.values(reviews).some(unseen);
  $('#tab-coach').classList.toggle('new', on);
  $('#tab-coach').setAttribute('aria-label', on ? 'Coach, new review' : 'Coach');
}
function renderCoach() {
  const ok = !!sample,
    wait = sample === undefined;
  $('#c-sub').textContent = wait ? 'Connecting…' : ok ? 'Answers from your log' : '';
  // A question that was asked has moved up, with its answer under it.
  $('#c-quick').innerHTML = ok
    ? CQ.filter((q) => !cMsgs.some((m) => m.content === q))
        .map((q) => `<button type="button" ${cBusy ? 'disabled' : ''}>${esc(q)}</button>`)
        .join('')
    : '';
  $('#c-revs').hidden = !ok;
  $('#c-foot').textContent =
    'The coach sees your plan, the last 8 weeks of sessions, weekly sets per muscle, the anchor lifts, cardio and its own saved reviews. ' +
    (seesBody()
      ? 'It also sees weekly averages of your weight, sleep, steps and food, and your scans. You can switch that off in Settings.'
      : 'It does not see your weight, food or scans' +
        (standalone ? '. You can switch that on in Settings.' : '; the Monday check-in covers those.'));
  {
    const m0 = monday(today),
      wks = (pd(today).getDay() + 6) % 7 < 3 ? [add(m0, -7), m0] : [m0, add(m0, -7)],
      rv = Object.values(reviews).sort((a, b) => (a.week < b.week ? 1 : -1)),
      fresh = rv[0]?.week >= add(m0, -7) ? rv[0] : null;
    $('#c-rev').innerHTML = ok
      ? wks
          .map((m, k) => {
            const verb = reviews[m] ? 'Redo' : 'Write',
              when = m === m0 ? 'this week so far' : 'last week',
              main = !k && !reviews[m];
            return `<button type="button" class="${main ? 'primary' : ''}" data-wk="${m}" ${cBusy || autoBusy ? 'disabled' : ''}>${k ? `${verb} ${when}` : `${verb} the review for ${when}`}</button>`;
          })
          .join('')
      : '';
    $('#c-auto').textContent = autoBusy
      ? 'Writing the review for last week. It takes a minute or two.'
      : autoMsg;
    // The newest review stands first, open until it has been read.
    reviewList($('#c-last'), fresh ? [fresh] : [], fresh && unseen(fresh) ? fresh.week : '');
    const older = rv.filter((r) => r !== fresh);
    $('#c-savedcard').hidden = !older.length;
    reviewList($('#c-saved'), older.slice(0, 26));
    if (fresh && view === 'coach') seen(fresh.week);
  }
  const log = $('#c-log');
  log.textContent = '';
  for (const m of cMsgs) {
    const d = document.createElement('div');
    d.className = m.role === 'user' ? 'cq' : 'ca' + (m.wait ? ' wait' : '');
    d.textContent = m.wait && !m.content ? 'Thinking…' : m.content;
    if (m.pics) d.append(thumbs(m.pics));
    log.appendChild(d);
  }
  $('#c-adds').hidden = !ok;
  $('#c-q').disabled = !ok;
  $('#c-ask').disabled = !ok || cBusy;
  $('#c-ask').textContent = cBusy ? 'Answering…' : 'Ask';
  $('#c-clear').hidden = !cMsgs.length;
  if (!ok && !wait)
    $('#c-msg').textContent = standalone
      ? 'The coach needs an Anthropic API key. Add one on the Plan tab under Coach key. Everything else works without it.'
      : 'The coach is not available in this view. Open the app on claude.ai while signed in.';
}
const COACH_ERR = {
  bad_key: 'The API key was not accepted. Check it on the Plan tab.',
  billing: 'The API key has no credit or no access to the model. Check your Anthropic account.',
  offline: 'No connection. The coach needs to be online.',
  busy: 'The coach is busy right now. Try again in a minute.',
  refused: 'No answer came back for that question. Try wording it differently.',
  not_granted: 'The coach needs your permission to ask Claude. Tap Ask and allow it.',
  rate_limited: 'Too many questions just now. Try again in a minute.',
};
const coachErr = (e) => COACH_ERR[e?.code] || 'No answer (' + (e?.code || 'error') + '). Try again.';
/** The lifts a review can leave a note for: the plan, and what was done since the week before. */
const reviewLifts = (week) => [
  ...new Set(
    [
      ...tpl.days.flatMap((d) => d.items),
      ...allSessions()
        .filter((s) => s.date >= add(week, -7) && s.date <= today)
        .flatMap((s) => s.items.filter((i) => i.sets?.length)),
    ]
      .map((i) => i.ex)
      .filter((x) => !info(x).c),
  ),
];
const taskFor = (week) =>
  reviewTask(week, {
    running: week === monday(today),
    before: openReviews()
      .filter((r) => r.week < week)
      .sort((a, b) => (a.week < b.week ? 1 : -1))[0],
    lifts: reviewLifts(week),
  });
/**
 * Keep a finished review, with what the app reads from it. Settles once it is stored.
 * @param {object} how
 * @param {boolean} how.body whether Body data went into the question, which the switch may no longer say
 * @param {boolean} [how.auto] it wrote itself
 */
async function keepReview(week, text, { body, auto }) {
  const doc = {
    week,
    made: new Date().toISOString(),
    ...(body ? { body: true } : {}),
    ...(auto ? { auto: true } : {}),
    ...readReview(text, reviewLifts(week)),
  };
  reviews[week] = doc;
  if (db) await db.collection('reviews').doc(week).set(doc);
  return doc;
}
/** Photos beside a question, small. With `drop` each one can be tapped away. */
function thumbs(pics, drop) {
  const box = document.createElement('div');
  box.className = 'thumbs';
  pics.forEach((p, i) => {
    const img = Object.assign(new Image(), { src: p.url, alt: 'Photo ' + (i + 1) });
    if (!drop) return box.append(img);
    const b = Object.assign(document.createElement('button'), { type: 'button' });
    b.setAttribute('aria-label', 'Remove photo ' + (i + 1));
    b.append(img);
    b.addEventListener('click', () => drop(p));
    box.append(b);
  });
  return box;
}
function setPics(list) {
  cPics = list;
  $('#c-pics').replaceChildren(
    thumbs(cPics, (p) => {
      URL.revokeObjectURL(p.url);
      setPics(cPics.filter((x) => x !== p));
    }),
  );
}
place('coach', {
  box: () => $('#c-q'),
  words(t) {
    $('#c-q').value = join($('#c-q').value, t);
  },
  async photos(files) {
    const add = [];
    try {
      for (const f of files.slice(0, 4 - cPics.length)) {
        const blob = await shrink(f);
        add.push({ blob, url: URL.createObjectURL(blob) });
      }
    } catch (e) {
      toast('That photo could not be opened. Try another one.');
    }
    if (files.length > 4 - cPics.length) toast('Up to 4 photos go with one question.');
    setPics([...cPics, ...add]);
  },
});
$('#c-adds').innerHTML = addBar('coach', 'your question');
async function ask(q, rev) {
  const pics = rev ? [] : cPics;
  q = String(q || '').trim() || (pics.length ? 'What should I know about this?' : '');
  if (!q || cBusy || !sample) return;
  if (!cMsgs.length || rev) cCtx = coachCtx();
  if (rev) cMsgs = [];
  cMsgs.push({
    role: 'user',
    content: q,
    ...(rev ? { send: taskFor(rev) } : {}),
    ...(pics.length ? { pics } : {}),
  });
  if (pics.length) setPics([]);
  const a = { role: 'assistant', content: '', wait: true };
  cMsgs.push(a);
  cBusy = true;
  $('#c-msg').textContent = '';
  $('#c-q').value = '';
  renderCoach();
  const live = () => {
    const el = $('#c-log').lastElementChild;
    if (el) {
      el.textContent = a.content || 'Thinking…';
      el.classList.toggle('wait', !a.content);
    }
  };
  const msgs = cMsgs.slice(0, -1).map((m, i) => ({
    role: m.role,
    content: i === 0 ? coachPrompt(cCtx, m.send || m.content) : m.send || m.content,
    ...(m.pics ? { images: m.pics.map((p) => p.blob) } : {}),
  }));
  cAbort = new AbortController();
  const body = seesBody();
  try {
    const r = await sample(
      msgs,
      forTask(rev ? 'review' : 'ask', {
        onText: ({ text }) => {
          a.content = rev ? shown(text) : text;
          live();
        },
        signal: cAbort.signal,
        tools: cTools,
        cache: false,
      }),
    );
    const said = r?.text?.trim() || '';
    a.content = (rev ? shown(said) : said) || a.content.trim() || 'No answer came back. Ask again.';
    a.wait = false;
    if (r?.truncated) a.content += '\n(Answer cut short. Ask for the rest.)';
    if (rev && shown(said)) {
      const stored = keepReview(rev, said, { body });
      seen(rev);
      if (!db) $('#c-msg').textContent = 'Review written but not saved in this view.';
      else
        stored
          .then(() => {
            $('#c-msg').textContent = 'Review saved under Saved reviews.';
          })
          .catch(() => {
            $('#c-msg').textContent =
              'Review written but not saved (no connection). Run it again later to keep it.';
          });
    }
  } catch (e) {
    cMsgs.splice(-2, 2);
    if (e?.name !== 'AbortError' && e?.code !== 'aborted') {
      if (!rev) $('#c-q').value = q;
      if (pics.length) setPics(pics);
      $('#c-msg').textContent = coachErr(e);
    }
  }
  cBusy = false;
  cAbort = null;
  renderCoach();
  const el = $('#c-log').lastElementChild;
  if (el && view === 'coach') el.scrollIntoView({ block: 'nearest' });
}

// ---------- the Monday review that writes itself ----------
// Last week's, once its Sunday is over: the first time the app is open and online after that. It runs beside
// everything else, so a set or a question never waits for it.
let autoBusy = false,
  autoMsg = '',
  autoT = 0,
  reviewsIn = false;
function autoTried() {
  try {
    return JSON.parse(ls('autorev') || 'null');
  } catch (e) {
    return null;
  }
}
const autoDue = () =>
  standalone && isOn('review') && sample && db && loaded && reviewsIn && !autoBusy && !cBusy
    ? reviewDue({ today, reviews, sessionsIn: weekCount, tried: autoTried(), now: Date.now() })
    : '';
const canRun = () => document.visibilityState === 'visible' && navigator.onLine !== false;
/** Look in a few seconds. Opening the app for a glance should not start something that costs money. */
function autoSoon() {
  clearTimeout(autoT);
  autoT = setTimeout(autoReview, 5000);
}
async function autoReview() {
  if (!canRun() || !autoDue()) return;
  autoBusy = true;
  try {
    // The other phone may have written it, or may hold sessions this one has not seen.
    const sync = await use('sync');
    if (sync?.connected && (await sync.sync())?.state !== 'idle') return;
  } catch (e) {
    return;
  } finally {
    autoBusy = false;
  }
  const week = canRun() && autoDue();
  if (!week) return;
  const t = autoTried();
  ls('autorev', JSON.stringify({ week, n: t?.week === week ? t.n + 1 : 1, at: Date.now() }));
  autoBusy = true;
  autoMsg = '';
  if (view === 'coach') renderCoach();
  const body = seesBody();
  try {
    const r = await sample(
      [{ role: 'user', content: coachPrompt(coachCtx(), taskFor(week)) }],
      forTask('review', { tools: cTools, cache: false }),
    );
    // One he wrote himself in the meantime stays.
    if (r?.text && !r.truncated && shown(r.text) && !reviews[week])
      await keepReview(week, r.text.trim(), { body, auto: true });
  } catch (e) {
    autoMsg = 'The review for last week did not get written. ' + coachErr(e);
  }
  autoBusy = false;
  coachDot();
  if (view === 'coach' && !cBusy) renderCoach();
  else if (view === 'today' && !typing()) redrawForReview();
}
/** A review can arrive in the middle of a session. Its notes must not push Log away from under the thumb. */
const redrawForReview = () => redrawAround('#t-list .ex.next [data-act=log]');
$('#c-quick').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (b) ask(b.textContent);
});
$('#c-rev').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-wk]');
  if (b) ask('Weekly review: week of ' + short(b.dataset.wk), b.dataset.wk);
});
$('#c-ask').addEventListener('click', () => ask($('#c-q').value));
$('#c-q').addEventListener('keydown', (e) => {
  if (e.key === 'Enter' && !e.shiftKey) {
    e.preventDefault();
    ask($('#c-q').value);
  }
});
function clearCoach() {
  cAbort?.abort();
  cMsgs = [];
  cCtx = '';
  cBusy = false;
  $('#c-msg').textContent = '';
  renderCoach();
}
$('#c-clear').addEventListener('click', clearCoach);
// ---------- photo import: Claude reads a screenshot or photo, he checks it, then it saves as a session ----------
let imp = null;
const IMP_RULES = `Read the attached photo(s) or screenshot(s) of ONE strength training session (for example the TrainHeroic app, another tracker, or a handwritten log). Return ONLY a JSON object, no prose, no code fence:
{"date":"YYYY-MM-DD or null","title":"session title as shown or null","unit":"kg" or "lb" or null,"exercises":[{"name":"exercise name as written","match":"the closest name from KNOWN NAMES, or null if none is the same lift","note":"any text note for that exercise, or null","sets":[{"load":number or null,"reps":number or null,"left":number or null,"right":number or null}]}]}
Rules: one entry per exercise, in the order shown. If several images show the same session, merge them and do not repeat an exercise. load is the number exactly as shown: do not convert units. Bodyweight or no load = 0. If a set gives separate left and right reps, fill left and right and set reps to the lower one. Leave out planned sets that were not done (no reps entered). Never invent a set or a number you cannot read: leave it out. unit is the unit label shown next to the loads, null if none is shown. If the date has no year, use the most recent such date on or before TODAY.`;
function impMsg(t, err) {
  imp = { st: err ? 'err' : 'read', msg: t };
  renderImp();
}
function known() {
  const f = {};
  for (const h of hist) for (const x of h.x) f[x.e] = (f[x.e] || 0) + 1;
  return [
    ...new Set([
      ...Object.keys(LIB).filter((n) => !LIB[n].c),
      ...Object.entries(f)
        .filter(([, n]) => n >= 3)
        .map(([k]) => k),
    ]),
  ];
}
function impGuessUnit(items, label) {
  const rs = [];
  for (const it of items) {
    const last = lastPerf(it.ex, null, null),
      a = parseSets(it.txt)?.find((x) => x.kg > 0),
      b = last?.sets.find((x) => x.kg > 0);
    if (a && b) rs.push(a.kg / b.kg);
  }
  if (rs.length >= 2) {
    rs.sort((x, y) => x - y);
    const md = rs[Math.floor(rs.length / 2)];
    if (md > 1.75 && md < 2.8) return 'lb';
    if (md > 0.7 && md < 1.4) return 'kg';
  }
  return label === 'lb' ? 'lb' : 'kg';
}
function impDay(title, date) {
  const names = [...new Set(tpl.days.map((d) => d.name)), 'Min A', 'Min B'],
    t = String(title || '')
      .toLowerCase()
      .trim();
  return (
    names.find((n) => n.toLowerCase() === t) ||
    names
      .filter((n) => n !== 'Rest')
      .sort((a, b) => b.length - a.length)
      .find((n) => t.includes(n.toLowerCase())) ||
    (tplFor(date).name === 'Rest' ? 'Push' : tplFor(date).name)
  );
}
async function importPhotos(files) {
  if (!sample || !files.length) return;
  impMsg('Reading ' + (files.length > 1 ? files.length + ' photos' : 'the photo') + '…');
  try {
    const lim = await sample.limits?.().catch(() => null);
    if ((lim && lim.images === false) || (typeof lim?.images === 'number' && lim.images < 1))
      return impMsg('Photo import is not available in this view. Open the app on claude.ai in a browser.', 1);
    const max = typeof lim?.images === 'number' ? lim.images : 4,
      imgs = [];
    for (const f of [...files].slice(0, Math.min(4, max))) imgs.push(await shrink(f));
    const r = await sample(IMP_RULES + '\n\nTODAY: ' + today + '\n\nKNOWN NAMES: ' + known().join('; '), {
      images: imgs,
      cache: false,
      modelTier: 'default',
      ...forTask('photos', {}),
    });
    const j = parseJson(r?.text),
      ex = (j.exercises || [])
        .map((x) => {
          const sets = (x.sets || [])
            .filter((q) => q && (q.reps > 0 || (q.left > 0 && q.right > 0)))
            .map((q) => ({
              load: +q.load || 0,
              reps: q.reps > 0 ? +q.reps : Math.min(+q.left, +q.right),
              left: q.left > 0 && q.right > 0 ? +q.left : null,
              right: q.left > 0 && q.right > 0 ? +q.right : null,
            }));
          const nm = String(x.name || '').trim(),
            mt =
              known().find(
                (n) =>
                  n.toLowerCase() ===
                  String(x.match || '')
                    .toLowerCase()
                    .trim(),
              ) || known().find((n) => n.toLowerCase() === nm.toLowerCase());
          return {
            name: nm,
            ex: mt || nm,
            txt: sets.map(impSetTxt).join(', '),
            note: String(x.note || '')
              .trim()
              .slice(0, 200),
          };
        })
        .filter((x) => x.ex && x.txt);
    if (!ex.length) return impMsg('No sets could be read from that photo. Try a sharper or closer one.', 1);
    const date =
      /^\d{4}-\d\d-\d\d$/.test(j.date || '') && j.date <= today && j.date > '2015-01-01' ? j.date : wd;
    imp = {
      st: 'review',
      date,
      day: impDay(j.title, date),
      gym,
      unit: impGuessUnit(ex, j.unit),
      label: j.unit || null,
      items: ex,
      n: files.length,
      dated: date === j.date,
    };
    renderImp();
  } catch (e) {
    impMsg(
      e?.code === 'not_granted'
        ? 'Photo import needs your permission to ask Claude. Tap Import again and allow it.'
        : e?.code === 'rate_limited'
          ? 'Too many requests just now. Try again in a minute.'
          : 'The photo could not be read (' + (e?.code || e?.message || 'error') + '). Try again.',
      1,
    );
  }
}
function impRead() {
  const el = $('#imp');
  if (imp?.st !== 'review') return;
  imp.date = el.querySelector('[data-f=idate]').value || imp.date;
  el.querySelectorAll('.ix').forEach((row, i) => {
    const it = imp.items[i];
    if (!it) return;
    it.ex = row.querySelector('select').value;
    it.txt = row.querySelector('input').value;
  });
}
function renderImp() {
  const el = $('#imp');
  el.hidden = !imp;
  if (!imp) return;
  if (imp.st !== 'review') {
    el.innerHTML = `<div class="row" style="flex-wrap:nowrap"><span role="status">${esc(imp.msg)}</span>${imp.st === 'err' ? '<button type="button" data-ia="close">Close</button>' : ''}</div>`;
    return;
  }
  const names = [...new Set(tpl.days.map((d) => d.name)), 'Min A', 'Min B'],
    id = imp.date + '-' + slug(imp.day),
    old = sessions[id] && hasSets(sessions[id]) ? sessions[id] : null,
    opts = Object.keys(LIB).filter((n) => !LIB[n].c);
  let bad = 0;
  const rows = imp.items
    .map((it, i) => {
      const ps = parseSets(it.txt);
      if (!ps) bad++;
      const last = lastPerf(it.ex, null, id),
        lib = opts.includes(it.ex);
      return `<div class="ix" data-i="${i}"><select aria-label="Exercise ${i + 1}">${lib ? '' : `<option value="${esc(it.ex)}" selected>${esc(it.ex)}${known().includes(it.ex) ? '' : ' (new name)'}</option>`}${exByMuscle(it.ex, true)}</select><button type="button" data-ia="rm" aria-label="Leave out ${esc(it.ex)}">✕</button>
      <input class="${ps ? '' : 'bad'}" value="${esc(it.txt)}" aria-label="Sets for ${esc(it.ex)}" autocapitalize="off" autocomplete="off">
      <span class="small">${it.name && it.name !== it.ex ? 'Read as “' + esc(it.name) + '”. ' : ''}${ps ? 'Saves as ' + esc(ps.map((q) => setTxt({ ...q, kg: toKg(q.kg, imp.unit) })).join(', ')) + (ps.some((q) => q.kg) ? ' kg.' : '.') : '<span class="warn">Write each set as load × reps, with commas between sets.</span>'}${last ? ' Last time ' + esc(short(last.date)) + ': ' + esc(last.sets.map(setTxt).join(', ')) + '.' : ''}</span></div>`;
    })
    .join('');
  el.innerHTML = `<div class="row"><h2 style="margin:0">Check the import</h2><span class="small">${imp.items.length} exercise${imp.items.length > 1 ? 's' : ''} read from ${imp.n > 1 ? imp.n + ' photos' : 'the photo'}</span></div>
   <label class="small">Date${imp.dated ? '' : ' (none found in the photo)'}<input type="date" data-f="idate" value="${esc(imp.date)}" max="${today}"></label>
   <div><span class="small">Session</span><div class="chips" data-g="day">${names.map((n) => `<button type="button" aria-pressed="${n === imp.day}">${esc(n)}</button>`).join('')}</div></div>
   <div><span class="small">Gym</span><div class="chips" data-g="gym">${GYMS.map((g) => `<button type="button" aria-pressed="${g === imp.gym}">${esc(g)}</button>`).join('')}</div></div>
   <div><span class="small">Loads in the photo are in${imp.label ? ' (labelled ' + esc(imp.label) + ')' : ''}</span><div class="chips" data-g="unit"><button type="button" aria-pressed="${imp.unit === 'kg'}">kg</button><button type="button" aria-pressed="${imp.unit === 'lb'}">lb</button></div>${imp.unit === 'lb' ? '<span class="small">Pounds are converted to kg, to the nearest 0.5.</span>' : ''}</div>
   ${rows}
   ${
     old
       ? `<div class="warn">${esc(short(imp.date))} already has a ${esc(imp.day)} session with ${plural(
           old.items.reduce((a, b) => a + (b.sets?.length || 0), 0),
           'set',
         )}. Saving replaces it.</div>`
       : ''
   }
   <div class="row"><button type="button" class="primary" data-ia="save" style="flex:1" ${bad || !imp.items.length ? 'disabled' : ''}>${old ? 'Replace that session' : 'Save to ' + esc(short(imp.date))}</button><button type="button" data-ia="close">Discard</button></div>`;
}
$('#imp').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b || !imp) return;
  const a = b.dataset.ia,
    g = b.parentElement.dataset.g;
  if (a === 'close') {
    imp = null;
    renderImp();
    return;
  }
  impRead();
  if (g) {
    imp[g] = b.textContent;
    renderImp();
    return;
  }
  if (a === 'rm') {
    imp.items.splice(+b.closest('.ix').dataset.i, 1);
    if (!imp.items.length) imp = null;
    renderImp();
    return;
  }
  if (a === 'save') {
    const id = imp.date + '-' + slug(imp.day),
      td = tpl.days.find((d) => d.name === imp.day),
      items = [];
    for (const it of imp.items) {
      const ps = parseSets(it.txt);
      if (!ps) return renderImp();
      const sets = ps.map((q) => ({ ...q, kg: toKg(q.kg, imp.unit) })),
        pl = td?.items.find((x) => x.ex === it.ex),
        ex = items.find((x) => x.ex === it.ex);
      if (ex) {
        ex.sets.push(...sets);
        continue;
      }
      items.push({
        ex: it.ex,
        plan: { sets: pl ? pl.sets : sets.length, r: pl ? pl.r : (info(it.ex).r || [8, 12]).join('-') },
        sets,
        ...(it.note ? { note: it.note } : {}),
      });
    }
    const n = items.reduce((x, y) => x + y.sets.length, 0),
      date = imp.date,
      day = imp.day;
    wd = date;
    dayPick = day;
    draft = {
      id,
      date,
      day,
      gym: imp.gym,
      kit: null,
      items,
      note: 'Imported from a photo on ' + today + '.',
      src2: 'photo',
    };
    save();
    imp = null;
    renderImp();
    openDay(date, day);
    toast('Imported ' + plural(n, 'set') + ' to ' + short(date));
    return;
  }
});
$('#imp').addEventListener('change', () => {
  if (!imp || imp.st !== 'review') return;
  impRead();
  renderImp();
});
$('#t-imp').addEventListener('click', () => $('#t-impf').click());
$('#t-impf').addEventListener('change', (e) => {
  const f = [...e.target.files];
  e.target.value = '';
  if (f.length) {
    importPhotos(f);
    window.scrollTo(0, 0);
  }
});
function loadSample() {
  return use('sample')
    .then((sm) => {
      sample = sm || null;
      canRead(standalone && sample);
      if (sample) photos.run();
      $('#t-impwrap').hidden = !sample;
      $('#c-msg').textContent = '';
      if (view === 'coach') renderCoach();
      autoSoon();
    })
    .catch(() => {
      sample = null;
      canRead(false);
      if (view === 'coach') renderCoach();
    });
}
loadSample();
if (standalone)
  use('kept')
    .then((k) => photos.open(k))
    .catch(() => {});

$('#v-src').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  vSrc = b.textContent;
  renderCardio();
});
const VO2_BOXES = [
  { k: 'v', say: 'VO2 max in ml/kg/min', min: 15, max: 90, dp: 1 },
  { k: 'date', say: 'the date of the reading', is: 'date' },
  { k: 'src', say: 'where the number comes from', is: VSRC },
];
async function fillVo2(o) {
  const say = (t) => ($('#v-msg').textContent = t),
    got = await readBoxes({ ...o, what: 'a VO2 max reading', fields: VO2_BOXES, say });
  if (!got) return;
  const { v, date, src } = got.values;
  if (src) {
    vSrc = src;
    renderCardio();
  }
  if (v != null) $('#v-val').value = v;
  if (date) $('#v-date').value = date;
  say('Filled in. Check it, then tap Add.');
}
place('vo2', { words: (t) => fillVo2({ said: t }), photos: (files) => fillVo2({ files }) });
$('#v-adds').innerHTML = addBar('vo2', 'the reading');
$('#v-add').addEventListener('click', () => {
  const v = num($('#v-val').value),
    d = $('#v-date').value || today,
    m = $('#v-msg');
  if (v == null || v < 15 || v > 90) {
    m.textContent = 'Enter the VO2 max number, for example 33.4.';
    return;
  }
  if (d > today) {
    m.textContent = 'That date is in the future.';
    return;
  }
  m.textContent = '';
  vo2 = vo2.filter((q) => !(q.date === d && q.src === vSrc));
  vo2.push({ date: d, v: Math.round(v * 10) / 10, src: vSrc });
  saveVo2();
  $('#v-val').value = '';
  renderCardio();
  toast(vSrc + ' VO2 max ' + fmt(v) + ' saved for ' + short(d));
});
$('#v-val').addEventListener('keydown', (e) => {
  if (e.key === 'Enter') {
    e.preventDefault();
    $('#v-add').click();
  }
});
$('#v-list').addEventListener('click', (e) => {
  const b = e.target.closest('button[data-vd]');
  if (!b) return;
  const [d, src] = b.dataset.vd.split('|'),
    is = (q) => q.date === d && q.src === src,
    gone = vo2.find(is);
  vo2 = vo2.filter((q) => !is(q));
  saveVo2();
  renderCardio();
  toast('Reading deleted', () => {
    vo2 = [...vo2.filter((q) => !is(q)), gone];
    saveVo2();
    renderCardio();
  });
});

/** The signal in use: Voice falls back to Tone where there is none. */
const sigNow = () => (sig === 'Voice' && !tts ? 'Tone' : sig);
function renderSig() {
  const cur = sigNow();
  $('#s-sig').innerHTML = SIGS.filter((x) => x !== 'Voice' || tts)
    .map((x) => `<button type="button" aria-pressed="${x === cur}">${x}</button>`)
    .join('');
  $('#s-sigtest').hidden = sig === 'Off';
}
$('#s-sig').addEventListener('click', (e) => {
  const b = e.target.closest('button');
  if (!b) return;
  sig = b.textContent;
  ls('sig', sig);
  renderSig();
  planValues();
});
$('#s-sigtest').addEventListener('click', () => {
  if (sig === 'Voice' && tts)
    tts.speak('Rest over.').catch((e) => {
      $('#s-sigmsg').textContent =
        e?.code === 'not_granted'
          ? 'Voice is turned off for this app. Use Tone.'
          : 'Voice is not available right now. Use Tone.';
    });
  else armSound(0);
});
use('tts')
  .then((t) => {
    tts = t || null;
    if (view === 'plan') render();
  })
  .catch(() => {
    tts = null;
  });

// ---------- routing and data ----------
// The Body tab holds data that only the standalone app keeps, so inside Claude its address falls back to Today.
const VIEWS = ['today', 'week', 'body', 'progress', 'coach', 'plan'];
function route() {
  const h = location.hash.slice(1);
  view = VIEWS.includes(h) && (h !== 'body' || standalone) ? h : 'today';
  for (const v of VIEWS) $('#v-' + v).classList.toggle('on', v === view);
  // On Today the rest timer has its place in the bar at the top, clear of Log. Elsewhere it floats.
  (view === 'today' ? $('#t-prog') : document.body).append(tb);
  document.querySelectorAll('nav.tabs a').forEach((a) => {
    if (a.getAttribute('href') === '#' + view) a.setAttribute('aria-current', 'page');
    else a.removeAttribute('aria-current');
  });
  coachDot();
  render();
}
/** A box on the Today tab is being typed in, so a redraw has to wait. */
function typing() {
  return (
    view === 'today' &&
    !!document.activeElement?.closest?.('#v-today input,#v-today textarea,#v-today select')
  );
}
function render() {
  try {
    if (view === 'today') renderToday();
    else if (view === 'week') renderWeek();
    else if (view === 'body') renderBody();
    else if (view === 'progress') renderProgress();
    else if (view === 'coach') renderCoach();
    else renderPlan();
  } catch (e) {
    banner('Display error: ' + e.message);
    console.error(e);
  }
}
addEventListener('hashchange', route);
{
  const nav = $('nav.tabs');
  nav.addEventListener('click', (e) => e.target.closest('a')?.classList.add('mv'));
  nav.addEventListener('animationend', (e) => e.target.closest('a')?.classList.remove('mv'));
}
const ro = new ResizeObserver(() => {
  if (view === 'progress') renderProgress();
});
ro.observe($('#p-anch'));
{
  const P = pend();
  for (const [k, v] of Object.entries(P)) sessions[k] = { id: k, ...v };
}
route();
loadHistory()
  .then((h) => {
    hist = Array.isArray(h) ? h : [];
    resetEnt();
    if (view !== 'today' || !curSession()) render();
  })
  .catch(() => {});
(async () => {
  const timer = setTimeout(() => {
    if (!loaded)
      banner("Can't reach the cloud yet. Sets you log are kept on this phone and upload once it connects.");
  }, 10000);
  const busy = typing;
  db = await use('db');
  if (standalone)
    initStandalone({
      onStatus(st) {
        saStatus = st;
        syncUI();
        if (view === 'week') renderBackup();
      },
      onHistory(h) {
        hist = Array.isArray(h) ? h : [];
        resetEnt();
        if (!busy()) render();
      },
      onCoachKey: loadSample,
    }).catch(() => {});
  if (!db) {
    clearTimeout(timer);
    banner(
      'Cloud sync is not available in this view. Sets still save on this phone; open the page on claude.ai while signed in to upload them.',
    );
    syncUI();
    return;
  }
  const fail = (e) => {
    clearTimeout(timer);
    banner('Data connection lost (' + (e?.code || 'error') + '). Reload to reconnect.');
  };
  if (standalone)
    startBody(db, {
      get today() {
        return today;
      },
      phase: () => ({ phase: cfg.phase, name: cfg.name }),
      travelOn,
      leanLoss,
      belowFloor(m) {
        const n = weekCount(m);
        return n < 2 ? n : null;
      },
      isOn: () => view === 'body',
      read: readBoxes,
      canRead: () => !!sample,
      toast,
      fail,
    });
  db.collection('sessions').onSnapshot((s) => {
    const o = {};
    for (const d of s.docs) o[d.id] = { id: d.id, ...d.data() };
    const P = pend();
    for (const [k, v] of Object.entries(P)) o[k] = { id: k, ...v };
    sessions = o;
    if (!s.metadata.fromCache) {
      loaded = true;
      clearTimeout(timer);
      banner('');
      photos.run();
    }
    if (!saving && !again && draft && sessions[draft.id] && !P[draft.id]) draft = opened(sessions[draft.id]);
    // Reopened after midnight in the middle of a session: go back to the day it belongs to.
    rollDay();
    if (!saving && !busy()) render();
    autoSoon();
  }, fail);
  flush();
  db.doc('config/vo2').onSnapshot((s) => {
    const lt = +(localStorage.getItem('tl-vo2t') || 0);
    if (s.exists) {
      const d = s.data();
      if ((d.t || 0) >= lt) {
        vo2 = Array.isArray(d.list) ? d.list : [];
        try {
          localStorage.setItem('tl-vo2', JSON.stringify(vo2));
          localStorage.setItem('tl-vo2t', String(d.t || 0));
        } catch (e) {}
      } else saveVo2();
    } else if (vo2.length) saveVo2();
    if (view === 'progress' && !busy()) render();
  }, fail);
  db.collection('reviews').onSnapshot((s) => {
    const o = {};
    for (const d of s.docs) o[d.id] = d.data();
    reviews = o;
    reviewsIn = true;
    coachDot();
    if (view === 'coach' && !cBusy) renderCoach();
    else if (view === 'today' && !busy()) redrawForReview();
    autoSoon();
  }, fail);
  db.collection('setups').onSnapshot((s) => {
    const o = {};
    for (const d of s.docs) o[d.id] = d.data();
    setups = o;
    setupsIn = true;
    // In place: saving a setup note comes through here too, while the tap that left its box is still going on.
    if (view === 'today' && draft) {
      draft.items.forEach(showSetup);
      paintMach();
    }
    photos.run();
  }, fail);
  db.doc('config/main').onSnapshot((s) => {
    if (s.exists) {
      const d = s.data();
      if (d.tpl?.days?.length === 7) tpl = structuredClone(d.tpl);
      const lt = cfg.travel;
      cfg = {
        ...DEF_CFG,
        ...d,
      };
      delete cfg.tpl;
      if (!planDirty()) ptpl = null;
      if (lt && (lt.t || 0) > (d.travel?.t || 0)) {
        cfg.travel = lt;
        saveCfg();
      } else {
        try {
          localStorage.setItem('tl-travel', JSON.stringify(cfg.travel || null));
        } catch (e) {}
      }
    } else if (cfg.travel) saveCfg();
    if (!busy()) render();
  }, fail);
})();
