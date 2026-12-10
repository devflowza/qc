/**
 * Inspections: recording hot-saw profile checks and final piece inspections,
 * the register, profile alerts and feedback to Production, QC Manager review
 * and decision correction, traceability and the dashboard figures.
 */
import { DECISIONS, ENTRY_MODES, STAGES, STANDARD_LIMIT_ID, reasonsFor, type Stage } from '@/domain/constants';
import {
  ValidationError,
  alertIssue,
  alertMatches,
  dispositionSummary,
  hasProfileIssue,
  planLineAt,
  prepareInspection,
  readDefect,
  type CountInput,
  type InspectionInput,
} from '@/domain/inspection';
import { profilesFor, shapeOfSection } from '@/domain/limit-sets';
import type { LimitProfile } from '@/domain/limits';
import { can } from '@/domain/permissions';
import {
  REGISTER_FILTER_KEYS,
  REPORT_MODES,
  csvRows,
  matchesFilter,
  qualityStats,
  searchKeys,
  toCsv,
  type QualityStats,
  type RegisterFilter,
  type ReportMode,
} from '@/domain/reports';
import type {
  DecisionCorrection,
  Defect,
  DispositionCount,
  Inspection,
  LimitSet,
  Plan,
  Section,
} from '@/domain/types';
import { addDays, isIsoDate, isNumber, isPositiveCount, plantToday, traceKey, trimmed, unique } from '@/domain/util';
import { audit, iso, snapshot, type AuthedCtx } from './context';
import { forbidden, invalid, notFound } from './errors';
import { newGrade } from './masters';
import { DuplicateError } from './ports';

// ------------------------------------------------------------------ pick-lists for the entry screens

export type Lookups = {
  sections: Array<Pick<Section, 'designation' | 'family' | 'catalogue'>>;
  grades: string[];
  defects: Array<Pick<Defect, 'id' | 'name' | 'unit' | 'category'>>;
  /** Approved QC limit sets. */
  limitSets: LimitSet[];
  /** Planned and rolling campaigns, plus those completed in the last two weeks. */
  plans: Plan[];
  shifts: string[];
  locations: string[];
  instruments: string[];
};

export async function lookups(ctx: AuthedCtx): Promise<Lookups> {
  const { repo, settings } = ctx;
  const today = plantToday(ctx.platform.now(), settings.timeZone);
  const [sections, grades, defects, limitSets, open, recent] = await Promise.all([
    repo.list('section'),
    repo.list('grade'),
    repo.list('defect'),
    repo.list('limitSet'),
    repo.findPlans({ statuses: ['planned', 'rolling'], limit: 200 }),
    repo.findPlans({ statuses: ['completed'], from: addDays(today, -14), limit: 100 }),
  ]);
  return {
    sections: sections
      .filter((s) => s.active)
      .map(({ designation, family, catalogue }) => ({ designation, family, catalogue })),
    grades: grades.filter((g) => g.active).map((g) => g.name),
    defects: defects.filter((d) => d.active).map(({ id, name, unit, category }) => ({ id, name, unit, category })),
    limitSets: limitSets.filter((s) => s.status === 'approved'),
    plans: [...open, ...recent],
    shifts: settings.shifts,
    locations: settings.locations,
    instruments: settings.instruments,
  };
}

// ------------------------------------------------------------------ recording an inspection

const LONG_TEXT = new Set(['remarks', 'feedback', 'alertReview', 'issueText']);

function checkLengths(record: Record<string, unknown>, where = ''): void {
  for (const [key, value] of Object.entries(record)) {
    if (typeof value === 'string' && value.length > (LONG_TEXT.has(key) ? 2000 : 160)) {
      throw invalid(`${where}${key} is too long.`, key);
    }
  }
}

async function openAlertsFor(ctx: AuthedCtx, planNo: string): Promise<Inspection[]> {
  return ctx.repo.findInspections({
    stage: 'hot',
    planNo,
    hasIssue: true,
    alertStatuses: ['open', 'acknowledged'],
    limit: 500,
  });
}

