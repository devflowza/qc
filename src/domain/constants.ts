/**
 * Fixed vocabularies of the MSM QC process, taken verbatim from the QC team's
 * prototype (R5). Changing a label here changes it on every screen, report and
 * export, so treat them as controlled terms.
 */

export const STAGES = { hot: 'Hot-saw profile', final: 'Final piece inspection' } as const;
export type Stage = keyof typeof STAGES;
export const STAGE_KEYS = Object.keys(STAGES) as Stage[];

/** Inspector dispositions, in the order they appear on forms and reports. */
export const DECISIONS = ['Prime', 'Non Prime', 'Cut Bar', 'Refinish', 'Hold'] as const;
export type Decision = (typeof DECISIONS)[number];

export const SURFACE_CONDITIONS = ['Acceptable', 'Defect found', 'Pending'] as const;
export type SurfaceCondition = (typeof SURFACE_CONDITIONS)[number];

/** Characteristics offered when no limit set and no catalogue nominal is available. */
export const INITIAL_CHECKS: Record<Stage, string[]> = {
  hot: ['Section depth', 'Flange width', 'Web thickness', 'Flange thickness', 'Out of square'],
  final: ['Cut length', 'Sweep', 'Camber', 'Out of square'],
};

/** Reasons that must accompany every disposition other than Prime. */
export const REASON_OPTIONS: Record<Exclude<Decision, 'Prime'>, string[]> = {
  'Non Prime': [
    'Section height outside limits',
    'Flange width outside limits',
    'Web or flange thickness outside limits',
    'Out of square',
    'Web flatness or bow',
    'Sweep or camber',
    'Length outside limits',
    'Twist',
    'Surface defect',
    'End defect',
    'Mass per metre outside limits',
    'Mechanical or chemical test failure',
    'Downgrade approved',
    'Mixed grade or identification',
    'Rolled-in scale or seam',
    'Flange or web damage',
    'Other',
  ],
  Refinish: [
    'Re-straighten for sweep or camber',
    'Correct out of square or twist',
    'Correct web flatness',
    'Surface grinding or dressing',
    'Deburr or dress cut end',
    'Re-cut to ordered length',
    'Re-mark identification',
    'Other',
  ],
  Hold: [
    'Measurements incomplete',
    'Limits or order requirement pending',
    'Sample unavailable',
    'Inspection inaccessible or equipment breakdown',
    'Instrument verification pending',
    'Heat or bundle traceability issue',
    'Mechanical or chemical test pending',
    'Suspected dimensional deviation',
    'Suspected surface defect',
    'Awaiting reinspection',
    'Awaiting QA disposition',
    'Awaiting customer concession',
    'Other',
  ],
  'Cut Bar': [
    'Crop defective end',
    'Remove local surface defect',
    'Remove local dimensional defect',
    'Recover shorter usable length',
    'Remove saw damage or fish tail',
    'Other',
  ],
};

export const reasonsFor = (decision: string): string[] =>
  (REASON_OPTIONS as Record<string, string[]>)[decision] ?? [];

/** Basis of a final inspection entry. */
export const SAMPLING_MODES = ['Random sampling', 'Continuous check after issue'] as const;
export type SamplingMode = (typeof SAMPLING_MODES)[number];

/** How a hot-saw sample was measured. */
export const MEASUREMENT_BASES = [
  'Cooled sample',
  'Corrected to ambient by approved method',
  'As measured hot',
] as const;
export type MeasurementBasis = (typeof MEASUREMENT_BASES)[number];

/** How a final inspection is entered. */
export const ENTRY_MODES = {
  detail: 'Piece-by-piece measurements',
  bundles: 'Bundle totals by decision',
  pieces: 'Piece totals by decision',
  both: 'Bundle and piece totals by decision',
} as const;
export type EntryMode = keyof typeof ENTRY_MODES;

/** Length tolerance bases, stored on the record and printed on reports. */
export const LENGTH_MODE_LABELS: Record<string, string> = {
  plus: '0 / +100 mm',
  symmetric: '±50 mm',
  custom: 'Selected QC limit set',
};

