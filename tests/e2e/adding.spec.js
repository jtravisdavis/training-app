import {
  test,
  expect,
  background,
  byMonth,
  fold,
  logSet,
  openLift,
  openWith,
  put,
  saveKey,
  session,
  settled,
} from './fixtures.js';
import { fakeAnthropic, said, textReply } from '../helpers/fake-anthropic.js';

// Voice and photos beside every box that takes words. Made-up machines and numbers, a drawn picture, and a
// stand-in for Claude and for the browser's speech service.

const PNG = Buffer.from(
  'iVBORw0KGgoAAAANSUhEUgAAAAoAAAAKCAIAAAACUFjqAAAAEklEQVR4nGP8z4APMOGVHbHSAEEsAROxCnMTAAAAAElFTkSuQmCC',
  'base64',
);
const photo = { name: 'photo.png', mimeType: 'image/png', buffer: PNG };
const answer = (o) => textReply(JSON.stringify(o));
const SMITH = {
  machine: 'Acme X1 Smith machine',
  key: 'Bar starts at 9 kg, marked on the frame.',
  more: 'Path leans about 7 degrees. Safety stops every 5 cm.',
  kg: 42.5,
  why: 'Lighter bar than usual',
  also: ['Smith squat'],
};
const card = (page, i = 0) => page.locator(`#v-today .ex[data-i="${i}"]`);
const pick = async (page, button, files = photo) => {
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), button.click()]);
  await chooser.setFiles(files);
};
const snap = (page, i = 0) => pick(page, card(page, i).locator('[data-act=snap]'));

/** A speech service that says what the test tells it to: `window.speak(text)`, or nothing at all. */
const speech = (page) =>
  page.addInitScript(() => {
    let on = null;
    const F = class {
      start() {
        on = this;
        setTimeout(() => this.onstart?.());
      }
      stop() {
        setTimeout(() => this.onend?.());
      }
      abort() {}
    };
    window.SpeechRecognition = window.webkitSpeechRecognition = F;
    // Words the service has heard and not settled on yet.
    window.mutter = (text) =>
      on.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: false })] });
    window.speak = (text) => {
      on.onresult({ resultIndex: 0, results: [Object.assign([{ transcript: text }], { isFinal: true })] });
      on.onend();
    };
  });
async function speak(page, mic, text) {
  await mic.click();
  await expect(mic).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate((t) => window.speak(t), text);
  await expect(mic).toHaveAttribute('aria-pressed', 'false');
}

/** Today with a Smith lift first, last done at the usual gym, and today at a hotel. */
async function smithDay(page, gh) {
  byMonth(gh, 'sessions', {
    ...session('2026-12-04-push', [], {
      day: 'Push',
      items: [{ ex: 'Smith incline press', plan: { sets: 2, r: '6-10' }, sets: [{ kg: 50, reps: 8 }] }],
    }),
    ...session('2026-12-11-pull', [], {
      gym: 'Hotel',
      items: [
        { ex: 'Smith incline press', plan: { sets: 2, r: '6-10' }, sets: [] },
        { ex: 'Smith squat', plan: { sets: 2, r: '6-10' }, sets: [] },
        { ex: 'Zone 2', plan: { sets: 1, r: '8-12' }, sets: [] },
      ],
    }),
  });
  await openWith(page, 'plan');
  await saveKey(page);
  await page.goto('/#today');
  await expect(card(page)).toContainText('Smith incline press');
}

