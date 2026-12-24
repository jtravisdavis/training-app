// What Claude is told and what the app reads back: the coach's rules, the weekly review with its notes per
// lift, what a pattern is explained with, and the Body numbers when the owner has switched those on. Text in,
// text out: nothing here calls anyone, reads the clock or changes the log.
import { add, fmt, mean, monday, signed } from './util.js';

const isNum = (v) => typeof v === 'number' && isFinite(v);

/** The coach's standing rules. `body` says whether the Body numbers are part of the data below them. */
export function coachRules({ body = false } = {}) {
  return `You are the strength coach inside one lifter's training log app. Answer only from the data below and from well-established training science.
His rules: 2 hard working sets per exercise taken close to failure; a fixed weekly template; double progression (add load once every set reaches the top of the rep range); weekly sets counted as direct 1.0, strong secondary 0.5, weak secondary 0.25; a floor of 2 sessions every week, including travel weeks; squats stay at 2 sets. Smith machine loads are plates only. Loads are in kg.
He logs working sets only, with no warm-ups and no reps in reserve. Every logged set counts as a hard set: do not guess at reps in reserve and do not ask for them. Never ask about days without data. Two or more empty days in a row are travel, not skipped training.
Style: plain text only, no markdown, no headings, no asterisks. Lead with the answer. Be direct and specific with numbers (loads, reps, sets, dates). Short: under 180 words unless he asks for detail. No praise, no filler, no em dashes. If the data cannot answer the question, say what is missing. Say when the evidence for a recommendation is thin. You cannot change the app: tell him what to change on the Plan tab if a change is needed.
${
  body
    ? 'You can see his body weight, food, sleep, steps and scans. Judge them on weekly averages, never on one day. Body fat is on the DEXA scale; InBody numbers only show change against his other InBody scans, and a change in muscle there means little when body water moved with it. Give no calorie, protein, step or body weight targets and no diet advice: those are set at his Monday check-in, so point there.'
    : 'You cannot see body weight, food or body scans. Give no diet advice: that is for his Monday check-in.'
}
If you need more than the last weeks for one exercise, call the exercise_history tool.`;
}

/** The line that starts the part of a review that the app reads and does not show. */
const MARK = '=== APP ===';

/**
 * The task for a weekly review.
 * @param {string} week its Monday
 * @param {object} [o]
 * @param {boolean} [o.running] the week is not over
 * @param {{week:string, text:string, ask?:{ex:string, text:string}}|null} [o.before] the review before this one
 * @param {string[]} [o.lifts] the names a note can be for
 */
export function reviewTask(week, { running = false, before = null, lifts = [] } = {}) {
  const asked = before?.ask
    ? `The review for the week of ${before.week} asked for this: "${before.ask.text}"${before.ask.ex ? ` (${before.ask.ex})` : ''}. Open with one line on whether it happened, with the sets that show it.`
    : before
      ? 'If an earlier review asked for something, open with one line on whether it happened, with the sets that show it.'
      : '';
  return `Write the weekly review for the week starting ${week} (Monday to Sunday${running ? ', still in progress today' : ''}). ${asked ? asked + ' Then cover' : 'Cover'}, in this order and in short plain lines: 1) sessions against the 2-session floor and the plan; 2) sets per muscle against the phase range, naming only the muscles under or over; 3) each anchor lift and any plan lift that went down, with the numbers; 4) cardio against its targets; 5) the one change to make next week, as a single instruction. The review may run to 230 words.
After the review, add a line that says exactly ${MARK} and under it, for the app:
ASK | <exercise, or - if it is not about one> | <the one change from point 5, in under 20 words>
NOTE | <exercise> | <what to watch or try next time, in under 20 words>
Write a NOTE only for a lift that went down or stalled, 4 at most, and none if all is well. Write exercise names exactly as in the data${lifts.length ? ': ' + lifts.join('; ') : ''}.`;
}

/** What to show while a review is still arriving: everything before the part for the app. */
export function shown(text) {
  const t = String(text || ''),
    i = t.indexOf(MARK);
  if (i >= 0) return t.slice(0, i).trim();
  // The marker itself arrives letter by letter.
  for (let n = MARK.length - 1; n > 2; n--) if (t.endsWith(MARK.slice(0, n))) return t.slice(0, -n).trim();
  return t.trim();
}

/**
 * A finished review: its text, the one thing it asks for and its notes per lift. A review without the part
 * for the app, such as an older one, is just its text.
 * @param {string} text
 * @param {string[]} lifts names a note can be for
 * @returns {{text:string, ask?:{ex:string, text:string}, notes?:{ex:string, text:string}[]}}
 */
export function readReview(text, lifts) {
  const out = { text: shown(text) },
    i = String(text || '').indexOf(MARK);
  if (i < 0) return out;
  const known = new Map(lifts.map((x) => [x.toLowerCase(), x])),
    notes = [];
  for (const line of text.slice(i + MARK.length).split('\n')) {
    const [kind, ex, ...rest] = line.split('|').map((x) => x.trim()),
      say = rest.join(' ').slice(0, 200),
      name = known.get(String(ex || '').toLowerCase()) || '';
    if (!say) continue;
    if (/^ASK$/i.test(kind) && !out.ask) out.ask = { ex: name, text: say };
    // A note for a lift the app does not know would never be seen.
    else if (/^NOTE$/i.test(kind) && name && notes.length < 4) notes.push({ ex: name, text: say });
  }
  if (notes.length) out.notes = notes;
  return out;
}

