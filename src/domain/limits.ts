/**
 * Tolerance engine.
 *
 * A faithful port of the QC team's prototype (R5): the limits computed from
 * the supplied standards (EN 10034:1993 for I and H sections, EN 10279:2000
 * for channels, ASTM A6/A6M for W shapes), the rules that turn a limit set
 * into the characteristics an inspector sees, and the pass / fail decision for
 * each reading. tests/prototype-parity.test.ts checks every catalogue section
 * against the prototype's own output, so change this file only together with
 * the QC team.
 */
import { INITIAL_CHECKS, STANDARD_LIMIT_ID, STATUS, type MeasurementStatus, type Stage } from './constants';
import type { SectionShape } from './catalogue';
import { isNumber, round } from './util';

/** One inspected characteristic and its limits. Blank limits are null. */
export type Check = {
  name: string;
  unit: string;
  nominal?: number | null;
  min?: number | null;
  max?: number | null;
  /** Recorded for information: never judged against limits. */
  informational?: boolean;
  /** May be left blank without holding the piece. */
  optional?: boolean;
  /** Cut length: limits follow the ordered length and the order basis. */
  length?: boolean;
  /**
   * Straightness: maximum = rate x measured cut length. A null rate means the
   * standard gives no band for this section, so a QC limit set is required.
   */
  rate?: number | null;
  /** Name of the standard characteristic a side-specific reading belongs to. */
  profileBase?: string;
};

export type LimitSource = 'standard' | 'qc';

/** A set of limits an inspector can select for one section and stage. */
export type LimitProfile = {
  /** 'en-default' for limits computed from the supplied standard, otherwise the QC limit set id. */
  id: string;
  source: LimitSource;
  section: string;
  stage: Stage;
  standard: string;
  revision: string;
  clause: string;
  /** Who stands behind the limits: 'Supplied standard' or the approving QC Manager. */
  verified: string;
  checks: Check[];
  /** ASTM A6 general W-shape rules. */
  astm?: boolean;
  /** EN 10279 channel rules. */
  channel?: boolean;
  /** QC limit set code and version, e.g. LS-0004 v2. */
  code?: string;
  versionNo?: number;
};

export const FLANGE_WIDTH_POSITIONS = ['Flange width — DS', 'Flange width — OS'];
export const FLANGE_THICKNESS_POSITIONS = [
  'Flange thickness — DS top',
  'Flange thickness — DS bottom',
  'Flange thickness — OS top',
  'Flange thickness — OS bottom',
];

/** Nominal dimensions of a catalogue section, named for its shape. */
export function nominalChecks(shape: SectionShape | null): Check[] {
  if (!shape || shape.tableCode === null) return [];
  const table = shape.tableCode;
  const names =
    table === -1
      ? ['Leg a', 'Leg b', 'Thickness']
      : table === -2
        ? ['Diameter']
        : table === -3
          ? ['Width', 'Thickness']
          : table === -4
            ? ['Rail height H', 'Base width B', 'Head width C', 'Web thickness D']
            : INITIAL_CHECKS.hot.slice(0, 4);
  return names.map((name, i) => ({ name, unit: 'mm', nominal: shape.dims[i] }));
}

/**
 * Limits from the supplied standards for one section and stage, or null when
 * no standard rule applies and a QC limit set is required.
 */
