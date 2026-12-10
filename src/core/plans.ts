/**
 * Rolling plans: the planned bloom quantities by section and grade that
 * inspections are recorded against.
 */
import type { Plan, PlanLine, PlanStatus } from '@/domain/types';
import { PLAN_STATUS_LABELS } from '@/domain/types';
import { isIsoDate, isNumber, isPositiveCount, trimmed } from '@/domain/util';
import { audit, changes, iso, snapshot, type AuthedCtx } from './context';
import { duplicate, invalid, notFound, stale } from './errors';
import { newGrade } from './masters';
import { DuplicateError } from './ports';

type LineBody = { id?: unknown; section?: unknown; grade?: unknown; heat?: unknown; blooms?: unknown };
type PlanBody = {
  id?: unknown;
  planNo?: unknown;
  date?: unknown;
  shift?: unknown;
  preparedBy?: unknown;
  remarks?: unknown;
  lines?: LineBody[];
  version?: unknown;
};

const STATUSES = Object.keys(PLAN_STATUS_LABELS) as PlanStatus[];

export async function listPlans(
  ctx: AuthedCtx,
  query: { from?: string; to?: string; status?: string; text?: string },
): Promise<Plan[]> {
  return ctx.repo.findPlans({
    from: isIsoDate(query.from) ? query.from : undefined,
    to: isIsoDate(query.to) ? query.to : undefined,
    statuses: STATUSES.includes(query.status as PlanStatus) ? [query.status as PlanStatus] : undefined,
    text: trimmed(query.text) || undefined,
    limit: 500,
  });
}

/** Creates a rolling plan, or changes one. Lines already inspected against stay as they are. */
export async function savePlan(ctx: AuthedCtx, body: PlanBody): Promise<Plan> {
  const planNo = trimmed(body.planNo);
  const date = trimmed(body.date);
  const shift = trimmed(body.shift);
  const preparedBy = trimmed(body.preparedBy);
  const lines = (body.lines ?? []).map((line) => ({
    id: trimmed(line.id),
    section: trimmed(line.section),
    grade: trimmed(line.grade),
    heat: trimmed(line.heat).slice(0, 60),
    blooms: Number(line.blooms),
  }));
  if (
    !planNo ||
    !isIsoDate(date) ||
    !shift ||
    !preparedBy ||
    !lines.length ||
    lines.some((l) => !l.section || !l.grade || !isPositiveCount(l.blooms))
  ) {
    throw invalid('Enter the plan details and at least one section, grade and bloom quantity.');
  }
  if (planNo.length > 40) throw invalid('Keep the plan number under 40 characters.', 'planNo');
  if (lines.length > 60) throw invalid('A rolling plan holds at most 60 lines.', 'lines');

  return ctx.repo.transaction(async (tx) => {
    const scoped = { ...ctx, repo: tx };
    for (const line of lines) {
      const section = await tx.getByKey('section', line.section);
      if (!section) throw invalid(`Section ${line.section} is not in the section master.`, 'lines');
      line.section = section.designation;
      const grade = await tx.getByKey('grade', line.grade);
      if (grade) {
        line.grade = grade.name;
      } else {
        // As in the prototype, a grade typed on a plan becomes available everywhere.
        if (line.grade.length > 60) throw invalid('Keep the grade name under 60 characters.', 'lines');
        const added = newGrade(scoped, line.grade, `Registered from rolling plan ${planNo}`);
        await tx.insert('grade', added);
        await audit(scoped, {
          action: 'create',
          entityType: 'grade',
          entityId: added.id,
          entityLabel: added.name,
          summary: `Grade ${added.name} registered from rolling plan ${planNo}`,
          after: snapshot(added),
        });
      }
    }

    const at = iso(ctx);
    const id = trimmed(body.id);
    if (!id) {
      if (await tx.getByKey('plan', planNo)) throw duplicate('This rolling plan number already exists.', 'planNo');
      const plan: Plan = {
        id: ctx.platform.uuid(),
        planNo,
        date,
        shift,
        preparedBy,
        remarks: trimmed(body.remarks).slice(0, 1000),
        status: 'planned',
        lines: lines.map((l, i) => ({ ...l, id: ctx.platform.uuid(), lineNo: i + 1 })),
        createdBy: ctx.user.username,
        createdAt: at,
        updatedAt: at,
        version: 1,
      };
      try {
        await tx.insert('plan', plan);
      } catch (error) {
        if (error instanceof DuplicateError) throw duplicate('This rolling plan number already exists.', 'planNo');
        throw error;
      }
      await audit(scoped, {
        action: 'create',
        entityType: 'plan',
        entityId: plan.id,
        entityLabel: plan.planNo,
        summary: `Created rolling plan ${plan.planNo} with ${plan.lines.length} line(s)`,
        after: snapshot(plan),
      });
      return plan;
    }

    const plan = await tx.get('plan', id);
    if (!plan) throw notFound('Rolling plan');
    if (plan.status === 'cancelled') throw invalid('A cancelled plan cannot be changed.');
    const inspections = await tx.findInspections({ planNo: plan.planNo });
    const usedLines = new Set(inspections.map((r) => Number(r.planLine)).filter(Boolean));
    if (inspections.length && traceDiffers(planNo, plan.planNo)) {
      throw invalid('Inspections are recorded against this plan, so its number cannot change.', 'planNo');
    }
    if (traceDiffers(planNo, plan.planNo) && (await tx.getByKey('plan', planNo))) {
      throw duplicate('This rolling plan number already exists.', 'planNo');
    }
    const nextLines: PlanLine[] = lines.map((l, i) => ({
      ...l,
      id: plan.lines[i]?.id ?? ctx.platform.uuid(),
      lineNo: i + 1,
    }));
    for (const lineNo of usedLines) {
      const before = plan.lines[lineNo - 1];
      const after = nextLines[lineNo - 1];
      if (before && (!after || after.section !== before.section || after.grade !== before.grade)) {
        throw invalid(
          `Line ${lineNo} (${before.section} · ${before.grade}) already has inspections. Keep its section and grade, and add new lines at the end.`,
          'lines',
        );
      }
    }
    const updated: Plan = {
      ...plan,
      planNo,
      date,
      shift,
      preparedBy,
      remarks: trimmed(body.remarks).slice(0, 1000),
      lines: nextLines,
      updatedAt: at,
      version: plan.version + 1,
    };
    const expected = isNumber(body.version) ? Number(body.version) : plan.version;
    if (!(await tx.update('plan', updated, expected))) throw stale();
    const diff = changes(plan, updated);
    await audit(scoped, {
      action: 'update',
      entityType: 'plan',
      entityId: plan.id,
      entityLabel: plan.planNo,
      summary: `Changed ${diff.fields.join(', ') || 'nothing'}`,
      before: diff.before,
      after: diff.after,
    });
    return updated;
  });
}

