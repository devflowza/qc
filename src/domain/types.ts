/**
 * Entities of the MSM QC Inspection System, as they travel between the
 * database, the services, the API and the screens.
 */
import type { CatalogueSource } from './catalogue';
import type { DefectCategory, EntryMode, Stage } from './constants';
import type { Check } from './limits';
import type { Role } from './permissions';

export type Iso = string; // ISO 8601 timestamp
export type IsoDate = string; // YYYY-MM-DD
export type ClockTime = string; // HH:MM

// ---------------------------------------------------------------- users

export type User = {
  id: string;
  username: string;
  fullName: string;
  /** Short name printed on reports, e.g. "DN". */
  initials: string;
  role: Role;
  active: boolean;
  mustChangePassword: boolean;
  failedAttempts: number;
  lockedUntil: Iso | null;
  lastLoginAt: Iso | null;
  passwordChangedAt: Iso;
  createdAt: Iso;
  updatedAt: Iso;
  version: number;
};

/** A user row including the secret hash. Never leaves the server. */
export type UserRecord = User & { passwordHash: string };

export type Session = {
  id: string;
  tokenHash: string;
  userId: string;
  createdAt: Iso;
  lastSeenAt: Iso;
  /** Absolute expiry: a session never lives past this, however active. */
  expiresAt: Iso;
  ip: string;
  userAgent: string;
  revokedAt: Iso | null;
};

export type LoginAttempt = { at: Iso; username: string; ip: string; success: boolean };

// ---------------------------------------------------------------- settings

export type Settings = {
  orgName: string;
  orgUnit: string;
  appTitle: string;
  timeZone: string;
  /** Minutes without activity before automatic sign-out. */
  idleTimeoutMinutes: number;
  /** Hours after which a session ends regardless of activity. */
  sessionMaxHours: number;
  passwordMinLength: number;
  passwordRequireMixedCase: boolean;
  passwordRequireDigit: boolean;
  passwordRequireSymbol: boolean;
  /** Failed sign-ins before the account is locked. */
  lockoutThreshold: number;
  lockoutMinutes: number;
  shifts: string[];
  locations: string[];
  instruments: string[];
  /** Largest number of records one report request returns. */
  reportRecordLimit: number;
};

// ---------------------------------------------------------------- master data

export type Section = {
  id: string;
  designation: string;
  family: string;
  catalogue: CatalogueSource;
  tableCode: number | null;
  dims: number[];
  /** Drawing or catalogue reference for a QC-added section. */
  reference: string;
  active: boolean;
  createdByName: string;
  createdAt: Iso;
  updatedAt: Iso;
  version: number;
};

export type Grade = {
  id: string;
  name: string;
  standard: string;
  /** Minimum yield strength, MPa (reference value). */
  yieldMin: number | null;
  tensileMin: number | null;
  tensileMax: number | null;
  notes: string;
  active: boolean;
  createdAt: Iso;
  updatedAt: Iso;
  version: number;
};

export type Defect = {
  id: string;
  name: string;
  unit: string;
  category: DefectCategory;
  /** Part of the starting list; can be deactivated but not renamed. */
  builtin: boolean;
  active: boolean;
  createdAt: Iso;
  updatedAt: Iso;
  version: number;
};

export type LimitSetStatus = 'draft' | 'pending' | 'approved' | 'rejected' | 'superseded' | 'retired';

export const LIMIT_STATUS_LABELS: Record<LimitSetStatus, string> = {
  draft: 'Draft',
  pending: 'Awaiting approval',
  approved: 'Approved',
  rejected: 'Rejected',
  superseded: 'Superseded',
  retired: 'Retired',
};

/** One version of a QC-defined limit set. Approved versions are never edited. */
export type LimitSet = {
  id: string;
  /** Shared by every version of the same set, e.g. LS-0004. */
  code: string;
  versionNo: number;
  stage: Stage;
  section: string;
  standard: string;
  revision: string;
  clause: string;
  status: LimitSetStatus;
  notes: string;
  checks: Check[];
  createdBy: string;
  createdByName: string;
  createdAt: Iso;
  submittedByName: string;
  submittedAt: Iso | null;
  /** The QC Manager who approved, rejected or retired this version. */
  decidedBy: string | null;
  decidedByName: string;
  decidedAt: Iso | null;
  decisionNote: string;
  /** The version this one replaces. */
  supersedesId: string | null;
  updatedAt: Iso;
  version: number;
};

// ---------------------------------------------------------------- production plans

export type PlanStatus = 'planned' | 'rolling' | 'completed' | 'cancelled';

export const PLAN_STATUS_LABELS: Record<PlanStatus, string> = {
  planned: 'Planned',
  rolling: 'Rolling',
  completed: 'Completed',
  cancelled: 'Cancelled',
};

export type PlanLine = {
  id: string;
  lineNo: number;
  section: string;
  grade: string;
  heat: string;
  blooms: number;
};

export type Plan = {
  id: string;
  planNo: string;
  date: IsoDate;
  shift: string;
  preparedBy: string;
  remarks: string;
  status: PlanStatus;
  lines: PlanLine[];
  createdBy: string;
  createdAt: Iso;
  updatedAt: Iso;
  version: number;
};

// ---------------------------------------------------------------- inspections

export type RecordedDefect = {
  id: string;
  name: string;
  unit: string;
  value: number | null;
};