export function standardProfile(shape: SectionShape | null, stage: Stage): LimitProfile | null {
  if (!shape || shape.tableCode === null) return null;
  const section = shape.designation;
  const table = shape.tableCode;
  const [h, b, s, t, mass] = shape.dims;

  // ASTM A6/A6M general W shapes (SI).
  if (/^W\d+x/.test(section) && table === 0) {
    const maxSquare = Number(section.match(/^W(\d+)/)![1]) <= 12 ? 6 : 8;
    const range = (name: string, nominal: number, min: number | null, max: number | null): Check => ({
      name,
      unit: 'mm',
      nominal,
      min,
      max,
    });
    const square = range('Flanges out of square', 0, 0, maxSquare);
    const checks: Check[] =
      stage === 'hot'
        ? [
            range('Section depth', h, h - 3, h + 4),
            range('Flange width', b, b - 5, b + 6),
            { name: 'Web thickness', unit: 'mm', nominal: s, informational: true },
            { name: 'Flange thickness', unit: 'mm', nominal: t, informational: true },
            square,
            range('Web off-centre', 0, 0, 5),
            range('Maximum section depth C', h, null, h + 6),
          ]
        : [
            { name: 'Cut length', unit: 'mm', length: true },
            { name: 'Camber', unit: 'mm', rate: 0.001 },
            { name: 'Sweep', unit: 'mm', rate: b < 150 ? 0.002 : 0.001 },
            square,
            range('End out of square', 0, 0, Math.round(0.016 * Math.max(h, b))),
          ];
    return {
      id: STANDARD_LIMIT_ID,
      source: 'standard',
      section,
      stage,
      standard: 'ASTM A6/A6M – general W shapes, SI',
      revision: '2024',
      clause: stage === 'hot' ? 'Table A1.16' : 'Tables A1.16, A1.22 and A1.24',
      verified: 'Supplied standard',
      checks,
      astm: true,
    };
  }

  // No standard rule: non-EN shapes, angles, rounds, flats, rails, IPN, joists and HLZ.
  if (!table || table < 0 || table === 9 || table === 10 || section.startsWith('HLZ')) return null;

  const channel = table >= 11;
  const info = channel
    ? { standard: 'EN 10279', revision: '2000', clause: `Table ${table <= 12 ? 2 : 1} and §6` }
    : { standard: 'EN 10034', revision: '1993', clause: stage === 'hot' ? 'Tables 1–2' : 'Tables 2–3 and §6' };

  const check = (
    name: string,
    nominal: number | null,
    min: number | null,
    max: number | null,
    unit = 'mm',
  ): Check => ({
    name,
    unit,
    nominal,
    min: min == null ? null : round(min),
    max: max == null ? null : round(max),
  });
  const band = (name: string, n: number, minus: number, plus: number = minus): Check =>
    check(name, n, n - minus, n + plus);

  const out = channel ? (b <= 100 ? 2 : b * 0.025) : b <= 110 ? 1.5 : Math.min(b * 0.02, 6.5);
  const square = check('Out of square', 0, 0, out);
  const web = channel ? band('Web flatness', 0, h <= 100 ? 0.5 : h <= 200 ? 1 : 1.5) : null;
  const offCentre = t < 40 ? (b <= 110 ? 2.5 : b <= 325 ? 3.5 : 5) : b <= 110 ? null : b <= 325 ? 5 : 8;
  const centre = offCentre == null ? null : check('Web off-centre', 0, 0, offCentre);

  let checks: Array<Check | null>;
  if (stage === 'hot') {
    if (channel) {
      checks = [
        band('Section depth', h, h <= 65 ? 1.5 : h <= 200 ? 2 : h <= 400 ? 3 : 4),
        band('Flange width', b, b <= 50 ? 1.5 : b <= 100 ? 2 : b <= 125 ? 2.5 : 3),
        band('Web thickness', s, s <= 10 ? 0.5 : s <= 15 ? 0.7 : 1),
        check('Flange thickness', t, t - (t <= 10 ? 0.5 : t <= 15 ? 1 : 1.5), null),
        check('Heel radius', null, 0, t * 0.3),
        square,
        web,
      ];
    } else {
      const flange: [number, number] =
        t < 6.5
          ? [0.5, 1.5]
          : t < 10
            ? [1, 2]
            : t < 20
              ? [1.5, 2.5]
              : t < 30
                ? [2, 2.5]
                : t < 40
                  ? [2.5, 2.5]
                  : t < 60
                    ? [3, 3]
                    : [4, 4];
      checks = [
        band('Section depth', h, h <= 400 ? 2 : h <= 700 ? 3 : 5, h <= 180 ? 3 : h <= 400 ? 4 : 5),
        band('Flange width', b, b <= 110 ? 1 : b <= 210 ? 2 : b <= 325 ? 4 : 5, b <= 325 ? 4 : 6),
        band('Web thickness', s, s < 7 ? 0.7 : s < 10 ? 1 : s < 20 ? 1.5 : s < 40 ? 2 : s < 60 ? 2.5 : 3),
        band('Flange thickness', t, ...flange),
        square,
        centre,
      ];
    }
  } else {
    const rate = h > 360 ? 0.001 : h > 180 ? 0.0015 : h > 80 && h < 180 ? 0.003 : null;
    checks = [
      { name: 'Cut length', unit: 'mm', length: true },
      { name: 'Straightness qxx', unit: 'mm', rate: channel ? (h <= 150 ? 0.003 : h <= 300 ? 0.002 : 0.0015) : rate },
      { name: 'Straightness qyy', unit: 'mm', rate: channel ? (h <= 150 ? 0.005 : h <= 300 ? 0.003 : 0.002) : rate },
      square,
      web || centre,
    ];
    if (channel && isNumber(mass) && h !== 125) {
      checks.push({ ...band('Mass per metre', mass, mass * (h < 125 ? 0.06 : 0.04)), unit: 'kg/m' });
    }
  }

  return {
    id: STANDARD_LIMIT_ID,
    source: 'standard',
    section,
    stage,
    ...info,
    verified: 'Supplied standard',
    checks: checks.filter((c): c is Check => Boolean(c)),
    channel,
  };
}

