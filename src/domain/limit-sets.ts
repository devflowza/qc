/**
 * QC-defined limit sets: how an approved set becomes selectable limits, and the
 * rules a set must satisfy before it can be saved. Shared by browser and server.
 */
import type { SectionShape } from './catalogue';
import { catalogueShape } from './catalogue';
import type { Stage } from './constants';
import { ValidationError } from './inspection';
import { standardProfile, type Check, type LimitProfile } from './limits';
import type { LimitSet, Section } from './types';
import { isNumber, trimmed } from './util';

/** Geometry of a section-master row. Catalogue sections take their dimensions from the catalogue. */
export function shapeOfSection(
  section: Pick<Section, 'designation' | 'catalogue' | 'tableCode' | 'dims'> | null | undefined,
): SectionShape | null {
  if (!section) return null;
  if (section.catalogue !== 'custom') {
    const shape = catalogueShape(section.designation);
    if (shape) return shape;
  }
  return {
    designation: section.designation,
    tableCode: section.tableCode,
    dims: section.dims ?? [],
    catalogue: section.catalogue,
  };
}

/** An approved QC limit set as the limits an inspector selects. */
export function profileOfLimitSet(set: LimitSet): LimitProfile {
  return {
    id: set.id,
    source: 'qc',
    section: set.section,
    stage: set.stage,
    standard: set.standard,
    revision: set.revision,
    clause: set.clause,
    verified: set.decidedByName || 'QC Manager',
    // No `rate` key: on a QC set a missing rate must not read as "band missing".
    checks: set.checks.map((c) => ({
      name: c.name,
      unit: c.unit,
      nominal: c.nominal ?? null,
      min: c.min ?? null,
      max: c.max ?? null,
    })),
    code: set.code,
    versionNo: set.versionNo,
  };
}

/** The limits available for one section and stage: the supplied standard, then approved QC sets. */
export function profilesFor(
  shape: SectionShape | null,
  section: string,
  stage: Stage,
  sets: LimitSet[],
): { builtin: LimitProfile | null; matches: LimitProfile[] } {
  return {
    builtin: standardProfile(shape, stage),
    matches: sets
      .filter((s) => s.status === 'approved' && s.stage === stage && s.section === section)
      .map(profileOfLimitSet),
  };
}

/** Label of a limit set in pick-lists and on reports. */
export function profileLabel(profile: LimitProfile): string {
  return profile.source === 'standard'
    ? `${profile.standard} · ${profile.revision}`
    : `${profile.code ?? 'QC set'} v${profile.versionNo ?? 1} · ${profile.standard} · ${profile.revision}`;
}

export type CheckInput = {
  name?: unknown;
  unit?: unknown;
  nominal?: unknown;
  min?: unknown;
  max?: unknown;
};

const numberOrNull = (value: unknown): number | null => (isNumber(value) ? Number(value) : null);

/**
 * The characteristics of a QC limit set, cleaned. Throws with the prototype's
 * wording when a row has no name, no unit, no limit, or minimum above maximum.
 */
export function cleanChecks(rows: CheckInput[] | undefined | null): Check[] {
  const checks = (rows ?? []).map((row) => ({
    name: trimmed(row.name),
    unit: trimmed(row.unit),
    nominal: numberOrNull(row.nominal),
    min: numberOrNull(row.min),
    max: numberOrNull(row.max),
  }));
  const bad = (c: (typeof checks)[number]) =>
    !c.name ||
    !c.unit ||
    c.name.length > 80 ||
    c.unit.length > 16 ||
    (c.min === null && c.max === null) ||
    (c.min !== null && c.max !== null && c.min > c.max);
  if (!checks.length || checks.some(bad)) {
    throw new ValidationError('Enter the full reference and at least one valid limit for each characteristic.', 'checks');
  }
  if (new Set(checks.map((c) => c.name.toLowerCase())).size !== checks.length) {
    throw new ValidationError('Characteristic names must be unique.', 'checks');
  }
  return checks;
}
