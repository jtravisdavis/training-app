import {
  test,
  expect,
  TODAY,
  logSet,
  openLift,
  setsOf,
  connect,
  fold,
  background,
  session,
  settled,
} from './fixtures.js';

// Six ways the log used to lose an entry or put it in the wrong place. Each test is one of them.

const card = (page, i = 0) => page.locator(`#v-today .ex[data-i="${i}"]`);
const at = (page, iso) => page.clock.setFixedTime(new Date(iso));
const comeBack = (page) =>
  page.evaluate(() => {
    Object.defineProperty(document, 'visibilityState', { value: 'visible', configurable: true });
    document.dispatchEvent(new Event('visibilitychange'));
  });
/** Session files on this device, by id, as they would be backed up. */
const saved = (page) =>
  page.evaluate(
    () =>
      new Promise((done) => {
        document.querySelector('a[href="#week"]').click();
        const make = URL.createObjectURL;
        URL.createObjectURL = (b) => {
          b.text().then((t) => done(JSON.parse(t).sessions));
          URL.createObjectURL = make;
          return make(b);
        };
        document.querySelector('#b-json').click();
      }),
  );

test.describe('left open overnight', () => {
  test('coming back the next day shows the new day, and a set goes to that day', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#t-title')).toHaveText('Pull');
    await at(page, '2026-12-12T07:00:00Z');
    await comeBack(page);
    await expect(page.locator('#t-title')).toHaveText('Legs light');
    await expect(page.locator('#t-date')).toHaveValue('2026-12-12');
    await logSet(page, 60, 8);
    await expect(setsOf(page)).toHaveCount(1);
    expect((await saved(page)).map((s) => s.date)).toEqual(['2026-12-12']);
  });

  test('a set tapped before the app noticed the new day is not saved to yesterday', async ({ page }) => {
    await page.goto('/');
    await expect(page.locator('#t-title')).toHaveText('Pull');
    await settled(page);
    await at(page, '2026-12-12T07:00:00Z');
    await logSet(page, 60, 8);
    await expect(page.locator('#t-title')).toHaveText('Legs light');
    await expect(page.locator('#toast')).toContainText('new day');
    expect(await saved(page)).toEqual([]);
  });

  test('a session that runs past midnight stays one session', async ({ page }) => {
    await at(page, '2026-12-11T23:50:00Z');
    await page.goto('/');
    await logSet(page, 60, 8);
    await at(page, '2026-12-12T00:10:00Z');
    await comeBack(page);
    await logSet(page, 60, 7);
    await expect(card(page)).toContainText('60 × 8, 60 × 7');
    const s = await saved(page);
    expect(s).toHaveLength(1);
    expect(s[0]).toMatchObject({ date: TODAY });
    // Closed and opened again a minute later, it is still that session.
    await page.goto('/#today');
    await page.reload();
    await expect(page.locator('#t-date')).toHaveValue(TODAY);
    await expect(card(page)).toContainText('60 × 8, 60 × 7');
    // The next morning it is a new day like any other.
    await at(page, '2026-12-12T08:00:00Z');
    await comeBack(page);
    await expect(page.locator('#t-date')).toHaveValue('2026-12-12');
  });

  test('a day opened on purpose stays open', async ({ page }) => {
    await page.goto('/');
    await page.locator('#t-prev').click();
    await expect(page.locator('#t-date')).toHaveValue('2026-12-10');
    await at(page, '2026-12-12T07:00:00Z');
    await comeBack(page);
    await expect(page.locator('#t-date')).toHaveValue('2026-12-10');
    await page.locator('#t-back').click();
    await expect(page.locator('#t-date')).toHaveValue('2026-12-12');
  });

  test('the Body tab moves on too, and yesterday keeps what was typed', async ({ page }) => {
    await page.goto('/#body');
    await page.locator('#bd-f [name=steps]').fill('9500');
    await at(page, '2026-12-12T07:00:00Z');
    await comeBack(page);
    await expect(page.locator('#bd-date')).toHaveValue('2026-12-12');
    await expect(page.locator('#bd-f [name=steps]')).toHaveValue('');
    await page.locator('#bd-prev').click();
    await expect(page.locator('#bd-f [name=steps]')).toHaveValue('9500');
  });
});

