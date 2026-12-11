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
export const short = (s) => pd(s).toLocaleDateString(undefined, { day: 'numeric', month: 'short' });
export const fmt = (v, dp = 1) =>
  v == null || !isFinite(v) ? '–' : Number(v).toFixed(dp).replace(/\.0$/, '');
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
