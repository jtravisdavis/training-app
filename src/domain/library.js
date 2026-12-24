// The exercise library and the default plan. Plain data plus `info()`, which works out the muscle credit
// of an exercise that is not in the library from its name.

// Exercise library. m = fractional set credit, r = rep range, u = unilateral (log left and right), inc = load step in kg, c = conditioning
export const MUS = [
  'Chest',
  'Upper back',
  'Lats',
  'Side delts',
  'Rear delts',
  'Biceps',
  'Triceps',
  'Quads',
  'Hamstrings',
  'Glutes',
  'Calves',
  'Abs',
];
export const LIB = {
  'Smith incline press': {
    m: { Chest: 1, Triceps: 0.5 },
    r: [6, 10],
    inc: 2.5,
    note: 'Plates only',
    pl: [0, 2],
  },
  'Smith flat press': {
    m: { Chest: 1, Triceps: 0.5 },
    r: [6, 10],
    inc: 2.5,
    note: 'Plates only',
    pl: [0, 2],
  },
  'Incline DB press': { m: { Chest: 1, Triceps: 0.5 }, r: [6, 10], inc: 2 },
  'Incline bench press': { m: { Chest: 1, Triceps: 0.5 }, r: [6, 10], inc: 2.5 },
  'Bench press': { m: { Chest: 1, Triceps: 0.5 }, r: [6, 10], inc: 2.5, pl: [20, 2] },
  'Machine chest press': { m: { Chest: 1, Triceps: 0.5 }, r: [6, 10], inc: 2.5 },
  'Incline machine press': { m: { Chest: 1, Triceps: 0.5 }, r: [6, 10], inc: 2.5 },
  'Steel cable chest machine': { m: { Chest: 1, Triceps: 0.25 }, r: [8, 12], inc: 2.5 },
  'Low-to-high cable fly': { m: { Chest: 1 }, r: [10, 15], inc: 1 },
  'Pec deck': { m: { Chest: 1 }, r: [10, 15], inc: 2.5 },
  'Deficit push-up': { bw: 1, m: { Chest: 1, Triceps: 0.5 }, r: [8, 20] },
  'Cable lateral raise': { m: { 'Side delts': 1 }, r: [10, 15], u: 1, inc: 1 },
  'DB lateral raise': { m: { 'Side delts': 1 }, r: [10, 15], inc: 1 },
  'Machine lateral raise': { m: { 'Side delts': 1 }, r: [10, 15], inc: 2.5 },
  'Slow pike push-up': { bw: 1, m: { 'Side delts': 0.5, Triceps: 0.5 }, r: [6, 15] },
  'Shoulder press': { m: { 'Side delts': 0.5, Triceps: 0.5 }, r: [6, 10], inc: 2.5 },
  'DB shoulder press': {
    m: { 'Side delts': 0.5, Triceps: 0.5 },
    r: [6, 10],
    inc: 2,
    note: 'Load per dumbbell',
  },
  'Cross-body cable extension': { m: { Triceps: 1 }, r: [8, 12], u: 1, inc: 1 },
  'Overhead katana extension': { m: { Triceps: 1 }, r: [8, 12], u: 1, inc: 1 },
  'Triceps pushdown': { m: { Triceps: 1 }, r: [8, 12], u: 1, inc: 2.5 },
  'DB triceps extension': { m: { Triceps: 1 }, r: [8, 12], inc: 1 },
  'T-bar row': {
    m: { 'Upper back': 1, Lats: 0.5, 'Rear delts': 0.5, Biceps: 0.5 },
    r: [6, 10],
    inc: 5,
    pl: [0, 1],
  },
  'Chest-supported DB row': {
    m: { 'Upper back': 1, Lats: 0.5, 'Rear delts': 0.5, Biceps: 0.5 },
    r: [8, 12],
    inc: 2,
  },
  'Seated row': { m: { 'Upper back': 1, Lats: 0.5, 'Rear delts': 0.25, Biceps: 0.5 }, r: [8, 12], inc: 2.5 },
  'Upper Back Row': { m: { 'Upper back': 1, 'Rear delts': 0.5, Biceps: 0.5 }, r: [8, 12], inc: 2.5 },
  'Inverted row': { bw: 1, m: { 'Upper back': 1, Lats: 0.5, Biceps: 0.5 }, r: [8, 15] },
  'Kelso shrug': { m: { 'Upper back': 1 }, r: [8, 12], inc: 5, pl: [0, 1] },
  'Pull-up': {
    bw: 1,
    m: { Lats: 1, Biceps: 0.5, 'Upper back': 0.25 },
    r: [6, 12],
    inc: 2.5,
    note: 'Load = added weight; 0 = bodyweight',
  },
  'Lat pulldown': { m: { Lats: 1, Biceps: 0.5, 'Upper back': 0.25 }, r: [8, 12], inc: 2.5 },
  'Reverse fly': { m: { 'Rear delts': 1, 'Upper back': 0.25 }, r: [10, 15], u: 1, inc: 1 },
  'DB reverse fly': {
    m: { 'Rear delts': 1, 'Upper back': 0.25 },
    r: [10, 15],
    inc: 1,
    note: 'Load per dumbbell',
  },
  'Cable curl': { m: { Biceps: 1 }, r: [8, 12], inc: 1 },
  'Preacher curl': { m: { Biceps: 1 }, r: [8, 12], inc: 1 },
  'DB curl': { m: { Biceps: 1 }, r: [8, 12], inc: 1 },
  'Hammer curl': { m: { Biceps: 0.75 }, r: [8, 12], inc: 1 },
  'Band curl': { m: { Biceps: 1 }, r: [12, 25] },
  'Back squat': { m: { Quads: 1, Glutes: 0.5 }, r: [5, 8], inc: 2.5, pl: [20, 2] },
  'Smith squat': { m: { Quads: 1, Glutes: 0.5 }, r: [6, 10], inc: 2.5, note: 'Plates only', pl: [0, 2] },
  'Hack squat': { m: { Quads: 1, Glutes: 0.5 }, r: [8, 12], inc: 5 },
  'Leg press': { m: { Quads: 1, Glutes: 0.5 }, r: [8, 12], inc: 5 },
  'Pendulum squat': { m: { Quads: 1, Glutes: 0.5 }, r: [8, 12], inc: 5 },
  'Bulgarian split squat': { m: { Quads: 1, Glutes: 0.5 }, r: [8, 12], u: 1, inc: 2 },
  'Leg extension': { m: { Quads: 1 }, r: [10, 15], inc: 2.5 },
  RDL: { m: { Hamstrings: 1, Glutes: 0.5 }, r: [6, 10], inc: 5, pl: [20, 2] },
  'Smith Machine RDL': {
    m: { Hamstrings: 1, Glutes: 0.5 },
    r: [6, 10],
    inc: 2.5,
    note: 'Plates only',
    pl: [0, 2],
  },
  'DB RDL': { m: { Hamstrings: 1, Glutes: 0.5 }, r: [8, 12], inc: 2 },
  'Single-leg RDL': { m: { Hamstrings: 1, Glutes: 0.5 }, r: [8, 12], u: 1 },
  'Hip thrust': { m: { Glutes: 1, Hamstrings: 0.25 }, r: [8, 12], inc: 5 },
  'Seated leg curl': { m: { Hamstrings: 1 }, r: [8, 12], inc: 2.5 },
  'Lying leg curl': { m: { Hamstrings: 1 }, r: [8, 12], inc: 2.5 },
  'Calf raise': { m: { Calves: 1 }, r: [8, 12], inc: 5 },
  'Single-leg calf raise': { bw: 1, m: { Calves: 1 }, r: [8, 20], u: 1, inc: 2 },
  'Cable crunch': { m: { Abs: 1 }, r: [8, 15], inc: 2.5 },
  'Weighted crunch': { m: { Abs: 1 }, r: [8, 15] },
  'GHD sit-up': { bw: 1, m: { Abs: 1 }, r: [8, 15] },
  'Decline sit-up': { bw: 1, m: { Abs: 1 }, r: [8, 15] },
  'Hanging leg raise': { bw: 1, m: { Abs: 1 }, r: [8, 15] },
  'Norwegian 4x4': { c: 1, note: '4 × 4 min at 166 to 175 bpm, 3 min easy between' },
  'Zone 2': { c: 1, note: '112 to 130 bpm' },
};
export const KEYS = [
  ['ext', { Quads: 1 }],
  ['hack', { Quads: 1, Glutes: 0.5 }],
  ['squat', { Quads: 1, Glutes: 0.5 }],
  ['leg press', { Quads: 1, Glutes: 0.5 }],
  ['curl', { Biceps: 1 }],
  ['rdl', { Hamstrings: 1, Glutes: 0.5 }],
  ['stiff leg', { Hamstrings: 1, Glutes: 0.5 }],
  ['calf', { Calves: 1 }],
  ['lateral', { 'Side delts': 1 }],
  ['rear delt', { 'Rear delts': 1 }],
  ['fly', { Chest: 1 }],
  ['press', { Chest: 1, Triceps: 0.5 }],
  ['pulldown', { Lats: 1, Biceps: 0.5 }],
  ['row', { 'Upper back': 1, Lats: 0.5, Biceps: 0.5 }],
  ['pushdown', { Triceps: 1 }],
  ['tricep', { Triceps: 1 }],
  ['crunch', { Abs: 1 }],
  ['sit', { Abs: 1 }],
];
export function info(ex) {
  if (LIB[ex]) return LIB[ex];
  const l = ex.toLowerCase();
  if (/hamstring curl|leg curl/.test(l)) return { m: { Hamstrings: 1 }, r: [8, 12] };
  if (/wrist|adduct|abduct|back extension|carry|get up|swing|jump/.test(l)) return { m: {}, r: [8, 12] };
  for (const [k, m] of KEYS) if (l.includes(k)) return { m, r: [8, 12] };
  return { m: {}, r: [8, 12] };
}