/** Open hot-saw alerts for the material a final inspector is about to inspect. */
export async function matchingAlerts(
  ctx: AuthedCtx,
  query: { planNo?: string; section?: string; grade?: string; heat?: string; bloom?: string },
): Promise<Inspection[]> {
  const planNo = trimmed(query.planNo);
  if (!planNo) return [];
  const context = {
    planNo,
    section: trimmed(query.section),
    grade: trimmed(query.grade),
    heat: trimmed(query.heat),
    bloom: trimmed(query.bloom),
  };
  return (await openAlertsFor(ctx, planNo)).filter((r) => alertMatches(r, context));
}

export async function createInspection(
  ctx: AuthedCtx,
  body: InspectionInput & { clientRef?: unknown },
): Promise<Inspection> {
  const stage = body?.stage as Stage;
  if (!Object.hasOwn(STAGES, stage)) throw invalid('Unknown inspection stage.', 'stage');
  if (!can(ctx.user.role, stage === 'final' ? 'finalInspection' : 'hotInspection', 'full')) {
    throw forbidden(`Your user level cannot record a ${STAGES[stage].toLowerCase()} entry.`);
  }
  const clientRef = trimmed(body.clientRef).slice(0, 64);
  if (clientRef) {
    const existing = await ctx.repo.getInspectionByClientRef(clientRef);
    if (existing) return existing;
  }

  try {
    return await ctx.repo.transaction(async (tx) => {
      const scoped = { ...ctx, repo: tx };
      const planNo = trimmed(body.planNo);
      const plan = planNo ? await tx.getByKey('plan', planNo) : null;
      const line = planLineAt(plan, body.planLine);
      const sectionName = line?.section || trimmed(body.section);
      const section = sectionName ? await tx.getByKey('section', sectionName) : null;
      if (sectionName && !section) throw invalid('Select a section from the section master.', 'section');
      let gradeName = line?.grade || trimmed(body.grade);
      if (gradeName && !line) {
        const known = await tx.getByKey('grade', gradeName);
        if (known) {
          gradeName = known.name;
        } else {
          // As in the prototype, a grade typed on an entry ("Other") becomes available everywhere.
          if (gradeName.length > 60) throw invalid('Keep the grade name under 60 characters.', 'grade');
          const added = newGrade(scoped, gradeName, `Registered from a ${STAGES[stage].toLowerCase()} entry by ${ctx.user.fullName}`);
          await tx.insert('grade', added);
          await audit(scoped, {
            action: 'create',
            entityType: 'grade',
            entityId: added.id,
            entityLabel: added.name,
            summary: `Grade ${added.name} registered from an inspection entry`,
            after: snapshot(added),
          });
        }
      }

      const shape = shapeOfSection(section);
      const { builtin, matches } = profilesFor(shape, section?.designation ?? '', stage, await tx.list('limitSet'));
      const limitSetId = trimmed(body.limitSetId);
      let limit: LimitProfile | null = null;
      if (limitSetId === STANDARD_LIMIT_ID) limit = builtin;
      else if (limitSetId) limit = matches.find((m) => m.id === limitSetId) ?? null;
      if (limitSetId && !limit && section) {
        throw invalid(
          'The selected limit set is not approved for this section and stage. Reload the page and select the limits again.',
          'limitSetId',
        );
      }
      const activeAlerts =
        stage === 'final' && plan
          ? (await openAlertsFor(scoped, plan.planNo)).filter((r) =>
              alertMatches(r, {
                planNo: plan.planNo,
                section: section?.designation,
                grade: gradeName,
                heat: trimmed(body.heat),
                bloom: trimmed(body.bloom),
              }),
            )
          : [];

      const defects = (await tx.list('defect')).filter((d) => d.active);
      const prepared = prepareInspection(
        { ...body, section: section?.designation ?? '', grade: gradeName, limitSetId },
        {
          plan,
          shape,
          limit,
          defects,
          activeAlerts,
          inspector: { id: ctx.user.id, name: ctx.user.fullName, username: ctx.user.username },
        },
      );
      const { planLineId: _line, limitSetId: _set, pieces, counts, ...fields } = prepared;
      void _line;
      void _set;
      checkLengths(fields);
      pieces.forEach((p, i) => checkLengths(p, `Piece ${i + 1}: `));
      counts?.forEach((c) => checkLengths(c, `${c.decision}: `));

      const at = iso(ctx);
      const number = await tx.nextNumber(stage === 'hot' ? 'inspection_hot' : 'inspection_final');
      const record: Inspection = {
        ...fields,
        id: ctx.platform.uuid(),
        recordNo: `${stage === 'hot' ? 'HS' : 'FI'}-${String(number).padStart(6, '0')}`,
        pieces: pieces.map((p) => ({ ...p, pk: ctx.platform.uuid(), originalDecision: null })),
        counts: counts?.map((c) => ({ ...c, pk: ctx.platform.uuid(), originalDecision: null })) ?? null,
        alertStatus: fields.hasIssue ? 'open' : 'none',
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
        savedAt: at,
        clientRef,
      };
      await tx.insertInspection(record);

      if (plan && plan.status === 'planned') {
        await tx.update('plan', { ...plan, status: 'rolling', updatedAt: at, version: plan.version + 1 }, plan.version);
        await audit(scoped, {
          action: 'update',
          entityType: 'plan',
          entityId: plan.id,
          entityLabel: plan.planNo,
          summary: `Status Planned → Rolling (first inspection ${record.recordNo})`,
          before: { status: 'planned' },
          after: { status: 'rolling' },
        });
      }
      await audit(scoped, {
        action: 'create',
        entityType: 'inspection',
        entityId: record.id,
        entityLabel: record.recordNo,
        summary: describe(record),
        after: outline(record),
      });
      return record;
    });
  } catch (error) {
    if (error instanceof ValidationError) throw invalid(error.message, error.field);
    if (error instanceof DuplicateError && clientRef) {
      // The same save arrived twice at once: answer with the entry that won.
      const existing = await ctx.repo.getInspectionByClientRef(clientRef);
      if (existing) return existing;
    }
    throw error;
  }
}

