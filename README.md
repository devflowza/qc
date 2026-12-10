# MSM QC Inspection System

Quality control inspection records for the Medium Sections Mill (MSM): hot-saw
profile checks during rolling, final inspection of cut pieces, feedback to
Production, rolling plans, reports and traceability. It replaces the paper
registers and the single-file HTML prototype (revision R5) approved by the QC
team, and keeps the prototype's screens, wording and tolerance calculations.

The system is a web application. Inspectors use it on tablets at the mill;
managers, planners and viewers use it from any browser on the plant network.
Every person signs in with their own account, and every entry, approval,
correction and export is written to an audit log.

## Modules

| Module | What it does |
| --- | --- |
| Dashboard | Figures for the selected period, alerts waiting, campaigns planned or rolling, latest entries |
| Hot-saw profile | One profile sample per entry, judged against the limits while it is typed; feedback to Production |
| Final piece inspection | Cut pieces measured one by one, or bundle and piece totals by decision; cross-check of open profile alerts |
| Alerts & feedback | Profile findings raised at the hot saw; Production acknowledges, QC closes |
| Rolling plan | Planned sections, grades, heats and bloom quantities per campaign |
| Register & reports | Detail, Summary and Statistics views, Profile Check Report, print / save as PDF, CSV download |
| Traceability | From a piece, bar, heat, bloom, bundle or plan number to the whole chain |
| Master data | Sections, grades, defects, inspection limits (versioned, approved by the QC Manager), shifts, locations and instruments |
| Administration | Users and the five user levels, audit log, system settings, access matrix |

The decisions are those of the prototype: **Prime**, **Non Prime**, **Cut Bar**,
**Refinish** and **Hold**.

## Requirements

- Node.js 22 or later (`engines` in `package.json`); the container image uses Node.js 26
- PostgreSQL 15 or later for real use (the Docker Compose set-up runs PostgreSQL 16);
  no database is needed for the demonstration mode

## Quick start: demonstration mode

Runs the whole application without a database, on demonstration data kept in
memory. Everything entered is lost when the process stops.

```bash
npm ci
```

```bash
npm run dev:memory
```

Open <http://localhost:3000> and sign in with one of the demonstration accounts:

| Username | User level |
| --- | --- |
| `admin` | Administrator |
| `qcmanager` | QC Manager |
| `inspector`, `inspector2` | QC Inspector |
| `planner` | Production / Planner |
| `viewer` | Viewer (Management) |

All six use the password `MsmDemo2026` (defined in `src/core/demo-seed.ts`).

> **Warning.** These accounts and this password exist only in memory mode
> (`QC_STORAGE=memory`). They are never created in a PostgreSQL database, and
> memory mode must never be used for real records. `dev:memory` also sets
> `QC_INSECURE_COOKIES=1` so that sign-in works over plain HTTP on `localhost`.

The demonstration data holds four rolling plans (`RP-2026-048` to `RP-2026-051`),
hot-saw and final entries, one alert in each state (open, acknowledged, closed),
a corrected decision, an approved limit set and one awaiting approval.

## Running on PostgreSQL without Docker

1. Create the two database roles and the database. The five statements are in
   `deploy/postgres-init/01-roles.sh`: `qc_owner` owns the tables, `qc_app` is
   the restricted role the application signs in with.
2. Export the connection addresses in the shell that runs the commands below
   (the `db:*` commands read the process environment; they do not read `.env`):

   ```bash
   export DATABASE_URL='postgres://qc_app:PASSWORD@127.0.0.1:5432/qc'
   ```

   ```bash
   export DATABASE_MIGRATE_URL='postgres://qc_owner:PASSWORD@127.0.0.1:5432/qc'
   ```

3. Install, create the schema, and fill the master data and the first
   administrator:

   ```bash
   npm ci
   ```

   ```bash
   npm run db:migrate
   ```

   ```bash
   QC_ADMIN_USERNAME=admin QC_ADMIN_PASSWORD='choose-a-password' npm run db:seed
   ```

   The password must meet the password rules (by default at least 10
   characters with upper- and lower-case letters and a number) and has to be
   changed at the first sign-in. The two `QC_ADMIN_*` variables are read only
   while the system has no user.

