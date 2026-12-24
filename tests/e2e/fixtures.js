import { test as base, expect } from '@playwright/test';
import { createFakeGithub } from '../helpers/fake-github.js';

export { expect };

/** A Friday. The default plan has a lifting day on it. */
export const TODAY = '2026-12-11';

// WebKit writes a console line for every request that fails, and Playwright reports that line as a page error
// (named up to the first colon). A call to the stand-in GitHub that a test cut off is not an error in the app.
const cutOff = (e) =>
  e.name === 'Fetch API cannot load https' &&
  /^\/api\.github\.com\/.* due to access control checks\.$/.test(e.message);

export const test = base.extend({
  // Every test runs on the same day, fails on any page error, and never reaches the real GitHub.
  page: async ({ page }, use) => {
    const errors = [];
    page.on('pageerror', (e) => cutOff(e) || errors.push(e.message));
    await page.clock.setFixedTime(new Date(TODAY + 'T10:00:00Z'));
    await use(page);
    expect(errors, 'page errors').toEqual([]);
  },
  gh: async ({ context }, use) => {
    const gh = createFakeGithub();
    await context.route('https://api.github.com/**', async (route) => {
      const req = route.request();
      const r = gh.handle({
        method: req.method(),
        url: req.url(),
        headers: req.headers(),
        body: req.postData() || undefined,
      });
      if (!r) return route.abort('internetdisconnected');
      await route.fulfill({
        status: r.status,
        contentType: 'application/json',
        headers: { 'access-control-allow-origin': '*' },
        body: JSON.stringify(r.body),
      });
    });
    await use(gh);
  },
});

const card = (page, i = 0) => page.locator(`#v-today .ex[data-i="${i}"]`);

/** Open a lift that Today still shows on one line. A lift that is open already is left as it is. */
export async function openLift(page, i) {
  const c = card(page, i);
  await expect(c).toBeVisible();
  const b = c.locator('[data-act=open]');
  if (await b.count()) await b.click();
  await expect(c.locator('[data-act=log], [data-act=cardio]')).toBeVisible();
}

/** Log one set on today's first exercise (or exercise `i`). */
export async function logSet(page, kg, reps, i = 0) {
  const c = card(page, i);
  await openLift(page, i);
  await c.locator('[data-f=kg]').fill(String(kg));
  await c.locator('[data-f=reps]').fill(String(reps));
  await c.locator('[data-act=log]').click();
}

export const setsOf = (page, i = 0) => card(page, i).locator('ol.sets li');

/** Tap a folded section open, or shut. */
export const fold = (page, id) => page.locator(id + ' > summary').click();

export async function connect(page, token = 'github_pat_good') {
  await page.goto('/#plan');
  await page.locator('#sa-token').fill(token);
  await page.locator('#sa-connect').click();
}

/** Connect to the stand-in data repository, wait until everything in it has arrived, and open a tab. */
export async function openWith(page, tab) {
  await connect(page);
  // Half a year of entries takes the iPhone engine on CI longer than the usual five seconds.
  await expect(page.locator('#sa-state')).toHaveText('Backed up', { timeout: 20_000 });
  await page.goto('/#' + tab);
}

/**
 * Wait until the app has finished opening: its data is read and it has stopped redrawing and scrolling. For
 * tests that measure, or that change the clock, right after the page loads.
 */
export async function settled(page) {
  await expect(page.locator('#sa-state')).toHaveText(/\S/);
  await page.evaluate(
    () =>
      new Promise((done) => {
        let t;
        const quiet = () => {
          clearTimeout(t);
          t = setTimeout(end, 250);
        };
        const mo = new MutationObserver(quiet);
        const end = () => {
          mo.disconnect();
          removeEventListener('scroll', quiet, true);
          done();
        };
        mo.observe(document.body, { childList: true, subtree: true, characterData: true });
        addEventListener('scroll', quiet, true);
        quiet();
      }),
  );
}

/** Switch the coach on with a made-up key. */
export async function saveKey(page) {
  await page.goto('/#plan');
  await fold(page, '#sa-ai');
  await page.locator('#sa-key').fill('sk-ant-api03-test-key-0123456789abcdef');
  await page.locator('#sa-keysave').click();
  await expect(page.locator('#sa-keystate')).toHaveText('On');
}

/** Put a file, or a set of dated entries by month, in the stand-in data repository. */
export const put = (gh, file, o) => gh.files.set(file, JSON.stringify(o));
export function byMonth(gh, dir, o) {
  const m = {};
  for (const [id, v] of Object.entries(o)) (m[id.slice(0, 7)] ??= {})[id] = v;
  for (const [k, v] of Object.entries(m)) put(gh, `${dir}/${k}.json`, v);
}

/** Simulate the app going to the background, which pushes anything waiting. */
export const background = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'hidden', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });

export const session = (id, sets, extra = {}) => ({
  [id]: {
    _m: 1,
    date: id.slice(0, 10),
    day: 'Pull',
    gym: 'Steel',
    kit: 'Gym',
    items: [{ ex: 'T-bar row', plan: { sets: 2, r: '6-10' }, sets }],
    ...extra,
  },
});
