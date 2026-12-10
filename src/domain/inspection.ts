/**
 * Turns what an inspector entered into an inspection record.
 *
 * The rules follow the save step of the QC team's prototype (R5) one for one,
 * with the same wording, so the browser can warn early and the server can
 * refuse anything a browser let through. Nothing here touches the database.
 */
import {
  DECISIONS,
  ENTRY_MODES,
  MAX_PIECES_PER_ENTRY,
  MEASUREMENT_BASES,
  PRIME_STATUSES,
  SAMPLING_MODES,
  STANDARD_LIMIT_ID,
  STATUS,
  SURFACE_CONDITIONS,
  reasonsFor,
  type EntryMode,
  type Stage,
} from './constants';
import type { SectionShape } from './catalogue';
import { assess, effectiveCheck, lengthModeOptions, visibleChecks, type LimitProfile } from './limits';
import type {
  Defect,
  DispositionCount,
  Inspection,
  InspectionPiece,
  LimitSnapshot,
  Measurement,
  Plan,
  PlanLine,
  RecordedDefect,
} from './types';
import { isClockTime, isIsoDate, isNumber, isPositiveCount, traceKey, trimmed, unique } from './util';

export class ValidationError extends Error {
  readonly field?: string;
  constructor(message: string, field?: string) {
    super(message);
    this.name = 'ValidationError';
    this.field = field;
  }
}

export type PieceInput = {
  id?: string;
  bar?: string;
  surface?: string;
  decision?: string;
  reason?: string;
  remarks?: string;
  defectId?: string;
  defectValue?: string | number | null;
  /** Readings by characteristic name, exactly as typed. */
  values?: Record<string, string | number | null | undefined>;
};

export type CountInput = {
  decision: string;
  bundles?: number | string | null;
  pieces?: number | string | null;
  remarks?: string;
  defectId?: string;
  defectValue?: string | number | null;
};

export type InspectionInput = {
  stage: Stage;
  planNo?: string;
  /** 1-based line of the selected rolling plan. */
  planLine?: string | number;
  date?: string;
  shift?: string;
  inspectionTime?: string;
  location?: string;
  heat?: string;
  section?: string;
  grade?: string;
  instruments?: string;
  /** '' = limits pending, 'en-default' = supplied standard, otherwise a QC limit set id. */
  limitSetId?: string;

  reportNo?: string;
  bloom?: string;
  sample?: string;
  raiseAlert?: boolean;
  basis?: string;
  feedback?: string;
  recipient?: string;
  feedbackTime?: string;

  entryMode?: EntryMode;
  bundle?: string;
  sampling?: string;
  inspectedPieces?: number | string | null;
  ordered?: number | string | null;
  lengthMode?: string;
  alertReview?: string;
  /** "Total cut pieces" as typed; must equal the number of piece rows. */
  total?: number | string | null;

  pieces?: PieceInput[];
  counts?: CountInput[];
};

export type PrepareContext = {
  /** The rolling plan named by `planNo`, when it exists. */
  plan: Plan | null;
  /** Geometry of the section being inspected (after the plan line is applied). */
  shape: SectionShape | null;
  /** The limit set named by `limitSetId`, resolved and approved; null = limits pending. */
  limit: LimitProfile | null;
  /** Active defects. */
  defects: Pick<Defect, 'id' | 'name' | 'unit'>[];
  /** Open hot-saw alerts matching this entry (final inspection only). */
  activeAlerts: Pick<Inspection, 'id'>[];
  inspector: { id: string; name: string; username: string };
};

/** A record ready to be stored: everything except the keys the database assigns. */
export type PreparedInspection = Omit<
  Inspection,
  | 'id'
  | 'recordNo'
  | 'savedAt'
  | 'clientRef'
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
  | 'pieces'
  | 'counts'
> & {
  planLineId: string | null;
  limitSetId: string | null;
  pieces: Omit<InspectionPiece, 'pk' | 'originalDecision'>[];
  counts: Omit<DispositionCount, 'pk' | 'originalDecision'>[] | null;
};

