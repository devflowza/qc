# Architecture

How the MSM QC Inspection System is built, and why. For developers and for IT
staff who need to understand what runs on the server.

## Overview

```
 Browser (tablet or desktop)
   screens: src/ui  ──uses──▶  src/platform (HTTP client, navigation)
        │                               │  fetch /api/...  (cookie + x-qc-request)
        ▼                               ▼
 ───────────────────────────── server ─────────────────────────────
   src/app/api/[...path]/route.ts      one catch-all route
        │
        ▼
   src/server/http.ts                  request checks, cookie, body limit
        │
        ▼
   src/core/api.ts                     ROUTES table: session, permission, handler
        │
        ▼
   src/core/{auth,masters,plans,inspections}.ts     services
        │                    │
        ▼                    ▼
   src/domain/*            Repo and Platform interfaces (src/core/ports.ts)
   rules, no I/O             │                         │
                             ▼                         ▼
                 src/server/pg/repo.ts        src/core/memory-repo.ts
                 PostgreSQL                   in memory (demonstration, tests)
```

## Layers

### Domain engine (`src/domain`)

Pure functions and constants with no dependency on a framework, a database or a
clock they do not receive as an argument:

- `limits.ts`: the tolerance engine. Built-in limits from EN 10034:1993 (I and H
  sections), EN 10279:2000 (channels) and ASTM A6/A6M (general W shapes), ported
  from the QC team's prototype; judging of a reading against a limit.
- `inspection.ts`: `prepareInspection`, the complete set of rules an entry must
  meet before it is saved, with the messages shown to the inspector.
- `permissions.ts`: the five user levels and the permission matrix.
- `reports.ts`: register filters, Summary and Statistics tables, Profile Check
  Report grouping, CSV rows.
- `catalogue.ts`: 880 section designations (450 from the plant catalogue, 430
  further EN 10365 sections) with their nominal dimensions.

*Why:* the same code runs in the browser and on the server. The entry screen
calls `prepareInspection` to show a result while the inspector types and to
reject an incomplete entry at once; the server calls the same function again
before it stores anything, so the browser is never trusted. Keeping the rules
free of I/O also makes it possible to test them against the prototype's own
output for every catalogue section (see Testing).

### Ports and adapters (`src/core/ports.ts`)

The services need two things from the outside world, each described by an
interface:

| Interface | What it provides | Implementations |
| --- | --- | --- |
| `Repo` | Storage: masters, plans, inspections, sessions, audit log, running numbers, transactions | `src/server/pg/repo.ts` (PostgreSQL), `src/core/memory-repo.ts` (in memory) |
| `Platform` | Password hashing, random tokens, SHA-256, identifiers, the clock | `src/server/platform.ts` (server), a controllable one in the tests |

*Why:* the in-memory adapter lets the whole application run without a database
for demonstrations, development and fast tests, while one shared contract test
suite holds both adapters to the same behaviour. A clock behind an interface
lets tests move time forward to check idle sign-out and lockout.

### Services (`src/core`)

`auth.ts` (sign-in, sessions, users), `masters.ts` (sections, grades, defects,
pick-lists, limit sets), `plans.ts` (rolling plans) and `inspections.ts`
(entries, alerts, review, correction, register, CSV, traceability, dashboard).
A service receives a context (repository, platform, settings, signed-in user,
client address) and writes its own audit entries.

### One API route table (`src/core/api.ts`)

Every operation is one row of the `ROUTES` array: method, path, required access
and handler. Access is one of:

- `'public'`: the health check, sign-in, and the "am I signed in" question of the
  sign-in page (its answer also carries the organisation, unit and title that
  the page shows);
- `'user'`: any signed-in user (own account, look-ups, dashboard, access matrix);
- a list of `[function, level]` pairs from the permission matrix, for example
  `need('masterData', 'full')`.

Routes marked `always` (sign-out, own account, change password) stay usable
while a temporary password still has to be changed; every other route answers
`password_change_required` until then.

*Why:* access control lives in one place that can be read top to bottom, and a
test walks the table to prove that each user level reaches exactly what the
matrix grants. The API is independent of the web framework: it takes a plain
request object and returns a plain response object.

### HTTP adapter (`src/server/http.ts`) and the catch-all route

