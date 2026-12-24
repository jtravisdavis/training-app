import { describe, it, expect } from 'vitest';
import {
  coachRules,
  reviewTask,
  shown,
  readReview,
  noteFor,
  reviewDue,
  explainTask,
  bodyLines,
} from '../../src/domain/review.js';
import { createBody } from '../../src/domain/body.js';
import { add } from '../../src/domain/util.js';

const LIFTS = ['Back squat', 'T-bar row', 'RDL'];
const WEEK = '2026-03-02'; // a Monday
const NEXT = '2026-03-09';

describe('what the coach is told', () => {
  it('says whether it can see the Body numbers', () => {
    expect(coachRules()).toContain('You cannot see body weight, food or body scans.');
    expect(coachRules({ body: true })).toContain('You can see his body weight');
    for (const body of [true, false]) {
      expect(coachRules({ body })).toContain('Monday check-in');
      expect(coachRules({ body })).toContain('no reps in reserve');
      expect(coachRules({ body })).toContain('Never ask about days without data');
    }
  });
  it('makes a review check what the last one asked for', () => {
    const before = { week: WEEK, text: 'x', ask: { ex: 'RDL', text: 'Keep 80 kg and get 8 reps.' } };
    const t = reviewTask(NEXT, { before, lifts: LIFTS });
    expect(t).toContain('"Keep 80 kg and get 8 reps." (RDL). Open with one line on whether it happened');
    expect(t).toContain('Back squat; T-bar row; RDL');
    expect(reviewTask(NEXT, { before: { week: WEEK, text: 'old' } })).toContain('If an earlier review asked');
    expect(reviewTask(NEXT)).not.toContain('whether it happened');
    expect(reviewTask(NEXT, { running: true })).toContain('still in progress today');
  });
  it('explains a pattern without looking for more, or for a diet', () => {
    const f = { key: 'kcal', level: 'early', n: 40, text: 'Your lifts run about 1% stronger …' };
    expect(explainTask(f)).toContain('may still be chance');
    expect(explainTask(f)).toContain('Do not say what or how much to eat');
    expect(explainTask({ ...f, key: 'gap', level: 'clear' })).not.toContain('eat');
  });
});

describe('reading a review back', () => {
  const FULL = `Two sessions, floor met.
Change: hold RDL at 80 kg.

=== APP ===
ASK | rdl | Hold 80 kg and get 8 reps on both sets.
NOTE | Back squat | Down 6%. Repeat 100 kg | rest longer.
NOTE | Some other lift | Not known to the app.
nonsense
NOTE | T-bar row |`;

  it('takes the part for the app off the text', () => {
    expect(readReview(FULL, LIFTS)).toEqual({
      text: 'Two sessions, floor met.\nChange: hold RDL at 80 kg.',
      ask: { ex: 'RDL', text: 'Hold 80 kg and get 8 reps on both sets.' },
      notes: [{ ex: 'Back squat', text: 'Down 6%. Repeat 100 kg rest longer.' }],
    });
  });
  it('copes with a change that is not about one lift, and with an older review', () => {
    expect(readReview('A.\n=== APP ===\nASK | - | Train three times.', LIFTS)).toEqual({
      text: 'A.',
      ask: { ex: '', text: 'Train three times.' },
    });
    expect(readReview('Just text.', LIFTS)).toEqual({ text: 'Just text.' });
    expect(readReview('', LIFTS)).toEqual({ text: '' });
  });
  it('never shows the marker while the answer arrives', () => {
    for (let n = 1; n <= FULL.length; n++) {
      const t = shown(FULL.slice(0, n));
      expect(t).not.toContain('===');
      expect(t).not.toContain('ASK |');
    }
    expect(shown('2 = 2')).toBe('2 = 2');
  });
  it('shows a note for two weeks and only for its lift', () => {
    const r = { [WEEK]: { week: WEEK, ...readReview(FULL, LIFTS) } };
    expect(noteFor('Back squat', r, add(WEEK, 8))).toContain('Down 6%');
    expect(noteFor('RDL', r, add(WEEK, 8))).toContain('Hold 80 kg');
    expect(noteFor('T-bar row', r, add(WEEK, 8))).toBe('');
    expect(noteFor('Back squat', r, add(WEEK, 21))).toBe('');
    // The newest review decides: no note there means the lift is fine again.
    expect(noteFor('Back squat', { ...r, [NEXT]: { week: NEXT, text: 'All well.' } }, add(NEXT, 8))).toBe('');
    expect(noteFor('Back squat', {}, WEEK)).toBe('');
  });
});

