import { test, expect, TODAY, logSet, setsOf, connect, fold, background, session } from './fixtures.js';

test('first run: logs a set, keeps it after a reload, and says it is not backed up', async ({ page }) => {
  await page.goto('/');
  await expect(page.locator('#v-today .ex').first()).toBeVisible();
  await logSet(page, 60, 6);
  await expect(setsOf(page)).toHaveCount(1);
  await expect(page.locator('#t-sync')).toHaveText('Not backed up');
  await page.reload();
  await expect(setsOf(page)).toHaveCount(1);
  await expect(setsOf(page).first()).toContainText('60 × 6');
});

test('connecting uploads the log to the private data repository', async ({ page, gh }) => {
  await page.goto('/');
  await logSet(page, 60, 6);
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await expect(page.locator('#sa-line')).toContainText('someone/training-data');
  await expect(page.locator('#sa-off')).toBeHidden();
  const file = gh.read('sessions/2026-12.json');
  const doc = Object.values(file)[0];
  expect(doc.date).toBe(TODAY);
  expect(doc.items[0].sets).toMatchObject([{ kg: 60, reps: 6 }]);
  // The token never appears on the page again.
  await expect(page.locator('#sa-token')).toHaveValue('');
});

test('a new device pulls sessions and the old history from the repository', async ({ page, gh }) => {
  gh.files.set(
    'sessions/2026-12.json',
    JSON.stringify(
      session('2026-12-08-pull', [
        { kg: 60, reps: 8 },
        { kg: 60, reps: 7 },
      ]),
    ),
  );
  gh.files.set(
    'history.json',
    JSON.stringify([{ d: '2024-06-21', t: 'PULL', x: [{ e: 'Zercher squat', s: [[80, 5]] }] }]),
  );
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#today');
  // Last time's numbers show on today's card for the same lift.
  await expect(page.locator('#v-today')).toContainText('60 × 8, 60 × 7');
  await page.goto('/#progress');
  await expect(page.locator('#p-ex option', { hasText: 'Zercher squat' })).toHaveCount(1);
  expect(gh.writes()).toEqual([]);
});

test('a set logged after connecting is uploaded when the app goes to the background', async ({
  page,
  gh,
}) => {
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#today');
  await logSet(page, 62.5, 5);
  await expect(setsOf(page)).toHaveCount(1);
  await background(page);
  await expect.poll(() => gh.files.has('sessions/2026-12.json')).toBe(true);
  expect(Object.values(gh.read('sessions/2026-12.json'))[0].items[0].sets).toMatchObject([
    { kg: 62.5, reps: 5 },
  ]);
});

test('a set logged just before leaving the app is still uploaded, even when the device stores it slowly', async ({
  page,
  gh,
}) => {
  // Make every write to the device take 300 ms, so the app goes to the background while one is in flight.
  await page.addInitScript(() => {
    const d = Object.getOwnPropertyDescriptor(IDBTransaction.prototype, 'oncomplete');
    Object.defineProperty(IDBTransaction.prototype, 'oncomplete', {
      get() {
        return d.get.call(this);
      },
      set(fn) {
        d.set.call(this, fn && ((e) => setTimeout(() => fn(e), 300)));
      },
    });
  });
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  await page.goto('/#today');
  await logSet(page, 62.5, 5);
  await background(page);
  await expect.poll(() => gh.files.has('sessions/2026-12.json')).toBe(true);
  expect(Object.values(gh.read('sessions/2026-12.json'))[0].items[0].sets).toMatchObject([
    { kg: 62.5, reps: 5 },
  ]);
});

test('offline: the set stays on the device and uploads once back online', async ({ page, gh }) => {
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  gh.state.offline = true;
  await page.goto('/#today');
  await logSet(page, 60, 6);
  await background(page);
  await expect(page.locator('#t-sync')).toHaveText('Offline');
  await expect(page.locator('#t-msg')).toContainText('waiting to upload');
  await page.reload();
  await expect(setsOf(page)).toHaveCount(1);
  gh.state.offline = false;
  await page.evaluate(() => dispatchEvent(new Event('online')));
  await expect.poll(() => gh.files.has('sessions/2026-12.json')).toBe(true);
  await expect(page.locator('#t-sync')).toBeHidden();
});