/** The plan line a 1-based selection points at. */
export function planLineAt(plan: Plan | null, planLine: unknown): PlanLine | null {
  if (!plan || !isNumber(planLine)) return null;
  return plan.lines[Number(planLine) - 1] ?? null;
}

/** The defect picked on a row, with the measured value where one was entered. */
export function readDefect(
  defects: PrepareContext['defects'],
  defectId: unknown,
  defectValue: unknown,
): RecordedDefect | null {
  const chosen = defects.find((d) => d.id === trimmed(defectId));
  if (!chosen) return null;
  return { id: chosen.id, name: chosen.name, unit: chosen.unit, value: isNumber(defectValue) ? Number(defectValue) : null };
}

/** Refinish needs a named defect and its measured value. */
function checkedDefect(defect: RecordedDefect | null, decision: string): RecordedDefect | null {
  if (decision === 'Refinish' && (!defect || !isNumber(defect.value))) {
    throw new ValidationError('Select a defect and enter its measured value for every Refinish entry.');
  }
  if (defect && isNumber(defect.value) && !defect.unit) {
    return { ...defect, unit: decision === 'Refinish' ? 'mm' : '' };
  }
  return defect;
}

/** "Sweep · 12 mm" */
export function defectText(defect: RecordedDefect | null | undefined): string {
  return defect
    ? [defect.name, isNumber(defect.value) ? [defect.value, defect.unit].filter(Boolean).join(' ') : '']
        .filter(Boolean)
        .join(' · ')
    : '';
}

type IssueSource = {
  stage: string;
  raiseAlert?: boolean;
  feedback?: string;
  pieces: Array<{
    defect: RecordedDefect | null;
    surface: string;
    decision: string;
    reason?: string;
    remarks?: string;
    measurements: Array<Pick<Measurement, 'name' | 'actual' | 'unit' | 'min' | 'max' | 'status'>>;
  }>;
};

/** A hot-saw record that final inspection must follow up. */
export function hasProfileIssue(record: IssueSource): boolean {
  return (
    record.stage === 'hot' &&
    (Boolean(record.raiseAlert) ||
      record.pieces.some(
        (p) =>
          Boolean(p.defect) ||
          p.surface === 'Defect found' ||
          (Boolean(p.decision) && p.decision !== 'Prime') ||
          p.measurements.some((m) => m.status === STATUS.outside),
      ))
  );
}

/** One line describing what was found, shown on alerts and reports. */
export function alertIssue(record: IssueSource): string {
  const info = record.pieces.flatMap((p) => [
    defectText(p.defect),
    ...p.measurements
      .filter((m) => m.status === STATUS.outside)
      .map(
        (m) =>
          `${m.name} ${m.actual} ${m.unit} (limits ${isNumber(m.min) ? m.min : '—'} to ${isNumber(m.max) ? m.max : '—'})`,
      ),
    p.reason,
    p.remarks,
  ]);
  return unique(info.filter(Boolean)).join(' · ') || record.feedback || 'Review profile inspection';
}

export type AlertContext = { planNo?: string; section?: string; grade?: string; heat?: string; bloom?: string };

/** True when a hot-saw alert belongs to the material a final inspector is looking at. */
export function alertMatches(
  record: Pick<Inspection, 'planNo' | 'section' | 'grade' | 'heat' | 'bloom'>,
  context: AlertContext,
): boolean {
  if (!context.planNo || !context.section) return false;
  return (
    traceKey(record.planNo) === traceKey(context.planNo) &&
    traceKey(record.section) === traceKey(context.section) &&
    (!context.grade || traceKey(record.grade) === traceKey(context.grade)) &&
    (!context.heat ||
      !record.heat ||
      traceKey(record.heat) === traceKey(context.heat) ||
      (Boolean(context.bloom) && traceKey(record.bloom) === traceKey(context.bloom)))
  );
}

function required(value: unknown, message: string, field: string): string {
  const text = trimmed(value);
  if (!text) throw new ValidationError(message, field);
  return text;
}

/**
 * Validates an entry and builds the record. Throws ValidationError with the
 * first problem found, in the order an inspector works down the form.
 */