const traceDiffers = (a: string, b: string): boolean => a.trim().toLowerCase() !== b.trim().toLowerCase();

export async function setPlanStatus(
  ctx: AuthedCtx,
  id: string,
  body: { status?: unknown; version?: unknown },
): Promise<Plan> {
  const plan = await ctx.repo.get('plan', id);
  if (!plan) throw notFound('Rolling plan');
  const status = trimmed(body.status) as PlanStatus;
  if (!STATUSES.includes(status)) throw invalid('Select the plan status.', 'status');
  if (status === plan.status) return plan;
  const updated: Plan = { ...plan, status, updatedAt: iso(ctx), version: plan.version + 1 };
  const expected = isNumber(body.version) ? Number(body.version) : plan.version;
  if (!(await ctx.repo.update('plan', updated, expected))) throw stale();
  await audit(ctx, {
    action: 'update',
    entityType: 'plan',
    entityId: id,
    entityLabel: plan.planNo,
    summary: `Status ${PLAN_STATUS_LABELS[plan.status]} → ${PLAN_STATUS_LABELS[status]}`,
    before: { status: plan.status },
    after: { status },
  });
  return updated;
}

export async function deletePlan(ctx: AuthedCtx, id: string): Promise<void> {
  const plan = await ctx.repo.get('plan', id);
  if (!plan) throw notFound('Rolling plan');
  if ((await ctx.repo.findInspections({ planNo: plan.planNo, limit: 1 })).length) {
    throw invalid('Inspections are recorded against this plan. Mark it cancelled or completed instead of deleting it.');
  }
  await ctx.repo.remove('plan', id);
  await audit(ctx, {
    action: 'delete',
    entityType: 'plan',
    entityId: id,
    entityLabel: plan.planNo,
    summary: `Deleted rolling plan ${plan.planNo}`,
    before: snapshot(plan),
  });
}
