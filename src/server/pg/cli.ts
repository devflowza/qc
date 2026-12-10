/**
 * Plumbing shared by the command-line scripts in /scripts.
 */
import type { Pool } from 'pg';
import type { Platform } from '@/core/ports';
import type { AuditAction, AuditEntry } from '@/domain/types';
import { createPool } from './pool';

/**
 * DATABASE_URL is the application role's connection, DATABASE_MIGRATE_URL the
 * owner's. Where only one is set, it is used for both.
 */
export function databaseUrl(prefer: 'app' | 'owner'): string {
  const app = process.env.DATABASE_URL;
  const owner = process.env.DATABASE_MIGRATE_URL;
  const url = prefer === 'owner' ? owner || app : app || owner;
  if (!url) throw new Error('DATABASE_URL is not set. See .env.example.');
  return url;
}

/** Opens a small pool for one script run and closes it afterwards. */
export async function withPool<T>(prefer: 'app' | 'owner', name: string, work: (pool: Pool) => Promise<T>): Promise<T> {
  const pool = createPool(databaseUrl(prefer), {
    max: 2,
    allowExitOnIdle: true,
    applicationName: `msm-qc-${name}`,
    // Schema changes may take longer than an ordinary request is allowed to.
    statementTimeoutMs: prefer === 'owner' ? 0 : undefined,
  });
  try {
    return await work(pool);
  } finally {
    await pool.end();
  }
}

/** An audit log line for something done at the server console rather than by a signed-in user. */
export function consoleAudit(
  platform: Platform,
  input: { action: AuditAction; entityType: string; entityId: string; entityLabel: string; summary: string },
): AuditEntry {
  return {
    id: platform.uuid(),
    at: platform.now().toISOString(),
    userId: null,
    username: 'system',
    userName: 'System (server console)',
    role: '',
    before: null,
    after: null,
    ip: '',
    ...input,
  };
}

function describe(error: unknown): string {
  if (error instanceof AggregateError && !error.message) {
    return error.errors.map((inner) => describe(inner)).join('; ');
  }
  return error instanceof Error ? error.message : String(error);
}

/** Runs a script; on failure prints one line and sets a non-zero exit code. */
export function runCli(name: string, main: () => Promise<void>): void {
  main().catch((error: unknown) => {
    console.error(`[${name}] failed: ${describe(error)}`);
    process.exitCode = 1;
  });
}