/**
 * What a lift is done on. Two lifts on one of these are blocked together when it is taken. A lift that is not
 * listed has a machine of its own.
 */
const ON = {
  smith: ['Smith incline press', 'Smith flat press', 'Smith squat', 'Smith Machine RDL'],
  rack: ['Incline bench press', 'Bench press', 'Back squat', 'RDL'],
  tbar: ['T-bar row', 'Kelso shrug'],
  cable: [
    'Low-to-high cable fly',
    'Cable lateral raise',
    'Cross-body cable extension',
    'Overhead katana extension',
    'Triceps pushdown',
    'Reverse fly',
    'Cable curl',
    'Cable crunch',
  ],
  dumbbells: [
    'Incline DB press',
    'DB lateral raise',
    'DB shoulder press',
    'DB triceps extension',
    'Chest-supported DB row',
    'DB reverse fly',
    'DB curl',
    'Hammer curl',
    'DB RDL',
    'Weighted crunch',
  ],
  // The floor, a bench edge, a bar or a band. The first seven need no gym at all.
  body: [
    'Deficit push-up',
    'Slow pike push-up',
    'Inverted row',
    'Band curl',
    'Bulgarian split squat',
    'Single-leg RDL',
    'Single-leg calf raise',
    'Pull-up',
    'Hanging leg raise',
  ],
};
const HOME = new Set(ON.body.slice(0, 7));
const ON_OF = new Map(Object.entries(ON).flatMap(([on, list]) => list.map((ex) => [ex, on])));
/** What a lift is done on: 'smith', 'dumbbells', 'body' and so on, or 'own' for a machine of its own. */
export const doneOn = (ex) => ON_OF.get(ex) || 'own';
/** Whether a lift can be done with this equipment, one of KITS. */
export const fits = (ex, kit) =>
  kit === 'Bodyweight' ? HOME.has(ex) : kit !== 'Hotel gym' || ['dumbbells', 'body'].includes(doneOn(ex));

