/**
 * Start-up checks. They report; they do not stop the server, so that the
 * health check (/api/health) can tell the hosting platform what is wrong.
 *
 * The database schema is changed only by `npm run db:migrate`, run with the
 * owner connection at deployment. The application itself connects with a role
 * that cannot alter tables.
 */
import { getApp } from './app';
import { pendingMigrations } from './pg/migrate';
import { getPool } from './pg/pool';

export async function startUp(): Promise<void> {
  // The production build imports this file to collect its routes: nothing to check then.
  if (process.env.NEXT_PHASE === 'phase-production-build') return;
  const app = getApp();
  if (app.storage === 'memory') {
    await app.ready.catch(() => undefined);
    return;
  }
  if (!process.env.DATABASE_URL) {
    console.error('[qc] DATABASE_URL is not set. See .env.example.');
    return;
  }
  try {
    const pending = await pendingMigrations(getPool());
    if (pending.length) {
      console.error(
        `[qc] the database schema is not up to date (${pending.map((m) => m.id).join(', ')}). Run: npm run db:migrate`,
      );
      return;
    }
    if ((await app.repo.list('user')).length === 0) {
      console.error('[qc] the database has no users yet. Run: npm run db:seed (see the deployment guide).');
      return;
    }
    console.log('[qc] database ready');
  } catch (error) {
    console.error('[qc] the database cannot be reached:', error instanceof Error ? error.message : error);
  }
}
