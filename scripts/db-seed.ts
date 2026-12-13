/**
 * Fills the master data (sections, grades, defects, default settings) and
 * creates the first administrator while the system has no users.
 *
 *   QC_ADMIN_USERNAME=admin QC_ADMIN_PASSWORD='...' npm run db:seed
 *
 * Safe to run again: data that is already there is left as it is, and the
 * administrator variables are only read while no user exists. The first
 * administrator must change the password at first sign-in.
 *
 * Connection: DATABASE_URL (the application role), else DATABASE_MIGRATE_URL.
 * Optional: QC_ADMIN_NAME (full name shown in the application).
 */
import { passwordProblems } from '@/core/auth';
import { ensureFirstAdmin, seedMasterData, withDefaults } from '@/core/defaults';
import { consoleAudit, runCli, withPool } from '@/server/pg/cli';
import { pendingMigrations } from '@/server/pg/migrate';
import { createPgRepo } from '@/server/pg/repo';
import { serverPlatform } from '@/server/platform';

/** The same rule the user administration screen applies. */
const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

const log = (message: string) => console.log(`[db:seed] ${message}`);

runCli('db:seed', () =>
  withPool('app', 'seed', async (pool) => {
    const pending = await pendingMigrations(pool);
    if (pending.length) {
      throw new Error(`the schema is not up to date (${pending.map((m) => m.id).join(', ')}). Run: npm run db:migrate`);
    }
    const repo = createPgRepo(pool);

    const added = await seedMasterData(repo, serverPlatform);
    log(`master data: ${added.sections} sections, ${added.grades} grades, ${added.defects} defects added`);

    if ((await repo.list('user')).length > 0) {
      log('users exist: first administrator not needed');
      return;
    }
    const username = (process.env.QC_ADMIN_USERNAME ?? '').trim().toLowerCase();
    const password = process.env.QC_ADMIN_PASSWORD ?? '';
    if (!username || !password) {
      throw new Error('no user exists yet. Set QC_ADMIN_USERNAME and QC_ADMIN_PASSWORD and run again.');
    }
    if (!USERNAME.test(username)) {
      throw new Error('QC_ADMIN_USERNAME: use 3 to 32 letters, numbers, dots, dashes or underscores.');
    }
    const problems = passwordProblems(password, withDefaults(await repo.loadSettings()), username);
    if (problems.length) throw new Error(`QC_ADMIN_PASSWORD: ${problems.join(' ')}`);

    const created = await repo.transaction(async (tx) => {
      const done = await ensureFirstAdmin(tx, serverPlatform, {
        username,
        password,
        fullName: (process.env.QC_ADMIN_NAME ?? '').trim() || undefined,
      });
      const admin = done ? await tx.getByKey('user', username) : null;
      if (admin) {
        await tx.insertAudit(
          consoleAudit(serverPlatform, {
            action: 'create',
            entityType: 'user',
            entityId: admin.id,
            entityLabel: admin.username,
            summary: `Created first administrator ${admin.fullName}; password change required at first sign-in`,
          }),
        );
      }
      return done;
    });
    log(created ? `first administrator "${username}" created; the password must be changed at first sign-in` : 'users exist: first administrator not needed');
  }),
);