test.describe('swapping an exercise', () => {
  const swap = async (page, to, i) => {
    await openLift(page, i);
    await card(page, i).locator('[data-act=more]').click();
    await card(page, i).locator('[data-f=swap]').selectOption(to);
  };
  // Friday's plan: T-bar row and Kelso shrug as a superset, then four more. Cable curl is number 4.

  test('after one set, that set stays with the lift it was done on', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 20, 10, 4);
    await swap(page, 'Hammer curl', 4);
    const [s] = await saved(page);
    expect(s.items[4]).toMatchObject({ ex: 'Cable curl', plan: { sets: 1 }, sets: [{ kg: 20, reps: 10 }] });
    expect(s.items[5]).toMatchObject({ ex: 'Hammer curl', plan: { sets: 1 }, sets: [] });
  });

  test('in a superset, the new lift takes over the partner', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 60, 8, 0);
    await swap(page, 'Seated row', 0);
    let [s] = await saved(page);
    expect(s.items.slice(0, 3).map((x) => [x.ex, !!x.ss])).toEqual([
      ['T-bar row', false],
      ['Seated row', true],
      ['Kelso shrug', false],
    ]);
    await page.goto('/#today');
    await logSet(page, 60, 8, 2);
    await swap(page, 'Upper Back Row', 2);
    [s] = await saved(page);
    expect(s.items.slice(1, 4).map((x) => [x.ex, !!x.ss])).toEqual([
      ['Seated row', true],
      ['Upper Back Row', false],
      ['Kelso shrug', false],
    ]);
  });

  test('Undo puts the plan back with its set', async ({ page }) => {
    await page.goto('/');
    const n = await page.locator('#v-today .ex').count();
    await logSet(page, 20, 10, 4);
    await swap(page, 'Hammer curl', 4);
    await expect(page.locator('#v-today .ex')).toHaveCount(n + 1);
    await page.locator('#toast button').click();
    await expect(page.locator('#v-today .ex')).toHaveCount(n);
    await expect(setsOf(page, 4)).toHaveCount(1);
  });

  test('before any set, the lift is simply replaced', async ({ page }) => {
    await page.goto('/');
    const n = await page.locator('#v-today .ex').count();
    await swap(page, 'Hammer curl', 4);
    await expect(page.locator('#v-today .ex')).toHaveCount(n);
    await expect(card(page, 4).locator('h3')).toContainText('Hammer curl');
  });

  test('sets logged under the wrong name can still be moved to the right one', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 20, 10, 4);
    await card(page, 4).locator('[data-act=more]').click();
    await card(page, 4).locator('[data-f=rename]').selectOption('Hammer curl');
    const [s] = await saved(page);
    expect(s.items[4]).toMatchObject({ ex: 'Hammer curl', sets: [{ kg: 20, reps: 10 }] });
  });
});

