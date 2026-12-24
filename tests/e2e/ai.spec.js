import {
  test,
  expect,
  TODAY,
  background,
  byMonth,
  openWith,
  put,
  saveKey,
  session,
  settled,
} from './fixtures.js';
import { fakeAnthropic, said, textReply } from '../helpers/fake-anthropic.js';
import { add } from '../../src/domain/util.js';

// What stands out, the Monday review and the Body switch. Made-up data only, and a stand-in for Claude.

/** Random numbers that are the same every run. */
function dice(seed) {
  let s = seed;
  return () => (s = (s * 16807) % 2147483647) / 2147483647;
}
/**
 * Half a year of three sessions a week. With `effect` every lift is that much better for each extra hour of
 * sleep, and nothing else goes with anything.
 */
function halfYear(effect) {
  const rnd = dice(11),
    sessions = {},
    days = {};
  for (let i = 180; i > 0; i--) {
    const d = add(TODAY, -i),
      sleep = Math.round((6 + rnd() * 3) * 10) / 10;
    days[d] = { _m: 1, sleep, w: 90, steps: 6000 + Math.round(rnd() * 60) * 100 };
    if (![1, 3, 5].includes(i % 7)) continue;
    const kg = (base) => Math.round(base * (1 + effect * (sleep - 7.5) + (rnd() - 0.5) * 0.03) * 100) / 100;
    Object.assign(
      sessions,
      session(d + 'T10', [], {
        items: [
          ['T-bar row', 60],
          ['Smith incline press', 70],
          ['Back squat', 100],
        ].map(([ex, base]) => ({ ex, plan: { sets: 2, r: '6-10' }, sets: [{ kg: kg(base), reps: 8 }] })),
      }),
    );
  }
  return { sessions, days };
}
async function seedHalfYear(gh, effect) {
  const { sessions, days } = halfYear(effect);
  byMonth(gh, 'sessions', sessions);
  byMonth(gh, 'days', days);
}
const bodySwitch = (page) => page.getByRole('switch', { name: /Let the coach see Body data/ });

test.describe('What stands out', () => {
  test('shows a planted link with sleep, and Claude explains it only once Body data is on', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context, [textReply('More sleep, more reps.')]);
    await seedHalfYear(gh, 0.03);
    await openWith(page, 'progress');
    const list = page.locator('#p-outl');
    await expect(list).toContainText('Clear');
    await expect(list).toContainText('sleep');
    // Without a key there is nobody to ask.
    await expect(list.getByRole('button')).toHaveCount(0);

    await saveKey(page);
    await page.goto('/#progress');
    await expect(list.getByRole('button', { name: 'Ask the coach why' })).toHaveCount(0);
    await list.getByRole('button', { name: /switch on Body data/ }).click();
    await expect(page.locator('#v-plan')).toBeVisible();
    await bodySwitch(page).click();
    await page.goto('/#progress');
    await list.getByRole('button', { name: 'Ask the coach why' }).click();
    await expect(list).toContainText('More sleep, more reps.');
    const why = calls.find((c) => said(c).includes('it may still be chance') || said(c).includes('clear:'));
    expect(why.body.model).toBe('claude-opus-5-6');
    expect(said(why)).toContain('Do not look for other patterns');
  });

  test('says so when nothing goes together', async ({ page, gh }) => {
    await seedHalfYear(gh, 0);
    await openWith(page, 'progress');
    await expect(page.locator('#p-outl')).toContainText('Nothing stands out');
    // Food was never logged: that is said once, as a count and not as a request.
    await expect(page.locator('#p-outw')).toContainText('food (0 of 20 sessions)');
  });

  test('says so when there is too little to go on', async ({ page }) => {
    await page.goto('/#progress');
    await expect(page.locator('#p-outl')).toHaveText('Not enough sessions yet.');
  });
});

const REVIEW = `Two sessions, on the floor of 2. T-bar row went down.
=== APP ===
ASK | T-bar row | Repeat 60 kg and get 8 on both sets.
NOTE | T-bar row | Pause at the pad.`;
const LAST = '2026-11-30'; // the Monday of the week before TODAY's
const twoWeeks = () => ({
  ...session('2026-12-02T10', [{ kg: 60, reps: 8 }]),
  ...session('2026-12-04T10', [{ kg: 60, reps: 7 }]),
});
/** Give the review its few seconds, and a little more. */
const wait = (page) => page.waitForTimeout(6500);

