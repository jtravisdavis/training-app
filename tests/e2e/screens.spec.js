import { test, expect, TODAY, connect, fold, session } from './fixtures.js';
import { add } from '../../src/domain/util.js';

// How the Week, Body, Progress, Coach and Plan screens are laid out. Made-up data only.
const put = (gh, file, o) => gh.files.set(file, JSON.stringify(o));
const lift = (d, kg, ex = 'T-bar row') =>
  session(d + 'T10', [], { items: [{ ex, sets: [{ kg, reps: 8 }] }] });
async function open(page, tab) {
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#' + tab);
}
const top = (page, s) =>
  page
    .locator(s)
    .first()
    .evaluate((el) => el.getBoundingClientRect().top);

test('every tab has an icon and a name, and the open one is marked', async ({ page }) => {
  await page.goto('/#week');
  const tabs = page.locator('nav.tabs a:visible');
  await expect(tabs).toHaveText(['Today', 'Week', 'Body', 'Progress', 'Coach', 'Plan']);
  await expect(tabs.locator('svg[aria-hidden=true]')).toHaveCount(6);
  await expect(page.locator('nav.tabs a[aria-current=page]')).toHaveText('Week');
  const look = (s) =>
    page.locator(s).evaluate((el) => [getComputedStyle(el).color, getComputedStyle(el).fontWeight]);
  const [on, off] = [await look('nav.tabs a[aria-current=page]'), await look('nav.tabs a[href="#plan"]')];
  // Not by color alone.
  expect(on[0]).not.toBe(off[0]);
  expect(+on[1]).toBeGreaterThan(+off[1]);
});

test.describe('Week', () => {
  test('this week lists every day, an earlier week only what was logged', async ({ page, gh }) => {
    put(gh, 'sessions/2026-12.json', { ...lift('2026-12-03', 50), ...lift('2026-12-08', 55) });
    await open(page, 'week');
    const rows = page.locator('#w-sess > *');
    await expect(rows).toHaveCount(7);
    await expect(rows.nth(0)).toContainText('Not logged');
    await expect(rows.nth(1)).toContainText('1 set');
    await expect(rows.nth(4)).toContainText('(today)');
    await expect(rows.nth(4)).toContainText('Planned');
    await expect(rows.nth(6)).toContainText('Rest');
    await page.locator('#w-prev').click();
    await expect(rows).toHaveCount(1);
    await expect(rows).toContainText('Thu');
    await page.locator('#w-prev').click();
    await expect(page.locator('#w-sess')).toHaveText('No sessions logged this week.');
  });

  test('a logged day opens to its sets, stays open, and leads to editing', async ({ page, gh }) => {
    put(gh, 'sessions/2026-12.json', lift('2026-12-08', 55));
    await open(page, 'week');
    const day = page.locator('#w-sess details');
    await expect(day.getByText('55 × 8')).toBeHidden();
    await day.locator('summary').click();
    await expect(day.getByText('55 × 8')).toBeVisible();
    await page.locator('#w-prev').click();
    await page.locator('#w-next').click();
    await expect(day.getByText('55 × 8')).toBeVisible();
    await day.getByRole('button', { name: 'Edit this session' }).click();
    await expect(page.locator('#v-today')).toBeVisible();
    await expect(page.locator('#v-today .ex').first()).toContainText('55 × 8');
  });

  test('travel mode is a quiet row until it is on, then it leads the screen', async ({ page }) => {
    await page.goto('/#week');
    expect(await top(page, '#w-trv')).toBeGreaterThan(await top(page, '#w-sess'));
    await page.locator('[data-tv=on]').click();
    await expect(page.locator('#w-trv')).toContainText('Travel mode on');
    expect(await top(page, '#w-trv')).toBeLessThan(await top(page, '#w-floor'));
    await expect(page.locator('#w-sess > *').nth(4)).toContainText('Away');
    await page.locator('[data-tv=off]').click();
    expect(await top(page, '#w-trv')).toBeGreaterThan(await top(page, '#w-sess'));
  });

  test('sets still to do this week are neutral, not red', async ({ page, gh }) => {
    await page.clock.setFixedTime(new Date('2026-12-07T18:00:00Z')); // Monday
    put(gh, 'sessions/2026-12.json', lift('2026-12-07', 55));
    await open(page, 'week');
    const lats = page.locator('#w-vol > div', { hasText: 'Lats' });
    await expect(lats).toContainText('to go');
    await expect(lats).not.toContainText('behind');
  });
});

test('Body tells a problem from a reminder, in words as well as color', async ({ page, gh }) => {
  const days = {};
  // Flat for five weeks on a cut.
  for (let i = 0; i < 35; i++) days[add(TODAY, -i)] = { _m: 1, w: 90 };
  for (const m of ['2026-11', '2026-12'])
    put(gh, `days/${m}.json`, Object.fromEntries(Object.entries(days).filter(([d]) => d.startsWith(m))));
  await open(page, 'body');
  const alert = page.locator('#bd-flags .alert');
  await expect(alert).toHaveCount(1);
  await expect(alert).toContainText('Rate below target for two weeks');
  await expect(alert.locator('.tag')).toHaveText('Slow');
  await expect(page.locator('#bd-flags .bad')).toHaveCount(0);
});

