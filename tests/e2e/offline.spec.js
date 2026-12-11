import { test, expect, logSet, setsOf } from './fixtures.js';

test.use({ serviceWorkers: 'allow' });

test('once opened, the app starts and logs with no connection', async ({ page, context }) => {
  await page.goto('/');
  await page.waitForFunction(() => !!navigator.serviceWorker.controller);
  await context.setOffline(true);
  await page.reload();
  await expect(page.locator('#v-today .ex').first()).toBeVisible();
  // Styles and fonts come from the cache too, not just the page.
  expect(await page.evaluate(() => getComputedStyle(document.querySelector('.tabs')).position)).toBe('fixed');
  await page.evaluate(() => document.fonts.ready);
  expect(await page.evaluate(() => document.fonts.check('16px Barlow'))).toBe(true);
  await logSet(page, 60, 6);
  await page.reload();
  await expect(setsOf(page)).toHaveCount(1);
  for (const tab of ['week', 'progress', 'coach', 'plan']) {
    await page.goto('/#' + tab);
    await expect(page.locator('#v-' + tab)).toBeVisible();
  }
});

test('ships a valid install manifest and icons', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await request.get(new URL(href, page.url()).href)).json();
  expect(manifest.display).toBe('standalone');
  expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
  for (const icon of manifest.icons) {
    const r = await request.get(new URL(icon.src, new URL(href, page.url())).href);
    expect(r.ok(), icon.src).toBe(true);
  }
  expect((await request.get('/icons/apple-touch-icon.png')).ok()).toBe(true);
});
