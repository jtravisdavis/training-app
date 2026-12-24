import { test, expect, fold, logSet, setsOf } from './fixtures.js';

// Inside Claude the page is handed its database and other services through window.claude.use. This stands
// in for that, to prove the same build still works there and shows none of the standalone-only screens.
const HOST = `(() => {
  const store = {};
  const subs = [];
  const notify = () => subs.forEach((f) => f());
  const doc = (p) => ({
    set: async (d) => { store[p] = JSON.parse(JSON.stringify(d)); notify(); },
    onSnapshot: (cb) => { const f = () => cb({ exists: p in store, data: () => store[p], metadata: { fromCache: false } }); subs.push(f); setTimeout(f, 5); },
  });
  const db = {
    doc,
    collection: (c) => ({
      doc: (id) => doc(c + '/' + id),
      onSnapshot: (cb) => {
        const f = () => cb({ docs: Object.entries(store).filter(([k]) => k.startsWith(c + '/')).map(([k, v]) => ({ id: k.slice(c.length + 1), data: () => v })), metadata: { fromCache: false } });
        subs.push(f); setTimeout(f, 5);
      },
    }),
  };
  window.__store = store;
  window.claude = { use: async (n) => (n === 'db' ? db : null) };
})();`;

test('hosted inside Claude: uses the host database and hides the standalone screens', async ({ page }) => {
  await page.addInitScript(HOST);
  await page.route('**/history.json', (route) =>
    route.fulfill({ status: 200, contentType: 'application/json', body: '[]' }),
  );
  await page.goto('/');
  await logSet(page, 60, 6);
  await expect(setsOf(page)).toHaveCount(1);
  await expect
    .poll(() =>
      page.evaluate(() => Object.keys(window.__store).filter((k) => k.startsWith('sessions/')).length),
    )
    .toBe(1);
  await page.goto('/#plan');
  for (const id of ['#sa-sync', '#sa-ai', '#sa-app']) await expect(page.locator(id)).toBeHidden();
  for (const id of ['#s-phf', '#s-rsf']) await expect(page.locator(id)).toBeVisible();
  // The switches that need the owner's own key or the Body tab are not offered, nor is a cost shown.
  await expect(page.locator('#s-sw [role=switch]')).toHaveCount(2);
  await expect(page.locator('#s-cost')).toBeHidden();
  await page.goto('/#week');
  await fold(page, '#b-fold');
  await expect(page.locator('#b-json')).toBeVisible();
  await expect(page.locator('#b-restore')).toBeHidden();
  // The Body tab keeps data the hosted app has no place for: no tab, and its address opens Today.
  await expect(page.locator('#tab-body')).toBeHidden();
  await expect(page.locator('nav.tabs a:visible')).toHaveCount(5);
  await page.goto('/#body');
  await expect(page.locator('#v-today')).toBeVisible();
  await expect(page.locator('#v-body')).toBeHidden();
  expect(await page.evaluate(() => indexedDB.databases().then((d) => d.length))).toBe(0);
});