const isCardio = (ex) => !!info(ex).c;
/** The muscle an exercise is mainly for, or null. */
export function mainMuscle(ex) {
  let top = null,
    most = 0;
  for (const [m, f] of Object.entries(info(ex).m || {}))
    if (f > most) {
      top = m;
      most = f;
    }
  return top;
}
/** How far the muscle credit of two lifts is apart: 0 is the same credit. */
export function apart(a, b) {
  const x = info(a).m || {},
    y = info(b).m || {};
  return MUS.reduce((sum, m) => sum + Math.abs((x[m] || 0) - (y[m] || 0)), 0);
}
/** What could stand in for an exercise: the lifts for the same main muscle, most alike first, then the rest. */
export function alike(ex) {
  const pool = Object.keys(LIB).filter((n) => n !== ex && isCardio(n) === isCardio(ex));
  if (isCardio(ex)) return { same: pool, other: [] };
  const main = mainMuscle(ex);
  const same = main ? pool.filter((n) => mainMuscle(n) === main) : [];
  same.sort((a, b) => apart(ex, a) - apart(ex, b));
  return { same, other: pool.filter((n) => !same.includes(n)) };
}
/** The whole library as [muscle, exercises] pairs, conditioning last. */
export function byMuscle() {
  const all = Object.keys(LIB);
  return [...MUS.map((m) => [m, all.filter((n) => mainMuscle(n) === m)]), ['Cardio', all.filter(isCardio)]];
}

