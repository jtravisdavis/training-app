# Working on this repository

Personal training log, one owner, used on a phone in the gym. Read README.md for the architecture.

- `npm run check` must pass before a change is pushed: lint, Vitest, build, Playwright against the build.
- Browser tests run against `dist/`. Rebuild (`npm run build`) after changing `src/` or `index.html`.
- The owner's standing rule is "test on phone always". Browser tests run three times: `desktop`, `android`
  (Pixel 7, Chrome) and `iphone` (iPhone 15, WebKit). WebKit runs on CI, so a change is not ready until CI is
  green. None of this is a real phone: say so, and give the owner the short on-phone check for what changed.
- The same code runs inside Claude (hosted) and on its own (standalone). Anything that only makes sense
  standalone goes in `src/standalone.js` or `src/platform/`, behind `standalone` from `src/platform/index.js`.
  `tests/e2e/hosted.spec.js` guards the hosted path.
- The Body tab (`src/body.js`, maths in `src/domain/body.js`) is standalone only: its tab stays hidden and
  `#body` opens Today inside Claude. Personal targets have no default in code; they come from `config/body`.
- No personal data in this repository: no body weight, scans, dates of medical tests, names or locations,
  in code, tests or fixtures. Training data lives only in the private data repository.
- Never weaken the merge rules in `src/platform/github.js` without a unit test for the case: a lost set
  cannot be re-lifted.
- Every control is at least 44 px tall and wide on a phone. `tests/e2e/layout.spec.js` checks the setup
  screens; keep new controls inside that check.
- User-facing text: plain, short, no jargon. Say "this device", "back up", "data repository".
- Kilograms throughout. Dates are local `YYYY-MM-DD` strings; do not introduce UTC date maths.
