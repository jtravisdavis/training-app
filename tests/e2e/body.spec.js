import { test, expect, TODAY, connect, fold, background, settled } from './fixtures.js';

// Made-up numbers for a made-up person: 92 kg at a scan on 1 Nov, losing half a kilo a week since.
const SCAN = { w: 92, fat: 23, ffm: 69 };
const pad = (n) => String(n).padStart(2, '0');
function weighIns() {
  const nov = {},
    dec = {};
  for (let i = 0; i < 40; i++) {
    const d = new Date(Date.UTC(2026, 10, 1 + i)),
      id = `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())}`,
      doc = { _m: 1, w: Math.round((92 - (i * 0.5) / 7) * 10) / 10, steps: 9000 };
    (id < '2026-12' ? nov : dec)[id] = doc;
  }
  return { nov, dec };
}
function seed(gh) {
  const { nov, dec } = weighIns();
  const put = (file, o) => gh.files.set(file, JSON.stringify(o));
  put('days/2026-11.json', nov);
  put('days/2026-12.json', dec);
  put('dexa.json', { '2026-11-01': { _m: 1, ...SCAN } });
  put('inbody/2026-12.json', {
    '2026-12-09': { _m: 1, am: true, time: '07:10', w: 89.4, pbf: 24.1, smm: 38.2, tbw: 49.5 },
  });
  put('intake/2026-12.json', { '2026-12-10': { _m: 1, kcal: 2450, p: 172 } });
  put('config.json', {
    body: { _m: 1, kcal: 2500, protein: 170, steps: 9000, checkpointKg: 86, goalFfm: 72 },
    checkin: { _m: 1, pAdj: 0.05, date: '2026-12-07' },
  });
}

test('a morning weight saves on this device, survives a reload and is backed up', async ({ page, gh }) => {
  await page.goto('/#body');
  await expect(page.locator('#tab-body')).toBeVisible();
  await expect(page.locator('#bd-logt')).toContainText('Log today');
  await page.locator('#bd-f [name=w]').fill('90.4');
  await page.locator('#bd-f [name=steps]').fill('9500');
  await expect(page.locator('#bd-msg')).toHaveText('Not saved yet');
  await page.locator('#bd-save').click();
  await expect(page.locator('#bd-msg')).toContainText('Saved');
  await page.reload();
  await expect(page.locator('#bd-f [name=w]')).toHaveValue('90.4');
  await expect(page.locator('#bd-f [name=steps]')).toHaveValue('9500');
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  expect(gh.read('days/2026-12.json')[TODAY]).toMatchObject({ w: 90.4, steps: 9500 });
});

test('a new device shows the trend, the estimate, the weeks and the scans from the repository', async ({
  page,
  gh,
}) => {
  seed(gh);
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#body');
  const hero = page.locator('#bd-hero');
  // The last 7 weigh-ins (4 to 10 Dec) average 89.4 kg.
  await expect(hero).toContainText('89.4 kg');
  // 2.6 kg down since the scan, 70% of it fat at this person's setting: 23 − 1.8 = 21.2 kg of 89.4.
  await expect(hero).toContainText('23.7%');
  await expect(page.locator('#bd-ck')).toContainText('86');
  await expect(page.locator('#bd-chart polyline')).toHaveCount(1);
  await expect(page.locator('#bd-chart circle.day')).toHaveCount(40);
  await expect(page.locator('#bd-weeks tr')).not.toHaveCount(0);
  await expect(page.locator('#bd-weeks')).toContainText('2,450');
  await expect(page.locator('#bd-dexa li')).toHaveCount(1);
  await expect(page.locator('#bd-dexa')).toContainText('25.0%');
  await expect(page.locator('#bd-inb li')).toHaveCount(1);
  await expect(page.locator('#bd-inb')).toContainText('89.4');
  // Yesterday's food shows next to the day it belongs to, and cannot be edited here.
  await page.locator('#bd-prev').click();
  await expect(page.locator('#bd-logt')).toContainText('Thu');
  await expect(page.locator('#bd-logt')).not.toContainText('today');
  await expect(page.locator('#bd-food')).toContainText('2,450');
  await expect(page.locator('#bd-f [name=w]')).toHaveValue('89.2');
  expect(gh.writes()).toEqual([]);
});