export type DefectCategory = 'Shape' | 'Dimensional' | 'Surface' | 'End' | 'Identification' | 'Other';

/** Defects every installation starts with (the prototype's built-in list). */
export const STANDARD_DEFECTS: ReadonlyArray<{
  id: string;
  name: string;
  unit: string;
  category: DefectCategory;
}> = [
  { id: 'camber', name: 'Camber', unit: 'mm', category: 'Shape' },
  { id: 'sweep', name: 'Sweep', unit: 'mm', category: 'Shape' },
  { id: 'short-length', name: 'Short length', unit: 'mm', category: 'Dimensional' },
  { id: 'long-length', name: 'Excess length', unit: 'mm', category: 'Dimensional' },
  { id: 'out-of-square', name: 'Out of square', unit: 'mm', category: 'Shape' },
  { id: 'web-flatness', name: 'Web flatness', unit: 'mm', category: 'Shape' },
  { id: 'web-off-centre', name: 'Web off-centre', unit: 'mm', category: 'Shape' },
  { id: 'twist', name: 'Twist', unit: 'mm', category: 'Shape' },
  { id: 'flange-width', name: 'Flange width deviation', unit: 'mm', category: 'Dimensional' },
  { id: 'flange-thickness', name: 'Flange thickness deviation', unit: 'mm', category: 'Dimensional' },
  { id: 'web-thickness', name: 'Web thickness deviation', unit: 'mm', category: 'Dimensional' },
  { id: 'height', name: 'Section height deviation', unit: 'mm', category: 'Dimensional' },
  { id: 'mass', name: 'Mass deviation', unit: 'kg/m', category: 'Dimensional' },
  { id: 'groove-mark', name: 'Groove mark', unit: '', category: 'Surface' },
  { id: 'roll-mark', name: 'Roll mark', unit: '', category: 'Surface' },
  { id: 'surface-crack', name: 'Surface crack', unit: '', category: 'Surface' },
  { id: 'lap', name: 'Lap / seam', unit: '', category: 'Surface' },
  { id: 'scale', name: 'Scale / pitting', unit: '', category: 'Surface' },
  { id: 'burr', name: 'Burr / poor cut end', unit: '', category: 'End' },
  { id: 'fishtail', name: 'Fishtail / end defect', unit: '', category: 'End' },
  { id: 'identification', name: 'Identification / traceability issue', unit: '', category: 'Identification' },
  { id: 'other', name: 'Other defect', unit: '', category: 'Other' },
];

export const DEFECT_CATEGORIES: DefectCategory[] = [
  'Shape',
  'Dimensional',
  'Surface',
  'End',
  'Identification',
  'Other',
];

/**
 * Grades every installation starts with (the prototype's list), with the
 * properties QC normally quotes. Strength values are the minimum specified
 * values for the thinnest product range of each standard and are reference
 * data only: the system never accepts or rejects material on them.
 */
