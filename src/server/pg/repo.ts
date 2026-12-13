/**
 * PostgreSQL storage adapter.
 *
 * Implements the Repo port (src/core/ports.ts) with hand-written SQL over the
 * schema in ./migrations. tests/repo-contract.test.ts holds it to the same
 * behaviour as the in-memory adapter.
 *
 * Transactions: inside `repo.transaction(work)` every call made on the
 * repository, from anywhere in that asynchronous flow, runs on the
 * transaction's connection, one statement at a time.
 */
import { AsyncLocalStorage } from 'node:async_hooks';
import type { Pool, PoolClient, QueryResult } from 'pg';
import {
  DuplicateError,
  naturalKey,
  type AuditQuery,
  type EntityMap,
  type InspectionPatch,
  type InspectionQuery,
  type Kind,
  type PiecePatch,
  type PlanQuery,
  type Repo,
  type StoreStats,
} from '@/core/ports';
import type { Check } from '@/domain/limits';
import type {
  AuditEntry,
  BackupRun,
  DecisionCorrection,
  DispositionCount,
  Inspection,
  InspectionPiece,
  LimitSet,
  LoginAttempt,
  Measurement,
  Plan,
  PlanLine,
  RecordedDefect,
  Session,
  Settings,
} from '@/domain/types';
import { isNumber, trimmed } from '@/domain/util';

// ------------------------------------------------------------------ execution

type Row = Record<string, unknown>;

type Exec = {
  query(text: string, params?: unknown[]): Promise<QueryResult>;
  /** True on a caller's transaction, where a failed statement must not end the transaction. */
  guarded: boolean;
};

const NUL = '\u0000';

/** PostgreSQL text cannot hold NUL characters; undefined is sent as NULL. */
const cleanParams = (params?: unknown[]): unknown[] | undefined =>
  params?.map((p) => (p === undefined ? null : typeof p === 'string' && p.includes(NUL) ? p.replaceAll(NUL, '') : p));

const toJson = (value: unknown): string =>
  JSON.stringify(value, (_key, v) => (typeof v === 'string' && v.includes(NUL) ? v.replaceAll(NUL, '') : v));

const jsonOrNull = (value: unknown): string | null => (value === null || value === undefined ? null : toJson(value));

/** One open transaction: its connection, used by one statement at a time. */
class Transaction {
  done = false;
  readonly exec: Exec;
  private tail: Promise<unknown> = Promise.resolve();

  constructor(client: PoolClient) {
    this.exec = { guarded: true, query: (text, params) => client.query(text, cleanParams(params)) };
  }

  run<T>(step: () => Promise<T>): Promise<T> {
    const result = this.tail.then(step);
    this.tail = result.catch(() => undefined);
    return result;
  }
}

const isUniqueViolation = (error: unknown): boolean => (error as { code?: string } | null)?.code === '23505';

/** Lets a statement fail inside a caller's transaction without ending that transaction. */
async function guard<T>(q: Exec, work: () => Promise<T>): Promise<T> {
  if (!q.guarded) return work();
  await q.query('savepoint qc_guard');
  try {
    const result = await work();
    await q.query('release savepoint qc_guard');
    return result;
  } catch (error) {
    // If this fails too (connection lost), the caller's transaction ends rolled back; report the first error.
    await q.query('rollback to savepoint qc_guard; release savepoint qc_guard').catch(() => undefined);
    throw error;
  }
}

// ------------------------------------------------------------------ column mapping

/** 'ts' = timestamptz <-> ISO string, 'json' = jsonb <-> value; anything else passes through. */
type ColumnType = 'ts' | 'json';
type Column = readonly [column: string, key: string, type?: ColumnType];

const isoOrNull = (value: unknown): string | null => (value instanceof Date ? value.toISOString() : (value as string | null));

function fromRow(columns: readonly Column[], row: Row): Row {
  const out: Row = {};
  for (const [column, key, type] of columns) out[key] = type === 'ts' ? isoOrNull(row[column]) : row[column];
  return out;
}

const toParam = (value: unknown, type?: ColumnType): unknown => (type === 'json' ? jsonOrNull(value) : (value ?? null));

const toParams = (columns: readonly Column[], record: object): unknown[] =>
  columns.map(([, key, type]) => toParam((record as Row)[key], type));

const columnList = (columns: readonly Column[], prefix = ''): string => columns.map(([c]) => prefix + c).join(', ');

const placeholders = (count: number, from = 1): string =>
  Array.from({ length: count }, (_unused, i) => `$${i + from}`).join(', ');

type Spec = {
  table: string;
  /** SQL expression of the natural key, lower-cased (see naturalKey in the ports). */
  key: string;
  columns: readonly Column[];
};

