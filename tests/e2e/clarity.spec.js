import { test, expect, TODAY, byMonth, connect, fold, openWith as open, put, session } from './fixtures.js';
import { DEF_TPL, LIB } from '../../src/domain/library.js';
import { add } from '../../src/domain/util.js';

// Whether a screen says one thing, says it where it can be seen, and says it readably. Made-up data only.
const TABS = ['today', 'week', 'body', 'progress', 'coach', 'plan'];
/** A session that follows the default plan exactly. */
const planned = (date, i) =>
  session(date + 'T10', [], {
    date,
    day: DEF_TPL.days[i].name,
    items: DEF_TPL.days[i].items
      .filter((x) => !LIB[x.ex].c)
      .map((x) => ({
        ex: x.ex,
        plan: { sets: x.sets, r: x.r },
        sets: Array.from({ length: x.sets }, () => ({ kg: 40, reps: 8 })),
      })),
  });
const reds = (page) =>
  page.evaluate(() =>
    [...document.querySelectorAll('#w-vol > div')]
      .filter((d) => d.querySelector('i.lo'))
      .map((d) => d.firstElementChild.textContent),
  );

test.describe('Week', () => {
  test('nothing is red while the plan is being followed', async ({ page, gh }) => {
    await page.clock.setFixedTime(new Date('2026-12-08T18:00:00Z')); // Tuesday
    byMonth(gh, 'sessions', { ...planned('2026-12-07', 0), ...planned('2026-12-08', 1) });
    await open(page, 'week');
    await expect(page.locator('#w-floor')).toContainText('2');
    expect(await reds(page)).toEqual([]);
    await expect(page.locator('#w-q')).toHaveText('Nothing is behind so far.');
  });

  test('a missed day marks its muscles, and says so in words', async ({ page, gh }) => {
    await page.clock.setFixedTime(new Date('2026-12-08T18:00:00Z'));
    byMonth(gh, 'sessions', planned('2026-12-08', 1));
    await open(page, 'week');
    expect(await reds(page)).toEqual(['Chest', 'Side delts', 'Triceps', 'Calves']);
    await expect(page.locator('#w-q')).toHaveText('Behind so far: Chest, Side delts, Triceps, Calves.');
  });

  test('a finished week done as planned has no red, not even for a muscle planned under the band', async ({
    page,
    gh,
  }) => {
    const wk = Object.assign({}, ...[0, 1, 2, 3, 4, 5].map((i) => planned(add('2026-11-30', i), i)));
    byMonth(gh, 'sessions', wk);
    await open(page, 'week');
    await page.locator('#w-prev').click();
    await expect(page.locator('#w-title')).toHaveText('Week of 30 Nov');
    // Glutes: three planned sets, under the band of 4 to 8.
    await expect(page.locator('#w-vol > div', { hasText: 'Glutes' })).toContainText('3');
    expect(await reds(page)).toEqual([]);
    await expect(page.locator('#w-floor')).toHaveText(/^\s*6 sessions\s+Floor of 2 met\s*$/);
  });

  test('the last 8 weeks do not rely on color', async ({ page, gh }) => {
    byMonth(gh, 'sessions', { ...planned('2026-12-07', 0), ...planned('2026-12-08', 1) });
    await open(page, 'week');
    await expect(page.locator('#w-dots')).toHaveAttribute('role', 'img');
    await expect(page.locator('#w-dots')).toHaveAttribute(
      'aria-label',
      'Sessions in the last 8 weeks, oldest first: 0, 0, 0, 0, 0, 0, 0, 2',
    );
    const [miss, hit] = await page.evaluate(() =>
      ['.miss', '.hit'].map((c) => getComputedStyle(document.querySelector('#w-dots ' + c)).backgroundColor),
    );
    // A missed week is an empty ring, a met one is filled.
    expect(miss).toBe('rgba(0, 0, 0, 0)');
    expect(hit).not.toBe('rgba(0, 0, 0, 0)');
  });

  test('one set is one set, and the arrow to next week is off on this week', async ({ page, gh }) => {
    byMonth(gh, 'sessions', session('2026-12-07T10', [{ kg: 40, reps: 8 }]));
    await open(page, 'week');
    const tile = page.locator('#w-strip [data-d="2026-12-07"]');
    await expect(tile.locator('b')).toHaveText('1');
    await expect(tile).toHaveAttribute('aria-label', /, 1 set\./);
    await expect(page.locator('#w-sess details .num').first()).toHaveText('1 set');
    await expect(page.locator('#w-next')).toBeDisabled();
    await page.locator('#w-prev').click();
    await expect(page.locator('#w-next')).toBeEnabled();
  });

  test('the day tiles are full-size targets on a 360 px phone, with the name and the sets on one line each', async ({
    page,
    gh,
  }) => {
    await page.setViewportSize({ width: 360, height: 716 });
    byMonth(gh, 'sessions', planned('2026-12-08', 1));
    await open(page, 'week');
    const tile = page.locator('#w-strip [data-d="2026-12-08"]');
    await expect(tile.locator('b')).toHaveText('12');
    await expect(tile).toHaveAttribute('aria-label', /Tue 8 Dec: Pull, 12 sets\./);
    const t = await page.evaluate(() => {
      const tiles = [...document.querySelectorAll('#w-strip > *')],
        parts = [...document.querySelectorAll('#w-strip b, #w-strip i')].map((el) => {
          const text = document.createRange();
          text.selectNodeContents(el);
          return {
            lines: text.getClientRects().length,
            spare: el.closest('#w-strip > *').clientWidth - text.getBoundingClientRect().width,
          };
        });
      return {
        w: Math.min(...tiles.map((x) => x.getBoundingClientRect().width)),
        lines: Math.max(...parts.map((p) => p.lines)),
        spare: Math.min(...parts.map((p) => p.spare)),
      };
    });
    expect(t.w).toBeGreaterThanOrEqual(44);
    expect(t.lines).toBe(1);
    expect(t.spare).toBeGreaterThanOrEqual(0);
  });
});

