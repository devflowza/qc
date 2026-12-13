/**
 * Ports: everything the application core needs from the outside world.
 *
 * The core (services and API routes) is written against these interfaces only.
 * Production uses the PostgreSQL adapter in src/server; the automated tests and
 * the single-file demonstration build use the in-memory adapter in this folder.
 * tests/repo-contract.test.ts holds both adapters to the same behaviour.
 */
import type { Stage } from '@/domain/constants';
import type {
  AlertStatus,
  AuditEntry,
  BackupRun,
  DecisionCorrection,
  Defect,
  DispositionCount,
  Grade,
  Inspection,
  InspectionPiece,
  Iso,
  IsoDate,
  LimitSet,
  LoginAttempt,
  Plan,
  PlanStatus,
  Section,
  Session,
  Settings,
  UserRecord,
} from '@/domain/types';

/** Records stored and versioned one row at a time. */
export type EntityMap = {
  user: UserRecord;
  section: Section;
  grade: Grade;
  defect: Defect;
  limitSet: LimitSet;
  plan: Plan;
};
export type Kind = keyof EntityMap;
export const KINDS: Kind[] = ['user', 'section', 'grade', 'defect', 'limitSet', 'plan'];

/** The value that must be unique for each kind, compared without regard to case. */
export function naturalKey<K extends Kind>(kind: K, entity: EntityMap[K]): string {
  const e = entity as EntityMap[Kind];
  switch (kind) {
    case 'user':
      return (e as UserRecord).username;
    case 'section':
      return (e as Section).designation;
    case 'grade':
      return (e as Grade).name;
    case 'defect':
      return (e as Defect).name;
    case 'plan':
      return (e as Plan).planNo;
    default:
      return `${(e as LimitSet).code} v${(e as LimitSet).versionNo}`;
  }
}

/** Thrown by an adapter when a write would duplicate a unique key. */
export class DuplicateError extends Error {
  constructor(
    readonly kind: string,
    readonly key: string,
  ) {
    super(`${kind} "${key}" already exists.`);
    this.name = 'DuplicateError';
  }
}

export type PlanQuery = {
  from?: IsoDate;
  to?: IsoDate;
  statuses?: PlanStatus[];
  /** Plan number contains (case-insensitive). */
  text?: string;
  /** Plans holding a line for this section. */
  section?: string;
  /** Plans holding a line for this grade. */
  grade?: string;
  limit?: number;
};

export type InspectionQuery = {
  ids?: string[];
  stage?: Stage;
  /** Rolling plan number, compared without regard to case. */
  planNo?: string;
  section?: string;
  grade?: string;
  shift?: string;
  from?: IsoDate;
  to?: IsoDate;
  hasIssue?: boolean;
  alertStatuses?: AlertStatus[];
  /** Final entries that cross-checked this hot-saw record. */
  crossChecked?: string;
  /**
   * Traceability search: record no., report no., plan, heat, bloom, bundle,
   * section, cut piece ID or parent bar ID contains this text (case-insensitive).
   */
  text?: string;
  /** Newest first; at most this many. */
  limit?: number;
};

export type InspectionPatch = Partial<
  Pick<
    Inspection,
    | 'hasIssue'
    | 'issueText'
    | 'alertStatus'
    | 'ackByName'
    | 'ackAt'
    | 'ackNote'
    | 'closedByName'
    | 'closedAt'
    | 'closeNote'
    | 'reviewStatus'
    | 'reviewedByName'
    | 'reviewedAt'
    | 'reviewNote'
    | 'correctionCount'
  >
>;

export type PiecePatch = Pick<InspectionPiece, 'decision' | 'reason' | 'remarks' | 'originalDecision'>;

export type AuditQuery = {
  /** Username or full name contains. */
  user?: string;
  action?: string;
  entityType?: string;
  /** Record label, record id or summary contains. */
  text?: string;
  from?: Iso;
  to?: Iso;
  limit: number;
  offset: number;
};

