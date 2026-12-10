/**
 * PostgreSQL for the test suites (enabled with QC_TEST_PG=1).
 *
 * Connection: QC_TEST_DATABASE_URL, default
 *   postgres://qc_test:qc_test@127.0.0.1:5432/qc_test
 * The role must own the database: the helper rebuilds the schema once per
 * test file and empties every table between tests. To protect real data it
 * refuses any database whose name does not contain "test".
 *
 * Local set-up (once):
 *   create role qc_test login password 'qc_test';
 *   create role qc_test_app login password 'qc_test_app';   -- optional, for the grants test
 *   create database qc_test owner qc_test;
 */
import type { Pool } from 'pg';
import type { Repo } from '@/core/ports';
import { migrate } from '@/server/pg/migrate';
import { createPool } from '@/server/pg/pool';
import { createPgRepo } from '@/server/pg/repo';

export const PG_ENABLED = process.env.QC_TEST_PG === '1';

export const TEST_DATABASE_URL =
  process.env.QC_TEST_DATABASE_URL ?? 'postgres://qc_test:qc_test@127.0.0.1:5432/qc_test';

/** Application role used by the grants test; skipped when the role does not exist. */
export const TEST_APP_ROLE = process.env.QC_TEST_APP_ROLE ?? 'qc_test_app';

/** The same server and database as TEST_DATABASE_URL, signed in as another role. */
export function testUrlAs(user: string, password: string): string {
  const url = new URL(TEST_DATABASE_URL);
  url.username = user;
  url.password = password;
  return url.toString();
}

let pool: Pool | null = null;
let ready: Promise<void> | null = null;
let tables: string[] = [];

export function testPool(): Pool {
  if (!pool) {
    const database = decodeURIComponent(new URL(TEST_DATABASE_URL).pathname.slice(1));
    if (!/test/i.test(database)) {
      throw new Error(`Refusing to run tests against database "${database}": its name must contain "test".`);
    }
    pool = createPool(TEST_DATABASE_URL, { allowExitOnIdle: true, max: 8, applicationName: 'msm-qc-tests' });
  }
  return pool;
}

/** Drops this application's tables and builds the schema again from the migrations. */
export async function rebuildSchema(): Promise<void> {
  const db = testPool();
  await db.query(`
    do $$
    declare t record;
    begin
      for t in select tablename from pg_tables where schemaname = current_schema() loop
        execute format('drop table if exists %I cascade', t.tablename);
      end loop;
    end $$;
    drop function if exists audit_log_append_only() cascade;
  `);
  await migrate(db, { appRole: TEST_APP_ROLE });
  const found = await db.query(
    `select tablename from pg_tables
     where schemaname = current_schema() and tablename <> 'schema_migration' order by tablename`,
  );
  tables = found.rows.map((row) => `"${row.tablename}"`);
}

function prepared(): Promise<void> {
  ready ??= rebuildSchema();
  return ready;
}

/** Empties every table (the audit log's append-only guard is lifted for the moment). */
export async function resetDatabase(): Promise<void> {
  await prepared();
  // One query string = one implicit transaction: all of it happens or none.
  await testPool().query(`
    alter table audit_log disable trigger user;
    truncate table ${tables.join(', ')} restart identity cascade;
    alter table audit_log enable trigger user;
  `);
}

/** A PostgreSQL-backed repository on an empty, fully migrated database. */
export async function freshPgRepo(): Promise<Repo> {
  await resetDatabase();
  return createPgRepo(testPool());
}

export async function closeTestPool(): Promise<void> {
  const open = pool;
  pool = null;
  ready = null;
  await open?.end();
}
