/**
 * Applies pending schema migrations.
 *
 * Run with the owner connection (DATABASE_MIGRATE_URL). The application's own
 * role (QC_APP_ROLE, default qc_app) only reads and writes rows: after each run
 * it is granted exactly that, and on the audit log only SELECT and INSERT.
 */
import type { Pool, PoolClient } from 'pg';
import { MIGRATIONS, type Migration } from './migrations';

/** Arbitrary constant: one migration run at a time per database. */
const LOCK_KEY = 7301202601;

export type MigrateOptions = {
  /** Role the application connects as. Granted row access when it exists. */
  appRole?: string;
  log?: (message: string) => void;
};

const quoteIdent = (name: string): string => `"${name.replace(/"/g, '""')}"`;

/** Where the runner records what it has applied. */
const BOOKKEEPING = `create table schema_migration (
  id text primary key,
  applied_at timestamptz not null default now()
)`;

async function appliedIds(client: PoolClient): Promise<Set<string> | null> {
  const exists = await client.query(`select to_regclass('schema_migration') is not null as present`);
  if (!exists.rows[0].present) return null;
  const rows = await client.query('select id from schema_migration');
  return new Set(rows.rows.map((r) => r.id as string));
}

/** Migrations that have not been applied to this database yet. */
export async function pendingMigrations(pool: Pool): Promise<Migration[]> {
  const client = await pool.connect();
  try {
    const applied = await appliedIds(client);
    return MIGRATIONS.filter((m) => !applied?.has(m.id));
  } finally {
    client.release();
  }
}

/** Gives the application role row access; on the audit log only SELECT and INSERT. */
async function grantAppRole(client: PoolClient, role: string, log: (message: string) => void): Promise<void> {
  const found = await client.query(
    `select current_user = $1 as is_self,
            exists (select 1 from pg_roles where rolname = $1) as present,
            coalesce((select tableowner = current_user from pg_tables
                      where schemaname = current_schema() and tablename = 'audit_log'), false)
              or (select rolsuper from pg_roles where rolname = current_user) as can_grant,
            current_schema() as schema`,
    [role],
  );
  const { is_self: isSelf, present, can_grant: canGrant, schema } = found.rows[0];
  // Nothing to do when migrating as the application role itself (single-role set-up).
  if (isSelf || !canGrant) return;
  if (!present) {
    log(`role ${role} does not exist; no grants applied`);
    return;
  }
  const r = quoteIdent(role);
  const s = quoteIdent(schema);
  await client.query(`
    grant usage on schema ${s} to ${r};
    grant select, insert, update, delete on all tables in schema ${s} to ${r};
    grant usage, select on all sequences in schema ${s} to ${r};
    revoke update, delete, truncate on ${s}.audit_log from ${r};
    revoke insert, update, delete, truncate on ${s}.schema_migration from ${r};
  `);
  log(`granted row access to ${role} (audit_log: select and insert only)`);
}

/**
 * Brings the schema up to date. Safe to call at every start and from several
 * processes at once. Returns the ids of the migrations applied by this call.
 */
export async function migrate(pool: Pool, options: MigrateOptions = {}): Promise<string[]> {
  const log = options.log ?? (() => {});
  const appRole = options.appRole ?? process.env.QC_APP_ROLE ?? 'qc_app';
  const done: string[] = [];
  const client = await pool.connect();
  try {
    await client.query('select pg_advisory_lock($1)', [LOCK_KEY]);
    try {
      const applied = await appliedIds(client);
      const pending = MIGRATIONS.filter((m) => !applied?.has(m.id));
      try {
        if (!applied) await client.query(BOOKKEEPING);
        for (const migration of pending) {
          await client.query('begin');
          try {
            await client.query(migration.sql);
            await client.query('insert into schema_migration (id) values ($1)', [migration.id]);
            await client.query('commit');
          } catch (error) {
            await client.query('rollback');
            throw error;
          }
          done.push(migration.id);
          log(`applied ${migration.id}`);
        }
      } catch (error) {
        if ((error as { code?: string }).code === '42501') {
          throw new Error(
            `The database schema is out of date (${pending.map((m) => m.id).join(', ')}) and this connection may not change it. ` +
              'Run the migrations with the owner connection (DATABASE_MIGRATE_URL): npm run db:migrate',
            { cause: error },
          );
        }
        throw error;
      }
      await grantAppRole(client, appRole, log);
      return done;
    } finally {
      await client.query('select pg_advisory_unlock($1)', [LOCK_KEY]);
    }
  } finally {
    client.release();
  }
}

/**
 * The whole schema as one SQL script, for review by a database administrator.
 * Applied by hand to an empty database (as the owner role) it leaves the same
 * result as the runner; the grants for the application role are then added by
 * the next `migrate` run.
 */
export function schemaSql(): string {
  const quote = (text: string) => `'${text.replace(/'/g, "''")}'`;
  return [
    `-- ===== migration bookkeeping =====\n${BOOKKEEPING};\n`,
    ...MIGRATIONS.map(
      (m) =>
        `-- ===== migration ${m.id} =====\n${m.sql.trim()}\n\ninsert into schema_migration (id) values (${quote(m.id)});\n`,
    ),
  ].join('\n');
}