export type StoreStats = {
  users: number;
  sections: number;
  plans: number;
  inspections: number;
  pieces: number;
  measurements: number;
  auditEntries: number;
  /** Size of the database on disk, when the adapter can tell. */
  databaseBytes: number | null;
};

export interface Repo {
  /** Runs the work atomically: every write is kept, or none is. */
  transaction<T>(work: (tx: Repo) => Promise<T>): Promise<T>;
  /** Next value of a named running number (1, 2, 3, ...). */
  nextNumber(counter: string): Promise<number>;

  loadSettings(): Promise<Partial<Settings> | null>;
  saveSettings(settings: Settings): Promise<void>;

  /** Everything of one kind, in the order it was first stored. */
  list<K extends Kind>(kind: K): Promise<EntityMap[K][]>;
  get<K extends Kind>(kind: K, id: string): Promise<EntityMap[K] | null>;
  /** Looks a record up by its natural key (see naturalKey), ignoring case. */
  getByKey<K extends Kind>(kind: K, key: string): Promise<EntityMap[K] | null>;
  /** Throws DuplicateError when the natural key is taken. */
  insert<K extends Kind>(kind: K, entity: EntityMap[K]): Promise<void>;
  /**
   * Stores the entity if the stored copy is still at expectedVersion.
   * Returns false when somebody else changed it first.
   */
  update<K extends Kind>(kind: K, entity: EntityMap[K], expectedVersion: number): Promise<boolean>;
  remove(kind: Kind, id: string): Promise<void>;

  /** Rolling plans, newest date first. */
  findPlans(query: PlanQuery): Promise<Plan[]>;

  insertInspection(record: Inspection): Promise<void>;
  getInspection(id: string): Promise<Inspection | null>;
  getInspectionByClientRef(clientRef: string): Promise<Inspection | null>;
  /** Newest first. */
  findInspections(query: InspectionQuery): Promise<Inspection[]>;
  updateInspection(id: string, patch: InspectionPatch): Promise<void>;
  updatePiece(inspectionId: string, piecePk: string, patch: PiecePatch): Promise<void>;
  replaceCounts(inspectionId: string, counts: DispositionCount[]): Promise<void>;
  insertCorrection(correction: DecisionCorrection): Promise<void>;
  /** Oldest first. */
  listCorrections(inspectionId: string): Promise<DecisionCorrection[]>;

  /** The audit log only grows: there is no update or delete. */
  insertAudit(entry: AuditEntry): Promise<void>;
  /** Newest first. */
  findAudit(query: AuditQuery): Promise<{ rows: AuditEntry[]; total: number }>;

  insertSession(session: Session): Promise<void>;
  getSessionByTokenHash(tokenHash: string): Promise<Session | null>;
  touchSession(id: string, lastSeenAt: Iso): Promise<void>;
  /** Ends one session (`id`) or all sessions of a user, optionally sparing one. */
  revokeSessions(target: { id?: string; userId?: string; exceptId?: string }, at: Iso): Promise<void>;
  /** Removes sessions that expired or were revoked before the given time. */
  purgeSessions(before: Iso): Promise<void>;
  insertLoginAttempt(attempt: LoginAttempt): Promise<void>;
  countFailedLogins(ip: string, since: Iso): Promise<number>;
  purgeLoginAttempts(before: Iso): Promise<void>;

  insertBackupRun(run: BackupRun): Promise<void>;
  /** Newest first. */
  listBackupRuns(limit: number): Promise<BackupRun[]>;

  stats(): Promise<StoreStats>;
}

/** Cryptography, identifiers and the clock. */
export interface Platform {
  hashPassword(password: string): Promise<string>;
  verifyPassword(password: string, hash: string): Promise<boolean>;
  /** 256 random bits, URL-safe. */
  randomToken(): string;
  sha256(text: string): Promise<string>;
  uuid(): string;
  now(): Date;
}