const decisionsText = (record: Inspection): string =>
  dispositionSummary(record)
    .map((d) => `${d.decision} ${[d.bundles ? `${d.bundles} bundle(s)` : '', d.pieces ? `${d.pieces} piece(s)` : ''].filter(Boolean).join(' / ')}`)
    .join(', ');

function describe(record: Inspection): string {
  return [
    STAGES[record.stage],
    record.section,
    record.grade,
    `heat ${record.heat}`,
    record.planNo && `plan ${record.planNo}`,
    decisionsText(record),
    record.hasIssue && 'profile alert raised',
  ]
    .filter(Boolean)
    .join(' · ');
}

/** The identifying facts of an entry for the audit log (readings stay in the record itself). */
function outline(record: Inspection): Record<string, unknown> {
  return {
    recordNo: record.recordNo,
    stage: record.stage,
    planNo: record.planNo,
    section: record.section,
    grade: record.grade,
    heat: record.heat,
    bloom: record.bloom,
    bundle: record.bundle,
    date: record.date,
    shift: record.shift,
    inspector: record.inspector,
    limits: record.limits ? (record.limits.code ? `${record.limits.code} v${record.limits.versionNo}` : record.limits.standard) : 'Limits pending',
    decisions: decisionsText(record),
    hasIssue: record.hasIssue,
  };
}

// ------------------------------------------------------------------ register and reports

export function readFilter(query: Record<string, string | undefined>): RegisterFilter {
  const filter: RegisterFilter = {};
  for (const key of REGISTER_FILTER_KEYS) {
    const value = trimmed(query[key]);
    if (value) filter[key] = value;
  }
  if (filter.from && !isIsoDate(filter.from)) delete filter.from;
  if (filter.to && !isIsoDate(filter.to)) delete filter.to;
  return filter;
}