test.describe('a photo of the machine', () => {
  test('becomes a note on the lift, on others done on it, and is backed up without the picture', async ({
    page,
    context,
    gh,
  }) => {
    let let_go;
    const held = new Promise((r) => (let_go = r)),
      calls = await fakeAnthropic(context, [(m) => held.then(() => answer(SMITH)(m))]);
    await smithDay(page, gh);
    const log = card(page).locator('[data-act=log]'),
      y = () => log.evaluate((el) => el.getBoundingClientRect().top);
    await settled(page);
    await snap(page);
    await expect(card(page).locator('.mach')).toContainText('Claude is reading the photo');
    const was = await y();
    let_go();
    await expect(card(page).locator('.mach')).toContainText('Acme X1 Smith machine. Bar starts at 9 kg');
    expect(Math.abs((await y()) - was)).toBeLessThan(2);

    const q = said(calls[0]);
    expect(calls[0].body.messages[0].content[0].type).toBe('image');
    expect(q).toContain('"Smith incline press" at "Hotel"');
    expect(q).toContain('kg, plates only');
    expect(q).toContain('2026-12-04 @Steel: Smith incline press 50 × 8');
    expect(calls[0].body.tools).toMatchObject([{ name: 'web_search' }]);

    // It suggests a load and fills it in only when asked.
    await expect(card(page).locator('[data-f=kg]')).not.toHaveValue('42.5');
    await card(page).getByRole('button', { name: 'Use 42.5 kg' }).click();
    await expect(card(page).locator('[data-f=kg]')).toHaveValue('42.5');
    await card(page).locator('[data-act=mach]').click();
    await expect(card(page).locator('.mach')).toContainText('Path leans about 7 degrees');
    await expect(card(page).locator('.mach')).toContainText('From a photo on 11 Dec');

    // The set remembers the machine, and the squat on the same one shows the note.
    await logSet(page, 42.5, 8);
    await openLift(page, 1);
    await expect(card(page, 1).locator('.mach')).toContainText('Acme X1');
    await background(page);
    await expect
      .poll(() => JSON.parse(gh.files.get('sessions/2026-12.json'))['2026-12-11-pull'].items[0].on)
      .toBe('Acme X1 Smith machine');
    const kept = gh.files.get('setups.json');
    expect(kept).toContain('Acme X1');
    expect(kept.length).toBeLessThan(1000);

    // The coach knows.
    await page.goto('/#coach');
    await page.locator('#c-q').fill('How does today compare?');
    await page.locator('#c-ask').click();
    await expect(page.locator('#c-log')).toContainText('Fine.');
    expect(said(calls[1])).toContain('Smith incline press @Hotel: Acme X1 Smith machine (photo 2026-12-11)');
    expect(said(calls[1])).toContain('42.5 × 8 (on Acme X1 Smith machine)');
  });

  test('never holds up a set: logging goes on while it is read, and typing is left alone', async ({
    page,
    context,
    gh,
  }) => {
    let let_go;
    const held = new Promise((r) => (let_go = r));
    await fakeAnthropic(context, [(m) => held.then(() => answer(SMITH)(m))]);
    await smithDay(page, gh);
    await snap(page);
    await expect(card(page).locator('.mach')).toContainText('Claude is reading the photo');
    await logSet(page, 40, 9);
    await expect(card(page).locator('ol.sets li')).toHaveCount(1);
    await card(page).locator('[data-f=reps]').fill('7');
    let_go();
    await expect(card(page).locator('.mach')).toContainText('Acme X1');
    await expect(card(page).locator('[data-f=reps]')).toBeFocused();
    await expect(card(page).locator('[data-f=reps]')).toHaveValue('7');
    // A set was done already, so there is no load to suggest, but it did happen on this machine.
    await expect(card(page).locator('[data-act=usekg]')).toHaveCount(0);
    const on = () => JSON.parse(gh.files.get('sessions/2026-12.json'))['2026-12-11-pull'].items[0].on;
    await background(page);
    await expect.poll(on).toBe('Acme X1 Smith machine');
    // Removed because it was wrong: the sets do not keep the name either.
    await card(page).locator('[data-act=mach]').click();
    await card(page).getByRole('button', { name: 'Remove this note' }).click();
    await background(page);
    await expect.poll(on).toBeUndefined();
  });

  test('waits on this device without a connection, also when the app is closed', async ({
    page,
    context,
    gh,
  }) => {
    const calls = await fakeAnthropic(context, [answer(SMITH)]);
    await smithDay(page, gh);
    // A session with a set in it is the one that opens again.
    await logSet(page, 40, 9);
    await page.evaluate(() => {
      window.isOff = true;
      Object.defineProperty(navigator, 'onLine', { get: () => !window.isOff, configurable: true });
    });
    await snap(page);
    await expect(card(page).locator('.mach')).toContainText('Photo kept on this device');
    expect(calls).toHaveLength(0);
    await page.waitForTimeout(200);
    await page.reload();
    await expect(card(page).locator('.mach')).toContainText('Acme X1');
    expect(calls).toHaveLength(1);
  });

  test('says when it could not be read, and can be tried again, removed and undone', async ({
    page,
    context,
    gh,
  }) => {
    await fakeAnthropic(context, [
      textReply('I cannot tell.'),
      answer(SMITH),
      answer({ ...SMITH, machine: 'Other rack' }),
      answer({ machine: null }),
    ]);
    await smithDay(page, gh);
    const mach = card(page).locator('.mach');
    await snap(page);
    await expect(mach).toContainText('could not be read');
    await mach.getByRole('button', { name: 'Try again' }).click();
    await expect(mach).toContainText('Acme X1');
    // It is plainly not missing in this gym.
    await expect(card(page)).not.toContainText('Often missing');
    // A second photo replaces the note, and Undo brings the first one back.
    await snap(page);
    await expect(mach).toContainText('Other rack');
    await page.locator('#toast button').click();
    await expect(mach).toContainText('Acme X1');
    await mach.locator('[data-act=mach]').click();
    await mach.getByRole('button', { name: 'Remove this note' }).click();
    await expect(mach).toBeHidden();
    await snap(page);
    await expect(page.locator('#toast')).toContainText('No gym equipment found');
    await expect(mach).toBeHidden();
  });

  test('keeps his own setup note, and removing it keeps that too', async ({ page, context, gh }) => {
    put(gh, 'setups.json', {
      'hotel-smith-incline-press': { _m: 1, t: 'Seat 3', gym: 'Hotel', ex: 'Smith incline press' },
    });
    const calls = await fakeAnthropic(context, [answer(SMITH)]);
    await smithDay(page, gh);
    await snap(page);
    const mach = card(page).locator('.mach');
    await expect(mach).toContainText('Acme X1');
    expect(said(calls[0])).toContain('His own setup note here: "Seat 3"');
    await expect(card(page).locator('.setl')).toHaveText('Seat 3');
    await card(page).locator('[data-act=more]').click();
    await card(page).locator('[data-f=setup]').fill('Seat 4');
    await card(page).locator('[data-f=setup]').press('Enter');
    await card(page).locator('[data-f=setup]').blur();
    await expect(card(page).locator('.setl')).toHaveText('Seat 4');
    await expect(mach).toContainText('Acme X1');
    await mach.locator('[data-act=mach]').click();
    await mach.getByRole('button', { name: 'Remove this note' }).click();
    await expect(mach).toBeHidden();
    await expect(card(page).locator('.setl')).toHaveText('Seat 4');
  });
});

