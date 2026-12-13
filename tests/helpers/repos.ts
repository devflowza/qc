/**
 * The storage adapter a test suite runs against: in-memory by default,
 * PostgreSQL when QC_TEST_PG=1 (see tests/helpers/pg.ts).
 */
import { createMemoryRepo } from '@/core/memory-repo';
import type { Repo } from '@/core/ports';

export const usingPostgres = process.env.QC_TEST_PG === '1';

export async function makeTestRepo(): Promise<Repo> {
  if (usingPostgres) {
    const { freshPgRepo } = await import('./pg');
    return freshPgRepo();
  }
  return createMemoryRepo();
}
