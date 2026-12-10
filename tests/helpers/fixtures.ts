/**
 * Sample records for the storage contract tests.
 *
 * Inspections are built with the domain's own prepareInspection, so they have
 * exactly the shape the services store: limits with and without nominal values,
 * optional and informational characteristics, length and straightness rules.
 */
import { catalogueShape } from '@/domain/catalogue';
import { STANDARD_DEFECTS } from '@/domain/constants';
import { prepareInspection, type InspectionInput, type PieceInput, type PreparedInspection } from '@/domain/inspection';
import { standardProfile } from '@/domain/limits';
import type {
  AuditEntry,
  BackupRun,
  DecisionCorrection,
  Defect,
  Grade,
  Inspection,
  LimitSet,
  Plan,
  Section,
  Session,
  UserRecord,
} from '@/domain/types';

let counter = 0;

/** A fresh identifier: unique for the whole test run. */
export const uid = (prefix: string): string => `${prefix}-${String((counter += 1)).padStart(5, '0')}`;

/** A timestamp the given number of minutes after 2026-12-10 06:00 UTC. */
export const at = (minutes = 0): string =>
  new Date(Date.parse('2026-12-10T06:00:00.000Z') + Math.round(minutes * 60_000)).toISOString();

export function makeUser(overrides: Partial<UserRecord> = {}): UserRecord {
  const id = uid('user');
  return {
    id,
    username: id,
    fullName: 'Deepa Nair',
    initials: 'DN',
    role: 'inspector',
    active: true,
    mustChangePassword: false,
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: null,
    passwordChangedAt: at(),
    createdAt: at(),
    updatedAt: at(),
    version: 1,
    passwordHash: 'scrypt$65536$8$2$c2FsdA==$aGFzaA==',
    ...overrides,
  };
}

export function makeSection(overrides: Partial<Section> = {}): Section {
  const id = uid('section');
  return {
    id,
    designation: `IPE X ${id}`,
    family: 'IPE',
    catalogue: 'msm',
    tableCode: 1,
    dims: [200, 100, 5.6, 8.5, 22.4],
    reference: 'EN 10365 Table 1',
    active: true,
    createdByName: 'System',
    createdAt: at(),
    updatedAt: at(),
    version: 1,
    ...overrides,
  };
}

export function makeGrade(overrides: Partial<Grade> = {}): Grade {
  const id = uid('grade');
  return {
    id,
    name: `S275JR ${id}`,
    standard: 'EN 10025-2',
    yieldMin: 275,
    tensileMin: 410,
    tensileMax: 560,
    notes: '',
    active: true,
    createdAt: at(),
    updatedAt: at(),
    version: 1,
    ...overrides,
  };
}

export function makeDefect(overrides: Partial<Defect> = {}): Defect {
  const id = uid('defect');
  return {
    id,
    name: `Lap ${id}`,
    unit: 'mm',
    category: 'Surface',
    builtin: false,
    active: true,
    createdAt: at(),
    updatedAt: at(),
    version: 1,
    ...overrides,
  };
}

export function makeLimitSet(overrides: Partial<LimitSet> = {}): LimitSet {
  const id = uid('limits');
  return {
    id,
    code: `LS-${id}`,
    versionNo: 1,
    stage: 'final',
    section: 'IPE 200',
    standard: 'Customer drawing AJ-118',
    revision: 'Rev C',
    clause: 'Sheet 2',
    status: 'draft',
    notes: 'Tighter depth for order 4411',
    // Every shape a characteristic can take: blank and missing limits, flags, rates.
    checks: [
      { name: 'Section depth', unit: 'mm', nominal: 200, min: 198.5, max: 203 },
      { name: 'Flange width', unit: 'mm', nominal: null, min: 99.25, max: null },
      { name: 'Straightness', unit: 'mm', max: 12 },
      { name: 'Mass per metre', unit: 'kg/m', nominal: null, optional: true, informational: true },
      { name: 'Cut length', unit: 'mm', length: true },
      { name: 'Sweep', unit: 'mm', rate: null },
      { name: 'Camber', unit: 'mm', rate: 0.0015, profileBase: 'Straightness' },
      { name: 'Twist', unit: 'mm', nominal: 0, min: 0, max: 0.1, optional: false },
    ],
    createdBy: 'user-author',
    createdByName: 'Deepa Nair',
    createdAt: at(),
    submittedByName: '',
    submittedAt: null,
    decidedBy: null,
    decidedByName: '',
    decidedAt: null,
    decisionNote: '',
    supersedesId: null,
    updatedAt: at(),
    version: 1,
    ...overrides,
  };
}