`src/app/api/[...path]/route.ts` passes every `/api/...` request to
`handleWeb`, which applies the request-forgery checks, the body limit (1 MB,
JSON only), reads the session cookie and the client address, calls the API and
turns the answer into a response. JSON answers carry `cache-control: no-store`.

### Pages and interface (`src/app`, `src/ui`)

Each screen is a static page shell (`src/app/(app)/<screen>/page.tsx`) that
renders one client component from `src/ui/screens`. The shell
(`src/ui/shell.tsx`) loads the signed-in user once, builds the navigation from
the permissions the server sent, and shows "Not available for your user level"
for a screen the level does not include. No page content is rendered on the
server from database data: all data arrives through `/api`.

`src/proxy.ts` only redirects a page request without a session cookie to
`/login?next=...`, so that an expired link lands on the sign-in page. It is a
convenience, not the access control.

### Platform bindings (`src/platform`)

The interface reaches the outside through two small modules: `api.ts` (the HTTP
client, which adds the `x-qc-request` header to every call) and `nav.tsx`
(links and navigation on the framework's router). They also declare what the
host can do (`capabilities`: download, print). Keeping these in one place means
the same screens can be bundled against a different host without changing
them.

## Request flow

Saving a hot-saw entry, as an example:

1. The entry screen validates the form with `prepareInspection`; an error is
   shown next to the form and nothing is sent.
2. `api.post('/inspections', ...)` sends JSON with the session cookie and the
   header `x-qc-request: 1`.
3. `handleWeb` refuses the request unless the header is present and the request
   comes from the application's own origin; it limits and parses the body.
4. `api.handle` finds the route, loads the session by the SHA-256 of the cookie
   value, checks expiry and idle time, loads the user and the settings, and
   checks the route's access against the user's level.
5. `inspections.createInspection` runs in one database transaction: it resolves
   the plan line, section, grade and limit set, calls `prepareInspection` again
   with server-side data, takes the next record number, stores the entry with
   its pieces and measurements and writes the audit entry.
6. The stored record is returned; the screen shows the record number and keeps
   the campaign context for the next sample.

## Data model

One migration (`src/server/pg/migrations/0001_initial.ts`) creates the schema.
PostgreSQL 15 or later is required; no extension is used.

| Table | Holds |
| --- | --- |
| `app_user` | Accounts: username, name, user level, password hash, lock and must-change flags |
| `session` | Sign-in sessions; only the SHA-256 of the cookie value is stored |
| `login_attempt` | Recent sign-in attempts per client address, for throttling |
| `setting` | The system settings as a single JSON row |
| `counter` | Running numbers (record numbers, limit set codes) |
| `section`, `grade`, `defect` | Master data |
| `limit_set`, `limit_check` | QC limit sets, one row per version, and their characteristics |
| `plan`, `plan_line` | Rolling plans and their section / grade lines |
| `inspection` | One row per entry (both stages), including a JSON snapshot of the limits in force when it was saved |
| `inspection_piece`, `measurement` | Pieces or samples of an entry and their readings |
| `disposition_count` | Bundle and piece totals by decision (totals entry modes) |
| `inspection_alert_link` | Which final entries cross-checked which hot-saw alert |
| `decision_correction` | Each corrected decision with the original value and the reason |
| `audit_log` | Who did what and when, with values before and after; append-only |
| `backup_run` | Start, end, size and result of each backup |
| `schema_migration` | Which migrations have been applied |

Natural keys (username, section designation, grade name, defect name, plan
number, limit set code and version) are unique without regard to case or
surrounding spaces. Check constraints restrict user levels, stages and
statuses to the known values.

An inspection keeps a copy of the limits it was judged against, so a later
change of a limit set or of the built-in standards never alters a stored
result.

`npm run --silent db:schema > schema.sql` prints the whole schema for review.
Schema changes are new numbered modules in `src/server/pg/migrations`; a
released migration is never edited.

## Concurrency

- **Optimistic locking.** Users, sections, grades, defects, limit sets and plans
  carry a `version` number. An update names the version it was based on; if the
  row has changed since, nothing is written and the user sees "Someone else
  changed this record while you were working on it. Reload it and apply your
  change again."
- **Idempotent saves.** The entry screen sends a `clientRef` with each
  inspection. A second request with the same reference (a double tap, a retry
  after a lost connection) returns the entry already stored instead of creating
  another.
- **Transactions.** Saving an entry, approving a limit set (which supersedes the
  earlier approved version of the same set) and correcting a decision each run
  in one transaction.
- **Migrations** take an advisory lock, so two starts at once cannot apply the
  same migration twice.

## Audit log

Services call one `audit` helper with the action, the record, a one-line
summary and, for changes, the values before and after. The entry carries the
user, their level at the time and the client address. Recorded actions:
created, modified, deleted, signed in, signed out, failed sign-in, account
locked, password changed, password reset, submitted for approval, approved,
rejected, retired, decision corrected, reviewed, acknowledged, closed,
exported.

In PostgreSQL the table is append-only twice over: triggers refuse `UPDATE`,
`DELETE` and `TRUNCATE` for every role including the owner, and the
application's role has no `UPDATE`, `DELETE` or `TRUNCATE` privilege on it.
Actions from the server console (first administrator, console password reset)
are recorded as user `system`, "System (server console)".

## Record numbering

| Record | Format | Source |
| --- | --- | --- |
| Hot-saw entry | `HS-000001` | counter `inspection_hot` |
| Final inspection entry | `FI-000001` | counter `inspection_final` |
| Limit set | `LS-0001`, versions `v1`, `v2`, ... | counter `limit_set` |

Numbers are taken inside the saving transaction. Plan numbers, report numbers,
heat, bloom, bundle and piece identifiers are typed by the users.

## Time

Timestamps are stored in UTC. "Today", the default inspection date and time,
the daily report window, the date stamp in export file names and all displayed
times follow the **Plant time zone** setting (default `Asia/Muscat`). The
inspection date and time on an entry are what the inspector entered; the
separate "saved at" timestamp is set by the server. The time zone of the
containers (`TZ`) only affects log times and the backup schedule.

## Technology

| Component | Version | Role |
| --- | --- | --- |
| Node.js | 22 or later | Runtime |
| Next.js | 16.5.1 | Routing, build, static pages, standalone server |
| React | 19.3.1 | Interface |
| `pg` | 8.23.1 | PostgreSQL driver (plain SQL, no ORM) |
| PostgreSQL | 15 or later (16 in the Compose set-up) | Database |
| TypeScript | 5 | Language, strict mode |
| IBM Plex Sans / Mono | `@fontsource` 5.3 | Fonts, served by the application itself |
| Vitest | 5 | Unit, API and contract tests |
| Playwright | 1.63.0 | Browser tests |
| ESLint | 10 | Lint |
| esbuild, tsx | 0.28, 4 | Bundling and running the maintenance commands |

The application loads nothing from other sites: scripts, styles and fonts all
come from its own origin, which the content security policy enforces. It sends
no e-mail and calls no external service.

## Start-up and housekeeping

On start the server reports, without stopping, whether `DATABASE_URL` is
missing, migrations are pending ("Run: npm run db:migrate"), no user exists
("Run: npm run db:seed") or the database is ready. The application never
changes the schema itself. If the storage cannot be made ready, `/api` answers
503 with the code `unavailable`. Once an hour the server removes sessions that
ended more than a day ago and sign-in attempts older than 30 days.

With `QC_STORAGE=memory` the in-memory adapter is filled with demonstration
data at start; nothing is kept when the process stops.

## Testing

| Level | Where | What it proves |
| --- | --- | --- |
| Prototype parity | `tests/prototype-parity.test.ts` | The tolerance engine gives the prototype's answers for every catalogue section; vocabularies and CSV columns match. The expected answers are in `tests/fixtures/prototype-engine.json.gz`, produced from the prototype by `scripts/make-parity-fixture.mjs` |
| Storage contract | `tests/repo-contract.test.ts` | Every behaviour the services rely on, run against the in-memory adapter and, with `QC_TEST_PG=1`, against PostgreSQL, including the grants of the application role |
| API | `tests/api.test.ts` | Sign-in and sessions, access control on every route for every user level, masters, limit set approval, plans, both inspection stages, alerts, review, correction, reports, traceability, audit log |
| Demonstration data | `tests/demo-seed.test.ts` | The demonstration data is created through the services and covers every user level |
| Browser | `e2e/*.spec.ts` | The built application in a real browser, desktop and tablet-sized touch screen, on demonstration data |

`npm run check` runs lint, the type check and the first four levels on the
in-memory adapter; `npm run test:pg` repeats the contract and API suites on
PostgreSQL; `npm run e2e` builds the application and runs the browser tests.