test('Body names the day it is on, and the date box behind the name still opens', async ({ page }) => {
  await page.goto('/#body');
  await expect(page.locator('#bd-day')).toHaveText('Fri 11 Dec');
  const [text, box] = await Promise.all(
    ['#bd-day', '#bd-date'].map((s) => page.locator(s).evaluate((el) => el.getBoundingClientRect().toJSON())),
  );
  // The real date box covers the text, so a tap on the text reaches it.
  expect(box.left).toBeLessThanOrEqual(text.left);
  expect(box.right).toBeGreaterThanOrEqual(text.right);
  await expect(page.locator('#bd-date')).toHaveAttribute('aria-label', /./);
});

test('Progress shows the history of the lift that was tapped', async ({ page, gh }) => {
  put(gh, 'sessions/2026-12.json', { ...lift('2026-12-02', 50), ...lift('2026-12-08', 20, 'Cable curl') });
  await open(page, 'progress');
  await page.locator('#p-lifts [data-ex="Cable curl"]').click();
  await expect(page.locator('#p-ex')).toHaveValue('Cable curl');
  await expect(page.locator('#p-last')).toContainText('20 × 8');
  await expect(page.locator('#p-lifts [aria-pressed=true]')).toHaveCount(1);
  await expect(page.locator('#p-alls')).not.toHaveAttribute('open');
  await fold(page, '#p-alls');
  await expect(page.locator('#p-list li')).toHaveCount(1);
});

test('Progress has no empty history card before anything is logged', async ({ page }) => {
  await page.goto('/#progress');
  await expect(page.locator('#p-lifts li').first()).toBeVisible();
  await expect(page.locator('#p-hist')).toBeHidden();
});

test('a common question moves up when it is asked, and comes back when answers are cleared', async ({
  page,
  context,
}) => {
  const ev = (o) => `event: ${o.type}\ndata: ${JSON.stringify(o)}\n\n`;
  await context.route('https://api.anthropic.com/**', (r) =>
    r.fulfill({
      status: 200,
      contentType: 'text/event-stream',
      headers: { 'access-control-allow-origin': '*' },
      body:
        ev({
          type: 'message_start',
          message: {
            id: 'm',
            type: 'message',
            role: 'assistant',
            model: 'claude-opus-5-5',
            content: [],
            stop_reason: null,
            stop_sequence: null,
            usage: { input_tokens: 1, output_tokens: 1 },
          },
        }) +
        ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }) +
        ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text: 'Hold the load.' } }) +
        ev({ type: 'content_block_stop', index: 0 }) +
        ev({
          type: 'message_delta',
          delta: { stop_reason: 'end_turn', stop_sequence: null },
          usage: { output_tokens: 1 },
        }) +
        ev({ type: 'message_stop' }),
    }),
  );
  await page.goto('/#plan');
  await fold(page, '#sa-ai');
  await page.locator('#sa-key').fill('sk-ant-api03-test-key-0123456789abcdef');
  await page.locator('#sa-keysave').click();
  await page.goto('/#coach');
  const list = page.locator('#c-quick button');
  await expect(list).toHaveCount(4);
  const q = await list.first().textContent();
  await list.first().click();
  await expect(page.locator('#c-log .ca')).toHaveText('Hold the load.');
  await expect(page.locator('#c-log')).toContainText(q);
  await expect(list).toHaveCount(3);
  await page.locator('#c-clear').click();
  await expect(list).toHaveCount(4);
});

test.describe('Plan', () => {
  test('the first edit moves nothing, and Save stays in reach down the page', async ({ page }) => {
    await page.goto('/#plan');
    const today = page.locator('#pl-days .pday[open]');
    await expect(today).toHaveCount(1);
    await expect(today.locator('summary')).toContainText('Fri');
    await expect(page.locator('#pl-save')).toBeHidden();
    const plus = today.locator('[data-act=pinc]').first(),
      before = await plus.evaluate((el) => el.getBoundingClientRect().top + scrollY);
    await plus.click();
    expect(await plus.evaluate((el) => el.getBoundingClientRect().top + scrollY)).toBeCloseTo(before, 0);
    await expect(page.locator('#pl-msg')).toHaveText('Unsaved changes');
    await page.evaluate(() => scrollTo(0, document.body.scrollHeight));
    await expect(page.locator('#pl-save')).toBeInViewport();
    await page.locator('#pl-save').click();
    await expect(page.locator('#pl-msg')).toHaveText('Saved');
    await expect(page.locator('#pl-save')).toBeHidden();
  });

  test('Discard puts the saved plan back', async ({ page }) => {
    await page.goto('/#plan');
    const sets = page.locator('#pl-days .pday[open] .pst span').first(),
      was = await sets.textContent();
    await page.locator('#pl-days .pday[open] [data-act=pinc]').first().click();
    await expect(sets).not.toHaveText(was);
    await page.locator('#pl-undo').click();
    await expect(sets).toHaveText(was);
    await expect(page.locator('#pl-msg')).toHaveText('Changes discarded');
    await page.reload();
    await expect(sets).toHaveText(was);
    await expect(page.locator('#pl-save')).toBeHidden();
  });

  test('a folded setting says what it is set to', async ({ page }) => {
    await page.goto('/#plan');
    await expect(page.locator('#s-phf > summary')).toContainText('Cut');
    await expect(page.locator('#s-rsf > summary')).toContainText('120 seconds');
    await expect(page.locator('#sa-ai > summary')).toContainText('Off');
    // Backup is off, which needs doing: that one is already open.
    await expect(page.locator('#sa-sync')).toHaveAttribute('open');
  });
});