test('Progress gives a lift one verdict, the same on the card and in the list', async ({ page, gh }) => {
  // The last 4 weeks average more than the 4 before, while the last 3 sessions are flat.
  const kg = { '2026-10-26': 50, '2026-11-02': 50, '2026-11-20': 56, '2026-11-27': 56, '2026-12-04': 56 };
  byMonth(
    gh,
    'sessions',
    Object.assign(
      {},
      ...Object.entries(kg).map(([d, v]) =>
        session(d + 'T10', [], { items: [{ ex: 'Smith incline press', sets: [{ kg: v, reps: 8 }] }] }),
      ),
    ),
  );
  await open(page, 'progress');
  const card = page.locator('#p-anch > div', { hasText: 'Smith incline press' });
  await expect(card.locator('.tag')).toHaveText('Holding');
  await expect(card).not.toContainText('%');
  await expect(page.locator('#p-lifts [data-ex="Smith incline press"] .tag')).toHaveText('Holding');
  // The 4-week figures only serve the lean-loss check, on one line of their own.
  // It names no figure beside its own limit, which read as a second verdict.
  await expect(page.locator('#p-lean')).toContainText('not enough sessions yet');
});

test.describe('Body', () => {
  test('the figures, the weight box and Save are all on the first screen of a small phone', async ({
    page,
  }) => {
    await page.setViewportSize({ width: 375, height: 647 });
    await page.goto('/#body');
    const y = await page.evaluate(() => {
      const r = (s) => document.querySelector(s).getBoundingClientRect();
      const bar = r('nav.tabs');
      return {
        hero: r('#bd-hero').top,
        box: r('#bd-f [name=w]').bottom,
        save: r('#bd-save').bottom,
        end: bar.top > 100 ? bar.top : innerHeight,
      };
    });
    expect(y.hero).toBeGreaterThan(0);
    expect(y.box).toBeLessThan(450);
    expect(y.save).toBeLessThanOrEqual(y.end);
  });

  test('it stops at today', async ({ page }) => {
    await page.goto('/#body');
    await expect(page.locator('#bd-next')).toBeDisabled();
    await expect(page.locator('#bd-date')).toHaveAttribute('max', TODAY);
    await page.locator('#bd-date').fill('2026-12-20');
    await page.locator('#bd-date').dispatchEvent('change');
    await expect(page.locator('#bd-logt')).toHaveText('Log today');
    await expect(page.locator('#bd-day')).toHaveText('Fri 11 Dec');
    await expect(page.locator('#bd-date')).toHaveValue(TODAY);
    await page.locator('#bd-prev').click();
    await expect(page.locator('#bd-logt')).toHaveText('Log Thu 10 Dec');
    await expect(page.locator('#bd-next')).toBeEnabled();
  });

  test('the Weeks table fits a phone, says which way it is off, and opens for the rest', async ({
    page,
    gh,
  }) => {
    await page.setViewportSize({ width: 375, height: 647 });
    const days = {};
    // Flat for five weeks on a cut: too slow, two weeks running.
    for (let i = 0; i < 35; i++) days[add(TODAY, -i)] = { _m: 1, w: 90, steps: 9000, sleep: 7.5 };
    byMonth(gh, 'days', days);
    await open(page, 'body');
    await fold(page, '#bd-wk');
    const t = page.locator('#bd-weeks');
    const fit = await t.evaluate((el) => [el.scrollWidth, el.parentElement.clientWidth]);
    expect(fit[0]).toBeLessThanOrEqual(fit[1]);
    const row = t.locator('tbody tr').first();
    await expect(row).toContainText('7 Dec');
    await expect(row).toContainText('slow');
    await expect(t.getByText('7.5')).toHaveCount(0);
    await row.getByRole('button').click();
    const more = t.locator('tr.more').first();
    await expect(more).toContainText('Sleep 7.5 h');
    await expect(more).toContainText('Steps 9.0k');
    await expect(row.getByRole('button')).toHaveAttribute('aria-expanded', 'true');
    await row.getByRole('button').click();
    await expect(t.locator('tr.more')).toHaveCount(0);
  });
});