const SPECS: Record<Kind, Spec> = {
  user: {
    table: 'app_user',
    key: 'lower(btrim(username))',
    columns: [
      ['id', 'id'],
      ['username', 'username'],
      ['full_name', 'fullName'],
      ['initials', 'initials'],
      ['role', 'role'],
      ['active', 'active'],
      ['must_change_password', 'mustChangePassword'],
      ['failed_attempts', 'failedAttempts'],
      ['locked_until', 'lockedUntil', 'ts'],
      ['last_login_at', 'lastLoginAt', 'ts'],
      ['password_changed_at', 'passwordChangedAt', 'ts'],
      ['created_at', 'createdAt', 'ts'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
      ['password_hash', 'passwordHash'],
    ],
  },
  section: {
    table: 'section',
    key: 'lower(btrim(designation))',
    columns: [
      ['id', 'id'],
      ['designation', 'designation'],
      ['family', 'family'],
      ['catalogue', 'catalogue'],
      ['table_code', 'tableCode'],
      ['dims', 'dims'],
      ['reference', 'reference'],
      ['active', 'active'],
      ['created_by_name', 'createdByName'],
      ['created_at', 'createdAt', 'ts'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
    ],
  },
  grade: {
    table: 'grade',
    key: 'lower(btrim(name))',
    columns: [
      ['id', 'id'],
      ['name', 'name'],
      ['standard', 'standard'],
      ['yield_min', 'yieldMin'],
      ['tensile_min', 'tensileMin'],
      ['tensile_max', 'tensileMax'],
      ['notes', 'notes'],
      ['active', 'active'],
      ['created_at', 'createdAt', 'ts'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
    ],
  },
  defect: {
    table: 'defect',
    key: 'lower(btrim(name))',
    columns: [
      ['id', 'id'],
      ['name', 'name'],
      ['unit', 'unit'],
      ['category', 'category'],
      ['builtin', 'builtin'],
      ['active', 'active'],
      ['created_at', 'createdAt', 'ts'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
    ],
  },
  limitSet: {
    table: 'limit_set',
    key: `lower(btrim(code)) || ' v' || version_no`,
    columns: [
      ['id', 'id'],
      ['code', 'code'],
      ['version_no', 'versionNo'],
      ['stage', 'stage'],
      ['section', 'section'],
      ['standard', 'standard'],
      ['revision', 'revision'],
      ['clause', 'clause'],
      ['status', 'status'],
      ['notes', 'notes'],
      ['created_by', 'createdBy'],
      ['created_by_name', 'createdByName'],
      ['created_at', 'createdAt', 'ts'],
      ['submitted_by_name', 'submittedByName'],
      ['submitted_at', 'submittedAt', 'ts'],
      ['decided_by', 'decidedBy'],
      ['decided_by_name', 'decidedByName'],
      ['decided_at', 'decidedAt', 'ts'],
      ['decision_note', 'decisionNote'],
      ['supersedes_id', 'supersedesId'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
    ],
  },
  plan: {
    table: 'plan',
    key: 'lower(btrim(plan_no))',
    columns: [
      ['id', 'id'],
      ['plan_no', 'planNo'],
      ['plan_date', 'date'],
      ['shift', 'shift'],
      ['prepared_by', 'preparedBy'],
      ['remarks', 'remarks'],
      ['status', 'status'],
      ['created_by', 'createdBy'],
      ['created_at', 'createdAt', 'ts'],
      ['updated_at', 'updatedAt', 'ts'],
      ['version', 'version'],
    ],
  },
};

/** Inspection fields held in columns of the inspection table. */
const INSPECTION_COLUMNS: readonly Column[] = [
  ['id', 'id'],
  ['record_no', 'recordNo'],
  ['stage', 'stage'],
  ['plan_id', 'planId'],
  ['plan_no', 'planNo'],
  ['plan_line', 'planLine'],
  ['inspection_date', 'date'],
  ['shift', 'shift'],
  ['inspection_time', 'inspectionTime'],
  ['location', 'location'],
  ['inspector', 'inspector'],
  ['inspector_id', 'inspectorId'],
  ['heat', 'heat'],
  ['section', 'section'],
  ['grade', 'grade'],
  ['instruments', 'instruments'],
  ['report_no', 'reportNo'],
  ['bloom', 'bloom'],
  ['sample', 'sample'],
  ['raise_alert', 'raiseAlert'],
  ['basis', 'basis'],
  ['feedback', 'feedback'],
  ['recipient', 'recipient'],
  ['feedback_time', 'feedbackTime'],
  ['entry_mode', 'entryMode'],
  ['bundle', 'bundle'],
  ['sampling', 'sampling'],
  ['inspected_pieces', 'inspectedPieces'],
  ['ordered', 'ordered'],
  ['length_mode', 'lengthMode'],
  ['alert_review', 'alertReview'],
  ['total', 'total'],
  ['limits', 'limits', 'json'],
  ['has_issue', 'hasIssue'],
  ['issue_text', 'issueText'],
  ['alert_status', 'alertStatus'],
  ['ack_by_name', 'ackByName'],
  ['ack_at', 'ackAt', 'ts'],
  ['ack_note', 'ackNote'],
  ['closed_by_name', 'closedByName'],
  ['closed_at', 'closedAt', 'ts'],
  ['close_note', 'closeNote'],
  ['review_status', 'reviewStatus'],
  ['reviewed_by_name', 'reviewedByName'],
  ['reviewed_at', 'reviewedAt', 'ts'],
  ['review_note', 'reviewNote'],
  ['correction_count', 'correctionCount'],
  ['submitted_by', 'submittedBy'],
  ['saved_at', 'savedAt', 'ts'],
  ['client_ref', 'clientRef'],
];

const PIECE_PATCH_COLUMNS: readonly Column[] = [
  ['decision', 'decision'],
  ['reason', 'reason'],
  ['remarks', 'remarks'],
  ['original_decision', 'originalDecision'],
];

const CORRECTION_COLUMNS: readonly Column[] = [
  ['id', 'id'],
  ['inspection_id', 'inspectionId'],
  ['piece_pk', 'piecePk'],
  ['count_pk', 'countPk'],
  ['target', 'target'],
  ['old_decision', 'oldDecision'],
  ['new_decision', 'newDecision'],
  ['old_reason', 'oldReason'],
  ['new_reason', 'newReason'],
  ['old_remarks', 'oldRemarks'],
  ['new_remarks', 'newRemarks'],
  ['correction_reason', 'correctionReason'],
  ['corrected_by', 'correctedBy'],
  ['corrected_by_name', 'correctedByName'],
  ['corrected_at', 'correctedAt', 'ts'],
];

const AUDIT_COLUMNS: readonly Column[] = [
  ['id', 'id'],
  ['occurred_at', 'at', 'ts'],
  ['user_id', 'userId'],
  ['username', 'username'],
  ['user_name', 'userName'],
  ['role', 'role'],
  ['action', 'action'],
  ['entity_type', 'entityType'],
  ['entity_id', 'entityId'],
  ['entity_label', 'entityLabel'],
  ['summary', 'summary'],
  ['before_value', 'before', 'json'],
  ['after_value', 'after', 'json'],
  ['ip', 'ip'],
];

const SESSION_COLUMNS: readonly Column[] = [
  ['id', 'id'],
  ['token_hash', 'tokenHash'],
  ['user_id', 'userId'],
  ['created_at', 'createdAt', 'ts'],
  ['last_seen_at', 'lastSeenAt', 'ts'],
  ['expires_at', 'expiresAt', 'ts'],
  ['ip', 'ip'],
  ['user_agent', 'userAgent'],
  ['revoked_at', 'revokedAt', 'ts'],
];

const BACKUP_COLUMNS: readonly Column[] = [
  ['id', 'id'],
  ['started_at', 'startedAt', 'ts'],
  ['finished_at', 'finishedAt', 'ts'],
  ['file_name', 'fileName'],
  ['size_bytes', 'sizeBytes'],
  ['status', 'status'],
  ['message', 'message'],
];

// ------------------------------------------------------------------ characteristics and limits

const LIMIT_KEYS = ['nominal', 'min', 'max'] as const;
const CHECK_FIELDS: ReadonlySet<string> = new Set(['name', 'unit', ...LIMIT_KEYS]);
const MEASUREMENT_FIELDS: ReadonlySet<string> = new Set([...CHECK_FIELDS, 'actual', 'status']);

/**
 * Splits a characteristic into the nominal / minimum / maximum columns and the
 * rest (flags such as optional or rate, kept in `extra`). `extra` also remembers
 * a limit key that was absent rather than blank, so a record reads back exactly
 * as it was stored.
 */
function packCheck(
  source: Row,
  fields: ReadonlySet<string>,
): { nominal: number | null; min: number | null; max: number | null; extra: Row } {
  const extra: Row = {};
  for (const [key, value] of Object.entries(source)) {
    if (!fields.has(key) && value !== undefined) extra[key] = value;
  }
  const numbers: Record<string, number | null> = {};
  const absent: string[] = [];
  const raw: Row = {};
  for (const key of LIMIT_KEYS) {
    const value = source[key];
    if (typeof value === 'number' && Number.isFinite(value)) {
      numbers[key] = value;
    } else {
      numbers[key] = null;
      if (value === undefined) absent.push(key);
      else if (value !== null) raw[key] = value;
    }
  }
  if (absent.length) extra.$absent = absent;
  if (Object.keys(raw).length) extra.$raw = raw;
  return { nominal: numbers.nominal, min: numbers.min, max: numbers.max, extra };
}

function unpackCheck(row: Row): Row {
  const { $absent, $raw, ...flags } = (row.extra ?? {}) as Row & { $absent?: string[]; $raw?: Row };
  const stored: Row = { nominal: row.nominal, min: row.min_value, max: row.max_value };
  const out: Row = { name: row.name, unit: row.unit };
  for (const key of LIMIT_KEYS) {
    if ($raw && Object.hasOwn($raw, key)) out[key] = $raw[key];
    else if (!$absent?.includes(key)) out[key] = stored[key];
  }
  return { ...out, ...flags };
}

function checkRows(checks: readonly Check[]): Row[] {
  return checks.map((check, pos) => {
    const packed = packCheck(check as Row, CHECK_FIELDS);
    return {
      pos,
      name: check.name,
      unit: check.unit ?? '',
      nominal: packed.nominal,
      min_value: packed.min,
      max_value: packed.max,
      extra: packed.extra,
    };
  });
}

const defectColumns = (defect: RecordedDefect | null | undefined) => ({
  defect_id: defect ? defect.id : null,
  defect_name: defect?.name ?? '',
  defect_unit: defect?.unit ?? '',
  defect_value: defect && typeof defect.value === 'number' && Number.isFinite(defect.value) ? defect.value : null,
});

const defectOf = (row: Row): RecordedDefect | null =>
  row.defect_id === null || row.defect_id === undefined
    ? null
    : {
        id: row.defect_id as string,
        name: row.defect_name as string,
        unit: row.defect_unit as string,
        value: row.defect_value as number | null,
      };

// ------------------------------------------------------------------ filters

/** Text that must match as written inside a LIKE pattern. */
const likePattern = (needle: string): string => `%${needle.replace(/[\\%_]/g, '\\$&')}%`;

const isCalendarDate = (value: string): boolean => {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value);
  if (!match) return false;
  const [year, month, day] = [Number(match[1]), Number(match[2]), Number(match[3])];
  const date = new Date(Date.UTC(year, month - 1, day));
  return year >= 1 && date.getUTCFullYear() === year && date.getUTCMonth() === month - 1 && date.getUTCDate() === day;
};

const isCanonicalTimestamp = (value: string): boolean =>
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value) && !Number.isNaN(Date.parse(value));

/** Collects WHERE conditions and their parameters. */
class Where {
  readonly params: unknown[] = [];
  private readonly parts: string[] = [];

  /** Adds a condition; each `?` in it becomes the next parameter. */
  add(condition: string, ...values: unknown[]): void {
    let i = 0;
    this.parts.push(
      condition.replace(/\?/g, () => {
        this.params.push(values[i]);
        i += 1;
        return `$${this.params.length}`;
      }),
    );
  }

  /** Uses the same parameter for every `?` in the condition. */
  addShared(condition: string, value: unknown): void {
    this.params.push(value);
    const placeholder = `$${this.params.length}`;
    this.parts.push(condition.replace(/\?/g, () => placeholder));
  }

  /**
   * Compares a date column with a bound the way plain 'YYYY-MM-DD' text
   * compares. A bound that is not a calendar date falls back to text comparison.
   */
  addDate(column: string, operator: '>=' | '<=', bound: string): void {
    if (isCalendarDate(bound)) this.add(`${column} ${operator} ?::date`, bound);
    else this.add(`to_char(${column}, 'YYYY-MM-DD') ${operator} ? collate "C"`, bound);
  }

  /** The same for a timestamp column and an ISO 8601 bound. */
  addTimestamp(column: string, operator: '>=' | '<=', bound: string): void {
    if (isCanonicalTimestamp(bound)) this.add(`${column} ${operator} ?::timestamptz`, bound);
    else {
      this.add(
        `to_char(${column} at time zone 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS.MS"Z"') ${operator} ? collate "C"`,
        bound,
      );
    }
  }

  get sql(): string {
    return this.parts.length ? `where ${this.parts.join(' and ')}` : '';
  }
}

const limitClause = (limit: number | undefined): string =>
  limit && limit > 0 ? ` limit ${Math.floor(limit)}` : '';

// ------------------------------------------------------------------ adapter

export function createPgRepo(pool: Pool): Repo {
  const scope = new AsyncLocalStorage<Transaction>();
  const poolExec: Exec = { guarded: false, query: (text, params) => pool.query(text, cleanParams(params)) };

  const current = (): Transaction | null => {
    const tx = scope.getStore();
    return tx && !tx.done ? tx : null;
  };

  /** Runs on the caller's transaction when there is one, otherwise straight on the pool. */
  function run<T>(work: (q: Exec) => Promise<T>): Promise<T> {
    const tx = current();
    return tx ? tx.run(() => work(tx.exec)) : work(poolExec);
  }

  /** Like run, for work of several statements that must be kept or dropped together. */
  async function atomic<T>(work: (q: Exec) => Promise<T>): Promise<T> {
    const tx = current();
    if (tx) return tx.run(() => work(tx.exec));
    const client = await pool.connect();
    let broken = false;
    try {
      await client.query('begin');
      const result = await work({ guarded: false, query: (text, params) => client.query(text, cleanParams(params)) });
      await client.query('commit');
      return result;
    } catch (error) {
      await client.query('rollback').catch(() => {
        broken = true;
      });
      throw error;
    } finally {
      client.release(broken);
    }
  }

  // ---- plans and limit sets carry child rows -------------------------------

  async function writeLines(q: Exec, plan: Plan, replace: boolean): Promise<void> {
    const lines = (plan.lines ?? []).map((line, pos) => ({
      id: line.id,
      pos,
      line_no: line.lineNo,
      section: line.section,
      grade: line.grade,
      heat: line.heat ?? '',
      blooms: line.blooms,
    }));
    if (replace) {
      await q.query('delete from plan_line where plan_id = $1 and id <> all($2::text[])', [
        plan.id,
        lines.map((l) => l.id),
      ]);
      // Free the positions before the lines take their new ones.
      await q.query('update plan_line set pos = -pos - 1 where plan_id = $1', [plan.id]);
    }
    if (!lines.length) return;
    await q.query(
      `insert into plan_line (plan_id, id, pos, line_no, section, grade, heat, blooms)
       select $1, x.id, x.pos, x.line_no, x.section, x.grade, x.heat, x.blooms
       from jsonb_to_recordset($2::jsonb)
         as x(id text, pos int, line_no int, section text, grade text, heat text, blooms int)
       on conflict (plan_id, id) do update set
         pos = excluded.pos, line_no = excluded.line_no, section = excluded.section,
         grade = excluded.grade, heat = excluded.heat, blooms = excluded.blooms`,
      [plan.id, toJson(lines)],
    );
  }

  async function writeChecks(q: Exec, set: LimitSet, replace: boolean): Promise<void> {
    if (replace) await q.query('delete from limit_check where limit_set_id = $1', [set.id]);
    const rows = checkRows(set.checks ?? []);
    if (!rows.length) return;
    await q.query(
      `insert into limit_check (limit_set_id, pos, name, unit, nominal, min_value, max_value, extra)
       select $1, x.pos, x.name, x.unit, x.nominal, x.min_value, x.max_value, x.extra
       from jsonb_to_recordset($2::jsonb)
         as x(pos int, name text, unit text, nominal float8, min_value float8, max_value float8, extra jsonb)`,
      [set.id, toJson(rows)],
    );
  }

  const hasChildren = (kind: Kind): boolean => kind === 'plan' || kind === 'limitSet';

  async function writeChildren<K extends Kind>(q: Exec, kind: K, entity: EntityMap[K], replace: boolean): Promise<void> {
    if (kind === 'plan') await writeLines(q, entity as Plan, replace);
    else if (kind === 'limitSet') await writeChecks(q, entity as LimitSet, replace);
  }

  async function attachLines(q: Exec, plans: Row[]): Promise<Plan[]> {
    if (!plans.length) return [];
    const lines = await q.query(
      `select plan_id, id, line_no, section, grade, heat, blooms
       from plan_line where plan_id = any($1::text[]) order by plan_id, pos`,
      [plans.map((p) => p.id)],
    );
    const byPlan = new Map<string, PlanLine[]>();
    for (const row of lines.rows) {
      const line: PlanLine = {
        id: row.id,
        lineNo: row.line_no,
        section: row.section,
        grade: row.grade,
        heat: row.heat,
        blooms: row.blooms,
      };
      const list = byPlan.get(row.plan_id);
      if (list) list.push(line);
      else byPlan.set(row.plan_id, [line]);
    }
    return plans.map((plan) => ({ ...plan, lines: byPlan.get(plan.id as string) ?? [] }) as unknown as Plan);
  }

  async function attachChecks(q: Exec, sets: Row[]): Promise<LimitSet[]> {
    if (!sets.length) return [];
    const checks = await q.query(
      `select limit_set_id, name, unit, nominal, min_value, max_value, extra
       from limit_check where limit_set_id = any($1::text[]) order by limit_set_id, pos`,
      [sets.map((s) => s.id)],
    );
    const bySet = new Map<string, Check[]>();
    for (const row of checks.rows) {
      const check = unpackCheck(row) as unknown as Check;
      const list = bySet.get(row.limit_set_id);
      if (list) list.push(check);
      else bySet.set(row.limit_set_id, [check]);
    }
    return sets.map((set) => ({ ...set, checks: bySet.get(set.id as string) ?? [] }) as unknown as LimitSet);
  }

  async function readEntities<K extends Kind>(q: Exec, kind: K, tail: string, params: unknown[]): Promise<EntityMap[K][]> {
    const spec = SPECS[kind];
    const result = await q.query(`select ${columnList(spec.columns)} from ${spec.table} ${tail}`, params);
    const rows = result.rows.map((row) => fromRow(spec.columns, row));
    if (kind === 'plan') return (await attachLines(q, rows)) as EntityMap[K][];
    if (kind === 'limitSet') return (await attachChecks(q, rows)) as EntityMap[K][];
    return rows as EntityMap[K][];
  }

  // ---- inspections -------------------------------------------------------------

  async function readInspections(q: Exec, tail: string, params: unknown[]): Promise<Inspection[]> {
    const head = await q.query(
      `select ${columnList(INSPECTION_COLUMNS, 'i.')}, i.has_counts from inspection i ${tail}`,
      params,
    );
    if (!head.rows.length) return [];
    const ids = [head.rows.map((row) => row.id as string)];
    const pieces = await q.query(
      `select inspection_id, pk, piece_id, bar, surface, decision, reason, remarks,
              defect_id, defect_name, defect_unit, defect_value, original_decision
       from inspection_piece where inspection_id = any($1::text[]) order by inspection_id, pos`,
      ids,
    );
    const measurements = await q.query(
      `select inspection_id, piece_pk, name, unit, nominal, min_value, max_value, actual, status, extra
       from measurement where inspection_id = any($1::text[]) order by inspection_id, piece_pk, pos`,
      ids,
    );
    const counts = await q.query(
      `select inspection_id, pk, decision, bundles, pieces, remarks,
              defect_id, defect_name, defect_unit, defect_value, original_decision
       from disposition_count where inspection_id = any($1::text[]) order by inspection_id, pos`,
      ids,
    );
    const links = await q.query(
      `select final_id, hot_id from inspection_alert_link where final_id = any($1::text[]) order by final_id, pos`,
      ids,
    );

    const push = <T>(map: Map<string, T[]>, key: string, value: T) => {
      const list = map.get(key);
      if (list) list.push(value);
      else map.set(key, [value]);
    };
    const measurementsByPiece = new Map<string, Measurement[]>();
    for (const row of measurements.rows) {
      push(measurementsByPiece, `${row.inspection_id}${NUL}${row.piece_pk}`, {
        ...unpackCheck(row),
        actual: row.actual,
        status: row.status,
      } as unknown as Measurement);
    }
    const piecesByInspection = new Map<string, InspectionPiece[]>();
    for (const row of pieces.rows) {
      push(piecesByInspection, row.inspection_id, {
        pk: row.pk,
        id: row.piece_id,
        bar: row.bar,
        surface: row.surface,
        decision: row.decision,
        reason: row.reason,
        remarks: row.remarks,
        defect: defectOf(row),
        measurements: measurementsByPiece.get(`${row.inspection_id}${NUL}${row.pk}`) ?? [],
        originalDecision: row.original_decision,
      });
    }
    const countsByInspection = new Map<string, DispositionCount[]>();
    for (const row of counts.rows) {
      push(countsByInspection, row.inspection_id, {
        pk: row.pk,
        decision: row.decision,
        bundles: row.bundles,
        pieces: row.pieces,
        remarks: row.remarks,
        defect: defectOf(row),
        originalDecision: row.original_decision,
      });
    }
    const linksByInspection = new Map<string, string[]>();
    for (const row of links.rows) push(linksByInspection, row.final_id, row.hot_id as string);

    return head.rows.map((row) => {
      const id = row.id as string;
      return {
        ...fromRow(INSPECTION_COLUMNS, row),
        profileAlerts: linksByInspection.get(id) ?? [],
        pieces: piecesByInspection.get(id) ?? [],
        counts: row.has_counts ? (countsByInspection.get(id) ?? []) : null,
      } as unknown as Inspection;
    });
  }

  async function writeCounts(q: Exec, inspectionId: string, counts: readonly DispositionCount[]): Promise<void> {
    if (!counts.length) return;
    const rows = counts.map((row, pos) => ({
      pk: row.pk,
      pos,
      decision: row.decision,
      bundles: row.bundles ?? 0,
      pieces: row.pieces ?? 0,
      remarks: row.remarks ?? '',
      ...defectColumns(row.defect),
      original_decision: row.originalDecision ?? null,
    }));
    await q.query(
      `insert into disposition_count
         (inspection_id, pk, pos, decision, bundles, pieces, remarks,
          defect_id, defect_name, defect_unit, defect_value, original_decision)
       select $1, x.pk, x.pos, x.decision, x.bundles, x.pieces, x.remarks,
              x.defect_id, x.defect_name, x.defect_unit, x.defect_value, x.original_decision
       from jsonb_to_recordset($2::jsonb)
         as x(pk text, pos int, decision text, bundles int, pieces int, remarks text,
              defect_id text, defect_name text, defect_unit text, defect_value float8, original_decision text)`,
      [inspectionId, toJson(rows)],
    );
  }

  async function insertInspectionRows(q: Exec, record: Inspection): Promise<void> {
    const lineNo = /^\d{1,9}$/.test(record.planLine ?? '') ? Number(record.planLine) : null;
    const base = toParams(INSPECTION_COLUMNS, record);
    const n = base.length;
    const inserted = await q.query(
      `insert into inspection (${columnList(INSPECTION_COLUMNS)}, limit_set_id, plan_line_id, has_counts)
       values (${placeholders(n)},
         (select id from limit_set where id = $${n + 1}),
         (select id from plan_line where plan_id = $${n + 2} and line_no = $${n + 3} order by pos limit 1),
         $${n + 4})
       on conflict do nothing
       returning id`,
      [
        ...base,
        record.limits?.source === 'qc' ? record.limits.id : null,
        record.planId ?? null,
        lineNo,
        record.counts !== null && record.counts !== undefined,
      ],
    );
    if (!inserted.rows.length) {
      const clash = await q.query(
        `select exists (select 1 from inspection where id = $1) as by_id,
                exists (select 1 from inspection where record_no = $2) as by_no`,
        [record.id, record.recordNo],
      );
      const { by_id: byId, by_no: byNo } = clash.rows[0];
      throw new DuplicateError('inspection', byId ? record.id : byNo ? record.recordNo : record.clientRef);
    }

    const pieces = record.pieces ?? [];
    if (pieces.length) {
      const pieceRows = pieces.map((piece, pos) => ({
        pk: piece.pk,
        pos,
        piece_id: piece.id ?? '',
        bar: piece.bar ?? '',
        surface: piece.surface ?? '',
        decision: piece.decision ?? '',
        reason: piece.reason ?? '',
        remarks: piece.remarks ?? '',
        ...defectColumns(piece.defect),
        original_decision: piece.originalDecision ?? null,
      }));
      await q.query(
        `insert into inspection_piece
           (inspection_id, pk, pos, piece_id, bar, surface, decision, reason, remarks,
            defect_id, defect_name, defect_unit, defect_value, original_decision)
         select $1, x.pk, x.pos, x.piece_id, x.bar, x.surface, x.decision, x.reason, x.remarks,
                x.defect_id, x.defect_name, x.defect_unit, x.defect_value, x.original_decision
         from jsonb_to_recordset($2::jsonb)
           as x(pk text, pos int, piece_id text, bar text, surface text, decision text, reason text, remarks text,
                defect_id text, defect_name text, defect_unit text, defect_value float8, original_decision text)`,
        [record.id, toJson(pieceRows)],
      );
      const measurementRows = pieces.flatMap((piece) =>
        (piece.measurements ?? []).map((measurement, pos) => {
          const packed = packCheck(measurement as Row, MEASUREMENT_FIELDS);
          return {
            piece_pk: piece.pk,
            pos,
            name: measurement.name,
            unit: measurement.unit ?? '',
            nominal: packed.nominal,
            min_value: packed.min,
            max_value: packed.max,
            actual: measurement.actual ?? '',
            actual_value: isNumber(measurement.actual) ? Number(measurement.actual) : null,
            status: measurement.status ?? '',
            extra: packed.extra,
          };
        }),
      );
      if (measurementRows.length) {
        await q.query(
          `insert into measurement
             (inspection_id, piece_pk, pos, name, unit, nominal, min_value, max_value, actual, actual_value, status, extra)
           select $1, x.piece_pk, x.pos, x.name, x.unit, x.nominal, x.min_value, x.max_value,
                  x.actual, x.actual_value, x.status, x.extra
           from jsonb_to_recordset($2::jsonb)
             as x(piece_pk text, pos int, name text, unit text, nominal float8, min_value float8, max_value float8,
                  actual text, actual_value float8, status text, extra jsonb)`,
          [record.id, toJson(measurementRows)],
        );
      }
    }
    if (record.counts) await writeCounts(q, record.id, record.counts);
    if (record.profileAlerts?.length) {
      await q.query(
        `insert into inspection_alert_link (final_id, pos, hot_id)
         select $1, t.ord - 1, t.hot_id from unnest($2::text[]) with ordinality as t(hot_id, ord)`,
        [record.id, record.profileAlerts],
      );
    }
  }

  // ---- the port -------------------------------------------------------------------

  const repo: Repo = {
    async transaction(work) {
      if (current()) return work(repo);
      const client = await pool.connect();
      const tx = new Transaction(client);
      let broken = false;
      try {
        await client.query('begin');
        const result = await scope.run(tx, () => work(repo));
        const end = await tx.run(() => client.query('commit'));
        if (end.command !== 'COMMIT') {
          throw new Error('The transaction was rolled back because an earlier statement in it failed.');
        }
        return result;
      } catch (error) {
        await tx
          .run(() => client.query('rollback'))
          .catch(() => {
            broken = true;
          });
        throw error;
      } finally {
        tx.done = true;
        client.release(broken);
      }
    },

    nextNumber(counter) {
      return run(async (q) => {
        const result = await q.query(
          `insert into counter (name, value) values ($1, 1)
           on conflict (name) do update set value = counter.value + 1
           returning value`,
          [counter],
        );
        return Number(result.rows[0].value);
      });
    },

    loadSettings() {
      return run(async (q) => {
        const result = await q.query('select doc from setting');
        return result.rows.length ? (result.rows[0].doc as Partial<Settings>) : null;
      });
    },
    saveSettings(settings) {
      return run(async (q) => {
        await q.query(
          `insert into setting (id, doc, updated_at) values (true, $1, now())
           on conflict (id) do update set doc = excluded.doc, updated_at = excluded.updated_at`,
          [toJson(settings)],
        );
      });
    },

    list(kind) {
      return run((q) => readEntities(q, kind, 'order by seq', []));
    },
    get(kind, id) {
      return run(async (q) => (await readEntities(q, kind, 'where id = $1', [id]))[0] ?? null);
    },
    getByKey(kind, key) {
      return run(
        async (q) =>
          (await readEntities(q, kind, `where ${SPECS[kind].key} = lower($1) order by seq limit 1`, [trimmed(key)]))[0] ??
          null,
      );
    },
    insert(kind, entity) {
      const spec = SPECS[kind];
      const write = async (q: Exec) => {
        const result = await q.query(
          `insert into ${spec.table} (${columnList(spec.columns)})
           values (${placeholders(spec.columns.length)})
           on conflict do nothing
           returning id`,
          toParams(spec.columns, entity),
        );
        if (!result.rows.length) throw new DuplicateError(kind, naturalKey(kind, entity));
        await writeChildren(q, kind, entity, false);
      };
      return hasChildren(kind) ? atomic(write) : run(write);
    },
    update(kind, entity, expectedVersion) {
      const spec = SPECS[kind];
      const columns = spec.columns.filter(([column]) => column !== 'id');
      const write = (q: Exec) =>
        guard(q, async () => {
          let changed: number | null;
          try {
            const result = await q.query(
              `update ${spec.table}
               set ${columns.map(([column], i) => `${column} = $${i + 3}`).join(', ')}
               where id = $1 and version = $2`,
              [entity.id, expectedVersion, ...toParams(columns, entity)],
            );
            changed = result.rowCount;
          } catch (error) {
            if (isUniqueViolation(error)) throw new DuplicateError(kind, naturalKey(kind, entity));
            throw error;
          }
          if (changed !== 1) return false;
          await writeChildren(q, kind, entity, true);
          return true;
        });
      return hasChildren(kind) ? atomic(write) : run(write);
    },
    remove(kind, id) {
      return run(async (q) => {
        await q.query(`delete from ${SPECS[kind].table} where id = $1`, [id]);
      });
    },

    findPlans(query: PlanQuery) {
      const where = new Where();
      if (query.from) where.addDate('plan_date', '>=', query.from);
      if (query.to) where.addDate('plan_date', '<=', query.to);
      if (query.statuses) where.add('status = any(?::text[])', query.statuses);
      const text = trimmed(query.text);
      if (text) where.add(`lower(plan_no) like lower(?) escape '\\'`, likePattern(text));
      if (query.section) {
        where.add('exists (select 1 from plan_line l where l.plan_id = plan.id and l.section = ?)', query.section);
      }
      if (query.grade) {
        where.add('exists (select 1 from plan_line l where l.plan_id = plan.id and l.grade = ?)', query.grade);
      }
      const tail = `${where.sql} order by plan_date desc, created_at desc, seq desc${limitClause(query.limit)}`;
      return run((q) => readEntities(q, 'plan', tail, where.params));
    },

    insertInspection(record) {
      return atomic((q) => insertInspectionRows(q, record));
    },
    getInspection(id) {
      return run(async (q) => (await readInspections(q, 'where i.id = $1', [id]))[0] ?? null);
    },
    async getInspectionByClientRef(clientRef) {
      if (!clientRef) return null;
      return run(async (q) => (await readInspections(q, 'where i.client_ref = $1 limit 1', [clientRef]))[0] ?? null);
    },
    findInspections(query: InspectionQuery) {
      const where = new Where();
      if (query.ids) where.add('i.id = any(?::text[])', query.ids);
      if (query.stage) where.add('i.stage = ?', query.stage);
      const planNo = trimmed(query.planNo);
      if (planNo) where.add('lower(btrim(i.plan_no)) = lower(?)', planNo);
      if (query.section) where.add('i.section = ?', query.section);
      if (query.grade) where.add('i.grade = ?', query.grade);
      if (query.shift) where.add('i.shift = ?', query.shift);
      if (query.from) where.addDate('i.inspection_date', '>=', query.from);
      if (query.to) where.addDate('i.inspection_date', '<=', query.to);
      if (query.hasIssue !== undefined) where.add('i.has_issue = ?', Boolean(query.hasIssue));
      if (query.alertStatuses) where.add('i.alert_status = any(?::text[])', query.alertStatuses);
      if (query.crossChecked) {
        where.add(
          'exists (select 1 from inspection_alert_link l where l.final_id = i.id and l.hot_id = ?)',
          query.crossChecked,
        );
      }
      const text = trimmed(query.text);
      if (text) {
        const like = (column: string) => `lower(${column}) like lower(?) escape '\\'`;
        where.addShared(
          `(${['i.id', 'i.record_no', 'i.report_no', 'i.plan_no', 'i.heat', 'i.bloom', 'i.bundle', 'i.section']
            .map(like)
            .join(' or ')}
            or exists (select 1 from inspection_piece p
                       where p.inspection_id = i.id and (${like('p.piece_id')} or ${like('p.bar')})))`,
          likePattern(text),
        );
      }
      const tail = `${where.sql} order by i.saved_at desc, i.record_no collate "C" desc${limitClause(query.limit)}`;
      return run((q) => readInspections(q, tail, where.params));
    },
    async updateInspection(id, patch: InspectionPatch) {
      const sets: string[] = [];
      const params: unknown[] = [id];
      for (const [column, key, type] of INSPECTION_COLUMNS) {
        const value = (patch as Row)[key];
        if (key === 'id' || value === undefined) continue;
        params.push(toParam(value, type));
        sets.push(`${column} = $${params.length}`);
      }
      if (!sets.length) return;
      await run((q) => q.query(`update inspection set ${sets.join(', ')} where id = $1`, params));
    },
    async updatePiece(inspectionId, piecePk, patch: PiecePatch) {
      const sets: string[] = [];
      const params: unknown[] = [inspectionId, piecePk];
      for (const [column, key] of PIECE_PATCH_COLUMNS) {
        const value = (patch as Row)[key];
        if (value === undefined) continue;
        params.push(value);
        sets.push(`${column} = $${params.length}`);
      }
      if (!sets.length) return;
      await run((q) =>
        q.query(`update inspection_piece set ${sets.join(', ')} where inspection_id = $1 and pk = $2`, params),
      );
    },
    replaceCounts(inspectionId, counts) {
      return atomic(async (q) => {
        const total = counts.reduce((n, row) => n + row.pieces, 0);
        const found = await q.query('update inspection set has_counts = true, total = $2 where id = $1', [
          inspectionId,
          total,
        ]);
        if (found.rowCount !== 1) return;
        await q.query('delete from disposition_count where inspection_id = $1', [inspectionId]);
        await writeCounts(q, inspectionId, counts);
      });
    },
    insertCorrection(correction) {
      return run(async (q) => {
        await q.query(
          `insert into decision_correction (${columnList(CORRECTION_COLUMNS)})
           values (${placeholders(CORRECTION_COLUMNS.length)})`,
          toParams(CORRECTION_COLUMNS, correction),
        );
      });
    },
    listCorrections(inspectionId) {
      return run(async (q) => {
        const result = await q.query(
          `select ${columnList(CORRECTION_COLUMNS)} from decision_correction where inspection_id = $1 order by seq`,
          [inspectionId],
        );
        return result.rows.map((row) => fromRow(CORRECTION_COLUMNS, row) as unknown as DecisionCorrection);
      });
    },

    insertAudit(entry) {
      return run(async (q) => {
        await q.query(
          `insert into audit_log (${columnList(AUDIT_COLUMNS)}) values (${placeholders(AUDIT_COLUMNS.length)})`,
          toParams(AUDIT_COLUMNS, entry),
        );
      });
    },
    findAudit(query: AuditQuery) {
      const where = new Where();
      const user = trimmed(query.user);
      const like = (column: string) => `lower(${column}) like lower(?) escape '\\'`;
      if (user) where.addShared(`(${like('username')} or ${like('user_name')})`, likePattern(user));
      if (query.action) where.add('action = ?', query.action);
      if (query.entityType) where.add('entity_type = ?', query.entityType);
      const text = trimmed(query.text);
      if (text) {
        where.addShared(`(${like('entity_label')} or ${like('entity_id')} or ${like('summary')})`, likePattern(text));
      }
      if (query.from) where.addTimestamp('occurred_at', '>=', query.from);
      if (query.to) where.addTimestamp('occurred_at', '<=', query.to);
      const limit = Math.max(0, Math.floor(Number(query.limit) || 0));
      const offset = Math.max(0, Math.floor(Number(query.offset) || 0));
      return run(async (q) => {
        const total = await q.query(`select count(*) as total from audit_log ${where.sql}`, where.params);
        const page = await q.query(
          `select ${columnList(AUDIT_COLUMNS)} from audit_log ${where.sql}
           order by seq desc limit ${limit} offset ${offset}`,
          where.params,
        );
        return {
          rows: page.rows.map((row) => fromRow(AUDIT_COLUMNS, row) as unknown as AuditEntry),
          total: Number(total.rows[0].total),
        };
      });
    },

    insertSession(session) {
      return run(async (q) => {
        await q.query(
          `insert into session (${columnList(SESSION_COLUMNS)}) values (${placeholders(SESSION_COLUMNS.length)})
           on conflict (id) do update set
             ${SESSION_COLUMNS.filter(([column]) => column !== 'id')
               .map(([column]) => `${column} = excluded.${column}`)
               .join(', ')}`,
          toParams(SESSION_COLUMNS, session),
        );
      });
    },
    getSessionByTokenHash(tokenHash) {
      return run(async (q) => {
        const result = await q.query(`select ${columnList(SESSION_COLUMNS)} from session where token_hash = $1`, [
          tokenHash,
        ]);
        return result.rows.length ? (fromRow(SESSION_COLUMNS, result.rows[0]) as unknown as Session) : null;
      });
    },
    touchSession(id, lastSeenAt) {
      return run(async (q) => {
        await q.query('update session set last_seen_at = $2 where id = $1', [id, lastSeenAt]);
      });
    },
    async revokeSessions(target, at) {
      if (!target.id && !target.userId) return;
      await run((q) =>
        q.query(
          `update session set revoked_at = $1
           where revoked_at is null
             and ${target.id ? 'id' : 'user_id'} = $2
             and ($3::text is null or id <> $3)`,
          [at, target.id || target.userId, target.exceptId ?? null],
        ),
      );
    },
    purgeSessions(before) {
      return run(async (q) => {
        await q.query('delete from session where expires_at < $1 or revoked_at < $1', [before]);
      });
    },
    insertLoginAttempt(attempt: LoginAttempt) {
      return run(async (q) => {
        await q.query('insert into login_attempt (attempted_at, username, ip, success) values ($1, $2, $3, $4)', [
          attempt.at,
          attempt.username,
          attempt.ip,
          attempt.success,
        ]);
      });
    },
    countFailedLogins(ip, since) {
      return run(async (q) => {
        const result = await q.query(
          'select count(*) as failures from login_attempt where not success and ip = $1 and attempted_at >= $2',
          [ip, since],
        );
        return Number(result.rows[0].failures);
      });
    },
    purgeLoginAttempts(before) {
      return run(async (q) => {
        await q.query('delete from login_attempt where attempted_at < $1', [before]);
      });
    },

    insertBackupRun(run_: BackupRun) {
      return run(async (q) => {
        await q.query(
          `insert into backup_run (${columnList(BACKUP_COLUMNS)}) values (${placeholders(BACKUP_COLUMNS.length)})`,
          toParams(BACKUP_COLUMNS, run_),
        );
      });
    },
    listBackupRuns(limit) {
      return run(async (q) => {
        const result = await q.query(
          `select ${columnList(BACKUP_COLUMNS)} from backup_run
           order by started_at desc, seq desc limit ${Math.max(0, Math.floor(Number(limit) || 0))}`,
        );
        return result.rows.map((row) => fromRow(BACKUP_COLUMNS, row) as unknown as BackupRun);
      });
    },

    stats() {
      return run(async (q) => {
        const result = await q.query(
          `select (select count(*) from app_user) as users,
                  (select count(*) from section) as sections,
                  (select count(*) from plan) as plans,
                  (select count(*) from inspection) as inspections,
                  (select count(*) from inspection_piece) as pieces,
                  (select count(*) from measurement) as measurements,
                  (select count(*) from audit_log) as audit_entries,
                  pg_database_size(current_database()) as database_bytes`,
        );
        const row = result.rows[0];
        const stats: StoreStats = {
          users: Number(row.users),
          sections: Number(row.sections),
          plans: Number(row.plans),
          inspections: Number(row.inspections),
          pieces: Number(row.pieces),
          measurements: Number(row.measurements),
          auditEntries: Number(row.audit_entries),
          databaseBytes: Number(row.database_bytes),
        };
        return stats;
      });
    },
  };
  return repo;
}
