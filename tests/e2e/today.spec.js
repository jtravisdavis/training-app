import {
  test,
  expect,
  byMonth,
  logSet,
  openLift,
  openWith,
  put,
  session,
  setsOf,
  settled,
} from './fixtures.js';

// Today around the logging card: the lifts still to come, the brief, what to do when a machine is taken, and
// the lines after Finish. Made-up data only. All of it works with no connection and no key.

const card = (page, i) => page.locator(`#v-today .ex[data-i="${i}"]`);
const logs = (page) => page.locator('#v-today [data-act=log]');
/** Friday's plan as it was done a week ago: every set of the row hit the top of its range, the rest did not. */
const lastWeek = (row = 10) =>
  session('2026-12-04T10', [], {
    items: [
      ['T-bar row', 60, row, '6-10'],
      ['Kelso shrug', 60, 9, '10-15'],
      ['Pull-up', 0, 7, '6-10'],
      ['Reverse fly', 7.5, 13, '12-20'],
      ['Cable curl', 20, 9, '8-12'],
      ['Cable crunch', 30, 10, '8-15'],
    ].map(([ex, kg, reps, r]) => ({ ex, plan: { sets: 2, r }, sets: [1, 2].map(() => ({ kg, reps })) })),
  });

test.describe('lifts still to come', () => {
  test('are on one line each, with both halves of a superset open', async ({ page, gh }) => {
    byMonth(gh, 'sessions', lastWeek());
    await openWith(page, 'today');
    await expect(logs(page)).toHaveCount(2);
    await expect(card(page, 0)).toHaveClass(/next/);
    await expect(card(page, 0).locator('h3')).toContainText('T-bar row');
    await expect(card(page, 1).locator('h3')).toContainText('Kelso shrug');
    // The line says what to do today and what was done last time.
    await expect(card(page, 4)).toContainText('Cable curl');
    await expect(card(page, 4)).toContainText('20 kg, beat 9 · last 20 × 9, 20 × 9');
    await expect(card(page, 4).getByRole('button')).toHaveAttribute('aria-expanded', 'false');
  });

  test('need no extra tap when the session is done in order', async ({ page }) => {
    await page.goto('/');
    const total = +(await page.locator('#t-pn').textContent()).match(/of (\d+) sets/)[1];
    for (let n = 1; n <= total; n++) {
      const next = page.locator('#v-today .ex.next');
      if (await next.locator('[data-f=kg]').count()) await next.locator('[data-f=kg]').fill('20');
      const reps = next.locator('[data-f=reps], [data-f=l], [data-f=r]');
      for (const x of await reps.all()) await x.fill('8');
      await next.locator('[data-act=log]').click();
      await expect(page.locator('#t-pn')).toHaveText(`${n} of ${total} sets`);
    }
    await expect(page.locator('#v-today .ex.next [data-act=log]')).toHaveCount(0);
  });

  test('open with one tap without moving under the finger, and close again', async ({ page }) => {
    await page.goto('/');
    await settled(page);
    const y = () => card(page, 4).evaluate((el) => el.getBoundingClientRect().top);
    await card(page, 4).scrollIntoViewIfNeeded();
    const was = await y();
    await card(page, 4).getByRole('button', { name: 'Open Cable curl' }).click();
    await expect(card(page, 4).locator('[data-act=log]')).toBeVisible();
    expect(Math.abs((await y()) - was)).toBeLessThanOrEqual(1);
    // The lifts that belong on screen stay there.
    await expect(logs(page)).toHaveCount(3);
    const close = card(page, 4).getByRole('button', { name: 'Close Cable curl' });
    await expect(close).toBeFocused();
    await close.click();
    await expect(logs(page)).toHaveCount(2);
    await expect(card(page, 4).getByRole('button', { name: 'Open Cable curl' })).toBeFocused();
  });

  test('a lift started out of order stays open until it is done', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 20, 10, 4);
    await openLift(page, 3);
    await expect(card(page, 4).locator('[data-act=log]')).toHaveText('Log set 2 of 2');
    await page.reload();
    await expect(setsOf(page, 4)).toHaveCount(1);
  });

  test('all stay open when the switch in Settings is off', async ({ page }) => {
    await page.goto('/#plan');
    const sw = page.getByRole('switch', { name: /Fold lifts still to come/ });
    await expect(sw).toHaveAttribute('aria-checked', 'true');
    await sw.click();
    await expect(sw).toHaveAttribute('aria-checked', 'false');
    await page.goto('/#today');
    await expect(logs(page)).toHaveCount(6);
    await page.reload();
    await expect(logs(page)).toHaveCount(6);
  });
});