/** The latest review's note for a lift, while it is still news: for the two weeks after its own week. */
export function noteFor(ex, reviews, today) {
  const last = Object.values(reviews)
    .filter((r) => r.week <= today)
    .sort((a, b) => (a.week < b.week ? 1 : -1))[0];
  if (!last || last.week < add(monday(today), -14)) return '';
  return last.notes?.find((n) => n.ex === ex)?.text || (last.ask?.ex === ex ? last.ask.text : '') || '';
}

/** Tries for one week's review, and the least time between two. Each try can cost money. */
const TRIES = 3;
const REST_MS = 10 * 60e3;
/**
 * The Monday of the week that is due a review, or '' when none is. That is last week, from Monday on, once
 * there is a session in it. A week without one has nothing to review.
 * @param {object} o
 * @param {string} o.today
 * @param {Record<string, object>} o.reviews saved reviews by week
 * @param {(monday:string)=>number} o.sessionsIn sessions with sets in a week
 * @param {{week?:string, n?:number, at?:number}|null} [o.tried] what this device tried before
 * @param {number} o.now in ms
 */
export function reviewDue({ today, reviews, sessionsIn, tried = null, now }) {
  const week = add(monday(today), -7);
  if (reviews[week] || !sessionsIn(week)) return '';
  if (tried?.week === week && (tried.n >= TRIES || now - tried.at < REST_MS)) return '';
  return week;
}

/** Ask what may be behind a pattern the app found. The app did the testing; Claude only explains. */
export const explainTask = (f) =>
  `The app compared his sessions with five things and tested each one by shuffling the data. One result: "${f.text}" (${f.n} sessions, ${f.level === 'clear' ? 'clear: very unlikely to be chance' : 'an early sign: it may still be chance'}).
In under 90 words: what most likely explains it, what else could produce the same pattern, and one thing in his training that would show which it is. It shows that two things go together, not that one causes the other. Do not look for other patterns and do not work out new numbers.${f.key === 'kcal' ? ' Do not say what or how much to eat.' : ''}`;

/**
 * The Body tab for the coach, as weekly averages. Only called when the owner has switched it on.
 * @param {object} o
 * @param {ReturnType<import('./body.js').createBody>} o.body
 * @param {{date:string, w:number, fat:number, ffm:number}[]} o.dexa oldest first
 * @param {Record<string, object>} o.inbody by date
 * @param {string} o.today
 */
export function bodyLines({ body, dexa = [], inbody = {}, today }) {
  const n = (v, unit, dp = 0) => (isNum(v) ? fmt(v, dp) + unit : null),
    L = [],
    weeks = body
      .weeks(today, 8)
      .reverse()
      .map((r) => {
        const end = add(r.m, 6) < today ? add(r.m, 6) : today,
          kg = r.w == null ? null : body.perWeek(end),
          parts = [
            r.w == null ? null : `weight ${fmt(r.w)} kg (${r.nW} weigh-ins)`,
            kg == null ? null : `21-day trend ${signed(kg, 2)} kg a week`,
            r.nK
              ? `${n(r.kcal, ' kcal')} and ${n(r.p, ' g protein') || 'no protein total'} (${r.nK} food days)`
              : null,
            n(r.steps, ' steps'),
            isNum(r.sleep) ? `sleep ${fmt(r.sleep)} h` : null,
          ].filter(Boolean);
        return parts.length
          ? `${r.m}${end === today ? ' (this week, in progress)' : ''}: ${parts.join(', ')}`
          : null;
      })
      .filter(Boolean);
  L.push(
    'Body, daily averages by week (week starting Monday). Only logged days are in them; what is left out was not logged and is not zero:\n' +
      (weeks.join('\n') || 'nothing logged'),
  );
  const e = body.est(body.avgW(today), today);
  L.push(
    'DEXA scans: ' +
      (dexa
        .slice(-6)
        .map((x) => `${x.date} ${fmt(x.w)} kg, ${fmt((x.fat / x.w) * 100)}% fat, ${fmt(x.ffm)} kg fat-free`)
        .join('; ') || 'none') +
      (e
        ? `. Estimate now, from the weight since the last scan: ${fmt(e.pf * 100)}% fat, ${fmt(e.ffm)} kg fat-free (rough)`
        : '') +
      '.',
  );
  const scans = [5, 4, 3, 2, 1, 0]
    .map((i) => {
      const m = add(monday(today), -7 * i),
        list = Object.entries(inbody)
          .filter(([d, x]) => d >= m && d <= add(m, 6) && x.am !== false)
          .map(([, x]) => x),
        av = (k) => mean(list.map((x) => x[k]).filter(isNum));
      if (!list.length) return null;
      return `${m}: muscle ${n(av('smm'), ' kg', 1) || '–'}, fat ${n(av('pbf'), '%', 1) || '–'}, water ${n(av('tbw'), ' kg', 1) || '–'} (${list.length} scan${list.length > 1 ? 's' : ''})`;
    })
    .filter(Boolean);
  if (scans.length) L.push('InBody morning scans, averages by week:\n' + scans.join('\n'));
  return L.join('\n\n');
}
