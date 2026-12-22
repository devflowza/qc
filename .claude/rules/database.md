---
paths:
  - "src/server/pg/**"
  - "src/core/ports.ts"
  - "src/core/memory-repo.ts"
  - "scripts/db-*.ts"
  - "tests/repo-contract.test.ts"
  - "tests/helpers/pg.ts"
  - "deploy/postgres-init/**"
---

# Database and storage adapters

- **Schema changes are new migrations.** Add `src/server/pg/migrations/NNNN_name.ts`
  exporting `id` and `sql`, and append it to `MIGRATIONS` in
  `src/server/pg/migrations/index.ts` (oldest first). Never edit a migration that
  has been released. Each one runs once, in its own transaction, under an
  advisory lock.
- **Two roles.** `db:migrate` runs as the owner (`DATABASE_MIGRATE_URL`); the
  application signs in as the restricted role (`QC_APP_ROLE`, default `qc_app`),
  which is granted row access after each migration run. A new table needs no
  manual grant, but check the grants test in `tests/repo-contract.test.ts`.
- **The audit log is append-only**: triggers refuse `UPDATE`, `DELETE` and
  `TRUNCATE` for every role, and the application role has no such privilege. Do
  not add code or a migration that rewrites audit rows.
- **Both adapters implement `Repo`** (`src/core/ports.ts`): change
  `src/server/pg/repo.ts` and `src/core/memory-repo.ts` together, and add the
  behaviour to `tests/repo-contract.test.ts` so both are held to it.
- **Plain SQL with parameters** (`$1`, `$2`); no ORM. Quote identifiers that come
  from configuration, never interpolate values.
- Natural keys (username, section designation, grade, defect, plan number, limit
  set code and version) are unique without regard to case or surrounding spaces.
  Masters, users and plans use optimistic locking on a `version` column.
- Timestamps are stored in UTC; "today" and displayed times follow the Plant time
  zone setting, not the server's `TZ`.
- **Check the PostgreSQL side for real.** `npm test` runs only the in-memory
  adapter. `npm run test:pg` runs the same suites on PostgreSQL; it rebuilds the
  schema and empties every table, and refuses a database whose name does not
  contain `test` (set-up notes at the top of `tests/helpers/pg.ts`).
- `npm run --silent db:schema > schema.sql` prints the whole schema without a
  database: a quick way to read the result of a new migration.
- After a schema change, update the data model table in `docs/architecture.md`.