test.describe('the brief and the finish lines', () => {
  test('the brief says where to add load, and logging moves nothing under it', async ({ page, gh }) => {
    byMonth(gh, 'sessions', lastWeek());
    await openWith(page, 'today');
    const b = page.locator('#t-brief');
    await expect(b).toHaveText('Add load on T-bar row. Beat the reps on the rest.');
    await expect(card(page, 0).locator('[data-f=kg]')).toHaveValue('65');
    await card(page, 0).locator('[data-act=log]').click();
    await expect(b).toHaveText('Add load on T-bar row. Beat the reps on the rest.');
  });

  test('after Finish it says what moved and where to add load next time', async ({ page, gh }) => {
    byMonth(gh, 'sessions', lastWeek(9));
    await openWith(page, 'today');
    await expect(page.locator('#t-fin')).toBeHidden();
    for (let n = 0; n < 2; n++) await logSet(page, 60, 10, 0);
    for (let n = 0; n < 2; n++) await logSet(page, 60, 9, 1);
    await page.locator('#t-finish').click();
    await expect(page.locator('#t-fin')).toHaveText(
      'Up on last time: T-bar row. 1 held.Next time add load: T-bar row to 65 kg.',
    );
    await expect(page.locator('#t-brief')).toBeHidden();
  });

  test('nothing is said before there is anything to say', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#t-brief')).toBeHidden();
    await expect(page.locator('#t-fin')).toBeHidden();
  });
});

test.describe('when a machine is taken', () => {
  test('⋯ offers lifts for the same muscle, one tap each, and Undo puts the plan back', async ({ page }) => {
    await page.goto('/');
    const c = card(page, 0);
    await expect(c.locator('[data-act=swapto]')).toHaveCount(0);
    await c.locator('[data-act=more]').click();
    await expect(c.locator('.menu')).toContainText('Machine taken? Swap for:');
    const list = c.locator('[data-act=swapto]');
    await expect(list).toHaveCount(3);
    const to = await list.first().getAttribute('data-ex');
    await list.first().click();
    await expect(c.locator('h3')).toContainText(to);
    await expect(c.locator('[data-act=log]')).toBeVisible();
    await page.locator('#toast button').click();
    await expect(c.locator('h3')).toContainText('T-bar row');
  });

  test('sets already done stay on the lift they were done on', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 20, 10, 4);
    await card(page, 4).locator('[data-act=more]').click();
    await card(page, 4).locator('[data-act=swapto]').first().click();
    await expect(page.locator('#toast')).toContainText('1 set stays on Cable curl');
    await expect(card(page, 4)).toContainText('20 × 10');
    await expect(card(page, 5).locator('[data-act=log]')).toHaveText('Log set 1 of 1');
  });

  test('in a hotel gym the card itself offers what can be done there', async ({ page }) => {
    await page.goto('/#week');
    await page.locator('[data-tv=on]').click();
    await page.goto('/#today');
    const n = await page.locator('#v-today .ex').count();
    // A machine the hotel does not have, added by hand.
    await page.locator('#t-add').selectOption('T-bar row');
    const c = card(page, n);
    await expect(c).toContainText('Often missing in a hotel gym. Swap for:');
    const names = await c
      .locator('[data-act=swapto]')
      .evaluateAll((x) => x.map((b) => b.getAttribute('data-ex')));
    expect(names.length).toBeGreaterThan(0);
    expect(names.join()).not.toMatch(/machine|cable|smith|T-bar/i);
  });
});

test('a note from the last review shows on its lift, and not once it is old', async ({ page, gh }) => {
  const review = (week) => ({
    [week]: { _m: 1, week, text: 'Made up.', notes: [{ ex: 'T-bar row', text: 'Pause at the pad.' }] },
  });
  put(gh, 'reviews.json', review('2026-11-30'));
  await openWith(page, 'today');
  await expect(card(page, 0)).toContainText('Coach: Pause at the pad.');
  await page.clock.setFixedTime(new Date('2026-12-25T10:00:00Z'));
  await page.reload();
  await expect(card(page, 0).locator('h3')).toContainText('T-bar row');
  await expect(card(page, 0)).not.toContainText('Pause at the pad.');
});