test.describe('the Monday review', () => {
  test('writes itself once, is marked as new until read, and leaves its note on the lift', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context, [textReply(REVIEW)]);
    byMonth(gh, 'sessions', twoWeeks());
    put(gh, 'reviews.json', {
      '2026-11-23': {
        _m: 1,
        week: '2026-11-23',
        text: 'Made up.',
        ask: { ex: 'T-bar row', text: 'Add 2.5 kg.' },
      },
    });
    await openWith(page, 'today');
    await saveKey(page);
    await page.goto('/#today');
    const tab = page.locator('#tab-coach');
    await expect(tab).toHaveAttribute('aria-label', 'Coach, new review', { timeout: 15_000 });
    expect(calls).toHaveLength(1);
    expect(calls[0].body).toMatchObject({
      model: 'claude-fable-5-2',
      output_config: { effort: 'high' },
    });
    // It checks what the last review asked for, and knows nothing from the Body tab.
    expect(said(calls[0])).toContain('asked for this: "Add 2.5 kg."');
    expect(said(calls[0])).toContain('You cannot see body weight, food or body scans');
    await expect(page.locator('#v-today .ex[data-i="0"]')).toContainText('Coach: Pause at the pad.');

    await page.goto('/#coach');
    const last = page.locator('#c-last');
    await expect(last.getByText('Two sessions, on the floor of 2.')).toBeVisible();
    await expect(last).not.toContainText('=== APP');
    await expect(last).not.toContainText('NOTE');
    await expect(tab).toHaveAttribute('aria-label', 'Coach');

    // Backed up, and not written again.
    await background(page);
    await expect.poll(() => gh.read('reviews.json')[LAST]?.auto).toBe(true);
    await page.reload();
    await wait(page);
    expect(calls).toHaveLength(1);
  });

  test('one that arrives in the middle of a session does not move Log', async ({ page, context, gh }) => {
    await fakeAnthropic(context, [textReply(REVIEW)]);
    byMonth(gh, 'sessions', twoWeeks());
    await openWith(page, 'plan');
    await saveKey(page);
    await page.goto('/#today');
    const c = page.locator('#v-today .ex[data-i="0"]'),
      y = () => c.locator('[data-act=log]').evaluate((el) => el.getBoundingClientRect().top);
    await c.locator('[data-act=log]').click();
    await page.evaluate(() => document.activeElement.blur());
    await page.locator('#v-today .ex.next').evaluate((el) => el.scrollIntoView({ behavior: 'instant' }));
    const next = page.locator('#v-today .ex.next [data-act=log]'),
      top = () => next.evaluate((el) => el.getBoundingClientRect().top);
    // Logging glides to the next lift, so wait for that to end before measuring.
    await settled(page);
    const was = await top();
    await expect(c).toContainText('Coach: Pause at the pad.', { timeout: 15_000 });
    expect(Math.abs((await top()) - was)).toBeLessThanOrEqual(1);
    expect(await y()).toBeGreaterThan(0);
  });

  test('one asked with Body data stays marked so, also when the switch goes off meanwhile', async ({
    page,
    context,
    gh,
  }) => {
    let answer;
    const held = new Promise((r) => (answer = r)),
      calls = await fakeAnthropic(context, [(m) => held.then(() => textReply(REVIEW)(m))]);
    byMonth(gh, 'sessions', twoWeeks());
    await openWith(page, 'plan');
    await bodySwitch(page).click();
    await saveKey(page);
    await expect.poll(() => calls.length, { timeout: 15_000 }).toBe(1);
    await bodySwitch(page).click();
    answer();
    await expect(page.locator('#tab-coach')).toHaveAttribute('aria-label', 'Coach, new review');
    await background(page);
    await expect.poll(() => gh.files.has('reviews.json')).toBe(true);
    expect(gh.read('reviews.json')[LAST]).toMatchObject({ body: true, auto: true });
  });

  test('does nothing with the switch off', async ({ page, context, gh }) => {
    const calls = await fakeAnthropic(context);
    byMonth(gh, 'sessions', twoWeeks());
    await openWith(page, 'plan');
    await page.getByRole('switch', { name: /Write the Monday review by itself/ }).click();
    await saveKey(page);
    await page.reload();
    await wait(page);
    expect(calls).toHaveLength(0);
  });

  test('skips a week without a session, and does not ask about it', async ({ page, context, gh }) => {
    const calls = await fakeAnthropic(context);
    byMonth(gh, 'sessions', session('2026-11-20T10', [{ kg: 60, reps: 8 }]));
    await openWith(page, 'plan');
    await saveKey(page);
    await page.goto('/#coach');
    await wait(page);
    expect(calls).toHaveLength(0);
  });

  test('uses the older model when the newer one is not available, and says why when none answers', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context, [400, textReply(REVIEW)]);
    byMonth(gh, 'sessions', twoWeeks());
    await openWith(page, 'plan');
    await saveKey(page);
    await page.goto('/#coach');
    await expect(page.locator('#c-last')).toContainText('Two sessions', { timeout: 15_000 });
    expect(calls.map((c) => c.body.model)).toEqual(['claude-fable-5-2', 'claude-opus-5-5']);
    await page.goto('/#plan');
    await expect(page.locator('#s-cost')).toContainText('The older model answered 1 of them.');
  });

  test('a failure is explained on Coach and nothing is lost', async ({ page, context, gh }) => {
    await fakeAnthropic(context, [401]);
    byMonth(gh, 'sessions', twoWeeks());
    await openWith(page, 'plan');
    await saveKey(page);
    await page.goto('/#coach');
    await expect(page.locator('#c-auto')).toContainText('did not get written', { timeout: 15_000 });
    await expect(page.locator('#c-auto')).toContainText('The API key was not accepted');
    await expect(page.locator('#c-rev button').first()).toBeEnabled();
  });
});