test.describe('notes by voice and photo', () => {
  test('the session note takes both, after what is typed', async ({ page, context, gh }) => {
    await speech(page);
    await fakeAnthropic(context, [answer({ note: 'Gym at 31 °C.' }), answer({ note: null })]);
    await smithDay(page, gh);
    const bar = page.locator('[data-add=note]'),
      note = page.locator('#t-note');
    await note.fill('Slept badly.');
    await speak(page, bar.locator('[data-a=mic]'), 'left shoulder tight');
    await expect(note).toHaveValue('Slept badly. left shoulder tight');
    await pick(page, bar.locator('[data-a=pics]'));
    await expect(note).toHaveValue('Slept badly. left shoulder tight Gym at 31 °C.');
    await page.locator('#toast button').click();
    await expect(note).toHaveValue('Slept badly. left shoulder tight');
    await pick(page, bar.locator('[data-a=cam]'));
    await expect(page.locator('#toast')).toContainText('Nothing in that photo');
    await background(page);
    await expect
      .poll(() => JSON.parse(gh.files.get('sessions/2026-12.json'))['2026-12-11-pull'].note)
      .toBe('Slept badly. left shoulder tight');
  });

  test('a photo for a note goes to its own session when another day is open by then', async ({
    page,
    context,
    gh,
  }) => {
    let let_go;
    const held = new Promise((r) => (let_go = r));
    await fakeAnthropic(context, [(m) => held.then(() => answer({ note: 'Gym at 31 °C.' })(m))]);
    await smithDay(page, gh);
    await pick(page, page.locator('[data-add=note] [data-a=pics]'));
    await expect(page.locator('#t-photos')).toContainText('Claude is reading the photo');
    await page.locator('#t-prev').click();
    await expect(page.locator('#t-photos')).toBeEmpty();
    let_go();
    await expect(page.locator('#toast')).toContainText('Added to the session note');
    await expect(page.locator('#t-note')).toHaveValue('');
    await page.locator('#t-next').click();
    await expect(page.locator('#t-note')).toHaveValue('Gym at 31 °C.');
  });

  test('the setup note takes words', async ({ page, gh }) => {
    await speech(page);
    await smithDay(page, gh);
    await card(page).locator('[data-act=more]').click();
    await card(page).locator('[data-f=setup]').fill('Seat 3');
    await speak(page, card(page).locator('[data-add=setup] [data-a=mic]'), 'pin 4');
    await expect(card(page).locator('.setl')).toHaveText('Seat 3, pin 4');
    await background(page);
    await expect.poll(() => gh.files.get('setups.json') || '').toContain('Seat 3, pin 4');
  });

  test('a set can still be spoken', async ({ page, gh }) => {
    await speech(page);
    await smithDay(page, gh);
    await speak(page, card(page).locator('.mic'), '54 for 6');
    await expect(card(page).locator('[data-f=kg]')).toHaveValue('54');
    await expect(card(page).locator('[data-f=reps]')).toHaveValue('6');
  });

  test('a phone that listens and hears nothing says so, and next time opens the keyboard', async ({
    page,
    gh,
  }) => {
    await page.clock.install({ time: new Date('2026-12-11T10:00:00Z') });
    await speech(page);
    await smithDay(page, gh);
    const mic = page.locator('[data-add=note] [data-a=mic]');
    await mic.click();
    await expect(mic).toHaveAttribute('aria-pressed', 'true');
    await page.clock.runFor(13_000);
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
    await expect(page.locator('#toast')).toContainText('microphone on your keyboard');
    await mic.click();
    await expect(page.locator('#t-note')).toBeFocused();
    await expect(mic).toHaveAttribute('aria-pressed', 'false');
  });
});