export function makePlan(overrides: Partial<Plan> = {}): Plan {
  const id = uid('plan');
  return {
    id,
    planNo: `RP-${id}`,
    date: '2026-12-10',
    shift: 'A',
    preparedBy: 'Salim Al Balushi',
    remarks: '',
    status: 'planned',
    lines: [
      { id: uid('line'), lineNo: 1, section: 'IPE 200', grade: 'S275JR', heat: 'H24871', blooms: 40 },
      { id: uid('line'), lineNo: 2, section: 'UPN 200', grade: 'S355JR', heat: '', blooms: 25 },
    ],
    createdBy: 'user-planner',
    createdAt: at(),
    updatedAt: at(),
    version: 1,
    ...overrides,
  };
}

// ---------------------------------------------------------------- inspections

const DEFECTS = STANDARD_DEFECTS.map(({ id, name, unit }) => ({ id, name, unit }));
const INSPECTOR = { id: 'user-inspector', name: 'Deepa Nair', username: 'deepa' };

/** Readings for IPE 200 at the hot saw, all inside EN 10034 limits. */
export const IPE200_HOT: Record<string, string> = {
  'Section depth': '200.4',
  'Flange width — DS': '100.2',
  'Flange width — OS': '100.1',
  'Web thickness': '5.7',
  'Flange thickness — DS top': '8.6',
  'Flange thickness — DS bottom': '8.5',
  'Flange thickness — OS top': '8.4',
  'Flange thickness — OS bottom': '8.5',
  'Out of square': '0.6',
  'Web off-centre': '1.1',
  'Mass per metre': '22.6',
};

export const IPE200_FINAL: Record<string, string> = {
  'Cut length': '12010',
  'Straightness qxx': '6',
  'Straightness qyy': '4',
  'Out of square': '0.5',
  'Web off-centre': '1.0',
};

let recordNumber = 0;

/** Adds what the service adds when it stores an entry: keys, record number, follow-up state. */
function complete(prepared: PreparedInspection, overrides: Partial<Inspection>): Inspection {
  const { pieces, counts, ...rest } = prepared;
  const fields: Record<string, unknown> = { ...rest };
  delete fields.planLineId;
  delete fields.limitSetId;
  recordNumber += 1;
  return {
    ...(fields as Omit<PreparedInspection, 'planLineId' | 'limitSetId' | 'pieces' | 'counts'>),
    id: uid('inspection'),
    recordNo: `${prepared.stage === 'hot' ? 'HS' : 'FI'}-${String(recordNumber).padStart(6, '0')}`,
    pieces: pieces.map((piece) => ({ ...piece, pk: uid('piece'), originalDecision: null })),
    counts: counts?.map((row) => ({ ...row, pk: uid('count'), originalDecision: null })) ?? null,
    alertStatus: prepared.hasIssue ? 'open' : 'none',
    ackByName: '',
    ackAt: null,
    ackNote: '',
    closedByName: '',
    closedAt: null,
    closeNote: '',
    reviewStatus: 'submitted',
    reviewedByName: '',
    reviewedAt: null,
    reviewNote: '',
    correctionCount: 0,
    savedAt: at(recordNumber),
    clientRef: '',
    ...overrides,
  };
}

type Options = {
  /** Changes to what the inspector entered. */
  input?: Partial<InspectionInput>;
  /** Changes to the stored record (identifiers, time saved, follow-up state). */
  record?: Partial<Inspection>;
  /** Hot-saw records this final entry cross-checks. */
  alerts?: Pick<Inspection, 'id'>[];
};

function build(plan: Plan, input: InspectionInput, options: Options): Inspection {
  const merged = { ...input, ...options.input };
  const line = plan.lines[Number(merged.planLine) - 1];
  const shape = catalogueShape(line?.section ?? '');
  const prepared = prepareInspection(merged, {
    plan,
    shape,
    limit: merged.limitSetId ? standardProfile(shape, merged.stage) : null,
    defects: DEFECTS,
    activeAlerts: options.alerts ?? [],
    inspector: INSPECTOR,
  });
  return complete(prepared, options.record ?? {});
}

/** A hot-saw profile check on line 1 of the plan, everything within limits. */
export function hotInspection(plan: Plan, options: Options & { piece?: Partial<PieceInput> } = {}): Inspection {
  return build(
    plan,
    {
      stage: 'hot',
      planNo: plan.planNo,
      planLine: 1,
      date: '2026-12-10',
      shift: 'A',
      inspectionTime: '10:15',
      location: 'Hot saw',
      heat: 'H24871',
      limitSetId: 'en-default',
      reportNo: 'PR-0101',
      bloom: 'BL-0007',
      sample: 'HS-S-01',
      basis: 'Cooled sample',
      instruments: 'VC-014',
      feedback: 'Profile within limits; no adjustment requested.',
      recipient: 'Shift foreman',
      feedbackTime: '10:25',
      pieces: [{ surface: 'Acceptable', decision: 'Prime', values: IPE200_HOT, ...options.piece }],
    },
    options,
  );
}

/** A hot-saw check that found an oversize depth and a surface defect: raises an alert. */
export function hotIssue(plan: Plan, options: Options = {}): Inspection {
  return hotInspection(plan, {
    ...options,
    piece: {
      surface: 'Defect found',
      decision: 'Hold',
      reason: 'Measurements incomplete',
      remarks: 'Depth oversize at DS; roll gap to be checked',
      defectId: 'camber',
      defectValue: 3.5,
      values: { ...IPE200_HOT, 'Section depth': '205.2' },
    },
  });
}

