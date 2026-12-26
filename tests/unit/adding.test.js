import { describe, it, expect, vi, beforeEach, afterEach } from 'vitest';
import {
  formTask,
  join,
  machineFor,
  machineTask,
  noteTask,
  readForm,
  readMachine,
  readNote,
  saidBack,
  setupLines,
} from '../../src/domain/adding.js';
import { createLine } from '../../src/photos.js';
import { createDictation } from '../../src/platform/device.js';

const json = (o) => JSON.stringify(o);

describe('machine note', () => {
  const lifts = ['Smith incline press', 'Smith squat', 'Leg press'];

  it('asks with what the weight box counts, and with nothing he did not write', () => {
    const t = machineTask({ ex: 'Smith squat', gym: 'Hotel', counts: 'kg, plates only', lifts });
    expect(t).toContain('counts: kg, plates only');
    expect(t).toContain('a gym he is visiting on a trip');
    expect(t).not.toMatch(/undefined|null's|NaN/);
    expect(machineTask({ ex: 'Smith squat', gym: 'Steel', counts: 'kg' })).not.toContain('on a trip');
  });

  it('reads an answer, also with words or a code fence around it', () => {
    const a = {
      machine: ' Acme  X1 Smith ',
      key: 'Bar starts at 9 kg.',
      more: 'Angled path.',
      kg: 42.4,
      why: 'Lighter bar',
      also: ['smith incline press', 'Smith squat', 'Bench on the moon'],
    };
    const want = {
      name: 'Acme X1 Smith',
      key: 'Bar starts at 9 kg.',
      text: 'Angled path.',
      kg: 42.5,
      why: 'Lighter bar',
      also: ['Smith incline press'],
    };
    expect(readMachine(json(a), { ex: 'Smith squat', lifts })).toEqual(want);
    expect(readMachine('Here it is:\n```json\n' + json(a) + '\n```', { ex: 'Smith squat', lifts })).toEqual(
      want,
    );
  });

  it('is nothing when the photo shows no machine, and drops a load that cannot be', () => {
    expect(readMachine(json({ machine: null, key: 'A dog.' }))).toBeNull();
    expect(readMachine(json({ machine: 'Rack', key: 'x', kg: 9000 }))).toEqual({
      name: 'Rack',
      key: 'x',
      text: '',
    });
    expect(readMachine(json({ machine: 'Rack', key: 'x', kg: '40' })).kg).toBeUndefined();
    expect(() => readMachine('I cannot tell.')).toThrow();
  });

  const at = (ex, gym, m) => ({ t: '', ex, gym, m });
  it('is found for its own lift, then for a lift on the same machine, and never at another gym', () => {
    const s = {
      a: at('Smith squat', 'Steel', { at: '2026-12-01', name: 'A', also: ['Smith incline press'] }),
      b: at('Leg press', 'Steel', { at: '2026-12-05', name: 'B', also: ['Smith incline press'] }),
      c: at('Smith squat', 'Hotel', { at: '2026-12-05', name: 'C' }),
      d: { t: 'Seat 4', ex: 'Leg curl', gym: 'Steel' },
    };
    expect(machineFor(s, 'Steel', 'Smith squat', '2026-12-11')).toMatchObject({ name: 'A', id: 'a' });
    expect(machineFor(s, 'Steel', 'Smith incline press', '2026-12-11')).toMatchObject({
      name: 'B',
      of: 'Leg press',
    });
    expect(machineFor(s, 'SSC', 'Smith squat', '2026-12-11')).toBeNull();
    expect(machineFor(s, 'Steel', 'Leg curl', '2026-12-11')).toBeNull();
    expect(machineFor(undefined, 'Steel', 'Leg curl', '2026-12-11')).toBeNull();
  });

  it('says when a hotel note is likely from another hotel, but not for a gym he goes back to', () => {
    const s = (gym) => ({ a: at('Smith squat', gym, { at: '2026-12-01', name: 'A' }) });
    expect(machineFor(s('Hotel'), 'Hotel', 'Smith squat', '2026-12-11').old).toBe(false);
    expect(machineFor(s('Hotel'), 'Hotel', 'Smith squat', '2026-12-12').old).toBe(true);
    expect(machineFor(s('Steel'), 'Steel', 'Smith squat', '2027-12-12').old).toBe(false);
  });

  it('goes to the coach with his own words beside it', () => {
    expect(
      setupLines({
        a: { t: 'Pin 4', ex: 'Leg press', gym: 'Steel' },
        b: at('Smith squat', 'Hotel', { at: '2026-12-01', name: 'A', key: 'Bar 9 kg.', text: 'Angled.' }),
        c: { t: '', ex: 'Leg curl', gym: 'Steel' },
      }),
    ).toEqual([
      'Smith squat @Hotel: A (photo 2026-12-01). Bar 9 kg. Angled.',
      'Leg press @Steel: His setup note: Pin 4',
    ]);
  });
});

describe('notes and forms', () => {
  it('joins without running words together', () => {
    expect(join('', 'a')).toBe('a');
    expect(join('Slept badly. ', ' Hot gym.')).toBe('Slept badly. Hot gym.');
    expect(join('Pin 4', 'seat 3', ', ')).toBe('Pin 4, seat 3');
    expect(join(undefined, '')).toBe('');
  });

  it('asks for a note and reads one, or none', () => {
    expect(noteTask({ day: 'Push', gym: 'Hotel' })).toContain('no lifts yet');
    expect(readNote(json({ note: 'Room at 31 °C.' }))).toBe('Room at 31 °C.');
    expect(readNote(json({ note: null }))).toBe('');
  });

  const fields = [
    { k: 'w', say: 'weight in kg', min: 30, max: 250, dp: 1 },
    { k: 'steps', say: 'steps', min: 0, max: 99999 },
    { k: 'date', say: 'the date', is: 'date' },
    { k: 'src', say: 'the source', is: ['Watch', 'Lab'] },
  ];
  it('keeps only numbers that can be true, in the fields of the form', () => {
    const r = readForm(
      json({
        values: { w: 90.04, steps: '8,214', date: '2026-12-10', src: 'watch', fat: 12, extra: 1 },
        note: ' Salty dinner ',
      }),
      fields,
      '2026-12-11',
    );
    expect(r).toEqual({
      values: { w: 90, steps: 8214, date: '2026-12-10', src: 'Watch' },
      note: 'Salty dinner',
    });
    expect(
      readForm(
        json({ values: { w: 900, steps: null, date: '2027-01-01', src: 'Guess' }, note: null }),
        fields,
        '2026-12-11',
      ),
    ).toEqual({ values: {}, note: '' });
    expect(readForm(json({ values: null }), fields)).toEqual({ values: {}, note: '' });
  });

  it('names every field with its unit, and says the values back', () => {
    const t = formTask({ what: 'his day', fields, said: 'ninety kilos', today: '2026-12-11', note: true });
    for (const f of fields) expect(t).toContain(`${f.k}: ${f.say}`);
    expect(t).toContain('"ninety kilos"');
    expect(formTask({ what: 'his day', fields, today: '2026-12-11' })).toContain('took a photo');
    expect(saidBack({ w: 90, date: '2026-12-10', src: 'Lab' }, { w: 'weight' })).toBe(
      'weight 90, date 10 Dec, src Lab',
    );
  });
});

describe('photos waiting to be read', () => {
  const blob = (t) => new Blob([t], { type: 'image/jpeg' });
  const settle = () => new Promise((r) => setTimeout(r, 5));
  function setup({ online = true, read = async () => 'ok', now = () => 1000 } = {}) {
    const s = { online, saved: null, done: [], stores: 0 };
    const kept = {
      get: async () => s.saved,
      set: async (v) => {
        s.saved = structuredClone(v);
        s.stores++;
      },
    };
    const line = createLine({
      read,
      done: (p, r) => s.done.push([p.about.ex, r]),
      changed: () => {},
      ready: () => s.online,
      explain: (e) => 'no: ' + e.code,
      now,
    });
    return { s, line, kept };
  }

  it('reads them one after another, and keeps none that is done', async () => {
    let running = 0,
      most = 0;
    const { s, line, kept } = setup({
      read: async (p) => {
        most = Math.max(most, ++running);
        await settle();
        running--;
        return p.about.ex;
      },
    });
    await line.open(kept);
    await Promise.all([
      line.add('machine', { ex: 'a' }, [blob('1')]),
      line.add('machine', { ex: 'b' }, [blob('2')]),
    ]);
    await settle();
    await settle();
    await settle();
    expect(s.done.map((x) => x[0]).sort()).toEqual(['a', 'b']);
    expect(most).toBe(1);
    expect(s.saved).toEqual([]);
  });

  it('waits offline, survives a restart with the picture, and is read once', async () => {
    const one = setup({ online: false });
    await one.line.open(one.kept);
    await one.line.add('machine', { ex: 'a' }, [blob('photo')]);
    expect(one.line.find('machine', () => true)[0].st).toBe('wait');
    expect(one.s.saved).toHaveLength(1);

    const got = [];
    const two = setup({
      read: async (p) => got.push(new TextDecoder().decode(p.images[0].bytes)),
    });
    two.s.saved = one.s.saved;
    await two.line.open(two.kept);
    await settle();
    expect(got).toEqual(['photo']);
    expect(two.s.saved).toEqual([]);
  });

  it('goes back to waiting when the connection drops, and says any other failure', async () => {
    let code = 'offline';
    const { s, line, kept } = setup({
      read: async () => {
        if (code) throw { code };
        return 'ok';
      },
    });
    await line.open(kept);
    await line.add('machine', { ex: 'a' }, [blob('1')]);
    await settle();
    expect(line.find('machine', () => true)[0].st).toBe('wait');
    code = 'billing';
    await line.run();
    const [p] = line.find('machine', () => true);
    expect(p).toMatchObject({ st: 'fail', msg: 'no: billing' });
    await line.run();
    expect(s.done).toEqual([]);
    code = '';
    line.again(p.id);
    await settle();
    expect(s.done).toEqual([['a', 'ok']]);
  });

  it('ignores the answer to a photo that was removed, and forgets one after a week', async () => {
    let answer;
    const { s, line, kept } = setup({ read: () => new Promise((r) => (answer = r)) });
    await line.open(kept);
    const p = await line.add('machine', { ex: 'a' }, [blob('1')]);
    line.drop(p.id);
    answer('late');
    await settle();
    expect(s.done).toEqual([]);

    const old = setup({ online: false, now: () => 8 * 864e5 });
    old.s.saved = [{ id: 'x', kind: 'machine', about: { ex: 'a' }, images: [], at: 0, st: 'wait' }];
    await old.line.open(old.kept);
    expect(old.line.find('machine', () => true)).toEqual([]);
  });
});

describe('dictation', () => {
  let rec;
  beforeEach(() => {
    vi.useFakeTimers();
    vi.stubGlobal('window', {
      SpeechRecognition: class {
        constructor() {
          rec = this;
          this.aborted = 0;
        }
        start() {}
        stop() {}
        abort() {
          this.aborted++;
        }
      },
    });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });
  function listen() {
    const d = createDictation(),
      heard = [],
      states = [];
    d.onFinal((x) => heard.push(x.text));
    d.onState((x) => states.push(x));
    return { d, heard, states };
  }
  const result = (text, isFinal) => ({
    resultIndex: 0,
    results: [Object.assign([{ transcript: text }], { isFinal })],
  });

  it('gives the final words once', async () => {
    const { d, heard, states } = listen(),
      p = d.start({ long: true });
    rec.onstart();
    await p;
    rec.onresult(result('hot', false));
    rec.onresult(result('hot gym', true));
    rec.onend();
    expect(heard).toEqual(['hot gym']);
    expect(states).toEqual([{ state: 'listening' }, { state: 'idle' }]);
  });

  it('keeps the last words when the browser ends without calling them final', async () => {
    const { d, heard } = listen(),
      p = d.start({ long: true });
    rec.onstart();
    await p;
    rec.onresult(result('hot gym', false));
    rec.onend();
    rec.onend();
    expect(heard).toEqual(['hot gym']);
  });

  it('stops by itself when the browser listens and never says a thing', async () => {
    const { d, heard, states } = listen(),
      p = d.start();
    rec.onstart();
    await p;
    vi.advanceTimersByTime(11_900);
    expect(states).toHaveLength(1);
    vi.advanceTimersByTime(200);
    expect(states.at(-1)).toEqual({ state: 'idle', silent: true });
    expect(rec.aborted).toBe(1);
    expect(heard).toEqual([]);
  });

  it('ends soon after a tap to stop, even when the browser does not', async () => {
    const { d, states } = listen(),
      p = d.start();
    rec.onstart();
    await p;
    await d.stop();
    vi.advanceTimersByTime(1600);
    expect(states.at(-1).state).toBe('idle');
  });

  it('says when the microphone was not allowed', async () => {
    const { d } = listen(),
      p = d.start();
    rec.onerror({ error: 'not-allowed' });
    rec.onend();
    await expect(p).rejects.toEqual({ code: 'not_granted' });
  });
});
