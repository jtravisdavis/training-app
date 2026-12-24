import { test, expect, logSet, openLift, setsOf, session } from './fixtures.js';

// The logging card and the rest timer, at the three phone sizes the design was measured on.
const PHONES = [
  [393, 759],
  [375, 647],
  [360, 716],
];
const card = (page, i) => page.locator(`#v-today .ex[data-i="${i}"]`);
const log = (page, i) => card(page, i).locator('[data-act=log]');
const box = (loc) => loc.evaluate((el) => el.getBoundingClientRect().toJSON());

/** A made-up earlier session, so the cards carry last time's numbers and a cue, and a voice service for the mic. */
async function ready(page, w, h) {
  await page.setViewportSize({ width: w, height: h });
  await page.emulateMedia({ reducedMotion: 'reduce' });
  await page.addInitScript(() => {
    const F = class {
      start() {}
      stop() {}
      abort() {}
    };
    window.SpeechRecognition ||= F;
    window.webkitSpeechRecognition ||= F;
  });
  await page.goto('/#week');
  const items = [
    ['T-bar row', 55, 9],
    ['Kelso shrug', 60, 10],
    ['Pull-up', 0, 8],
    ['Reverse fly', 6, 12],
    ['Cable curl', 20, 10],
    ['Cable crunch', 30, 12],
  ].map(([ex, kg, reps]) => ({
    ex,
    plan: { sets: 2, r: '8-12' },
    sets: [1, 2].map(() => ({ kg, reps, ...(ex === 'Reverse fly' ? { l: reps, r: reps } : {}) })),
  }));
  const doc = Object.values(session('2026-12-08-pull', []))[0];
  await page.locator('#b-restf').setInputFiles({
    name: 'training-log.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify({ sessions: [{ id: '2026-12-08-pull', ...doc, items }] })),
  });
  await page.locator('#b-restgo').click();
  await expect(page.locator('#b-msg')).toContainText('Restored');
  await page.goto('/#today');
  await expect(card(page, 0)).toContainText('55 × 9');
}

for (const [w, h] of PHONES)
  test(`Log is in full view for every set at ${w}×${h}, and stays put after set 1`, async ({ page }) => {
    await ready(page, w, h);
    const tabs = (await box(page.locator('nav.tabs'))).top;
    const n = await page.locator('#v-today .ex').count();
    for (let i = 0; i < n; i++) {
      const see = async (set) => {
        // After a set the app may scroll to the superset partner in the next frame. Let it finish first.
        await page.evaluate(() => new Promise((r) => requestAnimationFrame(() => requestAnimationFrame(r))));
        await card(page, i).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
        const b = await box(log(page, i));
        expect(b.bottom, `exercise ${i + 1}, set ${set}`).toBeLessThanOrEqual(tabs);
        const bar = await box(page.locator('#t-prog'));
        expect(b.top).toBeGreaterThanOrEqual(bar.bottom);
        return b.top - (await box(card(page, i))).top;
      };
      const one = await see(1);
      await log(page, i).click();
      await expect(setsOf(page, i)).toHaveCount(1);
      const two = await see(2);
      expect(Math.abs(two - one), `Log moved on exercise ${i + 1}`).toBeLessThanOrEqual(1);
      await log(page, i).click();
      await expect(card(page, i)).toHaveClass(/mini/);
    }
  });

test('the card still offers set count, setup note, swap and remove, behind ⋯', async ({ page }) => {
  await ready(page, 375, 647);
  await openLift(page, 4);
  const c = card(page, 4);
  await expect(c.locator('[data-act=sinc]')).toBeHidden();
  await c.locator('[data-act=more]').click();
  await c.locator('[data-act=sinc]').click();
  await expect(c.locator('.tgt')).toContainText('3 sets');
  await expect(log(page, 4)).toHaveText('Log set 1 of 3');
  // The menu stays open, so the count can be tapped again.
  await c.locator('[data-act=sdec]').click();
  await expect(c.locator('.tgt')).toContainText('2 sets');
  await c.locator('[data-f=setup]').fill('Pin 4, rope');
  await c.locator('[data-act=more]').click();
  await expect(c.locator('.setl')).toHaveText('Pin 4, rope');
  await page.reload();
  await openLift(page, 4);
  await expect(card(page, 4).locator('.setl')).toHaveText('Pin 4, rope');
  await expect(c.locator('[data-f=swap]')).toBeHidden();
});

test('the weight box says what the number means where that is not obvious', async ({ page }) => {
  await ready(page, 375, 647);
  await openLift(page, 2);
  await expect(card(page, 2)).toContainText('kg added');
  await expect(card(page, 0).locator('[data-f=kg]')).toHaveAttribute('aria-label', 'kg');
});

test('every control on the card is a full-size target', async ({ page }) => {
  await ready(page, 320, 568);
  await logSet(page, 20, 10, 4);
  await openLift(page, 2);
  await expect(card(page, 2).locator('[data-act=close]')).toBeVisible();
  await card(page, 4).locator('[data-act=more]').click();
  await expect(card(page, 4).locator('[data-act=swapto]').first()).toBeVisible();
  // The whole list, so the lines of the lifts still to come are in it.
  const small = await page.locator('#t-list').evaluate((el) =>
    [...el.querySelectorAll('button, input, select')]
      .filter((x) => x.offsetParent)
      .map((x) => ({ x: x.dataset.act || x.dataset.f, ...x.getBoundingClientRect().toJSON() }))
      .filter((r) => r.height < 44 || r.width < 44)
      .map((r) => `${r.x} ${Math.round(r.width)}×${Math.round(r.height)}`),
  );
  expect(small).toEqual([]);
});