export const finalPiece = (n: number, overrides: Partial<PieceInput> = {}): PieceInput => ({
  id: `P-${String(n).padStart(3, '0')}`,
  bar: 'BAR-0007-A',
  surface: 'Acceptable',
  decision: 'Prime',
  values: IPE200_FINAL,
  ...overrides,
});

/** A piece-by-piece final inspection of two cut pieces, the second sent for refinishing. */
export function finalInspection(plan: Plan, options: Options = {}): Inspection {
  return build(
    plan,
    {
      stage: 'final',
      planNo: plan.planNo,
      planLine: 1,
      date: '2026-12-10',
      shift: 'A',
      inspectionTime: '14:40',
      location: 'Cold saw',
      heat: 'H24871',
      limitSetId: 'en-default',
      entryMode: 'detail',
      bundle: 'BDL-551',
      bloom: 'BL-0007',
      sampling: 'Random sampling',
      ordered: '12000',
      lengthMode: 'symmetric',
      instruments: 'TP-03',
      alertReview: options.alerts?.length ? 'Depth re-measured on both pieces: within limits.' : '',
      total: 2,
      pieces: [
        finalPiece(1),
        finalPiece(2, {
          bar: 'BAR-0007-B',
          surface: 'Defect found',
          decision: 'Refinish',
          reason: 'Re-straighten for sweep or camber',
          remarks: 'Sweep over the last 3 m',
          defectId: 'sweep',
          defectValue: 14.5,
          values: { ...IPE200_FINAL, 'Straightness qxx': '21' },
        }),
      ],
    },
    options,
  );
}

/** A final inspection entered as bundle and piece totals by decision. */
export function totalsInspection(plan: Plan, options: Options = {}): Inspection {
  return build(
    plan,
    {
      stage: 'final',
      planNo: plan.planNo,
      planLine: 1,
      date: '2026-12-11',
      shift: 'B',
      inspectionTime: '22:05',
      location: 'Bundling / dispatch',
      heat: 'H24871',
      limitSetId: 'en-default',
      entryMode: 'both',
      bundle: 'BDL-560 to BDL-566',
      sampling: 'Continuous check after issue',
      inspectedPieces: 30,
      counts: [
        { decision: 'Prime', bundles: 5, pieces: 220 },
        { decision: 'Refinish', bundles: 1, pieces: 18, remarks: 'Sweep', defectId: 'sweep', defectValue: 16 },
        { decision: 'Hold', bundles: 0, pieces: 4, remarks: 'Awaiting re-measurement' },
      ],
    },
    options,
  );
}

// ---------------------------------------------------------------- other records

export function makeCorrection(inspection: Inspection, overrides: Partial<DecisionCorrection> = {}): DecisionCorrection {
  const piece = inspection.pieces[0];
  return {
    id: uid('correction'),
    inspectionId: inspection.id,
    piecePk: piece?.pk ?? null,
    countPk: null,
    target: piece?.id ?? 'Totals by decision',
    oldDecision: 'Prime',
    newDecision: 'Non Prime',
    oldReason: '',
    newReason: 'Section height outside limits',
    oldRemarks: '',
    newRemarks: 'Re-measured by QC Manager',
    correctionReason: 'Gauge found out of calibration',
    correctedBy: 'user-manager',
    correctedByName: 'Fatma Al Hinai',
    correctedAt: at(120),
    ...overrides,
  };
}

export function makeAudit(overrides: Partial<AuditEntry> = {}): AuditEntry {
  return {
    id: uid('audit'),
    at: at(),
    userId: 'user-manager',
    username: 'fatma',
    userName: 'Fatma Al Hinai',
    role: 'qc_manager',
    action: 'update',
    entityType: 'plan',
    entityId: 'plan-1',
    entityLabel: 'RP-2026-101',
    summary: 'Changed remarks',
    before: { remarks: '' },
    after: { remarks: 'Roll change at 14:00' },
    ip: '10.0.0.7',
    ...overrides,
  };
}

export function makeSession(userId: string, overrides: Partial<Session> = {}): Session {
  const id = uid('session');
  return {
    id,
    tokenHash: `hash-of-${id}`,
    userId,
    createdAt: at(),
    lastSeenAt: at(),
    expiresAt: at(12 * 60),
    ip: '10.0.0.7',
    userAgent: 'vitest',
    revokedAt: null,
    ...overrides,
  };
}

export function makeBackup(overrides: Partial<BackupRun> = {}): BackupRun {
  const id = uid('backup');
  return {
    id,
    startedAt: at(),
    finishedAt: at(2),
    fileName: `qc-${id}.dump`,
    sizeBytes: 5_368_709_120,
    status: 'ok',
    message: '',
    ...overrides,
  };
}
