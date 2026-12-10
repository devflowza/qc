/**
 * The running application: the API over its storage.
 *
 * Storage is PostgreSQL (DATABASE_URL). QC_STORAGE=memory runs without a
 * database on demonstration data that is lost when the process stops: for
 * development, browser tests and demonstrations only.
 *
 * The storage is created once per server process and kept on globalThis, so
 * that every part of the server (and each hot reload in development) uses the
 * same one.
 */
import { createApi, type Api } from '@/core/api';
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from '@/core/demo-seed';
import { createMemoryRepo } from '@/core/memory-repo';
import type { Repo } from '@/core/ports';
import { getPool } from './pg/pool';
import { createPgRepo } from './pg/repo';
import { serverPlatform } from './platform';

export type Storage = 'postgres' | 'memory';

type Store = {
  repo: Repo;
  storage: Storage;
  /** Resolves when the storage is ready to answer requests. */
  ready: Promise<void>;
};

export type App = Store & { api: Api };

export const storageMode = (): Storage => (process.env.QC_STORAGE === 'memory' ? 'memory' : 'postgres');

const shared = globalThis as typeof globalThis & { __qcStore?: Store; __qcHousekeeping?: ReturnType<typeof setInterval> };

const HOUR = 3_600_000;

/** Removes sessions that ended more than a day ago and sign-in attempts older than a month. */
async function housekeeping(repo: Repo): Promise<void> {
  const now = serverPlatform.now().getTime();
  await repo.purgeSessions(new Date(now - 24 * HOUR).toISOString());
  await repo.purgeLoginAttempts(new Date(now - 30 * 24 * HOUR).toISOString());
}

function createStore(): Store {
  const storage = storageMode();
  let repo: Repo;
  let ready: Promise<void>;

  if (storage === 'memory') {
    repo = createMemoryRepo();
    ready = seedDemo(repo, serverPlatform).then((seeded) => {
      if (!seeded) return;
      console.warn(
        '[qc] QC_STORAGE=memory: running on demonstration data that is lost on restart. ' +
          `Sign in as ${DEMO_USERS.map((user) => user.username).join(', ')} with the password ${DEMO_PASSWORD}.`,
      );
    });
  } else {
    repo = createPgRepo(getPool());
    ready = Promise.resolve();
  }
  // A failed start must not take the process down; each request reports it instead.
  ready.catch((error) => console.error('[qc] start-up failed:', error));

  shared.__qcHousekeeping ??= setInterval(() => {
    housekeeping(repo).catch((error) => console.error('[qc] housekeeping failed:', error instanceof Error ? error.message : error));
  }, HOUR);
  shared.__qcHousekeeping.unref?.();

  return { repo, storage, ready };
}

let api: Api | undefined;

export function getApp(): App {
  const store = (shared.__qcStore ??= createStore());
  api ??= createApi({ repo: store.repo, platform: serverPlatform, log: (error) => console.error('[api]', error) });
  return { ...store, api };
}
