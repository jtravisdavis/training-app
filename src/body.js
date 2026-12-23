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
import { createBody, isProblem } from './domain/body.js';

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
  started = false;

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
    `<div><div class="k">${k}</div><div class="big num">${big}</div><div class="s">${s}</div></div>`;
  const target =
    ph === 'Cut'
      ? `target −${f1(c.rateMin * 100, 2)} to −${f1(c.rateMax * 100, 2)}%`
      : ph === 'Bulk'
        ? `target +${c.bulkMin} to +${c.bulkMax} lb`
        : 'target ±0';
  $('#bd-hero').innerHTML =
    cell(
      '7-day average',
      w == null ? '–' : f1(w) + ' kg',
      w == null ? 'needs 3 weigh-ins' : f1(w * LB) + ' lb',
    ) +
    cell(
      'Rate a week, 21-day trend',
      r == null ? '–' : signed(r * 100, 2) + '%',
      r == null ? 'needs 2 weeks of weights' : target,
    ) +
    cell(
      'Body fat, DEXA scale',
      e ? f1(e.pf * 100) + '%' : '–',
      e ? `± ${f1((e.pm / w) * 100)} pts · fat ${f1(e.fat)} kg` : 'needs a DEXA and weights',
    ) +
    cell(
      'Fat-free mass',
      e ? f1(e.ffm) + ' kg' : '–',
      c.goalFfm == null
        ? ''
        : e
          ? `goal ${f1(c.goalFfm)} · gap ${f1(c.goalFfm - e.ffm)}`
          : `goal ${f1(c.goalFfm)} kg`,
    );
  const p = ctx.phase();
  $('#bd-phase').textContent = p.name || p.phase;
}

function renderCk(b) {
  const ck = b.checkpoint(date),
    el = $('#bd-ck');
  el.hidden = !ck;
  if (!ck) return;
  let t = 'needs 3 weigh-ins';
  if (ck.w != null) {
    t = ck.left <= 0 ? 'Reached' : f1(ck.left) + ' kg to go';
    if (ck.weeks) t += ` · about ${ck.weeks} wk at this trend`;
  }
  el.innerHTML = `<div class="row" style="flex-wrap:wrap"><b>Checkpoint ${f1(ck.ck)} kg (${Math.round(ck.ck * LB)} lb)</b><span class="small">${esc(t)}</span></div><span class="bbar"><i style="width:${Math.round(ck.pct * 100)}%"></i></span><div class="small" style="margin-top:4px">A waypoint. The DEXA confirms the end of the phase, not the scale.</div>`;
}

function renderChart(b) {
  const s = $('#bd-chart'),
    W = s.clientWidth,
    H = s.clientHeight;
  if (!W) return;
  const t = b.trend(date, 56),
    last = t.span - 1,
    all = [...t.pts, ...t.line].map((p) => p.v);
  if (!all.length) {
    s.innerHTML =
      '<text x="10" y="24" font-size="14" fill="var(--mute)">No weights in this window yet.</text>';
    return;
  }
  const lo = Math.floor(Math.min(...all) - 0.5),
    hi = Math.ceil(Math.max(...all) + 0.5),
    L = 36,
    R = 10,
    T = 10,
    B = 26;
  const x = (i) => L + (i / last) * (W - L - R),
    y = (v) => T + ((hi - v) / (hi - lo)) * (H - T - B);
  let g = '';
  const step = hi - lo > 6 ? 2 : 1;
  for (let v = lo; v <= hi; v += step)
    g += `<line x1="${L}" x2="${W - R}" y1="${y(v)}" y2="${y(v)}" stroke="var(--line)"/><text x="${L - 6}" y="${y(v) + 4}" text-anchor="end" font-size="12" fill="var(--mute)">${v}</text>`;
  for (let i = 0; i <= last; i += W < 520 ? 14 : 7) {
    g += `<text x="${x(i)}" y="${H - 8}" text-anchor="middle" font-size="12" fill="var(--mute)">${short(add(t.start, i))}</text>`;
  }
  const ck = b.cfg.checkpointKg;
  if (ctx.phase().phase === 'Cut' && typeof ck === 'number' && ck >= lo && ck <= hi)
    g += `<line x1="${L}" x2="${W - R}" y1="${y(ck)}" y2="${y(ck)}" stroke="var(--green)" stroke-dasharray="6 4"/><text x="${W - R - 4}" y="${y(ck) - 4}" text-anchor="end" font-size="12" fill="var(--green)">Checkpoint</text>`;
  const a = b.anchor(date);
  if (a && a.date >= t.start && a.date <= date) {
    const i = Math.round((pd(a.date) - pd(t.start)) / 864e5);
    g += `<line x1="${x(i)}" x2="${x(i)}" y1="${T}" y2="${H - B}" stroke="var(--red)" stroke-dasharray="4 4"/><text x="${x(i) + 4}" y="${T + 12}" font-size="12" fill="var(--red)">DEXA</text>`;
  }
  g += t.pts
    .map(
      (p) =>
        `<circle cx="${x(p.i)}" cy="${y(p.v)}" r="3.5" fill="var(--mute)" opacity=".7"><title>${esc(dated(p.date))} ${f1(p.v)}</title></circle>`,
    )
    .join('');
  if (t.line.length > 1)
    g += `<polyline points="${t.line.map((p) => x(p.i) + ',' + y(p.v)).join(' ')}" fill="none" stroke="var(--blue)" stroke-width="3" stroke-linejoin="round"/>`;
  s.innerHTML = g;
}

function renderForm(b) {
  const d = days[date] || {},
    f = $('#bd-f').elements,
    isToday = date === ctx.today;
  $('#bd-logt').textContent = (isToday ? 'Log today' : 'Log') + ' · ' + weekday(date);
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
  const bar = (label, v, t) =>
    `<div><div class="row"><span>${label}</span><span class="num">${int(v)}${t ? ' / ' + int(t) : ''}</span></div>${t ? `<span class="bbar"><i style="width:${v == null ? 0 : Math.min(100, (v / t) * 100)}%"></i></span>` : ''}</div>`;
  let h = i
    ? bar('kcal' + (i.type ? ` (${esc(i.type)} day)` : ''), i.kcal, kcalT) +
      bar('Protein g', i.p, c.protein) +
      `<div class="small">Carbs ${int(i.c)} g · fat ${int(i.fat)} g. Food comes from Ăn Gì.</div>`
    : '<div class="small">No food total for this day yet. Ăn Gì sends it once a day, after the day has ended.</div>';
  if (c.steps) h += bar('Steps', steps, c.steps);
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
  $('#bd-date').max = ctx.today;
  $('#bd-next').disabled = date >= ctx.today;
  renderHero(b);
  renderCk(b);
  $('#bd-flags').innerHTML = b
    .flags(date, { leanLoss: date === ctx.today && ctx.leanLoss() })
    .map(
      (x) =>
        `<span class="tag ${isProblem(x) ? 'red' : 'grey'}">${esc(x)}${/^(Slow|Fast)$/.test(x) ? ' for two weeks' : ''}</span>`,
    )
    .join('');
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
  try {
    await db.collection('days').doc(d).set(o);
    if (date === d && !touched.size)
      m.textContent = 'Saved ' + new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
  } catch (err) {
    if (date === d) for (const k of keys) touched.add(k);
    m.textContent = 'Not saved (' + (err?.code || 'error') + ').';
  }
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
