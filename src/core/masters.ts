/**
 * Master data: sections, grades, defects and the versioned inspection limits.
 */
import { DEFECT_CATEGORIES, STAGES, type DefectCategory, type Stage } from '@/domain/constants';
import { ValidationError } from '@/domain/inspection';
import { cleanChecks, type CheckInput } from '@/domain/limit-sets';
import { can } from '@/domain/permissions';
import type { Defect, Grade, LimitSet, Section, Settings } from '@/domain/types';
import { isNumber, trimmed, unique } from '@/domain/util';
import { audit, changes, iso, snapshot, type AuthedCtx } from './context';
import { duplicate, forbidden, invalid, notFound, stale } from './errors';
import { DuplicateError } from './ports';

const expectedVersion = (body: { version?: unknown }, current: number): number =>
  isNumber(body.version) ? Number(body.version) : current;

const numberOrNull = (value: unknown, label: string, field: string): number | null => {
  if (trimmed(value) === '') return null;
  if (!isNumber(value) || Number(value) < 0) throw invalid(`${label} must be a positive number.`, field);
  return Number(value);
};

// ------------------------------------------------------------------ sections

export async function createSection(
  ctx: AuthedCtx,
  body: { designation?: unknown; family?: unknown; reference?: unknown },
): Promise<Section> {
  const designation = trimmed(body.designation);
  const family = trimmed(body.family);
  const reference = trimmed(body.reference);
  if (!designation || !family || !reference) throw invalid('Complete the section master fields.');
  if (designation.length > 60) throw invalid('Keep the section designation under 60 characters.', 'designation');
  if (await ctx.repo.getByKey('section', designation)) {
    throw duplicate('This section is already available. Add its verified limit set in Inspection limits.', 'designation');
  }
  const at = iso(ctx);
  const section: Section = {
    id: ctx.platform.uuid(),
    designation,
    family,
    catalogue: 'custom',
    tableCode: null,
    dims: [],
    reference,
    active: true,
    createdByName: ctx.user.fullName,
    createdAt: at,
    updatedAt: at,
    version: 1,
  };
  await ctx.repo.insert('section', section);
  await audit(ctx, {
    action: 'create',
    entityType: 'section',
    entityId: section.id,
    entityLabel: designation,
    summary: `Added section ${designation} (${family})`,
    after: snapshot(section),
  });
  return section;
}

