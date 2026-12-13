/**
 * Applies pending schema migrations and gives the application role its row access.
 *
 *   npm run db:migrate              apply what is pending
 *   npm run db:migrate -- --status  only list what is pending (exit code 2 if anything is)
 *
 * Connection: DATABASE_MIGRATE_URL (the owner role), else DATABASE_URL.
 * QC_APP_ROLE names the role the application connects as (default qc_app).
 */
import { runCli, withPool } from '@/server/pg/cli';
import { migrate, pendingMigrations } from '@/server/pg/migrate';

runCli('db:migrate', () =>
  withPool('owner', 'migrate', async (pool) => {
    if (process.argv.includes('--status')) {
      const pending = await pendingMigrations(pool);
      if (pending.length) {
        console.log(`[db:migrate] pending: ${pending.map((m) => m.id).join(', ')}`);
        process.exitCode = 2;
      } else {
        console.log('[db:migrate] schema is up to date');
      }
      return;
    }
    const applied = await migrate(pool, { log: (message) => console.log(`[db:migrate] ${message}`) });
    console.log(
      applied.length ? `[db:migrate] done: ${applied.length} migration(s) applied` : '[db:migrate] schema is up to date',
    );
  }),
);