export const DEF_TPL = {
  days: [
    {
      name: 'Push',
      items: [
        ['Smith incline press', 2],
        ['Low-to-high cable fly', 2],
        ['Cable lateral raise', 3],
        ['Cross-body cable extension', 2],
        ['Calf raise', 2],
      ],
    },
    {
      name: 'Pull',
      items: [
        ['T-bar row', 2, 1],
        ['Kelso shrug', 2],
        ['Pull-up', 2],
        ['Reverse fly', 2],
        ['Cable curl', 2],
        ['Cable crunch', 2],
      ],
    },
    {
      name: 'Legs heavy',
      items: [
        ['Back squat', 2],
        ['RDL', 2],
        ['Leg extension', 2],
        ['Norwegian 4x4', 1],
      ],
    },
    {
      name: 'Push',
      items: [
        ['Smith incline press', 2],
        ['Low-to-high cable fly', 2],
        ['Cable lateral raise', 3],
        ['Cross-body cable extension', 2],
      ],
    },
    {
      name: 'Pull',
      items: [
        ['T-bar row', 2, 1],
        ['Kelso shrug', 2],
        ['Pull-up', 2],
        ['Reverse fly', 2],
        ['Cable curl', 2],
        ['Cable crunch', 2],
      ],
    },
    {
      name: 'Legs light',
      items: [
        ['Hack squat', 2],
        ['Seated leg curl', 3],
        ['Leg extension', 2],
        ['Calf raise', 2],
      ],
    },
    { name: 'Rest', items: [['Zone 2', 1]] },
  ].map((d) => ({
    name: d.name,
    items: d.items.map(([ex, sets, ss]) => ({
      ex,
      sets,
      r: (LIB[ex]?.r || [8, 12]).join('-'),
      ...(ss ? { ss: 1 } : {}),
    })),
  })),
};
export const KITS = ['Gym', 'Hotel gym', 'Bodyweight'];
export const MIN = {
  'Min A': [
    ['Smith incline press', 'Incline DB press', 'Deficit push-up'],
    ['Back squat', 'Bulgarian split squat', 'Bulgarian split squat'],
    ['Cable lateral raise', 'DB lateral raise', 'Slow pike push-up'],
  ],
  'Min B': [
    ['T-bar row', 'Chest-supported DB row', 'Inverted row'],
    ['RDL', 'DB RDL', 'Single-leg RDL'],
    ['Cable curl', 'DB curl', 'Band curl'],
  ],
};
export const GYMS = ['Steel', 'SSC', 'Anytime', 'Hotel', 'Other'];
export const ANCH = ['Smith incline press', 'T-bar row', 'Back squat'];
export const BANDS = { Cut: [4, 8], Maintenance: [6, 10], Bulk: [10, 12] };
export const WD = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