/** True when a standard profile lacks a straightness band, so a QC limit set must cover it. */
export const needsStraightnessLimit = (profile: LimitProfile | null): boolean =>
  Boolean(profile?.checks.some((c) => c.rate === null));

/** Length tolerance bases offered for the selected limit set (value, label). */
export function lengthModeOptions(profile: LimitProfile | null): Array<[value: string, label: string]> {
  if (profile?.id !== STANDARD_LIMIT_ID) return [['custom', 'Per selected QC limit set']];
  if (profile.astm) return [['plus', '0 / +100 mm (general W shape)']];
  if (profile.channel) {
    return [
      ['plus', '0 / +100 mm (standard)'],
      ['symmetric', '±50 mm (by agreement)'],
    ];
  }
  return [
    ['symmetric', '±50 mm (ordered length)'],
    ['plus', '0 / +100 mm (minimum length requested)'],
  ];
}

/**
 * Resolves the limits that depend on what was ordered or measured:
 * cut length follows the ordered length and order basis, straightness follows
 * the measured cut length.
 */
export function effectiveCheck(
  check: Check,
  values: Record<string, unknown>,
  ordered: unknown,
  mode: unknown,
): Check {
  if (check.length) {
    if (!isNumber(ordered) || Number(ordered) <= 0 || !mode) return check;
    const length = Number(ordered);
    const symmetric = mode === 'symmetric';
    return { ...check, nominal: length, min: length - (symmetric ? 50 : 0), max: length + (symmetric ? 50 : 100) };
  }
  if (Object.hasOwn(check, 'rate')) {
    const length = values['Cut length'];
    if (!check.rate || !isNumber(length) || Number(length) <= 0) return check;
    return { ...check, min: 0, max: round(Number(length) * check.rate) };
  }
  return check;
}

/**
 * Characteristics for a hot-saw profile sample. Beam flanges are read on the
 * drive side and operator side (and top / bottom for thickness); mass per metre
 * and web off-centre are always offered as optional observations.
 */