4. Build and start:

   ```bash
   npm run build
   ```

   ```bash
   npm run start:standalone
   ```

   The server listens on port 3000 (`PORT` and `HOSTNAME` change that). The
   build is configured for a self-contained server (`output: 'standalone'` in
   `next.config.ts`), which is what `start:standalone` runs and what the
   container image contains. `npm start` runs the same command.

For development against PostgreSQL use `npm run dev` with the same variables
(a `.env` file is read by the development server and by the build). Production
needs HTTPS in front of the application; see the deployment guide.

Other maintenance commands:

| Command | Purpose |
| --- | --- |
| `npm run db:migrate -- --status` | Lists pending schema migrations (exit code 2 if there are any) |
| `npm run --silent db:schema > schema.sql` | Writes the whole schema as SQL for review; needs no database |
| `npm run user:reset-password -- <username> --generate` | Sets a temporary password from the server console |

## Docker Compose

```bash
cp .env.example .env
```

Set the domain, the TLS mode, the three database passwords and the first
administrator in `.env`, then:

```bash
docker compose up -d --build
```

This starts PostgreSQL, the migration step, the application, an HTTPS reverse
proxy and a nightly backup job. The step-by-step procedure, the three TLS
modes and every setting are in [docs/deployment.md](docs/deployment.md).

## Checks

| Command | What it runs |
| --- | --- |
| `npm run check` | Lint, type check and the unit, API and storage-contract tests on the in-memory adapter |
| `npm run test:pg` | The storage-contract and API suites again, against PostgreSQL |
| `npm run e2e` | Browser tests: builds the application and drives it on demonstration data |

`npm run test:pg` needs a throw-away database whose name contains `test`
(default `postgres://qc_test:qc_test@127.0.0.1:5432/qc_test`, see section 3 of
`.env.example`): the suites rebuild the schema and empty every table.
`npm run e2e` starts its own server on port 3210; set `E2E_BASE_URL` to test a
server that is already running.

## Project layout

| Path | Contents |
| --- | --- |
| `src/domain` | Rules with no dependencies: tolerance engine, inspection validation, permission matrix, report and CSV building, section catalogue |
| `src/core` | Application services and the single API route table; the storage and platform interfaces (`ports.ts`); the in-memory adapter and the demonstration data |
| `src/server` | Server side: HTTP adapter, password hashing, start-up checks, PostgreSQL adapter, pool and migrations (`src/server/pg`) |
| `src/app` | Next.js routes: one static page per screen and the catch-all `/api` route |
| `src/ui` | The screens and shared interface components, all rendered in the browser |
| `src/platform` | The two bindings the interface uses to reach the outside: the HTTP client and navigation |
| `scripts` | Maintenance commands (`db:migrate`, `db:seed`, `db:schema`, `user:reset-password`) and the prototype parity fixture builder |
| `tests` | Unit, parity, API and storage-contract tests |
| `e2e` | Browser tests |
| `deploy` | Reverse proxy configuration, database role script, backup and restore scripts |
| `demo` | Builder for the single-file demonstration: `npm run demo:build` writes `demo/dist/index.html`, the screens running on sample data inside the browser, with no server |
| `docs` | The documents listed below |

## Documents

| Document | For | Contents |
| --- | --- | --- |
| [docs/user-guide.md](docs/user-guide.md) | Inspectors, QC Manager, Production, viewers | Every screen, step by step |
| [docs/admin-guide.md](docs/admin-guide.md) | Administrator, QC Manager | Users, master data, limits, settings, audit log, housekeeping |
| [docs/deployment.md](docs/deployment.md) | IT | Installation, upgrade, monitoring, settings reference |
| [docs/backup-restore.md](docs/backup-restore.md) | IT | Nightly backups, restore procedure, restore drills |
| [docs/security.md](docs/security.md) | IT, auditors | Sign-in, sessions, access control, database roles, hardening checklist |
| [docs/architecture.md](docs/architecture.md) | Developers, IT | Layers, request flow, data model, testing approach |
| [docs/prototype-parity.md](docs/prototype-parity.md) | QC team | What is the same as the approved prototype and what was changed or added |