export const COMMON_GRADES: ReadonlyArray<{
  name: string;
  standard: string;
  yieldMin: number | null;
  tensileMin: number | null;
  tensileMax: number | null;
  notes: string;
}> = [
  { name: 'S235JR', standard: 'EN 10025-2', yieldMin: 235, tensileMin: 360, tensileMax: 510, notes: 'Impact 27 J at +20 °C' },
  { name: 'S275JR', standard: 'EN 10025-2', yieldMin: 275, tensileMin: 410, tensileMax: 560, notes: 'Impact 27 J at +20 °C' },
  { name: 'S275J0', standard: 'EN 10025-2', yieldMin: 275, tensileMin: 410, tensileMax: 560, notes: 'Impact 27 J at 0 °C' },
  { name: 'S275J2', standard: 'EN 10025-2', yieldMin: 275, tensileMin: 410, tensileMax: 560, notes: 'Impact 27 J at −20 °C' },
  { name: 'S355JR', standard: 'EN 10025-2', yieldMin: 355, tensileMin: 470, tensileMax: 630, notes: 'Impact 27 J at +20 °C' },
  { name: 'S355J0', standard: 'EN 10025-2', yieldMin: 355, tensileMin: 470, tensileMax: 630, notes: 'Impact 27 J at 0 °C' },
  { name: 'S355J2', standard: 'EN 10025-2', yieldMin: 355, tensileMin: 470, tensileMax: 630, notes: 'Impact 27 J at −20 °C' },
  { name: 'S355K2', standard: 'EN 10025-2', yieldMin: 355, tensileMin: 470, tensileMax: 630, notes: 'Impact 40 J at −20 °C' },
  { name: 'S420', standard: 'EN 10025-3 / -4', yieldMin: 420, tensileMin: 520, tensileMax: 680, notes: 'Confirm delivery condition (N or M) on the order' },
  { name: 'S460', standard: 'EN 10025-3 / -4', yieldMin: 460, tensileMin: 540, tensileMax: 720, notes: 'Confirm delivery condition (N or M) on the order' },
  { name: 'ASTM A36', standard: 'ASTM A36/A36M', yieldMin: 250, tensileMin: 400, tensileMax: 550, notes: '' },
  { name: 'ASTM A572 Grade 50', standard: 'ASTM A572/A572M', yieldMin: 345, tensileMin: 450, tensileMax: null, notes: '' },
  { name: 'ASTM A992 Grade 50', standard: 'ASTM A992/A992M', yieldMin: 345, tensileMin: 450, tensileMax: null, notes: 'Yield 345 to 450 MPa; yield-to-tensile ratio 0.85 maximum' },
  { name: 'ASTM A709 Grade 50', standard: 'ASTM A709/A709M', yieldMin: 345, tensileMin: 450, tensileMax: null, notes: '' },
  { name: 'CSA G40.21 50W', standard: 'CSA G40.21', yieldMin: 350, tensileMin: 450, tensileMax: 650, notes: 'Metric designation 350W' },
  { name: 'SS400', standard: 'JIS G 3101', yieldMin: 245, tensileMin: 400, tensileMax: 510, notes: '' },
  { name: 'SM490A', standard: 'JIS G 3106', yieldMin: 325, tensileMin: 490, tensileMax: 610, notes: '' },
  { name: 'SM490B', standard: 'JIS G 3106', yieldMin: 325, tensileMin: 490, tensileMax: 610, notes: 'Impact 27 J at 0 °C' },
  { name: '3SP', standard: 'GOST 380 / GOST 535', yieldMin: 245, tensileMin: 370, tensileMax: 480, notes: 'St3sp' },
];

/** Statistics offered on the register, in display order. */
export const STATISTICS_METRICS: ReadonlyArray<readonly [key: StatisticKey, label: string]> = [
  ['n', 'Count'],
  ['mean', 'Mean'],
  ['sd', 'Sample SD'],
  ['min', 'Minimum'],
  ['max', 'Maximum'],
  ['within', 'Within limits'],
  ['outside', 'Outside limits'],
  ['compliance', 'Measured compliance (%)'],
];
export type StatisticKey = 'n' | 'mean' | 'sd' | 'min' | 'max' | 'within' | 'outside' | 'compliance';

/** Measurement outcomes. */
export const STATUS = {
  within: 'Within limits',
  outside: 'Outside limits',
  pending: 'Pending',
  recorded: 'Recorded',
  unavailable: 'Limit unavailable',
  notEntered: 'Not entered',
  hot: 'Hot reading',
} as const;
export type MeasurementStatus = (typeof STATUS)[keyof typeof STATUS];

/** Outcomes that still allow a piece to be dispositioned Prime. */
export const PRIME_STATUSES: readonly string[] = [STATUS.within, STATUS.recorded, STATUS.notEntered];

/** Identifier of the limits computed from the supplied standards (prototype: 'en-default'). */
export const STANDARD_LIMIT_ID = 'en-default';

export const MAX_PIECES_PER_ENTRY = 500;