test('a control that is off looks off', async ({ page }) => {
  await page.goto('/#today');
  const o = (s) => page.locator(s).evaluate((el) => +getComputedStyle(el).opacity);
  await expect(page.locator('#t-next')).toBeDisabled();
  expect(await o('#t-next')).toBeLessThan(0.6);
  expect(await o('#t-prev')).toBe(1);
  await page.goto('/#coach');
  await expect(page.locator('#c-ask')).toBeDisabled();
  expect(await o('#c-ask')).toBeLessThan(0.6);
});

test('the swap list starts with the same muscle, and the add list is grouped', async ({ page }) => {
  await page.goto('/#today');
  const c = page.locator('#v-today .ex[data-i="0"]');
  await expect(c.locator('h3')).toContainText('T-bar row');
  const g = c.locator('[data-f=swap] optgroup');
  await expect(g.first()).toHaveAttribute('label', 'Same muscle: upper back');
  await expect(g.first().locator('option').first()).toContainText(/row/i);
  await expect(page.locator('#t-add optgroup').first()).toHaveAttribute('label', 'Chest');
  await expect(page.locator('#t-add optgroup').last()).toHaveAttribute('label', 'Cardio');
});

test.describe('a removal can be undone', () => {
  test('an exercise on the Plan tab', async ({ page }) => {
    await page.goto('/#plan');
    const day = page.locator('#pl-days .pday').first(),
      names = () => day.locator('[data-f=ex]').evaluateAll((x) => x.map((s) => s.value));
    await day.locator('summary').click();
    const was = await names();
    await day.locator('.it').nth(1).locator('[data-act=rm]').click();
    expect(await names()).toHaveLength(was.length - 1);
    await expect(page.locator('#toast')).toContainText(was[1] + ' removed');
    await page.locator('#toast button').click();
    expect(await names()).toEqual(was);
  });

  test('a VO2 max reading', async ({ page }) => {
    await page.goto('/#progress');
    await fold(page, '#v-fold');
    await page.locator('#v-val').fill('38');
    await page.locator('#v-add').click();
    await expect(page.locator('#v-list li')).toHaveCount(1);
    await expect(page.locator('#v-list li')).toContainText('11 Dec 2026');
    await page.locator('#v-list button').click();
    await expect(page.locator('#v-list li')).toHaveCount(0);
    await page.locator('#toast button').click();
    await expect(page.locator('#v-list li')).toHaveCount(1);
    await page.reload();
    await expect(page.locator('#v-list li')).toHaveCount(1);
  });
});

test('no screen mentions the old log, and there is a main region', async ({ page }) => {
  await page.goto('/');
  await expect(page.getByRole('main')).toHaveCount(1);
  expect(await page.evaluate(() => document.body.textContent)).not.toMatch(/Physique log|black tick/i);
});