test('a correction made in the repository reaches the app', async ({ page, gh }) => {
  gh.files.set('sessions/2026-12.json', JSON.stringify(session(TODAY + '-pull', [{ kg: 60, reps: 6 }])));
  await connect(page);
  await page.goto('/#today');
  await expect(setsOf(page).first()).toContainText('60 × 6');
  gh.files.set('sessions/2026-12.json', JSON.stringify(session(TODAY + '-pull', [{ kg: 60, reps: 9 }])));
  await page.goto('/#plan');
  await page.locator('#sa-now').click();
  await expect(page.locator('#sa-msg')).toHaveText('Up to date.');
  await page.goto('/#today');
  await expect(setsOf(page).first()).toContainText('60 × 9');
});

test('a wrong token and a public repository are explained, and nothing is stored', async ({ page, gh }) => {
  await connect(page, 'wrong');
  await expect(page.locator('#sa-msg')).toContainText('did not accept that token');
  gh.state.isPrivate = false;
  await page.locator('#sa-token').fill('github_pat_good');
  await page.locator('#sa-connect').click();
  await expect(page.locator('#sa-msg')).toContainText('public repository');
  expect(await page.evaluate(() => localStorage.getItem('tl-gh'))).toBeNull();
  await expect(page.locator('#sa-state')).toHaveText('Off');
});

test('an expired token shows as a failed backup, and disconnect takes two taps', async ({ page, gh }) => {
  await connect(page);
  await expect(page.locator('#sa-state')).toHaveText('Backed up');
  gh.state.token = 'rotated';
  await page.locator('#sa-now').click();
  await expect(page.locator('#sa-state')).toHaveText('Backup failed');
  await expect(page.locator('#sa-line')).toContainText('no longer accepts the access token');
  await page.locator('#sa-disc').click();
  await expect(page.locator('#sa-state')).toHaveText('Backup failed');
  await page.locator('#sa-disc').click();
  await expect(page.locator('#sa-state')).toHaveText('Off');
  await expect(page.locator('#sa-off')).toBeVisible();
});

test('restores sessions from a JSON backup file after showing what is in it', async ({ page }) => {
  const backup = {
    exported: '2026-12-01T00:00:00Z',
    config: null,
    sessions: [
      {
        id: TODAY + '-pull',
        date: TODAY,
        day: 'Pull',
        gym: 'Steel',
        kit: 'Gym',
        items: [{ ex: 'T-bar row', plan: { sets: 2, r: '6-10' }, sets: [{ kg: 55, reps: 8 }] }],
      },
      {
        id: '2026-12-08-pull',
        date: '2026-12-08',
        day: 'Pull',
        gym: 'Steel',
        kit: 'Gym',
        items: [{ ex: 'T-bar row', sets: [{ kg: 50, reps: 8 }] }],
      },
    ],
    setups: {},
  };
  await page.goto('/#week');
  await page.locator('#b-restf').setInputFiles({
    name: 'training-log.json',
    mimeType: 'application/json',
    buffer: Buffer.from(JSON.stringify(backup)),
  });
  await expect(page.locator('#b-restx')).toContainText('2 sessions from 8 Dec 2026 to 11 Dec 2026');
  await page.locator('#b-restgo').click();
  await expect(page.locator('#b-msg')).toHaveText('Restored 2 sessions.');
  await page.goto('/#today');
  await expect(setsOf(page).first()).toContainText('55 × 8');

  await page.goto('/#week');
  await page
    .locator('#b-restf')
    .setInputFiles({ name: 'notes.json', mimeType: 'application/json', buffer: Buffer.from('{"hello":1}') });
  await expect(page.locator('#b-msg')).toHaveText('That file is not a backup from this app.');
});

test('downloads a full JSON backup', async ({ page }) => {
  await page.goto('/');
  await logSet(page, 60, 6);
  await page.goto('/#week');
  await fold(page, '#b-fold');
  const [download] = await Promise.all([page.waitForEvent('download'), page.locator('#b-json').click()]);
  expect(download.suggestedFilename()).toBe(`training-log-${TODAY}.json`);
  const data = JSON.parse(await (await import('node:fs/promises')).readFile(await download.path(), 'utf8'));
  expect(data.sessions).toHaveLength(1);
  expect(data).toHaveProperty('vo2');
  expect(data).toHaveProperty('reviews');
});