test.describe('rest timer', () => {
  const timer = (page) => page.locator('#timer');

  test('sits in the bar at the top and never over a Log button', async ({ page }) => {
    await ready(page, 375, 647);
    const before = await box(card(page, 0));
    await openLift(page, 4);
    await log(page, 4).click();
    await expect(timer(page)).toBeVisible();
    await expect(timer(page)).toContainText('Rest 2:00');
    const t = await box(timer(page)),
      bar = await box(page.locator('#t-prog'));
    expect(t.top).toBeGreaterThanOrEqual(bar.top);
    expect(t.bottom).toBeLessThanOrEqual(bar.bottom);
    // Its arrival does not push the page down.
    await page.evaluate(() => scrollTo(0, 0));
    expect((await box(card(page, 0))).height).toBeCloseTo(before.height, 0);
    await expect(timer(page)).toHaveAccessibleName(/Rest 2:00/);
  });

  test('one tap does not end it, a second one does', async ({ page }) => {
    await ready(page, 375, 647);
    await openLift(page, 4);
    await log(page, 4).click();
    await timer(page).click();
    await expect(timer(page)).toBeVisible();
    await expect(timer(page)).toHaveText('Stop rest?');
    await timer(page).click();
    await expect(timer(page)).toBeHidden();
  });

  test('is still running after the app is closed and opened again', async ({ page }) => {
    await ready(page, 375, 647);
    await openLift(page, 4);
    await log(page, 4).click();
    await page.clock.setFixedTime(new Date('2026-12-11T10:00:30Z'));
    await page.reload();
    await expect(timer(page)).toContainText('Rest 1:30');
    await page.clock.setFixedTime(new Date('2026-12-11T10:02:05Z'));
    await expect(timer(page)).toContainText('Go · +0:05');
    // Nothing is lost once the rest is over, so one tap clears it, for good.
    await timer(page).click();
    await expect(timer(page)).toBeHidden();
    await page.reload();
    await expect(card(page, 0)).toBeVisible();
    await expect(timer(page)).toBeHidden();
  });

  test('stays in sight on the other tabs', async ({ page }) => {
    await ready(page, 375, 647);
    await openLift(page, 4);
    await log(page, 4).click();
    await page.locator('nav.tabs a[href="#week"]').click();
    await expect(timer(page)).toBeInViewport();
    // Scrolled to the end, it covers nothing.
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    const last = await box(page.locator('#b-fold'));
    expect(last.bottom).toBeLessThanOrEqual((await box(timer(page))).top);
    await page.locator('nav.tabs a[href="#today"]').click();
    await expect(page.locator('#t-prog #timer')).toBeVisible();
  });
});

test('after Log, a keyboard or screen reader is still on a Log button', async ({ page }) => {
  await ready(page, 375, 647);
  await openLift(page, 4);
  await log(page, 4).click();
  await expect(log(page, 4)).toBeFocused();
  await log(page, 4).click();
  await expect(log(page, 0)).toBeFocused();
});

test('the message about the last set is gone once the next one is logged', async ({ page }) => {
  await ready(page, 375, 647);
  await log(page, 0).click();
  await expect(page.locator('#toast')).toContainText('Now Kelso shrug');
  await log(page, 1).click();
  await expect(page.locator('#toast')).toBeHidden({ timeout: 1000 });
});

const picked = (box) => box.evaluate((el) => el.value.slice(el.selectionStart, el.selectionEnd));

test('tapping a number box selects it, so typing replaces the number', async ({ page }) => {
  await ready(page, 375, 647);
  await openLift(page, 4);
  const kg = card(page, 4).locator('[data-f=kg]');
  await kg.click();
  await expect.poll(() => picked(kg)).toBe('20');
  await page.keyboard.type('24');
  await expect(kg).toHaveValue('24');
  // A second tap in the same box is for placing the cursor, not for selecting everything again.
  await kg.click();
  await page.waitForTimeout(50);
  expect(await picked(kg)).toBe('');
});

// Safari puts the cursor back where the finger was once the tap is over, which drops the selection. When in the
// tap that happens differs by version, so both moments are played here in every browser.
for (const moment of ['mouseup', 'click'])
  test(`the number stays selected when the browser moves the cursor on ${moment}`, async ({ page }) => {
    await ready(page, 375, 647);
    await openLift(page, 4);
    await page.evaluate((moment) => {
      window.addEventListener(moment, (e) => {
        if (!e.defaultPrevented && e.target.matches('input')) e.target.setSelectionRange(1, 1);
      });
    }, moment);
    const kg = card(page, 4).locator('[data-f=kg]');
    await kg.click();
    await expect.poll(() => picked(kg)).toBe('20');
    await page.keyboard.type('24');
    await expect(kg).toHaveValue('24');
  });