export async function updateSection(
  ctx: AuthedCtx,
  id: string,
  body: { family?: unknown; reference?: unknown; active?: unknown; version?: unknown },
): Promise<Section> {
  const section = await ctx.repo.get('section', id);
  if (!section) throw notFound('Section');
  const custom = section.catalogue === 'custom';
  const updated: Section = {
    ...section,
    // Catalogue rows keep their catalogue details; only availability can change.
    family: custom ? trimmed(body.family ?? section.family) : section.family,
    reference: custom ? trimmed(body.reference ?? section.reference) : section.reference,
    active: body.active === undefined ? section.active : Boolean(body.active),
    updatedAt: iso(ctx),
    version: section.version + 1,
  };
  if (!updated.family || !updated.reference) throw invalid('Complete the section master fields.');
  if (!(await ctx.repo.update('section', updated, expectedVersion(body, section.version)))) throw stale();
  const diff = changes(section, updated);
  await audit(ctx, {
    action: 'update',
    entityType: 'section',
    entityId: id,
    entityLabel: section.designation,
    summary: diff.fields.includes('active')
      ? updated.active
        ? 'Made available in pick-lists'
        : 'Hidden from pick-lists'
      : `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

async function sectionInUse(ctx: AuthedCtx, designation: string): Promise<boolean> {
  const [plans, inspections, sets] = await Promise.all([
    ctx.repo.findPlans({ section: designation, limit: 1 }),
    ctx.repo.findInspections({ section: designation, limit: 1 }),
    ctx.repo.list('limitSet'),
  ]);
  return plans.length > 0 || inspections.length > 0 || sets.some((s) => s.section === designation);
}

export async function deleteSection(ctx: AuthedCtx, id: string): Promise<void> {
  const section = await ctx.repo.get('section', id);
  if (!section) throw notFound('Section');
  if (section.catalogue !== 'custom') {
    throw invalid('Catalogue sections cannot be deleted. Hide the section from pick-lists instead.');
  }
  if (await sectionInUse(ctx, section.designation)) {
    throw invalid('This section is used by plans, inspections or limit sets. Hide it from pick-lists instead.');
  }
  await ctx.repo.remove('section', id);
  await audit(ctx, {
    action: 'delete',
    entityType: 'section',
    entityId: id,
    entityLabel: section.designation,
    summary: `Deleted section ${section.designation}`,
    before: snapshot(section),
  });
}

// ------------------------------------------------------------------ grades

type GradeBody = {
  name?: unknown;
  standard?: unknown;
  yieldMin?: unknown;
  tensileMin?: unknown;
  tensileMax?: unknown;
  notes?: unknown;
  active?: unknown;
  version?: unknown;
};

function readGrade(body: GradeBody, base: Grade): Grade {
  const grade: Grade = {
    ...base,
    name: trimmed(body.name ?? base.name),
    standard: trimmed(body.standard ?? base.standard),
    yieldMin: body.yieldMin === undefined ? base.yieldMin : numberOrNull(body.yieldMin, 'Minimum yield strength', 'yieldMin'),
    tensileMin:
      body.tensileMin === undefined ? base.tensileMin : numberOrNull(body.tensileMin, 'Minimum tensile strength', 'tensileMin'),
    tensileMax:
      body.tensileMax === undefined ? base.tensileMax : numberOrNull(body.tensileMax, 'Maximum tensile strength', 'tensileMax'),
    notes: trimmed(body.notes ?? base.notes),
    active: body.active === undefined ? base.active : Boolean(body.active),
  };
  if (!grade.name) throw invalid('Enter the grade name.', 'name');
  if (grade.name.length > 60) throw invalid('Keep the grade name under 60 characters.', 'name');
  if (grade.tensileMin !== null && grade.tensileMax !== null && grade.tensileMin > grade.tensileMax) {
    throw invalid('Minimum tensile strength cannot exceed the maximum.', 'tensileMin');
  }
  return grade;
}

export function newGrade(ctx: AuthedCtx, name: string, notes = ''): Grade {
  const at = iso(ctx);
  return {
    id: ctx.platform.uuid(),
    name,
    standard: '',
    yieldMin: null,
    tensileMin: null,
    tensileMax: null,
    notes,
    active: true,
    createdAt: at,
    updatedAt: at,
    version: 1,
  };
}

export async function createGrade(ctx: AuthedCtx, body: GradeBody): Promise<Grade> {
  const grade = readGrade(body, newGrade(ctx, ''));
  if (await ctx.repo.getByKey('grade', grade.name)) throw duplicate('This grade is already in the grade master.', 'name');
  await ctx.repo.insert('grade', grade);
  await audit(ctx, {
    action: 'create',
    entityType: 'grade',
    entityId: grade.id,
    entityLabel: grade.name,
    summary: `Added grade ${grade.name}`,
    after: snapshot(grade),
  });
  return grade;
}

export async function updateGrade(ctx: AuthedCtx, id: string, body: GradeBody): Promise<Grade> {
  const grade = await ctx.repo.get('grade', id);
  if (!grade) throw notFound('Grade');
  const updated = { ...readGrade(body, grade), updatedAt: iso(ctx), version: grade.version + 1 };
  if (updated.name !== grade.name) {
    const [plans, inspections] = await Promise.all([
      ctx.repo.findPlans({ grade: grade.name, limit: 1 }),
      ctx.repo.findInspections({ grade: grade.name, limit: 1 }),
    ]);
    if (plans.length || inspections.length) {
      throw invalid('This grade is already used by plans or inspections, so its name cannot change.', 'name');
    }
    const clash = await ctx.repo.getByKey('grade', updated.name);
    if (clash && clash.id !== id) throw duplicate('This grade is already in the grade master.', 'name');
  }
  if (!(await ctx.repo.update('grade', updated, expectedVersion(body, grade.version)))) throw stale();
  const diff = changes(grade, updated);
  await audit(ctx, {
    action: 'update',
    entityType: 'grade',
    entityId: id,
    entityLabel: grade.name,
    summary: `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

export async function deleteGrade(ctx: AuthedCtx, id: string): Promise<void> {
  const grade = await ctx.repo.get('grade', id);
  if (!grade) throw notFound('Grade');
  const [plans, inspections] = await Promise.all([
    ctx.repo.findPlans({ grade: grade.name, limit: 1 }),
    ctx.repo.findInspections({ grade: grade.name, limit: 1 }),
  ]);
  if (plans.length || inspections.length) {
    throw invalid('This grade is used by plans or inspections. Deactivate it instead.');
  }
  await ctx.repo.remove('grade', id);
  await audit(ctx, {
    action: 'delete',
    entityType: 'grade',
    entityId: id,
    entityLabel: grade.name,
    summary: `Deleted grade ${grade.name}`,
    before: snapshot(grade),
  });
}

// ------------------------------------------------------------------ defects

type DefectBody = { name?: unknown; unit?: unknown; category?: unknown; active?: unknown; version?: unknown };

const readCategory = (value: unknown, fallback: DefectCategory): DefectCategory =>
  DEFECT_CATEGORIES.includes(value as DefectCategory) ? (value as DefectCategory) : fallback;

export async function createDefect(ctx: AuthedCtx, body: DefectBody): Promise<Defect> {
  const name = trimmed(body.name);
  if (!name || name.length > 80 || (await ctx.repo.getByKey('defect', name))) {
    throw invalid('Enter a unique defect name.', 'name');
  }
  const at = iso(ctx);
  const defect: Defect = {
    id: ctx.platform.uuid(),
    name,
    unit: trimmed(body.unit).slice(0, 16),
    category: readCategory(body.category, 'Other'),
    builtin: false,
    active: true,
    createdAt: at,
    updatedAt: at,
    version: 1,
  };
  await ctx.repo.insert('defect', defect);
  await audit(ctx, {
    action: 'create',
    entityType: 'defect',
    entityId: defect.id,
    entityLabel: name,
    summary: `Added defect ${name}`,
    after: snapshot(defect),
  });
  return defect;
}

export async function updateDefect(ctx: AuthedCtx, id: string, body: DefectBody): Promise<Defect> {
  const defect = await ctx.repo.get('defect', id);
  if (!defect) throw notFound('Defect');
  const name = trimmed(body.name ?? defect.name);
  if (defect.builtin && name !== defect.name) {
    throw invalid('Defects from the starting list keep their name. Deactivate it and add a new one instead.', 'name');
  }
  if (!name || name.length > 80) throw invalid('Enter a unique defect name.', 'name');
  const clash = await ctx.repo.getByKey('defect', name);
  if (clash && clash.id !== id) throw invalid('Enter a unique defect name.', 'name');
  const updated: Defect = {
    ...defect,
    name,
    unit: trimmed(body.unit ?? defect.unit).slice(0, 16),
    category: readCategory(body.category, defect.category),
    active: body.active === undefined ? defect.active : Boolean(body.active),
    updatedAt: iso(ctx),
    version: defect.version + 1,
  };
  if (!(await ctx.repo.update('defect', updated, expectedVersion(body, defect.version)))) throw stale();
  const diff = changes(defect, updated);
  await audit(ctx, {
    action: 'update',
    entityType: 'defect',
    entityId: id,
    entityLabel: defect.name,
    summary: `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

export async function deleteDefect(ctx: AuthedCtx, id: string): Promise<void> {
  const defect = await ctx.repo.get('defect', id);
  if (!defect) throw notFound('Defect');
  if (defect.builtin) throw invalid('Defects from the starting list cannot be deleted. Deactivate it instead.');
  await ctx.repo.remove('defect', id);
  await audit(ctx, {
    action: 'delete',
    entityType: 'defect',
    entityId: id,
    entityLabel: defect.name,
    summary: `Deleted defect ${defect.name}`,
    before: snapshot(defect),
  });
}

// ------------------------------------------------------------------ pick-lists kept in settings

export async function updateLists(
  ctx: AuthedCtx,
  body: { shifts?: unknown; locations?: unknown; instruments?: unknown },
): Promise<Settings> {
  const list = (value: unknown, current: string[], label: string, required: boolean): string[] => {
    if (value === undefined) return current;
    if (!Array.isArray(value)) throw invalid(`${label} must be a list.`);
    const items = unique(value.map((v) => trimmed(v).slice(0, 60)).filter(Boolean));
    if (required && !items.length) throw invalid(`Keep at least one entry in ${label.toLowerCase()}.`);
    if (items.length > 60) throw invalid(`${label} holds at most 60 entries.`);
    return items;
  };
  const updated: Settings = {
    ...ctx.settings,
    shifts: list(body.shifts, ctx.settings.shifts, 'Shifts', true),
    locations: list(body.locations, ctx.settings.locations, 'Inspection locations', true),
    instruments: list(body.instruments, ctx.settings.instruments, 'Instruments', false),
  };
  await ctx.repo.saveSettings(updated);
  const diff = changes(ctx.settings, updated);
  await audit(ctx, {
    action: 'update',
    entityType: 'settings',
    entityId: 'lists',
    entityLabel: 'Pick-lists',
    summary: `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

// ------------------------------------------------------------------ inspection limits

type LimitBody = {
  id?: unknown;
  stage?: unknown;
  section?: unknown;
  standard?: unknown;
  revision?: unknown;
  clause?: unknown;
  notes?: unknown;
  checks?: CheckInput[];
  version?: unknown;
};

const limitLabel = (set: Pick<LimitSet, 'code' | 'versionNo' | 'section' | 'stage'>): string =>
  `${set.code} v${set.versionNo} · ${set.section} · ${STAGES[set.stage]}`;

async function readLimitBody(ctx: AuthedCtx, body: LimitBody) {
  const stage = trimmed(body.stage) as Stage;
  const section = trimmed(body.section);
  const standard = trimmed(body.standard);
  const revision = trimmed(body.revision);
  const clause = trimmed(body.clause);
  if (!Object.hasOwn(STAGES, stage) || !section || !standard || !revision || !clause) {
    throw invalid('Enter the full reference and at least one valid limit for each characteristic.');
  }
  if (!(await ctx.repo.getByKey('section', section))) throw invalid('Select a section from the section master.', 'section');
  let checks;
  try {
    checks = cleanChecks(body.checks);
  } catch (error) {
    if (error instanceof ValidationError) throw invalid(error.message, error.field);
    throw error;
  }
  return { stage, section, standard, revision, clause, notes: trimmed(body.notes).slice(0, 1000), checks };
}

/** Creates a draft, or changes a draft (or a rejected version, which becomes a draft again). */
export async function saveLimitDraft(ctx: AuthedCtx, body: LimitBody): Promise<LimitSet> {
  const fields = await readLimitBody(ctx, body);
  const at = iso(ctx);
  const id = trimmed(body.id);
  if (id) {
    const set = await ctx.repo.get('limitSet', id);
    if (!set) throw notFound('Limit set');
    if (set.status !== 'draft' && set.status !== 'rejected') {
      throw invalid('Only a draft can be changed. To change approved limits, create a new version.');
    }
    if (set.versionNo > 1 && (fields.section !== set.section || fields.stage !== set.stage)) {
      throw invalid('A new version keeps the section and stage of the set it replaces.');
    }
    const updated: LimitSet = { ...set, ...fields, status: 'draft', updatedAt: at, version: set.version + 1 };
    if (!(await ctx.repo.update('limitSet', updated, expectedVersion(body, set.version)))) throw stale();
    const diff = changes(set, updated);
    await audit(ctx, {
      action: 'update',
      entityType: 'limit_set',
      entityId: set.id,
      entityLabel: limitLabel(updated),
      summary: `Changed draft: ${diff.fields.join(', ') || 'nothing'}`,
      before: diff.before,
      after: diff.after,
    });
    return updated;
  }
  const code = `LS-${String(await ctx.repo.nextNumber('limit_set')).padStart(4, '0')}`;
  const set: LimitSet = {
    id: ctx.platform.uuid(),
    code,
    versionNo: 1,
    ...fields,
    status: 'draft',
    createdBy: ctx.user.id,
    createdByName: ctx.user.fullName,
    createdAt: at,
    submittedByName: '',
    submittedAt: null,
    decidedBy: null,
    decidedByName: '',
    decidedAt: null,
    decisionNote: '',
    supersedesId: null,
    updatedAt: at,
    version: 1,
  };
  await ctx.repo.insert('limitSet', set);
  await audit(ctx, {
    action: 'create',
    entityType: 'limit_set',
    entityId: set.id,
    entityLabel: limitLabel(set),
    summary: `Drafted limit set for ${set.section} (${STAGES[set.stage]})`,
    after: snapshot(set),
  });
  return set;
}

async function loadSet(ctx: AuthedCtx, id: string): Promise<LimitSet> {
  const set = await ctx.repo.get('limitSet', id);
  if (!set) throw notFound('Limit set');
  return set;
}

export async function submitLimitSet(ctx: AuthedCtx, id: string): Promise<LimitSet> {
  const set = await loadSet(ctx, id);
  if (set.status !== 'draft') throw invalid('Only a draft can be submitted for approval.');
  const at = iso(ctx);
  const updated: LimitSet = {
    ...set,
    status: 'pending',
    submittedByName: ctx.user.fullName,
    submittedAt: at,
    updatedAt: at,
    version: set.version + 1,
  };
  if (!(await ctx.repo.update('limitSet', updated, set.version))) throw stale();
  await audit(ctx, {
    action: 'submit',
    entityType: 'limit_set',
    entityId: id,
    entityLabel: limitLabel(set),
    summary: 'Submitted for QC Manager approval',
  });
  return updated;
}

/** QC Manager approval. The approved version replaces the earlier approved version of the same set. */
export async function approveLimitSet(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<LimitSet> {
  return ctx.repo.transaction(async (tx) => {
    const scoped = { ...ctx, repo: tx };
    const set = await loadSet(scoped, id);
    if (set.status !== 'pending' && set.status !== 'draft') {
      throw invalid('Only a draft or a version awaiting approval can be approved.');
    }
    const at = iso(ctx);
    const updated: LimitSet = {
      ...set,
      status: 'approved',
      submittedByName: set.submittedByName || ctx.user.fullName,
      submittedAt: set.submittedAt ?? at,
      decidedBy: ctx.user.id,
      decidedByName: ctx.user.fullName,
      decidedAt: at,
      decisionNote: trimmed(body.note).slice(0, 500),
      updatedAt: at,
      version: set.version + 1,
    };
    if (!(await tx.update('limitSet', updated, set.version))) throw stale();
    for (const other of await tx.list('limitSet')) {
      if (other.code === set.code && other.id !== set.id && other.status === 'approved') {
        await tx.update(
          'limitSet',
          { ...other, status: 'superseded', updatedAt: at, version: other.version + 1 },
          other.version,
        );
        await audit(scoped, {
          action: 'update',
          entityType: 'limit_set',
          entityId: other.id,
          entityLabel: limitLabel(other),
          summary: `Superseded by v${set.versionNo}`,
          before: { status: 'approved' },
          after: { status: 'superseded' },
        });
      }
    }
    await audit(scoped, {
      action: 'approve',
      entityType: 'limit_set',
      entityId: id,
      entityLabel: limitLabel(set),
      summary: `Approved limits for ${set.section} (${STAGES[set.stage]})`,
      before: { status: set.status },
      after: { status: 'approved', checks: set.checks },
    });
    return updated;
  });
}

export async function rejectLimitSet(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<LimitSet> {
  const set = await loadSet(ctx, id);
  if (set.status !== 'pending') throw invalid('Only a version awaiting approval can be rejected.');
  const note = trimmed(body.note).slice(0, 500);
  if (!note) throw invalid('Enter the reason for rejecting these limits.', 'note');
  const at = iso(ctx);
  const updated: LimitSet = {
    ...set,
    status: 'rejected',
    decidedBy: ctx.user.id,
    decidedByName: ctx.user.fullName,
    decidedAt: at,
    decisionNote: note,
    updatedAt: at,
    version: set.version + 1,
  };
  if (!(await ctx.repo.update('limitSet', updated, set.version))) throw stale();
  await audit(ctx, {
    action: 'reject',
    entityType: 'limit_set',
    entityId: id,
    entityLabel: limitLabel(set),
    summary: `Rejected: ${note}`,
  });
  return updated;
}

/** Withdraws approved limits from use without replacing them. Past inspections keep their link. */
export async function retireLimitSet(ctx: AuthedCtx, id: string, body: { note?: unknown }): Promise<LimitSet> {
  const set = await loadSet(ctx, id);
  if (set.status !== 'approved') throw invalid('Only approved limits can be retired.');
  const note = trimmed(body.note).slice(0, 500);
  if (!note) throw invalid('Enter the reason for retiring these limits.', 'note');
  const at = iso(ctx);
  const updated: LimitSet = { ...set, status: 'retired', decisionNote: note, updatedAt: at, version: set.version + 1 };
  if (!(await ctx.repo.update('limitSet', updated, set.version))) throw stale();
  await audit(ctx, {
    action: 'retire',
    entityType: 'limit_set',
    entityId: id,
    entityLabel: limitLabel(set),
    summary: `Retired: ${note}`,
  });
  return updated;
}

/** Starts the next version of an approved set as a draft copy. */
export async function reviseLimitSet(ctx: AuthedCtx, id: string): Promise<LimitSet> {
  const set = await loadSet(ctx, id);
  if (set.status !== 'approved') throw invalid('A new version starts from the approved version.');
  const family = (await ctx.repo.list('limitSet')).filter((s) => s.code === set.code);
  if (family.some((s) => ['draft', 'pending', 'rejected'].includes(s.status))) {
    throw invalid('This limit set already has a version in preparation. Finish or delete it first.');
  }
  const at = iso(ctx);
  const draft: LimitSet = {
    ...set,
    id: ctx.platform.uuid(),
    versionNo: Math.max(...family.map((s) => s.versionNo)) + 1,
    status: 'draft',
    notes: '',
    createdBy: ctx.user.id,
    createdByName: ctx.user.fullName,
    createdAt: at,
    submittedByName: '',
    submittedAt: null,
    decidedBy: null,
    decidedByName: '',
    decidedAt: null,
    decisionNote: '',
    supersedesId: set.id,
    updatedAt: at,
    version: 1,
  };
  try {
    await ctx.repo.insert('limitSet', draft);
  } catch (error) {
    if (error instanceof DuplicateError) throw stale();
    throw error;
  }
  await audit(ctx, {
    action: 'create',
    entityType: 'limit_set',
    entityId: draft.id,
    entityLabel: limitLabel(draft),
    summary: `Started version ${draft.versionNo} from v${set.versionNo}`,
  });
  return draft;
}

export async function deleteLimitSet(ctx: AuthedCtx, id: string): Promise<void> {
  const set = await loadSet(ctx, id);
  if (set.status === 'pending') {
    throw invalid('This version is waiting for approval. It can be deleted once it has been rejected.');
  }
  if (set.status !== 'draft' && set.status !== 'rejected') {
    throw invalid('Approved limits are kept for the inspections recorded against them. Retire them instead.');
  }
  if (set.createdBy !== ctx.user.id && !can(ctx.user.role, 'approveLimits', 'full') && ctx.user.role !== 'admin') {
    throw forbidden('Only the author, the QC Manager or an administrator can delete this draft.');
  }
  await ctx.repo.remove('limitSet', id);
  await audit(ctx, {
    action: 'delete',
    entityType: 'limit_set',
    entityId: id,
    entityLabel: limitLabel(set),
    summary: 'Deleted draft',
    before: snapshot(set),
  });
}