// The WCAG AA floor, measured on what is drawn: 4.5 to 1, or 3 to 1 for large text.
for (const scheme of ['light', 'dark'])
  test(`every text is readable in ${scheme} mode`, async ({ page, gh }) => {
    await page.emulateMedia({ colorScheme: scheme });
    const days = {};
    for (let i = 0; i < 40; i++) days[add(TODAY, -i)] = { _m: 1, w: 90, steps: 9000 };
    byMonth(gh, 'days', days);
    byMonth(gh, 'inbody', { '2026-11-09': { _m: 1, am: true, time: '07:10', w: 89.4, pbf: 24.1, smm: 38 } });
    put(gh, 'dexa.json', { '2026-11-05': { _m: 1, w: 92, fat: 23, ffm: 69 } });
    put(gh, 'config.json', { body: { _m: 1, kcal: 2500, protein: 170, steps: 9000, checkpointKg: 86 } });
    put(gh, 'reviews.json', {
      '2026-11-30': {
        _m: 1,
        week: '2026-11-30',
        text: 'Made up.',
        notes: [{ ex: 'T-bar row', text: 'Pause at the pad.' }],
      },
    });
    // One lift up, one down and one flat, so every kind of tag is on screen.
    const at = (d, a, b, c) =>
      session(d + 'T10', [], {
        items: [
          { ex: 'T-bar row', sets: [{ kg: a, reps: 8 }] },
          { ex: 'Pull-up', sets: [{ kg: b, reps: 8 }] },
          { ex: 'Cable curl', sets: [{ kg: c, reps: 12 }] },
        ],
      });
    byMonth(gh, 'sessions', {
      ...at('2026-11-20', 50, 20, 20),
      ...at('2026-11-27', 55, 0, 20),
      ...at('2026-12-04', 60, 0, 20),
    });
    await page.addInitScript(() => localStorage.setItem('tl-ai', 'sk-ant-api03-test-key-0123456789abcdef'));
    await page.addInitScript(() => localStorage.setItem('tl-switches', '{"review":false}'));
    await connect(page);
    await expect(page.locator('#sa-state')).toHaveText('Backed up');
    for (const tab of TABS) {
      await page.goto('/#' + tab);
      await expect(page.locator('#v-' + tab)).toBeVisible();
      if (tab === 'today') {
        await expect(page.locator('#t-brief b')).toBeVisible();
        await expect(page.locator('.ex[data-i="0"] .stip.blue')).toBeVisible();
        await page.locator('.ex[data-i="0"] [data-act=more]').click();
        expect(await page.evaluate(lowContrast), `the options, ${scheme}`).toEqual([]);
        await page.locator('.ex[data-i="0"] [data-act=more]').click();
        await page.locator('.ex[data-i="0"] [data-act=log]').click();
        await page.locator('.ex[data-i="0"] [data-act=log]').click();
      }
      expect(await page.evaluate(lowContrast), `${tab}, ${scheme}`).toEqual([]);
      await page.evaluate(
        (t) => document.querySelectorAll(`#v-${t} details`).forEach((d) => (d.open = true)),
        tab,
      );
      expect(await page.evaluate(lowContrast), `${tab} unfolded, ${scheme}`).toEqual([]);
    }
  });

/** Runs in the page: every visible text whose color is too close to what is behind it. */
function lowContrast() {
  const cv = Object.assign(document.createElement('canvas'), { width: 1, height: 1 }),
    cx = cv.getContext('2d', { willReadFrequently: true });
  const rgba = (c) => {
    cx.clearRect(0, 0, 1, 1);
    cx.fillStyle = c;
    cx.fillRect(0, 0, 1, 1);
    const [r, g, b, a] = cx.getImageData(0, 0, 1, 1).data;
    return [r, g, b, a / 255];
  };
  const over = (f, b, a = f[3]) => [0, 1, 2].map((i) => f[i] * a + b[i] * (1 - a));
  const lum = (c) => {
    const [r, g, b] = c.map((v) => ((v /= 255) <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4));
    return 0.2126 * r + 0.7152 * g + 0.0722 * b;
  };
  const behind = (el) => {
    const up = [];
    for (let e = el; e; e = e.parentElement) up.unshift(rgba(getComputedStyle(e).backgroundColor));
    return up.reduce((b, f) => over(f, b), [255, 255, 255]);
  };
  const out = new Set(),
    walk = document.createTreeWalker(document.body, NodeFilter.SHOW_TEXT);
  while (walk.nextNode()) {
    const text = walk.currentNode.textContent.trim(),
      el = walk.currentNode.parentElement;
    if (!text || !el.getClientRects().length || el.closest('script,style,title,option,:disabled,.sr'))
      continue;
    const s = getComputedStyle(el),
      svg = el.closest('svg'),
      bg = behind(svg ? svg.parentElement : el);
    let see = 1;
    for (let e = el; e; e = e.parentElement) see *= +getComputedStyle(e).opacity;
    const fg = rgba(svg ? s.fill : s.color),
      [a, b] = [lum(over(fg, bg, fg[3] * see)), lum(bg)].sort((x, y) => y - x),
      ratio = (a + 0.05) / (b + 0.05),
      px = parseFloat(s.fontSize),
      big = px >= 24 || (px >= 18.66 && +s.fontWeight >= 700);
    if (ratio < (big ? 3 : 4.5) - 0.005) out.add(`${ratio.toFixed(2)} "${text.slice(0, 40)}"`);
  }
  return [...out];
}
