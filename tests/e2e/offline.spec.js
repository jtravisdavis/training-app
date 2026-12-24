import { test, expect, logSet, setsOf } from './fixtures.js';
import { serveDist } from '../helpers/static-server.js';

test.use({ serviceWorkers: 'allow' });

test('once opened, the app starts and logs with no connection', async ({ page }) => {
  // The app's own server goes away for real. That is what "no connection" means to an installed web app,
  // and it works the same in every browser engine, which the browsers' own offline switches do not.
  const site = await serveDist();
  try {
    await page.goto(site.url);
    await page.waitForFunction(() => !!navigator.serviceWorker.controller);
    await site.stop();
    await page.reload();
    await expect(page.locator('#v-today .ex').first()).toBeVisible();
    // Styles and fonts come from the cache too, not just the page.
    expect(await page.evaluate(() => getComputedStyle(document.querySelector('.tabs')).position)).toBe(
      'fixed',
    );
    await page.evaluate(() => document.fonts.ready);
    expect(await page.evaluate(() => document.fonts.check('16px Barlow'))).toBe(true);
    await logSet(page, 60, 6);
    await page.reload();
    await expect(setsOf(page)).toHaveCount(1);
    for (const tab of ['week', 'progress', 'coach', 'plan']) {
      await page.goto(site.url + '#' + tab);
      await expect(page.locator('#v-' + tab)).toBeVisible();
    }
  } finally {
    await site.stop();
  }
});

test('ships a valid install manifest and icons', async ({ page, request }) => {
  await page.goto('/');
  const href = await page.locator('link[rel=manifest]').getAttribute('href');
  const manifest = await (await request.get(new URL(href, page.url()).href)).json();
  expect(manifest.display).toBe('standalone');
  // The name has Vietnamese accents: it must reach the home screen intact, not as mangled bytes.
  expect(manifest).toMatchObject({ name: 'Tập Gì', short_name: 'Tập Gì' });
  await expect(page).toHaveTitle('Tập Gì');
  expect(await page.locator('meta[name="apple-mobile-web-app-title"]').getAttribute('content')).toBe(
    'Tập Gì',
  );
  expect(manifest.icons.some((i) => i.sizes === '512x512' && i.purpose === 'maskable')).toBe(true);
  const icons = manifest.icons.map((i) => new URL(i.src, new URL(href, page.url())).href);
  for (const rel of ['icon', 'apple-touch-icon'])
    icons.push(await page.locator(`link[rel="${rel}"]`).evaluate((l) => l.href));
  for (const icon of icons) {
    const r = await request.get(icon);
    expect(r.ok(), icon).toBe(true);
    // The test server answers a missing file with the page itself, so the type is what proves an icon is there.
    expect(r.headers()['content-type'], icon).toMatch(/^image\//);
  }
});