export function prepareInspection(input: InspectionInput, ctx: PrepareContext): PreparedInspection {
  const stage = input.stage;
  if (stage !== 'hot' && stage !== 'final') throw new ValidationError('Unknown inspection stage.', 'stage');
  const final = stage === 'final';

  // ---- campaign and traceability -------------------------------------------
  const planNo = trimmed(input.planNo);
  if (final && !planNo) throw new ValidationError('Select the campaign you are inspecting.', 'planNo');
  if (planNo && !ctx.plan) throw new ValidationError('The selected rolling plan no longer exists. Reload and select the campaign again.', 'planNo');
  if (ctx.plan?.status === 'cancelled') throw new ValidationError('This rolling plan is cancelled. Select another campaign.', 'planNo');
  const line = planNo ? planLineAt(ctx.plan, input.planLine) : null;

  const section = line?.section || trimmed(input.section);
  const grade = line?.grade || trimmed(input.grade);
  if (!section || !grade || ((final || planNo) && !line)) {
    throw new ValidationError('Select a section and grade or choose a line from the rolling plan.', planNo ? 'planLine' : 'section');
  }

  const date = trimmed(input.date);
  if (!isIsoDate(date)) throw new ValidationError('Enter the inspection date.', 'date');
  const shift = required(input.shift, 'Select the shift.', 'shift');
  const inspectionTime = trimmed(input.inspectionTime);
  if (!isClockTime(inspectionTime)) throw new ValidationError('Enter the inspection time.', 'inspectionTime');
  const location = required(input.location, 'Select the inspection location.', 'location');
  const heat = required(input.heat, 'Enter the heat number.', 'heat');

  const entryMode: EntryMode = final ? (input.entryMode ?? 'detail') : 'detail';
  if (!Object.hasOwn(ENTRY_MODES, entryMode)) throw new ValidationError('Select how this final inspection is entered.', 'entryMode');
  const summary = final && entryMode !== 'detail';

  let bloom = trimmed(input.bloom);
  let sample = '';
  let basis = '';
  let feedback = '';
  if (!final) {
    bloom = required(input.bloom, 'Enter the bloom ID.', 'bloom');
    sample = required(input.sample, 'Enter the hot-saw sample ID.', 'sample');
    basis = trimmed(input.basis);
    if (!(MEASUREMENT_BASES as readonly string[]).includes(basis)) {
      throw new ValidationError('Select the measurement basis.', 'basis');
    }
    feedback = required(input.feedback, 'Enter the finding or adjustment requested from Production.', 'feedback');
  }
  const feedbackTime = trimmed(input.feedbackTime);
  if (feedbackTime && !isClockTime(feedbackTime)) throw new ValidationError('Enter the time communicated as HH:MM.', 'feedbackTime');

  const active = ctx.limit;
  const ordered = trimmed(input.ordered);
  let lengthMode = '';
  if (final && !summary) {
    if (!isNumber(ordered) || Number(ordered) < 1) {
      throw new ValidationError('Enter the ordered cut length in millimetres.', 'ordered');
    }
    const allowed = lengthModeOptions(active).map(([value]) => value);
    lengthMode = trimmed(input.lengthMode);
    if (lengthMode && !allowed.includes(lengthMode)) lengthMode = '';
    if (active?.id === STANDARD_LIMIT_ID && !lengthMode) {
      throw new ValidationError('Select the length tolerance basis for this order.', 'lengthMode');
    }
  }

  // ---- pieces or totals -----------------------------------------------------
  const piecesIn = summary ? [] : (input.pieces ?? []);
  if (!summary && piecesIn.length === 0) throw new ValidationError('Enter at least one piece.', 'pieces');
  if (!final && piecesIn.length !== 1) throw new ValidationError('A hot-saw profile entry records one sample.', 'pieces');
  if (piecesIn.length > MAX_PIECES_PER_ENTRY) {
    throw new ValidationError(`An entry holds at most ${MAX_PIECES_PER_ENTRY} pieces. Split the bundle into several entries.`, 'total');
  }

  const sampling = final ? trimmed(input.sampling) : '';
  let inspectedPieces: number | null = null;
  let profileAlerts: string[] = [];
  const alertReview = final ? trimmed(input.alertReview) : '';
  if (final) {
    inspectedPieces = summary ? Number(input.inspectedPieces) : piecesIn.length;
    if (!isPositiveCount(inspectedPieces) || !(SAMPLING_MODES as readonly string[]).includes(sampling)) {
      throw new ValidationError('Enter the sampling basis and number of pieces physically inspected.', summary ? 'inspectedPieces' : 'sampling');
    }
    profileAlerts = ctx.activeAlerts.map((r) => r.id);
    if (profileAlerts.length && !alertReview) {
      throw new ValidationError('Review the profile alerts and record your cross-check outcome before saving.', 'alertReview');
    }
  }

  let counts: PreparedInspection['counts'] = null;
  if (summary) {
    const rows = (input.counts ?? [])
      .map((row) => ({
        decision: trimmed(row.decision),
        bundles: entryMode === 'pieces' ? 0 : Number(row.bundles ?? 0),
        pieces: entryMode === 'bundles' ? 0 : Number(row.pieces ?? 0),
        remarks: trimmed(row.remarks),
        defect: readDefect(ctx.defects, row.defectId, row.defectValue),
      }))
      .filter((row) => row.bundles !== 0 || row.pieces !== 0);
    if (
      !rows.length ||
      rows.some((r) => [r.bundles, r.pieces].some((n) => n !== 0 && !isPositiveCount(n))) ||
      rows.some((r) => !(DECISIONS as readonly string[]).includes(r.decision)) ||
      new Set(rows.map((r) => r.decision)).size !== rows.length
    ) {
      throw new ValidationError('Enter whole bundle or piece counts by decision.', 'counts');
    }
    if (entryMode === 'both' && (!rows.some((r) => r.bundles) || !rows.some((r) => r.pieces))) {
      throw new ValidationError('Enter at least one bundle and one piece, or select a single-unit entry mode.', 'counts');
    }
    for (const row of rows) row.defect = checkedDefect(row.defect, row.decision);
    if (rows.some((r) => r.decision !== 'Prime' && !r.remarks)) {
      throw new ValidationError('Enter a reason or remark for each non-Prime disposition.', 'counts');
    }
    counts = rows;
  }

  if (final && !summary) {
    if (Number(input.total ?? piecesIn.length) !== piecesIn.length) {
      throw new ValidationError('Set the piece rows from the total before saving.', 'total');
    }
    if (piecesIn.some((p) => !trimmed(p.id) || !trimmed(p.bar))) {
      throw new ValidationError('Enter the cut piece ID and the parent rolled-bar ID for every piece.', 'pieces');
    }
    if (new Set(piecesIn.map((p) => traceKey(p.id))).size !== piecesIn.length) {
      throw new ValidationError('Each cut piece needs a unique ID within this entry.', 'pieces');
    }
  }

  const checks = visibleChecks(stage, active, ctx.shape);
  const pieces: PreparedInspection['pieces'] = piecesIn.map((p, index) => {
    const subject = final ? `Piece ${index + 1}` : 'Sample';
    const values = p.values ?? {};
    for (const check of checks) {
      const value = values[check.name];
      if (trimmed(value) !== '' && !isNumber(value)) {
        throw new ValidationError(`${subject}: ${check.name} must be a number.`, 'pieces');
      }
    }
    const surface = trimmed(p.surface);
    if (!(SURFACE_CONDITIONS as readonly string[]).includes(surface)) {
      throw new ValidationError(`${subject}: select the surface condition.`, 'pieces');
    }
    const decision = trimmed(p.decision);
    if (!(DECISIONS as readonly string[]).includes(decision)) {
      throw new ValidationError(`${subject}: select the inspector decision.`, 'pieces');
    }
    const reason = trimmed(p.reason);
    const remarks = trimmed(p.remarks);
    const defect = checkedDefect(readDefect(ctx.defects, p.defectId, p.defectValue), decision);
    const measurements: Measurement[] = checks.map((c) => {
      const limit = effectiveCheck(c, values, ordered, lengthMode);
      const actual = trimmed(values[c.name]);
      return { ...limit, actual, status: assess(actual, limit, { stage, basis, active }) };
    });
    if (decision !== 'Prime' && !reasonsFor(decision).includes(reason)) {
      throw new ValidationError('Select a reason for every non-Prime disposition.', 'pieces');
    }
    if (reason === 'Other' && !remarks) throw new ValidationError('Enter inspector remarks for Other.', 'pieces');
    if (decision !== 'Hold' && (surface === 'Pending' || measurements.some((c) => c.status === STATUS.pending))) {
      throw new ValidationError(
        `${subject} has pending physical checks. Complete the checks or record Hold with a reason.`,
        'pieces',
      );
    }
    if (
      decision === 'Prime' &&
      (!active || surface !== 'Acceptable' || measurements.some((c) => !PRIME_STATUSES.includes(c.status)))
    ) {
      throw new ValidationError(
        `${subject} needs verified limits, all measurements within limits and acceptable surface condition for Prime.`,
        'pieces',
      );
    }
    return {
      id: final ? trimmed(p.id) : sample,
      bar: final ? trimmed(p.bar) : '',
      surface,
      decision,
      reason: decision === 'Prime' ? '' : reason,
      remarks,
      defect,
      measurements,
    };
  });

  const limits: LimitSnapshot | null =
    summary || !active
      ? null
      : {
          id: active.id,
          source: active.source,
          standard: active.standard,
          revision: active.revision,
          clause: active.clause,
          verified: active.verified,
          ...(active.channel ? { channel: true } : {}),
          ...(active.astm ? { astm: true } : {}),
          ...(active.code ? { code: active.code, versionNo: active.versionNo } : {}),
        };

  const record: PreparedInspection = {
    stage,
    planId: ctx.plan && planNo ? ctx.plan.id : null,
    planNo: ctx.plan && planNo ? ctx.plan.planNo : '',
    planLine: line ? String(line.lineNo) : '',
    planLineId: line?.id ?? null,
    date,
    shift,
    inspectionTime,
    location,
    inspector: ctx.inspector.name,
    inspectorId: ctx.inspector.id,
    heat,
    section,
    grade,
    instruments: trimmed(input.instruments),
    reportNo: final ? '' : trimmed(input.reportNo),
    bloom,
    sample,
    raiseAlert: !final && Boolean(input.raiseAlert),
    basis,
    feedback,
    recipient: final ? '' : trimmed(input.recipient),
    feedbackTime: final ? '' : feedbackTime,
    entryMode: final ? entryMode : '',
    bundle: final ? trimmed(input.bundle) : '',
    sampling,
    inspectedPieces,
    ordered: final && !summary ? ordered : '',
    lengthMode,
    profileAlerts,
    alertReview,
    total: final ? (summary ? counts!.reduce((n, r) => n + r.pieces, 0) : pieces.length) : null,
    limits,
    limitSetId: limits?.source === 'qc' ? limits.id : null,
    pieces,
    counts,
    hasIssue: false,
    issueText: '',
    submittedBy: ctx.inspector.username,
  };
  record.hasIssue = hasProfileIssue(record);
  record.issueText = record.hasIssue ? alertIssue(record) : '';
  if (!final && record.hasIssue && !record.planNo) {
    throw new ValidationError('Select the rolling campaign so final inspectors can see this bloom alert.', 'planNo');
  }
  return record;
}

/** Decisions with their counts for one final inspection entry, however it was entered. */
export function dispositionSummary(
  record: Pick<Inspection, 'counts'> & { pieces: Array<Pick<InspectionPiece, 'decision'>> },
): Array<{ decision: string; bundles: number; pieces: number }> {
  if (record.counts) return record.counts.map(({ decision, bundles, pieces }) => ({ decision, bundles, pieces }));
  return DECISIONS.map((decision) => ({
    decision: decision as string,
    bundles: 0,
    pieces: record.pieces.filter((p) => p.decision === decision).length,
  })).filter((row) => row.pieces);
}