test.describe('photos and voice elsewhere', () => {
  test('a coach question takes photos, which stay with it', async ({ page, context, gh }) => {
    await speech(page);
    const calls = await fakeAnthropic(context, [textReply('A leg press.'), textReply('Yes.')]);
    await smithDay(page, gh);
    await page.goto('/#coach');
    const bar = page.locator('#c-adds');
    await pick(page, bar.locator('[data-a=pics]'), [photo, photo]);
    await expect(page.locator('#c-pics img')).toHaveCount(2);
    await page.getByRole('button', { name: 'Remove photo 1' }).click();
    await expect(page.locator('#c-pics img')).toHaveCount(1);
    await speak(page, bar.locator('[data-a=mic]'), 'what is this');
    await expect(page.locator('#c-q')).toHaveValue('what is this');
    await page.locator('#c-ask').click();
    await expect(page.locator('#c-log')).toContainText('A leg press.');
    await expect(page.locator('#c-log .cq img')).toHaveCount(1);
    await expect(page.locator('#c-pics img')).toHaveCount(0);
    await page.locator('#c-q').fill('Sure?');
    await page.locator('#c-ask').click();
    await expect(page.locator('#c-log')).toContainText('Yes.');
    const kinds = calls.map((c) => c.body.messages.map((m) => m.content.map((x) => x.type).join('+')));
    expect(kinds).toEqual([['image+text'], ['image+text', 'text', 'text']]);
  });

  test('a photo that did not get an answer is not lost', async ({ page, context, gh }) => {
    await fakeAnthropic(context, [401]);
    await smithDay(page, gh);
    await page.goto('/#coach');
    await pick(page, page.locator('#c-adds [data-a=pics]'));
    await expect(page.locator('#c-pics img')).toHaveCount(1);
    await page.locator('#c-ask').click();
    await expect(page.locator('#c-msg')).toContainText('not accepted');
    await expect(page.locator('#c-pics img')).toHaveCount(1);
  });

  test('cardio boxes are filled from a photo of the screen, and nothing is logged', async ({
    page,
    context,
    gh,
  }) => {
    await fakeAnthropic(context, [answer({ values: { mode: 'Row', min: 42, hr: 121 } })]);
    await smithDay(page, gh);
    await openLift(page, 2);
    await pick(page, card(page, 2).locator('[data-a=cam]'));
    await expect(card(page, 2).locator('[data-f=min]')).toHaveValue('42');
    await expect(card(page, 2).locator('[data-f=hr]')).toHaveValue('121');
    await expect(card(page, 2).locator('[data-f=mode]')).toHaveValue('Row');
    await expect(card(page, 2)).not.toHaveClass(/done/);
    await card(page, 2).locator('[data-act=cardio]').click();
    await expect(card(page, 2)).toContainText('42 min');
  });

  test('body numbers are filled in, saved, and can be undone', async ({ page, context, gh }) => {
    await speech(page);
    const calls = await fakeAnthropic(context, [
      answer({ values: { w: 90.4, sleep: 7.5 }, note: 'salty dinner' }),
    ]);
    await smithDay(page, gh);
    await page.goto('/#body');
    await speak(page, page.locator('[data-add=body] [data-a=mic]'), 'ninety point four, slept 7 and a half');
    const f = page.locator('#bd-f');
    await expect(f.locator('[name=w]')).toHaveValue('90.4');
    await expect(f.locator('[name=sleep]')).toHaveValue('7.5');
    expect(said(calls[0])).toContain('ninety point four');
    await background(page);
    await expect
      .poll(() => JSON.parse(gh.files.get('days/2026-12.json') || '{}')['2026-12-11'])
      .toMatchObject({ w: 90.4, sleep: 7.5, note: 'salty dinner' });
    await page.locator('#toast button').click();
    await expect(f.locator('[name=w]')).toHaveValue('');
    await expect(f.locator('[name=note]')).toHaveValue('');
  });

  test('a DEXA sheet and a VO2 reading fill their boxes and wait for his tap', async ({
    page,
    context,
    gh,
  }) => {
    await fakeAnthropic(context, [
      answer({ values: { date: '2026-12-01', w: 90, fat: 20, ffm: 70 } }),
      answer({ values: { v: 41.2, src: 'Lab', date: '2026-12-02' } }),
    ]);
    await smithDay(page, gh);
    await page.goto('/#body');
    await fold(page, '#bd-sc');
    await page.locator('#bd-sc details.note > summary').click();
    await pick(page, page.locator('[data-add=dexa] [data-a=pics]'));
    await expect(page.locator('#bd-df [name=ffm]')).toHaveValue('70');
    await expect(page.locator('#bd-dmsg')).toContainText('then tap Add DEXA');
    expect(gh.files.has('dexa.json')).toBe(false);

    await page.goto('/#progress');
    await fold(page, '#v-fold');
    await pick(page, page.locator('[data-add=vo2] [data-a=pics]'));
    await expect(page.locator('#v-val')).toHaveValue('41.2');
    await expect(page.locator('#v-date')).toHaveValue('2026-12-02');
    await expect(page.locator('#v-src [aria-pressed=true]')).toHaveText('Lab');
    await expect(page.locator('#v-list li')).toHaveCount(0);
  });
});

