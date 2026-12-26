# Tập Gì

A personal strength training log that installs to the home screen and works with no connection.

Fixed weekly plan, set logging with one thumb, progression cues from last time, weekly sets per muscle
with fractional credit, a two-session weekly floor, travel mode, cardio and VO2 max tracking, an audible
rest timer, and an optional coach.

## How it is built

- **One static page.** Plain JavaScript modules, built with Vite. No server of its own.
- **Data lives on the device first.** Every change is written to IndexedDB at once, so logging never
  waits for a network.
- **Backup and sync through a private GitHub repository.** The app reads and writes plain JSON files in a
  second, private repository (`training-data`) using a fine-grained access token that can reach only that
  repository. The token is entered once and kept on the device. Nothing personal is in this repository.
- **Offline.** A service worker stores the whole app, so it opens in the gym with no signal. A new version
  downloads in the background and the app offers "Update ready".
- **Coach, weekly reviews and photo import are optional.** They call the Anthropic API directly from the
  browser with a key the owner adds on the Plan tab. Without a key those three are hidden. Which model does
  which job is one table in `src/platform/coach.js`; when a newer model is not available to the account, or
  is overloaded, the same question goes to the older one. The two newer models need Anthropic's 30-day data
  retention. The running cost of the month is counted on the device and shown in Settings.
- **AI suggests, it never writes to the log.** Claude's notes are shown beside a lift; plan, sets and targets
  change only by hand. The brief before a session, the lines after it, swaps for a taken machine and the
  search for patterns are worked out on the device, without AI and without a connection.
- **Every box for words also takes voice and photos** (`src/adding.js`). Claude turns a photo of a machine into
  a note on that lift at that gym, a photo or a few words into a line in the session note, and a screen or a
  scan sheet into numbers in the boxes. A machine note is kept beside the owner's own setup note, goes to the
  coach with the log, and may suggest a load, which fills the box only when tapped. Pictures are sent to the
  Anthropic API and are not kept or backed up. A machine or note photo taken without a connection waits on the
  device, for a week at most (`src/photos.js`), and logging never waits for one. The boxes for the token, the
  key, targets and the plan have none of this. Voice uses the browser's speech service. Where that listens
  and never answers, as it can in an app on the iPhone home screen (WebKit bug 321436), the app stops it after
  12 seconds and points to the microphone on the keyboard for a week.
- **Body data stays off by default.** The coach gets weight, food, sleep, steps and scans only after the owner
  turns on the switch in Settings. A photo or words added on the Body tab go to Claude to be read. Reviews written with them stay out of later questions once it is off again.
- **Patterns are tested before they are shown.** Five fixed questions, a shuffle test inside each two weeks, and
  a limit strict enough that random data is called clear in at most 4% of test periods
  (`src/domain/patterns.js`). Claude is asked to explain a result, never to find one.
- **The same code also runs inside Claude** as an artifact. There `window.claude.use()` supplies the
  database and other services, and `src/platform/index.js` hands those through unchanged.

```
index.html            page markup
src/app.js            the screens: Today, Week, Progress, Coach, Plan
src/body.js           the Body screen: weight, trend, body-fat estimate, weeks, scans (standalone only)
src/adding.js         the microphone, camera and photo buttons beside the boxes
src/photos.js         photos that are read in the background, or wait for a connection
src/switches.js       the quick switches in Settings, kept on the device
src/standalone.js     backup card, coach key, install and update prompts (standalone only)
src/domain/           pure logic: dates, exercise library, set parsing, spoken sets, body maths, what to
                      lift today and instead, patterns, and what Claude is told and asked
src/platform/         what the app needs from its surroundings
  index.js              picks Claude's services or the browser ones
  store.js              IndexedDB document store with the same small API as the hosted database
  github.js             sync with the data repository, merge rules
  device.js             downloads, voice entry, speech
  coach.js              Anthropic API adapter
src/sw.js             service worker template (the build fills in the file list)
tests/unit            Vitest
tests/e2e             Playwright, against the production build with GitHub and Anthropic stood in
```

## Data repository layout

```
sessions/2026-12.json   every session of that month, keyed by session id
config.json             plan, phase, settings, VO2 readings; `body` targets and the `checkin` adjustment
setups.json             machine setup notes per gym and exercise
reviews.json            weekly coach reviews; `ask` and `notes` are what the app shows on Today, `auto` marks one
                        that wrote itself, `body` one written with Body data
days/2026-12.json       the body log typed on the phone: weight, steps, sleep, waist, notes, keyed by date
intake/2026-12.json     daily food totals, written by the food-log sync, read-only in the app
inbody/2026-12.json     body scans added from outside the app, read-only in the app
dexa.json               DEXA scans, the anchor for the body-fat estimate
history.json            read-only older history (optional)
```

Each document carries `_m`, the time it last changed in the app. Sync pulls files that changed on GitHub,
merges document by document (an unsent change on the device wins over an older copy, a newer copy on
GitHub wins over the device), then pushes files with local changes. Files can be corrected by hand in the
repository and the app picks the change up.

Two writers never change the same document: the phone writes `days` and the `body` targets; the food-log
sync writes `intake`; scans and the weekly check-in are written from outside the app. A DEXA is added once
per date, from the app or from outside it.

## Run it

```
npm ci
npm run dev          # http://localhost:5173
npm run check        # lint, unit tests, build, browser tests
```

Browser tests need the build (`npm run build`) and Chromium (`npx playwright install chromium`). Each test
runs as a desktop browser and as an Android phone (Pixel 7, Chrome). CI also runs them as an iPhone (iPhone 15,
WebKit, the engine behind Safari); to do that locally, install WebKit (`npx playwright install webkit`) and set
`WEBKIT=1`. These are emulated phones, not real ones.

## Deploy

`.github/workflows/deploy.yml` builds and publishes `dist/` to GitHub Pages on every push to `main`. It
runs only when the repository is public, or when the repository variable `PAGES_ENABLED` is `true` (paid
plans can publish from a private repository). `dist/` is a plain static site with relative paths, so it
can be served from any static host instead.

## First use on a phone

1. Open the site in Safari (iPhone) or Chrome (Android) and add it to the home screen.
2. Plan tab, Backup and sync: follow the three steps to create the access token and paste it in.
3. The log, plan and history download from the data repository. From then on every change is saved on
   the phone at once and uploaded a few seconds later, or when the connection returns.