export type RegisterResult = {
  records: Inspection[];
  /** True when more entries match than one request returns: narrow the dates. */
  truncated: boolean;
  limit: number;
};

export async function register(ctx: AuthedCtx, query: Record<string, string | undefined>): Promise<RegisterResult> {
  const filter = readFilter(query);
  const limit = ctx.settings.reportRecordLimit;
  const rows = await ctx.repo.findInspections({
    stage: filter.stage === 'hot' || filter.stage === 'final' ? filter.stage : undefined,
    planNo: filter.campaign,
    section: filter.section,
    grade: filter.grade,
    shift: filter.shift,
    from: filter.from,
    to: filter.to,
    hasIssue: filter.only === 'alerts' ? true : undefined,
    text: filter.query,
    limit: limit + 1,
  });
  return {
    records: rows.slice(0, limit).filter((r) => matchesFilter(r, filter)),
    truncated: rows.length > limit,
    limit,
  };
}

export async function exportCsv(
  ctx: AuthedCtx,
  query: Record<string, string | undefined>,
): Promise<{ content: string; filename: string; rows: number }> {
  const mode = (REPORT_MODES.find((m) => m === query.mode) ?? 'Detail') as ReportMode;
  const { records } = await register(ctx, query);
  const list = (value: string | undefined) => (value ? value.split('|').map((v) => v.trim()).filter(Boolean) : []);
  const rows = csvRows(mode, records, { parameters: list(query.parameters), metrics: list(query.metrics) });
  const filter = readFilter(query);
  const stamp = plantToday(ctx.platform.now(), ctx.settings.timeZone);
  await audit(ctx, {
    action: 'export',
    entityType: 'report',
    entityLabel: `${mode} CSV`,
    summary: `Exported ${mode.toLowerCase()} CSV: ${records.length} entr${records.length === 1 ? 'y' : 'ies'}, ${Math.max(rows.length - 1, 0)} row(s)`,
    after: { mode, filter },
  });
  return {
    // The byte-order mark makes Excel read the file as UTF-8.
    content: `﻿${toCsv(rows)}\r\n`,
    filename: `msm-qc-${mode.toLowerCase()}-${stamp}.csv`,
    rows: Math.max(rows.length - 1, 0),
  };
}

export type InspectionDetail = {
  record: Inspection;
  corrections: DecisionCorrection[];
  /** Final entries that cross-checked this hot-saw record. */
  crossChecks: Array<Pick<Inspection, 'id' | 'recordNo' | 'date' | 'inspector' | 'alertReview' | 'bundle'>>;
  /** Hot-saw alerts this final entry cross-checked. */
  alerts: Array<Pick<Inspection, 'id' | 'recordNo' | 'date' | 'bloom' | 'sample' | 'issueText' | 'alertStatus'>>;
};

export async function inspectionDetail(ctx: AuthedCtx, id: string): Promise<InspectionDetail> {
  const record = await ctx.repo.getInspection(id);
  if (!record) throw notFound('Inspection');
  const [corrections, crossChecks, alerts] = await Promise.all([
    ctx.repo.listCorrections(id),
    record.stage === 'hot' ? ctx.repo.findInspections({ crossChecked: id, limit: 100 }) : Promise.resolve([]),
    record.profileAlerts.length ? ctx.repo.findInspections({ ids: record.profileAlerts }) : Promise.resolve([]),
  ]);
  return {
    record,
    corrections,
    crossChecks: crossChecks.map(({ id: i, recordNo, date, inspector, alertReview, bundle }) => ({
      id: i,
      recordNo,
      date,
      inspector,
      alertReview,
      bundle,
    })),
    alerts: alerts.map(({ id: i, recordNo, date, bloom, sample, issueText, alertStatus }) => ({
      id: i,
      recordNo,
      date,
      bloom,
      sample,
      issueText,
      alertStatus,
    })),
  };
}

// ------------------------------------------------------------------ alerts and feedback to Production