test('without a key no photo button shows, and voice still writes notes', async ({ page }) => {
  await speech(page);
  await page.goto('/#today');
  await expect(page.locator('[data-add=note] [data-a=mic]')).toBeVisible();
  for (const b of await page.locator('.photo').all()) await expect(b).toBeHidden();
  await speak(page, page.locator('[data-add=note] [data-a=mic]'), 'hot gym');
  await expect(page.locator('#t-note')).toHaveValue('hot gym');
  await page.goto('/#body');
  await speak(page, page.locator('[data-add=body] [data-a=mic]'), 'salty dinner');
  await expect(page.locator('#bd-f [name=note]')).toHaveValue('salty dinner');
});

test('moving to another microphone leaves each box with its own words', async ({ page, gh }) => {
  await speech(page);
  await smithDay(page, gh);
  await page.goto('/#today');
  const note = page.locator('[data-add=note] [data-a=mic]'),
    set = card(page).locator('[data-act=mic]');
  await set.click();
  await expect(set).toHaveAttribute('aria-pressed', 'true');
  await note.click();
  await expect(set).toHaveAttribute('aria-pressed', 'false');
  await expect(note).toHaveAttribute('aria-pressed', 'true');
  await page.evaluate(() => window.mutter('hot gym'));
  await set.click();
  await expect(page.locator('#t-note')).toHaveValue('hot gym');
  await expect(set).toHaveAttribute('aria-pressed', 'true');
  await expect(note).toHaveAttribute('aria-pressed', 'false');
});