test.describe('Body data and the coach', () => {
  const ask = async (page, q) => {
    await page.goto('/#coach');
    await page.locator('#c-q').fill(q);
    await page.locator('#c-ask').click();
    await expect(page.locator('#c-log .ca').last()).toHaveText('Fine.');
  };
  const body = (gh) => {
    byMonth(gh, 'days', { '2026-12-09': { _m: 1, w: 88.8, steps: 9100, sleep: 7.7 } });
    byMonth(gh, 'intake', { '2026-12-09': { _m: 1, kcal: 2345, p: 171 } });
    put(gh, 'dexa.json', { '2026-11-05': { _m: 1, w: 92, fat: 23, ffm: 69 } });
  };
  const SIGNS = ['88.8', '9,100', '9100', '2345', '2,345', '7.7 h', '171 g', 'DEXA scans', 'InBody'];

  test('nothing from Body is sent until the switch is on, and nothing after it is off again', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context);
    body(gh);
    await openWith(page, 'plan');
    await expect(bodySwitch(page)).toHaveAttribute('aria-checked', 'false');
    await saveKey(page);
    await ask(page, 'First?');
    for (const s of SIGNS) expect(said(calls[0])).not.toContain(s);
    await expect(page.locator('#c-foot')).toContainText('does not see your weight, food or scans');

    await page.goto('/#plan');
    await bodySwitch(page).click();
    await ask(page, 'Second?');
    expect(said(calls[1])).toMatch(/2,?345 kcal and 171 g protein/);
    expect(said(calls[1])).toContain('DEXA scans');
    // Seeing food is not a reason to talk about how much of it.
    expect(said(calls[1])).toContain('Give no calorie, protein, step or body weight targets');
    await expect(page.locator('#c-foot')).toContainText('switch that off in Settings');

    await page.goto('/#plan');
    await bodySwitch(page).click();
    await ask(page, 'Third?');
    // The answers in between are gone too: they could quote it.
    expect(said(calls[2])).not.toContain('Second?');
    for (const s of SIGNS) expect(said(calls[2])).not.toContain(s);
  });

  test('a review written with Body data is not passed on once the switch is off', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context);
    put(gh, 'reviews.json', {
      '2026-11-30': { _m: 1, week: '2026-11-30', text: 'Weight fell to 88.8 kg.', body: true },
      '2026-11-23': { _m: 1, week: '2026-11-23', text: 'Three sessions.' },
    });
    await openWith(page, 'plan');
    await saveKey(page);
    await ask(page, 'First?');
    expect(said(calls[0])).toContain('Three sessions.');
    expect(said(calls[0])).not.toContain('Weight fell');
  });

  test('Settings shows what Claude has cost this month', async ({ page, context }) => {
    await fakeAnthropic(context);
    await page.goto('/#plan');
    await expect(page.locator('#s-cost')).toBeHidden();
    await saveKey(page);
    await expect(page.locator('#s-cost')).toHaveText('Claude this month on this device: nothing yet.');
    await ask(page, 'First?');
    await page.goto('/#plan');
    // 10,000 tokens in at $4 and 1,000 out at $20 per million.
    await expect(page.locator('#s-cost')).toContainText('about $0.06 for 1 request');
  });
});

test('Body shows food, protein and steps against a range, with the word beside the color', async ({
  page,
  gh,
}) => {
  put(gh, 'config.json', { body: { _m: 1, kcal: 2500, protein: 170, steps: 9000 } });
  byMonth(gh, 'intake', { '2026-12-10': { _m: 1, kcal: 3000, p: 172 } });
  byMonth(gh, 'days', { '2026-12-10': { _m: 1, steps: 4000 } });
  await openWith(page, 'body');
  await page.locator('#bd-prev').click();
  const food = page.locator('#bd-food');
  await expect(food).toContainText('over');
  await expect(food).toContainText('in range');
  await expect(food).toContainText(/\d to \d/);
});
