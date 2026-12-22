@AGENTS.md

# MSM QC Inspection System

Quality control inspection records for a steel sections rolling mill: hot-saw
profile checks, final piece inspection, alerts and feedback, rolling plans,
reports, traceability, master data and administration. Next.js 16 (App Router,
standalone output) + React 19 + TypeScript strict, PostgreSQL through plain SQL
with `pg` (no ORM). `README.md` and `docs/architecture.md` are the full
reference; this file is the short version for day-to-day work.

## Commands

Node 22 or later (`engines` in `package.json`). Run `npm ci` first in a fresh checkout.

| Task | Command |
|------|---------|
| Dev server, no database (demonstration data in memory) | `npm run dev:memory` |
| Dev server on PostgreSQL (`DATABASE_URL` set) | `npm run dev` |
| Lint | `npm run lint` |
| Type check | `npm run typecheck` |
| Unit, API and storage-contract tests (in-memory adapter) | `npm test` |
| Lint + type check + tests in one go | `npm run check` |
| One test file | `npx vitest run tests/api.test.ts` |
| Production build | `npm run build` |
| Same storage and API suites against PostgreSQL | `npm run test:pg` |
| Browser tests (build, then drive the app on demonstration data) | `npm run e2e` |
| Single-file demonstration (`demo/dist/index.html`) | `npm run demo:build` |
| Print the schema as SQL, no database needed | `npm run --silent db:schema` |

Before calling a change done, run `npm run check` and `npm run build`
(`/verify` runs both and only reports). `npm test` needs no database.
`npm run test:pg` needs a throw-away database whose name contains `test`
(section 3 of `.env.example`); `npm run e2e` needs Playwright's Chromium
(`npx playwright install chromium`) and starts its own server on port 3210.

## Layout

- `src/domain/` — rules with no I/O: tolerance engine (`limits.ts`), entry
  validation (`inspection.ts`), permission matrix (`permissions.ts`), reports,
  section catalogue. Runs in the browser and on the server.
- `src/core/` — services, the single API route table (`api.ts`), the `Repo` and
  `Platform` interfaces (`ports.ts`), the in-memory adapter and demonstration data.
- `src/server/` — HTTP adapter, start-up checks, PostgreSQL adapter, pool and
  migrations (`src/server/pg/`).
- `src/app/` — one static page shell per screen and the catch-all `/api` route.
- `src/ui/` — screens and shared components, all rendered in the browser.
- `src/platform/` — the HTTP client and navigation the screens use;
  `demo/platform/` holds the versions the single-file demonstration swaps in.
- `scripts/` — `db:*` and `user:reset-password` commands. `tests/` — Vitest.
  `e2e/` — Playwright. `deploy/` — reverse proxy, database roles, backups.
  `docs/` — user, admin, deployment, security and architecture guides.

## Rules that are easy to get wrong

- **Two storage adapters, one contract.** A change to `Repo` in
  `src/core/ports.ts` must be made in both `src/core/memory-repo.ts` and
  `src/server/pg/repo.ts`; `tests/repo-contract.test.ts` holds both to the same
  behaviour. `npm test` only exercises the in-memory one.
- **Access control lives in the `ROUTES` table** in `src/core/api.ts`, not in
  pages or `src/proxy.ts` (that file only redirects to the sign-in page). Every
  new operation is one row there with its required access.
- **Validation runs twice.** The entry screen and the server both call
  `prepareInspection`; keep `src/domain/` free of I/O, framework imports and
  clocks it does not receive as an argument.
- **Never edit a released migration.** Add a new numbered module in
  `src/server/pg/migrations/` and list it in `index.ts`.
- **The tolerance engine must match the approved prototype.**
  `tests/prototype-parity.test.ts` compares it with a recorded fixture; a
  failure there means the calculation changed, not that the fixture is stale.
- **Screens reach the outside only through `@/platform/api` and
  `@/platform/nav`**, so the same screens build into the demonstration.
- **Nothing loads from another origin.** The content security policy in
  `next.config.ts` allows only the application's own scripts, styles and fonts.
- **`db:*` commands read the process environment, not `.env`.** Memory mode
  (`QC_STORAGE=memory`) and `QC_INSECURE_COOKIES=1` are for development only.
- Keep the docs in step: a changed setting, screen or procedure usually has a
  line in `README.md`, `.env.example` or `docs/`.

More detailed rules load only when the matching files are touched:
`.claude/rules/database.md`, `.claude/rules/api-and-domain.md`.