export function profileChecks(checks: Check[], shape: SectionShape | null): Check[] {
  const table = shape?.tableCode;
  const split =
    shape != null &&
    table != null &&
    ((table >= 1 && table <= 10) || /^W\d+x|^JIS H/.test(shape.designation));
  const positions = new Map<string, string[]>([
    ['Flange width', FLANGE_WIDTH_POSITIONS],
    ['Flange thickness', FLANGE_THICKNESS_POSITIONS],
  ]);
  const existing = new Set(checks.map((c) => c.name));
  const expanded: Check[] = checks.flatMap((check) =>
    split && positions.has(check.name)
      ? positions
          .get(check.name)!
          .filter((name) => !existing.has(name))
          .map((name) => ({ ...check, name, profileBase: check.name }))
      : [check],
  );
  const mass = table != null ? shape?.dims[4] : undefined;
  const observations: Check[] = [
    { name: 'Mass per metre', unit: 'kg/m', nominal: mass ?? null },
    { name: 'Web off-centre', unit: 'mm' },
  ];
  for (const check of observations) {
    if (!existing.has(check.name)) expanded.push({ ...check, optional: true, informational: true });
  }
  return expanded;
}

/**
 * The characteristics shown for an entry: the selected limit set, else the
 * catalogue nominals (hot saw only), else the stage's starting list.
 */
export function visibleChecks(stage: Stage, active: LimitProfile | null, shape: SectionShape | null): Check[] {
  const nominals = stage === 'final' ? [] : nominalChecks(shape);
  const checks =
    active?.checks ?? (nominals.length ? nominals : INITIAL_CHECKS[stage].map((name) => ({ name, unit: 'mm' })));
  return stage === 'final' ? checks : profileChecks(checks, shape);
}

/** Judges one reading against its limits. */
export function judge(value: unknown, check: Check | null | undefined): MeasurementStatus {
  if (check?.informational) return isNumber(value) ? STATUS.recorded : STATUS.pending;
  if (!isNumber(value)) return STATUS.pending;
  if (!check || (!isNumber(check.min) && !isNumber(check.max))) return STATUS.unavailable;
  return (isNumber(check.min) && Number(value) < Number(check.min)) ||
    (isNumber(check.max) && Number(value) > Number(check.max))
    ? STATUS.outside
    : STATUS.within;
}

/**
 * Outcome for a reading on the entry form. Optional readings may stay blank,
 * and readings taken hot are not judged against the cold limits of a standard.
 */
export function assess(
  value: unknown,
  check: Check,
  context: { stage: Stage; basis?: string; active: LimitProfile | null },
): MeasurementStatus {
  if (check.optional && !isNumber(value)) return STATUS.notEntered;
  if (
    context.stage === 'hot' &&
    context.basis === 'As measured hot' &&
    context.active?.id === STANDARD_LIMIT_ID &&
    isNumber(value)
  ) {
    return STATUS.hot;
  }
  return judge(value, check);
}

/** Deviation of the actual mass from nominal, in percent with two decimals ('' when unknown). */
export function massDeviation(actual: unknown, nominal: unknown): string {
  return isNumber(actual) && isNumber(nominal) && Number(nominal) > 0
    ? round((100 * (Number(actual) - Number(nominal))) / Number(nominal)).toFixed(2)
    : '';
}

/**
 * Which limit set to preselect: keep the inspector's choice, otherwise the
 * standard when it is complete, otherwise the only QC set there is.
 */
export function preferredProfile(matches: LimitProfile[], builtin: LimitProfile | null, selection: string): string {
  if (matches.some((rule) => rule.id === selection)) return selection;
  if (builtin && !needsStraightnessLimit(builtin)) return builtin.id;
  if (matches.length === 1) return matches[0].id;
  const byQC = matches.filter((rule) => rule !== builtin);
  return byQC.length === 1 ? byQC[0].id : '';
}

/** Where to take each reading, printed on the profile check report. */
export function measurementNotes(profile: Pick<LimitProfile, 'standard' | 'channel'> | null, section: string): string {
  const channel = Boolean(profile?.channel) || /^(UPN|UPE|PFC|CH|U |JIS C)/.test(section || '');
  if (channel) return 'Measure height over the web, web thickness at mid-height, and flange thickness at b/2 from the toe.';
  if (profile?.standard === 'EN 10034') {
    return 'Measure height at web centre, web thickness at mid-height, and flange thickness at b/4.';
  }
  return 'Use the measuring positions in the selected standard or approved drawing.';
}