describe('when a review writes itself', () => {
  const o = { today: NEXT, reviews: {}, sessionsIn: () => 3, now: 1e12 };
  it('is due once last week is over, whatever day the app is opened', () => {
    expect(reviewDue(o)).toBe(WEEK);
    expect(reviewDue({ ...o, today: add(NEXT, 6) })).toBe(WEEK);
    expect(reviewDue({ ...o, today: add(NEXT, -1) })).toBe(add(WEEK, -7));
  });
  it('is not due twice, nor for a week without a session', () => {
    expect(reviewDue({ ...o, reviews: { [WEEK]: { week: WEEK } } })).toBe('');
    expect(reviewDue({ ...o, sessionsIn: () => 0 })).toBe('');
  });
  it('waits between tries and stops after three', () => {
    expect(reviewDue({ ...o, tried: { week: WEEK, n: 1, at: 1e12 - 60e3 } })).toBe('');
    expect(reviewDue({ ...o, tried: { week: WEEK, n: 1, at: 1e12 - 11 * 60e3 } })).toBe(WEEK);
    expect(reviewDue({ ...o, tried: { week: WEEK, n: 3, at: 0 } })).toBe('');
    expect(reviewDue({ ...o, tried: { week: add(WEEK, -7), n: 3, at: 1e12 } })).toBe(WEEK);
  });
});

describe('the Body numbers for the coach', () => {
  // Made-up numbers: a 90 kg person losing half a kilo a week.
  const today = '2026-03-29',
    days = {},
    intake = {},
    inbody = {};
  for (let i = 0; i < 28; i++) {
    const d = add(today, -i);
    days[d] = { w: 90 + (i * 0.5) / 7, steps: 9000, sleep: 7 };
    if (i % 2) intake[d] = { kcal: 2400, p: 180 };
  }
  inbody['2026-03-24'] = { am: true, smm: 38, pbf: 24, tbw: 50 };
  inbody['2026-03-26'] = { am: true, smm: 38.4, pbf: 24.4, tbw: 50.2 };
  inbody['2026-03-27'] = { am: false, smm: 45, pbf: 20, tbw: 55 };
  const dexa = [{ date: '2026-03-01', w: 92, fat: 23, ffm: 69 }];

  it('gives weekly averages, never a single day', () => {
    const t = bodyLines({ body: createBody({ days, intake, inbody, dexa }), inbody, dexa, today });
    expect(t).toContain(
      '2026-03-23 (this week, in progress): weight 90.2 kg (7 weigh-ins), 21-day trend −0.50 kg',
    );
    expect(t).toContain('2400 kcal and 180 g protein (3 food days), 9000 steps, sleep 7 h');
    expect(t).toContain('DEXA scans: 2026-03-01 92 kg, 25% fat, 69 kg fat-free. Estimate now');
    expect(t).toContain('2026-03-23: muscle 38.2 kg, fat 24.2%, water 50.1 kg (2 scans)');
    expect(t).not.toContain('NaN');
  });
  it('says so when there is nothing', () => {
    const t = bodyLines({ body: createBody({}), today });
    expect(t).toContain('nothing logged');
    expect(t).toContain('DEXA scans: none.');
    expect(t).not.toContain('InBody');
  });
});
