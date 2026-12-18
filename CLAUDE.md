# pue

Electron 33 overlay app. Plain CommonJS, Node >=22.12, no bundler.
`SPEC.md` is the source of truth. This file only says what to read and
what not to break.

## Commands

- All tests: `npm test` (about 3 s, all must pass)
- One test file: `node --test test/<name>.test.js`
- Static renderer wiring check: `node verify.js`
- Syntax check, as CI does: `node --check <file>` on each changed `.js`
- Run the app: `npm start`

Before you say a change is done, run `npm test` and `node verify.js`.

## Read first

1. `SPEC.md` §8 Boundaries (always, ask first, never).
2. The one `SPEC-<module>.md` for the area you change. Do not load all five.
3. `tasks/deviations.md` before you change agreed behavior.

## Big files: search, then read a line range

`renderer/renderer.js` (about 2850 lines), `main.js` (about 1840) and
`src/llm.js` (about 1470). Never read them whole.

## Layout

Pure, testable logic goes in `src/`. Electron `app`, `ipcMain` and window
wiring stay in `main.js`. This layout wins over the global hexagonal rule.

## Limits from `.loop/policy.json`

- Do not edit `.github/workflows/**`, `.loop/policy.json`, `.loop/policy/**`,
  `**/release.sh`, `**/notarize*` or `scripts/sign*`.
- One change: at most 12 files and 400 lines.