test.describe('typed entries', () => {
  test('Body fields save by themselves, through a day change, a tab change and a reload', async ({
    page,
  }) => {
    await page.goto('/#body');
    await page.locator('#bd-f [name=steps]').fill('9500');
    await page.locator('#bd-prev').click();
    await page.locator('#bd-f [name=sleep]').fill('7.5');
    await page.locator('nav.tabs a[href="#today"]').click();
    await page.locator('nav.tabs a[href="#body"]').click();
    await expect(page.locator('#bd-f [name=sleep]')).toHaveValue('7.5');
    await expect(page.locator('#bd-msg')).toContainText('Saved');
    await page.reload();
    await expect(page.locator('#bd-f [name=steps]')).toHaveValue('9500');
    await page.locator('#bd-prev').click();
    await expect(page.locator('#bd-f [name=sleep]')).toHaveValue('7.5');
  });

  test('a weight that cannot be right is not saved, and says so', async ({ page }) => {
    await page.goto('/#body');
    await page.locator('#bd-f [name=w]').fill('9');
    await page.locator('#bd-f [name=steps]').click();
    await expect(page.locator('#bd-msg')).toContainText('weight looks wrong');
    await page.reload();
    await expect(page.locator('#bd-f [name=w]')).toHaveValue('');
  });

  test('leaving the app right after typing keeps and uploads the entry', async ({ page, gh }) => {
    await connect(page);
    await expect(page.locator('#sa-state')).toHaveText('Backed up');
    await page.goto('/#body');
    await page.locator('#bd-f [name=steps]').fill('9500');
    await background(page);
    await expect.poll(() => gh.files.has('days/2026-12.json')).toBe(true);
    expect(gh.read('days/2026-12.json')[TODAY]).toMatchObject({ steps: 9500 });
  });

  test('a setup note survives the app closing before the database has written it', async ({ page, gh }) => {
    await connect(page);
    await page.goto('/#today');
    const c = page.locator('#v-today .ex[data-i="0"]');
    await c.locator('[data-act=more]').click();
    await c.locator('[data-f=setup]').fill('Pin 4');
    // A busy database, as on a slow phone: the note waits its turn behind other writes when the page goes away.
    const back = page.waitForEvent('load');
    await page.evaluate(() => {
      const r = indexedDB.open('training', 1);
      r.onsuccess = () => {
        const docs = r.result.transaction('docs', 'readwrite').objectStore('docs');
        for (let i = 0; i < 3000; i++)
          docs.put({ path: 'busy/' + i, data: { t: 'x'.repeat(200) }, m: 1, dirty: false });
        document
          .querySelector('#v-today .ex[data-i="0"] [data-f=setup]')
          .dispatchEvent(new Event('change', { bubbles: true }));
        location.reload();
      };
    });
    await back;
    await expect(c.locator('.setl')).toHaveText('Pin 4');
    // It was never uploaded either, so the backup has to get it now.
    await expect
      .poll(() => (gh.files.has('setups.json') ? JSON.stringify(gh.read('setups.json')) : ''), {
        timeout: 15_000,
      })
      .toContain('Pin 4');
  });

  test('plan settings survive a tap on another plan button, travel mode and a reload', async ({ page }) => {
    await page.goto('/#plan');
    for (const id of ['#s-rsf', '#s-phf']) await fold(page, id);
    await page.locator('#pl-days .pday > summary').first().click();
    await page.locator('#s-rest').fill('150');
    await page.locator('#s-name').fill('Cut 2');
    await page.locator('#pl-days [data-act=pinc]').first().click();
    await expect(page.locator('#s-rest')).toHaveValue('150');
    await page.goto('/#week');
    await page.locator('[data-tv=on]').click();
    await page.locator('[data-tv=off]').click();
    await page.goto('/#plan');
    await expect(page.locator('#s-name')).toHaveValue('Cut 2');
    await expect(page.locator('#pl-days .pst span').first()).toHaveText('3 sets');
    await page.reload();
    await expect(page.locator('#s-rest')).toHaveValue('150');
    await expect(page.locator('#pl-days .pst span').first()).toHaveText('3 sets');
    await expect(page.locator('#pl-msg')).toHaveText('Unsaved changes');
    await expect(page.locator('#s-rsv')).toContainText('150 seconds');
    await page.locator('#pl-save').click();
    await expect(page.locator('#pl-msg')).toHaveText('Saved');
    await page.reload();
    await expect(page.locator('#s-name')).toHaveValue('Cut 2');
    await expect(page.locator('#pl-msg')).toHaveText('');
  });

  test('heart rates typed before Log survive another tap, another day and a reload', async ({ page }) => {
    await page.goto('/');
    await page.locator('#t-add').selectOption('Norwegian 4x4');
    const c = page.locator('#v-today .ex', { hasText: 'Norwegian 4x4' });
    await c.locator('[data-f=peak]').fill('171');
    await page.locator('#t-change').click();
    await expect(c.locator('[data-f=peak]')).toHaveValue('171');
    await c.locator('[data-f=rec]').fill('140');
    await page.locator('#t-prev').click();
    await page.locator('#t-next').click();
    await page.locator('#t-add').selectOption('Norwegian 4x4');
    await expect(c.locator('[data-f=rec]')).toHaveValue('140');
    await page.reload();
    await page.locator('#t-add').selectOption('Norwegian 4x4');
    await expect(c.locator('[data-f=peak]')).toHaveValue('171');
    await c.locator('[data-act=cardio]').click();
    expect((await saved(page))[0].items.at(-1).cardio).toMatchObject({ rounds: 4, peak: 171, rec: 140 });
  });

  test('a session note typed before the first set is kept', async ({ page }) => {
    await page.goto('/');
    await page.locator('#t-note').fill('Slept badly');
    await page.locator('#t-prev').click();
    await page.locator('#t-next').click();
    await expect(page.locator('#t-note')).toHaveValue('Slept badly');
    await page.reload();
    await expect(page.locator('#t-note')).toHaveValue('Slept badly');
    await logSet(page, 60, 8);
    expect((await saved(page))[0].note).toBe('Slept badly');
  });

  test('new targets are not reset by a redraw before they are saved', async ({ page }) => {
    await page.goto('/#body');
    await fold(page, '#bd-tg');
    await page.locator('#bd-cf [name=kcal]').fill('2400');
    await page.locator('#bd-prev').click();
    await expect(page.locator('#bd-cf [name=kcal]')).toHaveValue('2400');
    await expect(page.locator('#bd-cmsg')).toHaveText('Not saved yet');
  });
});