export type Measurement = Check & {
  /** The reading as entered; blank when not measured. */
  actual: string;
  status: string;
};

export type InspectionPiece = {
  /** Row key in the database. */
  pk: string;
  /** Cut piece ID (final) or hot-saw sample ID (hot). */
  id: string;
  /** Parent rolled-bar ID (final). */
  bar: string;
  surface: string;
  decision: string;
  reason: string;
  remarks: string;
  defect: RecordedDefect | null;
  measurements: Measurement[];
  /** Set once a QC Manager has corrected the decision; holds the inspector's original. */
  originalDecision: string | null;
};

export type DispositionCount = {
  pk: string;
  decision: string;
  bundles: number;
  pieces: number;
  remarks: string;
  defect: RecordedDefect | null;
  originalDecision: string | null;
};

/** The limits an entry was judged against, frozen at the moment of saving. */
export type LimitSnapshot = {
  id: string;
  source: 'standard' | 'qc';
  standard: string;
  revision: string;
  clause: string;
  verified: string;
  channel?: boolean;
  astm?: boolean;
  code?: string;
  versionNo?: number;
};

export type AlertStatus = 'none' | 'open' | 'acknowledged' | 'closed';
export type ReviewStatus = 'submitted' | 'reviewed';

export type Inspection = {
  id: string;
  /** Running number: HS-000123 (hot-saw profile) or FI-000045 (final inspection). */
  recordNo: string;
  stage: Stage;

  planId: string | null;
  planNo: string;
  /** 1-based line of the rolling plan ('' when not linked to a plan). */
  planLine: string;

  date: IsoDate;
  shift: string;
  inspectionTime: ClockTime;
  location: string;
  inspector: string;
  inspectorId: string;
  heat: string;
  section: string;
  grade: string;
  instruments: string;

  // Hot-saw profile
  reportNo: string;
  bloom: string;
  sample: string;
  raiseAlert: boolean;
  basis: string;
  feedback: string;
  recipient: string;
  feedbackTime: string;

  // Final piece inspection
  entryMode: EntryMode | '';
  bundle: string;
  sampling: string;
  inspectedPieces: number | null;
  ordered: string;
  lengthMode: string;
  /** Hot-saw records (ids) whose alerts this entry cross-checked. */
  profileAlerts: string[];
  alertReview: string;
  total: number | null;

  limits: LimitSnapshot | null;
  pieces: InspectionPiece[];
  /** Present for entries made as totals by decision. */
  counts: DispositionCount[] | null;

  // Alert and feedback follow-up (hot-saw records)
  hasIssue: boolean;
  issueText: string;
  alertStatus: AlertStatus;
  ackByName: string;
  ackAt: Iso | null;
  ackNote: string;
  closedByName: string;
  closedAt: Iso | null;
  closeNote: string;

  // QC Manager review
  reviewStatus: ReviewStatus;
  reviewedByName: string;
  reviewedAt: Iso | null;
  reviewNote: string;
  /** Number of decision corrections recorded against this entry. */
  correctionCount: number;

  submittedBy: string;
  savedAt: Iso;
  /** Key the browser attaches to a save so a retried request cannot store the entry twice. */
  clientRef: string;
};

export type DecisionCorrection = {
  id: string;
  inspectionId: string;
  piecePk: string | null;
  countPk: string | null;
  /** Piece ID or decision row the correction applies to. */
  target: string;
  oldDecision: string;
  newDecision: string;
  oldReason: string;
  newReason: string;
  oldRemarks: string;
  newRemarks: string;
  correctionReason: string;
  correctedBy: string;
  correctedByName: string;
  correctedAt: Iso;
};

// ---------------------------------------------------------------- audit

export type AuditAction =
  | 'create'
  | 'update'
  | 'delete'
  | 'login'
  | 'logout'
  | 'login_failed'
  | 'lockout'
  | 'password_change'
  | 'password_reset'
  | 'approve'
  | 'reject'
  | 'submit'
  | 'retire'
  | 'correct'
  | 'review'
  | 'acknowledge'
  | 'close'
  | 'export';

export const AUDIT_ACTION_LABELS: Record<AuditAction, string> = {
  create: 'Created',
  update: 'Modified',
  delete: 'Deleted',
  login: 'Signed in',
  logout: 'Signed out',
  login_failed: 'Failed sign-in',
  lockout: 'Account locked',
  password_change: 'Password changed',
  password_reset: 'Password reset',
  approve: 'Approved',
  reject: 'Rejected',
  submit: 'Submitted for approval',
  retire: 'Retired',
  correct: 'Decision corrected',
  review: 'Reviewed',
  acknowledge: 'Acknowledged',
  close: 'Closed',
  export: 'Exported',
};

export type AuditEntry = {
  id: string;
  at: Iso;
  userId: string | null;
  username: string;
  userName: string;
  role: string;
  action: AuditAction;
  /** Kind of record: user, plan, inspection, limit_set, section, grade, defect, settings, session. */
  entityType: string;
  entityId: string;
  /** Human-readable identifier of the record: plan number, record number, username. */
  entityLabel: string;
  summary: string;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  ip: string;
};

export type BackupRun = {
  id: string;
  startedAt: Iso;
  finishedAt: Iso | null;
  fileName: string;
  sizeBytes: number | null;
  status: 'ok' | 'failed' | 'running';
  message: string;
};