test('with neither a key nor a speech service nothing is added to the page', async ({ page }) => {
  await page.addInitScript(() => {
    delete window.SpeechRecognition;
    delete window.webkitSpeechRecognition;
    Object.defineProperty(window, 'SpeechRecognition', { value: undefined });
    Object.defineProperty(window, 'webkitSpeechRecognition', { value: undefined });
  });
  await page.goto('/#today');
  await expect(page.locator('#t-note')).toBeVisible();
  for (const b of await page.locator('.adds').all()) await expect(b).toBeHidden();
});

for (const w of [320, 360, 393])
  test(`every new button can be hit with a thumb at ${w}px, and nothing runs off the side`, async ({
    page,
    context,
    gh,
  }) => {
    await page.setViewportSize({ width: w, height: 700 });
    await speech(page);
    await fakeAnthropic(context, [answer(SMITH), textReply('I cannot tell.')]);
    await smithDay(page, gh);
    const check = async (where) => {
      const bad = await page.evaluate(() => [
        ...[
          ...document.querySelectorAll(
            '.adds button, .ex .top button, .mach button, .machload button, .photorow button, .thumbs button',
          ),
        ]
          .map((b) => [b.getAttribute('aria-label') || b.textContent, b.getBoundingClientRect()])
          .filter(([, r]) => r.width && (r.width < 44 || r.height < 44 || r.right > innerWidth || r.left < 0))
          .map(([n, r]) => `${n} ${r.width}x${r.height}`),
        ...(document.documentElement.scrollWidth > innerWidth ? ['sideways scroll'] : []),
      ]);
      expect(bad, where).toEqual([]);
    };
    await snap(page);
    await expect(card(page).locator('.mach')).toContainText('Acme X1');
    await card(page).locator('[data-act=mach]').click();
    await card(page).locator('[data-act=more]').click();
    await pick(page, page.locator('[data-add=note] [data-a=pics]'));
    await expect(page.locator('#t-photos')).toContainText('could not be read');
    await openLift(page, 2);
    await check('Today');
    await page.goto('/#coach');
    await pick(page, page.locator('#c-adds [data-a=pics]'));
    await expect(page.locator('#c-pics img')).toHaveCount(1);
    await check('Coach');
    await page.goto('/#body');
    await fold(page, '#bd-sc');
    await page.locator('#bd-sc details.note > summary').click();
    await check('Body');
    await page.goto('/#progress');
    await fold(page, '#v-fold');
    await check('Progress');
  });

test('Log is in full view under a machine note on a small phone', async ({ page, context, gh }) => {
  await page.setViewportSize({ width: 375, height: 647 });
  await speech(page);
  await fakeAnthropic(context, [answer(SMITH)]);
  await smithDay(page, gh);
  await snap(page);
  await expect(card(page).locator('.mach')).toContainText('Acme X1');
  await card(page).evaluate((el) => el.scrollIntoView({ block: 'start', behavior: 'instant' }));
  const [log, tabs] = await page.evaluate(() => [
    document.querySelector('#v-today .ex.next [data-act=log]').getBoundingClientRect().bottom,
    document.querySelector('nav.tabs').getBoundingClientRect().top,
  ]);
  expect(log).toBeLessThanOrEqual(tabs);
});
