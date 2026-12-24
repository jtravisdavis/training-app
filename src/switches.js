// The quick switches in Settings. They are kept on this device, like the sound of the rest timer.
const KEY = 'tl-switches';
/** What a switch is until it is touched. `body` sends health data to Claude, so it starts off. */
export const SWITCHES = { fold: true, motion: true, review: true, body: false };

let now = { ...SWITCHES };
try {
  const kept = JSON.parse(localStorage.getItem(KEY) || '{}') || {};
  for (const k of Object.keys(SWITCHES)) if (typeof kept[k] === 'boolean') now[k] = kept[k];
} catch (e) {}

/** Whether a switch is on. */
export const isOn = (k) => now[k] === true;
export function flip(k) {
  now = { ...now, [k]: !now[k] };
  try {
    localStorage.setItem(KEY, JSON.stringify(now));
  } catch (e) {}
  return now[k];
}
