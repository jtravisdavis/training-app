import { test, expect, logSet } from './fixtures.js';

const SIZES = [
  ['small phone', 320, 568],
  ['phone', 390, 844],
  ['phone on its side', 844, 390],
  ['tablet', 768, 1024],
  ['laptop', 1280, 800],
];
const TABS = ['today', 'week', 'body', 'progress', 'coach', 'plan'];

for (const [name, width, height] of SIZES) {
  test(`fits a ${name} (${width}×${height}) with nothing off screen`, async ({ page }) => {
    await page.setViewportSize({ width, height });
    // With a key, so that what only the coach adds is measured too. Nothing here asks it anything.
    await page.addInitScript(() => localStorage.setItem('tl-ai', 'sk-ant-api03-test-key-0123456789abcdef'));
    await page.goto('/');
    await logSet(page, 60, 6);
    for (const tab of TABS) {
      await page.goto('/#' + tab);
      await expect(page.locator('#v-' + tab)).toBeVisible();
      await page.evaluate(
        (t) => document.querySelectorAll(`#v-${t} details`).forEach((d) => (d.open = true)),
        tab,
      );
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${tab} scrolls sideways`).toBeLessThanOrEqual(0);
      // Used with a thumb: every control must be a full-size target, the ones in folded sections too.
      // Today has its own rules for the narrow set boxes (card.spec.js).
      const small = await page.evaluate(
        (t) =>
          t === 'today'
            ? []
            : [
                ...document.querySelectorAll(
                  ['button', 'summary', 'select', 'a', 'input:not([type=checkbox])', 'textarea']
                    .map((x) => `#v-${t} ${x}, nav.tabs ${x}`)
                    .join(', '),
                ),
              ]
                .filter((el) => el.offsetParent && el.getClientRects().length)
                .map((el) => ({
                  el: el.id || el.name || el.dataset.act || el.textContent.trim().slice(0, 24),
                  day: !!el.closest('#w-strip'),
                  h: Math.round(el.getBoundingClientRect().height),
                  w: Math.round(el.getBoundingClientRect().width),
                }))
                // Seven days side by side cannot each be 44 wide on 320 px: 39, and twice as high.
                .filter((r) => r.h < 44 || r.w < (r.day && innerWidth < 360 ? 38 : 44)),
        tab,
      );
      expect(small, `${tab} has controls that are too small`).toEqual([]);
    }
  });
}
