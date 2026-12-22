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
    await page.goto('/');
    await logSet(page, 60, 6);
    for (const tab of TABS) {
      await page.goto('/#' + tab);
      await expect(page.locator('#v-' + tab)).toBeVisible();
      const over = await page.evaluate(
        () => document.documentElement.scrollWidth - document.documentElement.clientWidth,
      );
      expect(over, `${tab} scrolls sideways`).toBeLessThanOrEqual(0);
    }
    // The setup screens are used once, on a phone, with a thumb: every control must be a full-size target.
    const small = await page.evaluate(() =>
      [
        ...document.querySelectorAll(
          '#sa-sync button, #sa-sync input, #sa-sync a, #sa-ai button, #sa-ai input, #sa-ai a, #sa-app button, #b-restore button',
        ),
      ]
        .filter((el) => el.offsetParent)
        .map((el) => ({
          id: el.id,
          h: Math.round(el.getBoundingClientRect().height),
          w: Math.round(el.getBoundingClientRect().width),
        }))
        .filter((r) => r.h < 44 || r.w < 44),
    );
    expect(small).toEqual([]);
  });
}