test('only a real problem is red, and the rate is a three-week trend', async ({ page, gh }) => {
  seed(gh);
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#body');
  // Half a kilo a week off about 90 kg is on target, day after day.
  await expect(page.locator('#bd-hero')).toContainText('−0.56%');
  await expect(page.locator('#bd-ck')).toContainText('at this trend');
  await expect(page.locator('#bd-flags .alert')).toHaveCount(0);
  // The estimate has moved far enough for a new scan: worth knowing, not an alarm.
  await expect(page.locator('#bd-flags .tag')).toHaveCount(0);
  await expect(page.locator('#bd-flags > div')).toHaveText([/^DEXA due\s*Reminder$/]);
});

test('a morning scan stands in for the weight until one is typed', async ({ page, gh }) => {
  gh.files.set(
    'inbody/2026-12.json',
    JSON.stringify({ [TODAY]: { _m: 1, am: true, time: '07:05', w: 88.8, pbf: 24 } }),
  );
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#body');
  await expect(page.locator('#bd-scan')).toContainText('88.8');
  await expect(page.locator('#bd-f [name=w]')).toHaveValue('');
});

test('a DEXA and new targets typed on the phone reach the repository', async ({ page, gh }) => {
  seed(gh);
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#body');
  await fold(page, '#bd-sc');
  await page.locator('#v-body summary', { hasText: 'Add a DEXA' }).click();
  const df = page.locator('#bd-df');
  await df.locator('[name=date]').fill('2026-12-10');
  await df.locator('[name=w]').fill('89.4');
  await df.locator('[name=fat]').fill('40');
  await df.locator('[name=ffm]').fill('68.4');
  await df.locator('[type=submit]').click();
  await expect(page.locator('#bd-dmsg')).toContainText('add up');
  await df.locator('[name=fat]').fill('21');
  await df.locator('[type=submit]').click();
  await expect(page.locator('#bd-dmsg')).toContainText('Added');
  await expect(page.locator('#bd-dexa li')).toHaveCount(2);
  await fold(page, '#bd-tg');
  await expect(page.locator('#bd-cf [name=kcal]')).toHaveValue('2500');
  await expect(page.locator('#bd-padj')).toContainText('7 Dec 2026');
  await page.locator('#bd-cf [name=checkpointKg]').fill('85');
  await page.locator('#bd-cf button').click();
  await expect(page.locator('#bd-cmsg')).toContainText('Saved');
  await background(page);
  await expect.poll(() => gh.read('dexa.json')['2026-12-10']).toMatchObject({ w: 89.4, fat: 21, ffm: 68.4 });
  await expect.poll(() => gh.read('config.json').body.checkpointKg).toBe(85);
  // The scan that was already there is kept.
  expect(gh.read('dexa.json')['2026-11-01']).toMatchObject(SCAN);
  expect(gh.read('config.json').body.kcal).toBe(2500);
});

test('every control on the Body tab is a full-size target on a small phone', async ({ page }) => {
  await page.setViewportSize({ width: 320, height: 568 });
  await page.goto('/#body');
  await settled(page);
  await page.evaluate(() => document.querySelectorAll('#v-body details').forEach((d) => (d.open = true)));
  const small = await page.evaluate(() =>
    [
      ...document.querySelectorAll(
        'nav.tabs a, #v-body button, #v-body input, #v-body textarea, #v-body summary, #v-body .bcheck',
      ),
    ]
      .filter((el) => el.offsetParent && el.type !== 'checkbox')
      .map((el) => ({
        el: el.id || el.name || el.textContent.trim().slice(0, 20),
        h: Math.round(el.getBoundingClientRect().height),
        w: Math.round(el.getBoundingClientRect().width),
      }))
      .filter((r) => r.h < 44 || r.w < 44),
  );
  expect(small).toEqual([]);
});

test('a backup file puts the body log back', async ({ page }) => {
  const backup = {
    sessions: [],
    body: {
      days: { '2026-12-10': { w: 89.2, steps: 8000 }, [TODAY]: { w: 89.1 } },
      intake: { '2026-12-10': { kcal: 2450, p: 172 } },
      inbody: {},
      dexa: [{ date: '2026-11-01', ...SCAN }],
      config: { kcal: 2500 },
      checkin: {},
    },
  };
  await page.goto('/#week');
  await page.locator('#b-restf').setInputFiles({
    name: 'training-log.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(page.locator('#b-restx')).toContainText('plus the body log');
  await page.locator('#b-restgo').click();
  await expect(page.locator('#b-msg')).toHaveText('Restored 0 sessions and 4 body log entries.');
  await page.goto('/#body');
  await expect(page.locator('#bd-f [name=w]')).toHaveValue('89.1');
  await expect(page.locator('#bd-dexa li')).toHaveCount(1);
});
