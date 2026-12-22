---
description: Run every check this repo has that needs no database (lint, typecheck, tests, build) and report the result
allowed-tools: Bash(npm ci), Bash(npm run lint), Bash(npm run typecheck), Bash(npm test), Bash(npm run build)
---

Run these in order and report each as passed or failed, with the failing output:

1. `npm run lint`
2. `npm run typecheck`
3. `npm test` — unit, parity, API and storage-contract tests on the in-memory adapter.
4. `npm run build`

If `node_modules` is missing, run `npm ci` first.

Not run here, so say so in the report when the change touches them:

- `npm run test:pg` (needs a throw-away PostgreSQL database) for changes under
  `src/server/pg/` or to the `Repo` interface.
- `npm run e2e` (needs Playwright's Chromium) for changes to screens.

Do not fix anything unless asked: this command only reports.