test.describe('an empty weight box', () => {
  test('asks for the weight instead of saving bodyweight', async ({ page }) => {
    await page.goto('/');
    await logSet(page, '', 8);
    await expect(card(page).locator('[data-act=log]')).toContainText('Enter the weight');
    await expect(setsOf(page)).toHaveCount(0);
    // A typed 0 is an answer.
    await logSet(page, 0, 8);
    await expect(setsOf(page).first()).toContainText('BW × 8');
  });

  test('on a bodyweight lift it means no added load', async ({ page }) => {
    await page.goto('/');
    await page.locator('#t-add').selectOption('Pull-up');
    const i = (await page.locator('#v-today .ex').count()) - 1;
    await logSet(page, '', 8, i);
    await expect(setsOf(page, i).first()).toContainText('BW × 8');
  });

  test('correcting a set does not turn an empty weight into bodyweight', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 60, 8);
    await setsOf(page).first().locator('[data-act=edit]').click();
    await card(page).locator('[data-f=ekg]').fill('');
    await card(page).locator('[data-act=esave]').click();
    await expect(page.locator('#toast')).toContainText('weight');
    await card(page).locator('[data-act=ecancel]').click();
    await expect(setsOf(page).first()).toContainText('60 × 8');
  });
});

test('Undo is gone once another set is logged, so it cannot remove that set', async ({ page }) => {
  await page.goto('/');
  await logSet(page, 20, 10, 4);
  await setsOf(page, 4).first().locator('[data-act=del]').click();
  await expect(page.locator('#toast button')).toBeVisible();
  await logSet(page, 22, 9, 4);
  await expect(page.locator('#toast button')).toBeHidden({ timeout: 1000 });
  await expect(setsOf(page, 4)).toHaveCount(1);
  await expect(setsOf(page, 4).first()).toContainText('22 × 9');
});

test('Undo with nothing logged does not create an empty session', async ({ page }) => {
  await page.goto('/');
  await card(page).locator('[data-act=more]').click();
  await card(page).locator('[data-act=rm]').click();
  await page.locator('#toast button').click();
  expect(await saved(page)).toEqual([]);
});

test.describe('Finish says what really happened to the backup', () => {
  test('without a backup', async ({ page }) => {
    await page.goto('/');
    await logSet(page, 60, 8);
    await page.locator('#t-finish').click();
    await expect(page.locator('#toast')).toHaveText(/Session saved on this device\. Backup is off\./);
  });

  test('connected and online: it is backed up', async ({ page, gh }) => {
    await connect(page);
    await expect(page.locator('#sa-state')).toHaveText('Backed up');
    await page.goto('/#today');
    await logSet(page, 60, 8);
    await page.locator('#t-finish').click();
    await expect(page.locator('#toast')).toContainText('Session saved and backed up.');
    expect(Object.values(gh.read('sessions/2026-12.json'))[0].end).toBeTruthy();
  });

  test('connected but offline: it waits', async ({ page, gh }) => {
    await connect(page);
    await expect(page.locator('#sa-state')).toHaveText('Backed up');
    gh.state.offline = true;
    await page.goto('/#today');
    await logSet(page, 60, 8);
    await page.locator('#t-finish').click();
    await expect(page.locator('#toast')).toContainText(
      'Session saved on this device. It uploads when you are back online.',
    );
  });

  test('the Week tab does not say "No backup yet" when GitHub has everything', async ({ page, gh }) => {
    gh.files.set('sessions/2026-12.json', JSON.stringify(session('2026-12-08-pull', [{ kg: 60, reps: 8 }])));
    await page.goto('/#week');
    await expect(page.locator('#b-last')).toHaveText('No backup yet');
    await connect(page);
    await expect(page.locator('#sa-state')).toHaveText('Backed up');
    await page.goto('/#week');
    await expect(page.locator('#b-last')).toContainText('Backed up');
    await expect(page.locator('#b-last .warn')).toHaveCount(0);
  });
});
