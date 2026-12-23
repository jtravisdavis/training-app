// Small pure helpers: dates as YYYY-MM-DD strings, number formatting, estimated 1RM.

export const esc = (v) =>
  String(v ?? '').replace(
    /[&<>"']/g,
    (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c],
  );
export const pad = (n) => String(n).padStart(2, '0');
export const ymd = (d) => d.getFullYear() + '-' + pad(d.getMonth() + 1) + '-' + pad(d.getDate());
export const pd = (s) => {
  const [a, b, c] = s.split('-').map(Number);
  return new Date(a, b - 1, c);
};
export const add = (s, n) => {
  const d = pd(s);
  d.setDate(d.getDate() + n);
  return ymd(d);
};
export const monday = (s) => {
  const d = pd(s);
  d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
  return ymd(d);
};
// Dates read the same on every phone: day, then month as a word. The region of a phone set to US English would
// otherwise mix "Dec 5", "5/12" and "2026-12-05" on one screen.
const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
/** 5 Dec */
export const short = (s) => pd(s).getDate() + ' ' + MONTHS[pd(s).getMonth()];
/** 5 Dec 2026 */
export const dated = (s) => short(s) + ' ' + pd(s).getFullYear();
/** Sat 5 Dec */
export const weekday = (s) => DAYS[pd(s).getDay()] + ' ' + short(s);
export const fmt = (v, dp = 1) =>
  v == null || !isFinite(v) ? '–' : Number(v).toFixed(dp).replace(/\.0$/, '');
/** A change: +3.9, −0.56 with a real minus sign, or 0 without one. */
export const signed = (v, dp = 1) => {
  const t = fmt(Math.abs(v), dp);
  return Number(t) ? (v < 0 ? '−' : '+') + t : t;
};
export const num = (v) => {
  if (v == null || v === '') return null;
  const n = Number(String(v).replace(',', '.'));
  return isFinite(n) ? n : null;
};
export const mean = (a) => (a.length ? a.reduce((x, y) => x + y, 0) / a.length : null);
export const slug = (s) =>
  String(s)
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '');
export const e1 = (kg, reps) => (kg > 0 ? kg * (1 + reps / 30) : null);
export const LB = 2.20462;
