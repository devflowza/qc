/**
 * PostgreSQL connection pool.
 *
 * DATABASE_URL is the application's connection (the restricted role).
 * Values come back as plain JSON-friendly types: dates as 'YYYY-MM-DD'
 * strings, 64-bit integers as numbers.
 */
import { Pool, types as driverTypes, type CustomTypesConfig } from 'pg';

const DATE = 1082;
const INT8 = 20;

/** Type parsers for this application's pools only (the driver's global parsers stay untouched). */
const types = {
  getTypeParser(oid: number, format?: string) {
    if (format !== 'binary') {
      if (oid === DATE) return (value: string) => value;
      if (oid === INT8) return (value: string) => Number(value);
    }
    return driverTypes.getTypeParser(oid, format as 'text');
  },
} as CustomTypesConfig;

export type PoolOptions = {
  /** Largest number of connections (default: QC_DB_POOL_MAX or 10). */
  max?: number;
  /** Let the process exit while connections are idle (tests and scripts). */
  allowExitOnIdle?: boolean;
  /** Milliseconds a statement may run before it is cancelled (default 30 s; 0 = no limit). */
  statementTimeoutMs?: number;
  applicationName?: string;
};

export function createPool(connectionString?: string, options: PoolOptions = {}): Pool {
  const url = connectionString ?? process.env.DATABASE_URL;
  if (!url) throw new Error('DATABASE_URL is not set. See .env.example.');
  const pool = new Pool({
    connectionString: url,
    max: options.max ?? (Number(process.env.QC_DB_POOL_MAX) || 10),
    idleTimeoutMillis: 30_000,
    connectionTimeoutMillis: 10_000,
    statement_timeout: options.statementTimeoutMs ?? 30_000,
    application_name: options.applicationName ?? 'msm-qc',
    allowExitOnIdle: options.allowExitOnIdle ?? false,
    types,
  });
  // An idle connection dropped by the server must not crash the process.
  pool.on('error', (error) => {
    console.error('[db] idle connection error:', error.message);
  });
  return pool;
}

const shared = globalThis as typeof globalThis & { __qcPool?: Pool };

/** The application's shared pool, created on first use (survives hot reloads in development). */
export function getPool(): Pool {
  shared.__qcPool ??= createPool();
  return shared.__qcPool;
}

export async function closePool(): Promise<void> {
  const pool = shared.__qcPool;
  shared.__qcPool = undefined;
  await pool?.end();
}