/** Hot-saw feedback for the Production screen: recent entries plus every alert still open. */
export async function listFeedback(ctx: AuthedCtx, query: { days?: string }): Promise<Inspection[]> {
  const days = Math.min(Math.max(Number(query.days) || 7, 1), 90);
  const today = plantToday(ctx.platform.now(), ctx.settings.timeZone);
  const [recent, open] = await Promise.all([
    ctx.repo.findInspections({ stage: 'hot', from: addDays(today, -(days - 1)), limit: 500 }),
    ctx.repo.findInspections({ stage: 'hot', hasIssue: true, alertStatuses: ['open', 'acknowledged'], limit: 500 }),
  ]);
  const seen = new Set(recent.map((r) => r.id));
  return [...recent, ...open.filter((r) => !seen.has(r.id))].sort((a, b) => (a.savedAt < b.savedAt ? 1 : -1));
}

/** How many profile alerts are waiting, for the header of every screen. */
export async function alertSummary(ctx: AuthedCtx): Promise<{ open: number; acknowledged: number }> {
  const waiting = await ctx.repo.findInspections({
    stage: 'hot',
    hasIssue: true,
    alertStatuses: ['open', 'acknowledged'],
    limit: 500,
  });
  const open = waiting.filter((r) => r.alertStatus === 'open').length;
  return { open, acknowledged: waiting.length - open };
}

async function loadAlert(ctx: AuthedCtx, id: string): Promise<Inspection> {
  const record = await ctx.repo.getInspection(id);
  if (!record || record.stage !== 'hot') throw notFound('Profile alert');
  if (!record.hasIssue || record.alertStatus === 'none') throw invalid('This hot-saw entry raised no alert.');
  return record;
}

/** Production confirms it has seen the alert and says what was done. */
export async function acknowledgeAlert(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<Inspection> {
  const record = await loadAlert(ctx, id);
  if (record.alertStatus !== 'open') throw invalid('This alert is already acknowledged or closed.');
  const note = trimmed(body.note).slice(0, 1000);
  if (!note) throw invalid('Enter the action taken or planned.', 'note');
  const patch = { alertStatus: 'acknowledged' as const, ackByName: ctx.user.fullName, ackAt: iso(ctx), ackNote: note };
  await ctx.repo.updateInspection(id, patch);
  await audit(ctx, {
    action: 'acknowledge',
    entityType: 'inspection',
    entityId: id,
    entityLabel: record.recordNo,
    summary: `Production acknowledged profile alert: ${note}`,
    before: { alertStatus: record.alertStatus },
    after: patch,
  });
  return { ...record, ...patch };
}

/** QC closes the alert once the profile is back under control. */
export async function closeAlert(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<Inspection> {
  const record = await loadAlert(ctx, id);
  if (record.alertStatus === 'closed') throw invalid('This alert is already closed.');
  const note = trimmed(body.note).slice(0, 1000);
  if (!note) throw invalid('Enter how the issue was resolved.', 'note');
  const patch = { alertStatus: 'closed' as const, closedByName: ctx.user.fullName, closedAt: iso(ctx), closeNote: note };
  await ctx.repo.updateInspection(id, patch);
  await audit(ctx, {
    action: 'close',
    entityType: 'inspection',
    entityId: id,
    entityLabel: record.recordNo,
    summary: `Closed profile alert: ${note}`,
    before: { alertStatus: record.alertStatus },
    after: patch,
  });
  return { ...record, ...patch };
}

// ------------------------------------------------------------------ QC Manager review and correction

export async function reviewInspection(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<Inspection> {
  const record = await ctx.repo.getInspection(id);
  if (!record) throw notFound('Inspection');
  if (record.reviewStatus === 'reviewed') throw invalid('This entry is already reviewed.');
  const patch = {
    reviewStatus: 'reviewed' as const,
    reviewedByName: ctx.user.fullName,
    reviewedAt: iso(ctx),
    reviewNote: trimmed(body.note).slice(0, 1000),
  };
  await ctx.repo.updateInspection(id, patch);
  await audit(ctx, {
    action: 'review',
    entityType: 'inspection',
    entityId: id,
    entityLabel: record.recordNo,
    summary: `Reviewed by QC Manager${patch.reviewNote ? `: ${patch.reviewNote}` : ''}`,
  });
  return { ...record, ...patch };
}

type CorrectionBody = {
  piecePk?: unknown;
  decision?: unknown;
  reason?: unknown;
  remarks?: unknown;
  counts?: CountInput[];
  correctionReason?: unknown;
};

const countsText = (rows: Array<Pick<DispositionCount, 'decision' | 'bundles' | 'pieces'>>): string =>
  rows.map((r) => `${r.decision}: ${r.bundles} bundle(s), ${r.pieces} piece(s)`).join('; ');

/**
 * The QC Manager corrects a recorded decision. The inspector's original
 * decision is kept, and the reason for the correction is mandatory.
 */
export async function correctDecision(ctx: AuthedCtx, id: string, body: CorrectionBody): Promise<InspectionDetail> {
  const correctionReason = trimmed(body.correctionReason).slice(0, 1000);
  if (correctionReason.length < 5) throw invalid('Enter the reason for correcting this decision.', 'correctionReason');

  await ctx.repo.transaction(async (tx) => {
    const scoped = { ...ctx, repo: tx };
    const record = await tx.getInspection(id);
    if (!record) throw notFound('Inspection');
    const at = iso(ctx);
    const base = {
      id: ctx.platform.uuid(),
      inspectionId: id,
      correctionReason,
      correctedBy: ctx.user.id,
      correctedByName: ctx.user.fullName,
      correctedAt: at,
    };
    let correction: DecisionCorrection;

    if (record.counts) {
      const mode = record.entryMode || 'both';
      const rows = (body.counts ?? [])
        .map((row) => ({
          decision: trimmed(row.decision),
          bundles: mode === 'pieces' ? 0 : Number(row.bundles ?? 0),
          pieces: mode === 'bundles' ? 0 : Number(row.pieces ?? 0),
          remarks: trimmed(row.remarks).slice(0, 2000),
          defect: readDefect(
            record.counts!.flatMap((c) => (c.defect ? [c.defect] : [])),
            row.defectId,
            row.defectValue,
          ),
        }))
        .filter((row) => row.bundles !== 0 || row.pieces !== 0);
      if (
        !rows.length ||
        rows.some((r) => [r.bundles, r.pieces].some((n) => n !== 0 && !isPositiveCount(n))) ||
        rows.some((r) => !(DECISIONS as readonly string[]).includes(r.decision)) ||
        new Set(rows.map((r) => r.decision)).size !== rows.length
      ) {
        throw invalid('Enter whole bundle or piece counts by decision.', 'counts');
      }
      if (rows.some((r) => r.decision !== 'Prime' && !r.remarks)) {
        throw invalid('Enter a reason or remark for each non-Prime disposition.', 'counts');
      }
      const before = countsText(record.counts);
      const after = countsText(rows);
      if (before === after && JSON.stringify(record.counts.map((c) => c.remarks)) === JSON.stringify(rows.map((r) => r.remarks))) {
        throw invalid('Nothing was changed.');
      }
      const previous = new Map(record.counts.map((c) => [c.decision, c]));
      await tx.replaceCounts(
        id,
        rows.map((row) => ({
          ...row,
          defect: row.defect ?? previous.get(row.decision)?.defect ?? null,
          pk: ctx.platform.uuid(),
          originalDecision: before,
        })),
      );
      correction = {
        ...base,
        piecePk: null,
        countPk: null,
        target: `Totals by decision (${ENTRY_MODES[mode as keyof typeof ENTRY_MODES] ?? mode})`,
        oldDecision: before,
        newDecision: after,
        oldReason: '',
        newReason: '',
        oldRemarks: record.counts.map((c) => c.remarks).filter(Boolean).join(' / '),
        newRemarks: rows.map((r) => r.remarks).filter(Boolean).join(' / '),
      };
    } else {
      const piece = record.pieces.find((p) => p.pk === trimmed(body.piecePk));
      if (!piece) throw notFound('Piece');
      const decision = trimmed(body.decision);
      if (!(DECISIONS as readonly string[]).includes(decision)) throw invalid('Select the corrected decision.', 'decision');
      const reason = decision === 'Prime' ? '' : trimmed(body.reason);
      const remarks = trimmed(body.remarks ?? piece.remarks).slice(0, 2000);
      if (decision !== 'Prime' && !reasonsFor(decision).includes(reason)) {
        throw invalid('Select a reason for every non-Prime disposition.', 'reason');
      }
      if (reason === 'Other' && !remarks) throw invalid('Enter inspector remarks for Other.', 'remarks');
      if (decision === 'Refinish' && !(piece.defect && isNumber(piece.defect.value))) {
        throw invalid('Refinish needs a recorded defect with its measured value. Record a new inspection entry for this piece.', 'decision');
      }
      if (decision === piece.decision && reason === piece.reason && remarks === piece.remarks) {
        throw invalid('Nothing was changed.');
      }
      await tx.updatePiece(id, piece.pk, {
        decision,
        reason,
        remarks,
        originalDecision: piece.originalDecision ?? piece.decision,
      });
      correction = {
        ...base,
        piecePk: piece.pk,
        countPk: null,
        target: record.stage === 'final' ? `Piece ${piece.id} (bar ${piece.bar})` : `Sample ${piece.id}`,
        oldDecision: piece.decision,
        newDecision: decision,
        oldReason: piece.reason,
        newReason: reason,
        oldRemarks: piece.remarks,
        newRemarks: remarks,
      };
    }

    await tx.insertCorrection(correction);
    const updated = (await tx.getInspection(id))!;
    const hasIssue = hasProfileIssue(updated);
    await tx.updateInspection(id, {
      correctionCount: record.correctionCount + 1,
      hasIssue,
      issueText: hasIssue ? alertIssue(updated) : '',
      alertStatus: hasIssue && record.alertStatus === 'none' ? 'open' : record.alertStatus,
    });
    await audit(scoped, {
      action: 'correct',
      entityType: 'inspection',
      entityId: id,
      entityLabel: record.recordNo,
      summary: `${correction.target}: ${correction.oldDecision} → ${correction.newDecision}. Reason: ${correctionReason}`,
      before: { decision: correction.oldDecision, reason: correction.oldReason, remarks: correction.oldRemarks },
      after: { decision: correction.newDecision, reason: correction.newReason, remarks: correction.newRemarks },
    });
  });
  return inspectionDetail(ctx, id);
}

// ------------------------------------------------------------------ traceability

export type TraceMatch = {
  inspectionId: string;
  recordNo: string;
  /** What matched: Cut piece, Rolled bar, Heat, Bloom, Bundle, Plan, Record, Report or Section. */
  kind: string;
  value: string;
  piecePk?: string;
};

export type TraceResult = {
  query: string;
  matches: TraceMatch[];
  /** One chain per rolling campaign: the plan, then every inspection recorded against it. */
  campaigns: Array<{ plan: Plan | null; planNo: string; records: Inspection[] }>;
  /** Matching entries not linked to a rolling plan. */
  unlinked: Inspection[];
  truncated: boolean;
};

const HIT_LIMIT = 300;
const CAMPAIGN_LIMIT = 12;

function matchesOf(record: Inspection, text: string): TraceMatch[] {
  const hit = (value: string) => Boolean(value) && traceKey(value).includes(text);
  const base = { inspectionId: record.id, recordNo: record.recordNo };
  const found: TraceMatch[] = [];
  for (const piece of record.pieces) {
    if (record.stage === 'final' && hit(piece.id)) found.push({ ...base, kind: 'Cut piece', value: piece.id, piecePk: piece.pk });
    if (hit(piece.bar)) found.push({ ...base, kind: 'Rolled bar', value: piece.bar, piecePk: piece.pk });
  }
  const fields: Array<[string, string]> = [
    ['Hot-saw sample', record.sample],
    ['Heat', record.heat],
    ['Bloom', record.bloom],
    ['Bundle', record.bundle],
    ['Plan', record.planNo],
    ['Record', record.recordNo],
    ['Report', record.reportNo],
    ['Section', record.section],
  ];
  for (const [kind, value] of fields) if (hit(value)) found.push({ ...base, kind, value });
  return found;
}

/**
 * Follows a piece ID, bar ID, heat, bloom, bundle or plan number through the
 * chain: plan → in-process checks → source bar → finished pieces → final decision.
 */
export async function trace(ctx: AuthedCtx, query: { q?: string }): Promise<TraceResult> {
  const text = traceKey(query.q);
  if (text.length < 2) {
    throw invalid('Enter at least 2 characters of a piece ID, bar ID, heat, bloom, bundle or plan number.', 'q');
  }
  const [hits, plans] = await Promise.all([
    ctx.repo.findInspections({ text, limit: HIT_LIMIT + 1 }),
    ctx.repo.findPlans({ text, limit: CAMPAIGN_LIMIT }),
  ]);
  const shown = hits.slice(0, HIT_LIMIT);
  const planNos = unique([...plans.map((p) => p.planNo), ...shown.map((r) => r.planNo).filter(Boolean)].map(traceKey));
  const campaigns = await Promise.all(
    planNos.slice(0, CAMPAIGN_LIMIT).map(async (key) => {
      const [plan, records] = await Promise.all([
        ctx.repo.getByKey('plan', key),
        ctx.repo.findInspections({ planNo: key, limit: 2000 }),
      ]);
      return { plan, planNo: plan?.planNo ?? records[0]?.planNo ?? key, records };
    }),
  );
  return {
    query: trimmed(query.q),
    matches: shown.flatMap((r) => matchesOf(r, text)),
    campaigns,
    unlinked: shown.filter((r) => !r.planNo && searchKeys(r).some((v) => traceKey(v).includes(text))),
    truncated: hits.length > HIT_LIMIT || planNos.length > CAMPAIGN_LIMIT,
  };
}

// ------------------------------------------------------------------ dashboard

export type Dashboard = {
  days: number;
  from: string;
  to: string;
  stats: QualityStats;
  /** Profile alerts still open or only acknowledged, newest first. */
  openAlerts: Inspection[];
  /** Limit sets waiting for the QC Manager. */
  pendingLimits: number;
  /** Entries in the period not yet reviewed by the QC Manager. */
  unreviewed: number;
  /** Campaigns planned or rolling. */
  plans: Plan[];
  recent: Inspection[];
  truncated: boolean;
};

export async function dashboard(ctx: AuthedCtx, query: { days?: string }): Promise<Dashboard> {
  const days = Math.min(Math.max(Number(query.days) || 7, 1), 92);
  const to = plantToday(ctx.platform.now(), ctx.settings.timeZone);
  const from = addDays(to, -(days - 1));
  const limit = ctx.settings.reportRecordLimit;
  const [records, openAlerts, limitSets, plans] = await Promise.all([
    ctx.repo.findInspections({ from, limit: limit + 1 }),
    ctx.repo.findInspections({ stage: 'hot', hasIssue: true, alertStatuses: ['open', 'acknowledged'], limit: 50 }),
    ctx.repo.list('limitSet'),
    ctx.repo.findPlans({ statuses: ['planned', 'rolling'], limit: 20 }),
  ]);
  const period = records.slice(0, limit);
  return {
    days,
    from,
    to,
    stats: qualityStats(period),
    openAlerts,
    pendingLimits: limitSets.filter((s) => s.status === 'pending').length,
    unreviewed: period.filter((r) => r.reviewStatus !== 'reviewed').length,
    plans,
    recent: period.slice(0, 8),
    truncated: records.length > limit,
  };
}
