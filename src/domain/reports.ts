/**
 * Inspection register: filtering, the summary and statistics tables, the
 * profile check report grouping and the CSV export.
 *
 * Ported from the QC team's prototype (R5). The CSV keeps the prototype's 51
 * columns in the same order, then adds the columns the full system introduces.
 */
import { DECISIONS, SAMPLING_MODES, STAGES, STATISTICS_METRICS, STATUS, type StatisticKey } from './constants';
import { alertIssue, defectText, dispositionSummary, hasProfileIssue } from './inspection';
import { massDeviation } from './limits';
import type { Inspection, InspectionPiece, Measurement, Plan, RecordedDefect } from './types';
import { isNumber, round, traceKey, trimmed } from './util';

export type RegisterFilter = {
  stage?: string;
  /** Rolling plan number. */
  campaign?: string;
  section?: string;
  grade?: string;
  /** Final inspection basis. */
  sampling?: string;
  shift?: string;
  /** Disposition: matches entries holding at least one piece or total with this decision. */
  decision?: string;
  /** Traceability search: record, report, plan, heat, bloom, bundle, section, bar or piece. */
  query?: string;
  from?: string;
  to?: string;
  fromTime?: string;
  toTime?: string;
  /** 'alerts' = hot-saw records with an issue; 'unreviewed' = not yet reviewed by the QC Manager; 'corrected' = decision corrected. */
  only?: string;
};

export const REGISTER_FILTER_KEYS: Array<keyof RegisterFilter> = [
  'stage',
  'campaign',
  'section',
  'grade',
  'sampling',
  'shift',
  'decision',
  'query',
  'from',
  'to',
  'fromTime',
  'toTime',
  'only',
];

/** Daily time window; a start later than the end wraps over midnight (night shift). */
export function inspectionTimeMatches(record: Pick<Inspection, 'inspectionTime'>, from?: string, to?: string): boolean {
  if (!from && !to) return true;
  const time = record.inspectionTime;
  if (!time) return false;
  return from && to && from > to ? time >= from || time <= to : (!from || time >= from) && (!to || time <= to);
}

/** The values a traceability search looks through. */
export function searchKeys(r: Inspection): string[] {
  return [r.id, r.recordNo, r.reportNo, r.planNo, r.heat, r.bloom, r.bundle, r.section, ...r.pieces.flatMap((p) => [p.id, p.bar])];
}

export function matchesFilter(r: Inspection, f: RegisterFilter): boolean {
  const query = traceKey(f.query);
  return (
    (!f.stage || r.stage === f.stage) &&
    (!f.campaign || traceKey(r.planNo) === traceKey(f.campaign)) &&
    (!f.section || r.section === f.section) &&
    (!f.grade || r.grade === f.grade) &&
    (!f.sampling || (r.stage === 'final' && r.sampling === f.sampling)) &&
    (!f.shift || r.shift === f.shift) &&
    (!f.decision ||
      r.pieces.some((p) => p.decision === f.decision) ||
      Boolean(r.counts?.some((c) => c.decision === f.decision))) &&
    (!f.from || r.date >= f.from) &&
    (!f.to || r.date <= f.to) &&
    inspectionTimeMatches(r, f.fromTime, f.toTime) &&
    (!f.only ||
      (f.only === 'alerts' && r.hasIssue) ||
      (f.only === 'unreviewed' && r.reviewStatus !== 'reviewed') ||
      (f.only === 'corrected' && r.correctionCount > 0)) &&
    (!query || searchKeys(r).some((v) => traceKey(v).includes(query)))
  );
}

/** Text describing the active date and time window, printed above a report. */
export function windowLabel(f: RegisterFilter): string {
  return [
    f.from && `From ${f.from}`,
    f.to && `To ${f.to}`,
    (f.fromTime || f.toTime) && `Daily time ${f.fromTime || '00:00'}–${f.toTime || '23:59'}`,
  ]
    .filter(Boolean)
    .join(' · ');
}

export type Table = Array<Array<string | number>>;

/** One row per campaign, section and grade with counts by disposition. First row is the header. */
export function summaryData(records: Inspection[]): Table {
  const groups = new Map<string, Inspection[]>();
  for (const record of records) {
    const key = JSON.stringify([record.planNo || 'Unlinked', record.section, record.grade]);
    if (!groups.has(key)) groups.set(key, []);
    groups.get(key)!.push(record);
  }
  return [
    [
      'Campaign',
      'Section',
      'Grade',
      'Profile checks',
      'Profile alerts',
      'Final entries',
      'Random entries',
      'Continuous entries',
      'Pieces physically inspected',
      ...DECISIONS.flatMap((d) => [`${d} pieces`, `${d} bundles`]),
    ],
    ...Array.from(groups, ([key, group]) => {
      const final = group.filter((r) => r.stage === 'final');
      const totals = final.flatMap((r) => dispositionSummary(r));
      return [
        ...(JSON.parse(key) as string[]),
        group.length - final.length,
        group.filter(hasProfileIssue).length,
        final.length,
        final.filter((r) => r.sampling === SAMPLING_MODES[0]).length,
        final.filter((r) => r.sampling === SAMPLING_MODES[1]).length,
        final.reduce((n, r) => n + (r.inspectedPieces ?? (r.counts ? 0 : r.pieces.length)), 0),
        ...DECISIONS.flatMap((decision) => {
          const rows = totals.filter((r) => r.decision === decision);
          return [rows.reduce((n, r) => n + r.pieces, 0), rows.reduce((n, r) => n + r.bundles, 0)];
        }),
      ];
    }),
  ];
}

type StatEntry = Pick<Measurement, 'name' | 'unit' | 'status'> & { actual: string | number };

/** Readings grouped as "Stage · characteristic · unit · basis". */
export function statisticGroups(records: Inspection[]): Map<string, StatEntry[]> {
  const groups = new Map<string, StatEntry[]>();
  for (const record of records) {
    const stage = STAGES[record.stage];
    const basis = record.stage === 'hot' ? record.basis || 'Unspecified measurement basis' : '';
    const entries: StatEntry[] = record.pieces.flatMap((piece) => piece.measurements);
    const defects: Array<RecordedDefect | null> = [...record.pieces, ...(record.counts || [])].map((row) => row.defect);
    for (const defect of defects) {
      if (defect && isNumber(defect.value)) {
        entries.push({ name: `Defect value — ${defect.name}`, unit: defect.unit, actual: defect.value as number, status: STATUS.recorded });
      }
    }
    for (const measurement of entries) {
      if (!isNumber(measurement.actual)) continue;
      const label = [stage, measurement.name, measurement.unit, basis].filter(Boolean).join(' · ');
      if (!groups.has(label)) groups.set(label, []);
      groups.get(label)!.push(measurement);
    }
  }
  return groups;
}

export type Statistics = Record<StatisticKey, number | ''>;

export function measurementStatistics(rows: StatEntry[]): Statistics {
  const values = rows.map((m) => Number(m.actual));
  const n = values.length;
  const mean = values.reduce((a, b) => a + b, 0) / n;
  const within = rows.filter((m) => m.status === STATUS.within).length;
  const outside = rows.filter((m) => m.status === STATUS.outside).length;
  return {
    n,
    mean: round(mean),
    sd: n > 1 ? round(Math.sqrt(values.reduce((a, b) => a + (b - mean) ** 2, 0) / (n - 1))) : '',
    min: values.reduce((a, b) => Math.min(a, b), Infinity),
    max: values.reduce((a, b) => Math.max(a, b), -Infinity),
    within,
    outside,
    compliance: within + outside ? round((100 * within) / (within + outside)) : '',
  };
}

/** Statistics table for the chosen parameters and metrics. First row is the header. */
export function statisticsData(records: Inspection[], parameters: string[] = [], metrics: string[] = []): Table {
  const groups = statisticGroups(records);
  const chosen = new Set(parameters);
  const requested = new Set(metrics.length ? metrics : STATISTICS_METRICS.map(([key]) => key));
  const columns = STATISTICS_METRICS.filter(([key]) => requested.has(key));
  const rows: Table = [['Parameter', ...columns.map(([, label]) => label)]];
  for (const [name, values] of groups) {
    if (chosen.size && !chosen.has(name)) continue;
    const stats = measurementStatistics(values);
    rows.push([name, ...columns.map(([key]) => stats[key])]);
  }
  return rows;
}

/**
 * Hot-saw records that print on one profile check report: same report number,
 * date, shift, section, grade, location, basis and limits.
 */
export function profileReportKey(record: Inspection): string {
  const limits = record.pieces[0]?.measurements.map((m) => [m.name, m.unit, m.nominal ?? null, m.min ?? null, m.max ?? null]);
  return JSON.stringify([
    record.reportNo || record.id,
    record.date,
    record.shift,
    record.section,
    record.grade,
    record.location,
    record.basis,
    record.limits?.id,
    record.limits?.standard,
    record.limits?.revision,
    record.limits?.clause,
    limits,
  ]);
}

/** Report blocks in register order: a list of hot-saw records sharing a report, or one final entry. */
export function reportBlocks(records: Inspection[]): Array<Inspection[] | Inspection> {
  const grouped = new Map<string, Inspection[]>();
  const blocks: Array<Inspection[] | Inspection> = [];
  for (const record of records) {
    if (record.stage !== 'hot') {
      blocks.push(record);
      continue;
    }
    const key = profileReportKey(record);
    if (!grouped.has(key)) {
      grouped.set(key, []);
      blocks.push(grouped.get(key)!);
    }
    grouped.get(key)!.push(record);
  }
  return blocks.map((block) =>
    Array.isArray(block)
      ? block.slice().sort((a, b) => (a.inspectionTime || '').localeCompare(b.inspectionTime || ''))
      : block,
  );
}

export const PROFILE_COLUMNS: ReadonlyArray<{ title: string; names: string[] }> = [
  { title: 'Height (mm)', names: ['Section depth'] },
  { title: 'Flange width (mm)', names: ['Flange width'] },
  { title: 'Flange thickness (mm)', names: ['Flange thickness'] },
  { title: 'Web thickness (mm)', names: ['Web thickness'] },
  { title: 'Mass (kg/m)', names: ['Mass per metre'] },
  { title: 'Web off (mm)', names: ['Web off-centre'] },
  { title: 'Out of squareness (mm)', names: ['Out of square', 'Flanges out of square'] },
];

/** Nominal / maximum / minimum rows of the profile check report header. */
export function profileSummaryRows(record: Inspection): Array<{ label: string; cells: string[] }> {
  const checks = record.pieces[0]?.measurements || [];
  return (['nominal', 'max', 'min'] as const).map((key, i) => ({
    label: ['Nominal', 'Maximum', 'Minimum'][i],
    cells: PROFILE_COLUMNS.map((column) => {
      const values = checks.filter(
        (m) =>
          column.names.includes(m.profileBase || m.name) || column.names.some((name) => m.name.startsWith(`${name} — `)),
      );
      const distinct = [...new Set(values.map((m) => (isNumber(m[key]) ? String(m[key]) : '—')))];
      return distinct.length > 1 ? 'See detail' : (distinct[0] ?? '—');
    }),
  }));
}

/** Label of a length tolerance basis as printed on reports. */
export const lengthModeLabel = (mode: string): string =>
  mode === 'plus' ? '0 / +100 mm' : mode === 'symmetric' ? '±50 mm' : mode === 'custom' ? 'Selected QC limit set' : '';

export const CSV_HEADERS = [
  'Record ID',
  'Rolling plan',
  'Profile report no.',
  'Inspection time',
  'Stage',
  'Date',
  'Shift',
  'Inspection location',
  'Inspector',
  'Heat',
  'Bloom',
  'Bundle',
  'Section',
  'Grade',
  'Bundle cut pieces',
  'Parent rolled bar',
  'Piece or sample ID',
  'Instruments',
  'Standard',
  'Revision',
  'Clause',
  'Verified by',
  'Characteristic',
  'Unit',
  'Nominal',
  'Minimum',
  'Maximum',
  'Actual',
  'Mass deviation %',
  'Result',
  'Surface',
  'Decision',
  'Reason',
  'Inspector remarks',
  'Ordered cut length',
  'Length tolerance basis',
  'Measurement basis',
  'Production feedback',
  'Communicated to',
  'Time communicated',
  'Disposition bundles',
  'Disposition pieces',
  'Planned line',
  'Sampling basis',
  'Pieces physically inspected',
  'Defect',
  'Defect value',
  'Defect unit',
  'Profile alert IDs',
  'Cross-check outcome',
  'Profile issue',
  // Added by the full system
  'Record no.',
  'Original decision (before correction)',
  'Review status',
  'Reviewed by',
  'Alert status',
  'Limit set',
  'Submitted by',
  'Saved at',
] as const;

type Cell = string | number | null | undefined;

/** One CSV row per measurement, plus one per disposition total. */
export function measurementRows(records: Inspection[], recordNoOf?: (id: string) => string): Cell[][] {
  return records.flatMap((r) => {
    const alertIds = (r.profileAlerts || []).map((id) => recordNoOf?.(id) ?? id).join(' / ');
    const extra = (defect: RecordedDefect | null) => [
      r.planLine,
      r.sampling,
      r.inspectedPieces,
      defect?.name,
      defect?.value,
      defect?.unit,
      alertIds,
      r.alertReview,
      hasProfileIssue(r) ? alertIssue(r) : '',
    ];
    const added = (original: string | null) => [
      r.recordNo,
      original ?? '',
      r.reviewStatus === 'reviewed' ? 'Reviewed' : 'Submitted',
      r.reviewedByName,
      r.alertStatus === 'none' ? '' : r.alertStatus,
      r.limits?.code ? `${r.limits.code} v${r.limits.versionNo}` : r.limits ? 'Supplied standard' : '',
      r.submittedBy,
      r.savedAt,
    ];
    const pieceRows = r.pieces.flatMap((p: InspectionPiece) =>
      p.measurements.map((m) => [
        r.id,
        r.planNo,
        r.reportNo || (r.stage === 'hot' ? r.recordNo : ''),
        r.inspectionTime,
        STAGES[r.stage],
        r.date,
        r.shift,
        r.location,
        r.inspector,
        r.heat,
        r.bloom,
        r.bundle,
        r.section,
        r.grade,
        r.total,
        p.bar,
        p.id,
        r.instruments,
        r.limits?.standard,
        r.limits?.revision,
        r.limits?.clause,
        r.limits?.verified,
        m.name,
        m.unit,
        m.nominal,
        m.min,
        m.max,
        m.actual,
        m.name === 'Mass per metre' && r.stage === 'hot' ? massDeviation(m.actual, m.nominal) : '',
        m.status,
        p.surface,
        p.decision,
        p.reason,
        p.remarks,
        r.ordered,
        r.lengthMode,
        r.basis,
        r.feedback,
        r.recipient,
        r.feedbackTime,
        '',
        '',
        ...extra(p.defect),
        ...added(p.originalDecision),
      ]),
    );
    const countRows = (r.counts || []).map((c) => {
      const identification = [
        r.id,
        r.planNo,
        '',
        r.inspectionTime,
        STAGES[r.stage],
        r.date,
        r.shift,
        r.location,
        r.inspector,
        r.heat,
        '',
        r.bundle,
        r.section,
        r.grade,
        r.total,
      ];
      return [
        ...identification,
        ...Array(16).fill(''),
        c.decision,
        '',
        c.remarks,
        ...Array(6).fill(''),
        c.bundles || '',
        c.pieces || '',
        ...extra(c.defect),
        ...added(c.originalDecision),
      ];
    });
    return [...pieceRows, ...countRows];
  });
}

/**
 * CSV text for Microsoft Excel: quoted cells, CRLF rows and a byte-order mark
 * are added by the caller. Text that would be read as a formula is prefixed
 * with an apostrophe so a hostile value cannot run in the spreadsheet.
 */
export function toCsv(rows: Cell[][]): string {
  return rows
    .map((row) =>
      row
        .map((v) => {
          const s = String(v ?? '');
          return `"${/^[\s]*[=+\-@]/.test(s) && !isNumber(s) ? "'" : ''}${s.replaceAll('"', '""')}"`;
        })
        .join(','),
    )
    .join('\r\n');
}

export type ReportMode = 'Detail' | 'Summary' | 'Statistics';
export const REPORT_MODES: ReportMode[] = ['Detail', 'Summary', 'Statistics'];

/** Rows of the CSV for a report mode. */
export function csvRows(
  mode: ReportMode,
  records: Inspection[],
  options: { parameters?: string[]; metrics?: string[] } = {},
): Cell[][] {
  if (mode === 'Summary') return summaryData(records);
  if (mode === 'Statistics') return statisticsData(records, options.parameters, options.metrics);
  const numbers = new Map(records.map((r) => [r.id, r.recordNo]));
  return [[...CSV_HEADERS], ...measurementRows(records, (id) => numbers.get(id) ?? id)];
}

// ---------------------------------------------------------------- quality statistics

export type QualityStats = {
  records: number;
  hotChecks: number;
  finalEntries: number;
  alerts: number;
  openAlerts: number;
  /** Pieces and bundles by disposition, from final inspection entries. */
  dispositions: Array<{ decision: string; pieces: number; bundles: number }>;
  piecesInspected: number;
  /** Prime pieces as a share of all dispositioned pieces, percent. */
  primeRate: number | null;
  /** How often each defect was recorded, most frequent first. */
  defects: Array<{ name: string; count: number }>;
  /** Readings outside limits by characteristic, most frequent first. */
  outOfTolerance: Array<{ name: string; stage: string; outside: number; judged: number }>;
  /** Reasons given for dispositions other than Prime. */
  reasons: Array<{ reason: string; count: number }>;
  /** Entries per day. */
  daily: Array<{ date: string; hot: number; final: number; alerts: number; prime: number; other: number }>;
};

/** Accepted and rejected quantities, defect frequency and out-of-tolerance counts. */
export function qualityStats(records: Inspection[]): QualityStats {
  const final = records.filter((r) => r.stage === 'final');
  const totals = final.flatMap((r) => dispositionSummary(r));
  const dispositions = DECISIONS.map((decision) => {
    const rows = totals.filter((t) => t.decision === decision);
    return {
      decision: decision as string,
      pieces: rows.reduce((n, t) => n + t.pieces, 0),
      bundles: rows.reduce((n, t) => n + t.bundles, 0),
    };
  });
  const allPieces = dispositions.reduce((n, d) => n + d.pieces, 0);

  const defectCounts = new Map<string, number>();
  const reasonCounts = new Map<string, number>();
  const tolerance = new Map<string, { name: string; stage: string; outside: number; judged: number }>();
  const days = new Map<string, QualityStats['daily'][number]>();
  for (const r of records) {
    const day = days.get(r.date) ?? { date: r.date, hot: 0, final: 0, alerts: 0, prime: 0, other: 0 };
    if (r.stage === 'hot') day.hot += 1;
    else day.final += 1;
    if (r.hasIssue) day.alerts += 1;
    if (r.stage === 'final') {
      for (const t of dispositionSummary(r)) {
        if (t.decision === 'Prime') day.prime += t.pieces;
        else day.other += t.pieces;
      }
    }
    days.set(r.date, day);

    for (const row of [...r.pieces, ...(r.counts || [])]) {
      if (row.defect) {
        const weight = 'pieces' in row && typeof row.pieces === 'number' ? Math.max(row.pieces, row.bundles, 1) : 1;
        defectCounts.set(row.defect.name, (defectCounts.get(row.defect.name) ?? 0) + weight);
      }
    }
    for (const p of r.pieces) {
      if (p.decision && p.decision !== 'Prime' && p.reason) {
        reasonCounts.set(p.reason, (reasonCounts.get(p.reason) ?? 0) + 1);
      }
      for (const m of p.measurements) {
        if (m.status !== STATUS.within && m.status !== STATUS.outside) continue;
        const name = m.profileBase || m.name;
        const key = `${r.stage}|${name}`;
        const entry = tolerance.get(key) ?? { name, stage: STAGES[r.stage], outside: 0, judged: 0 };
        entry.judged += 1;
        if (m.status === STATUS.outside) entry.outside += 1;
        tolerance.set(key, entry);
      }
    }
  }

  const byCount = <T extends { count: number }>(a: T, b: T) => b.count - a.count;
  return {
    records: records.length,
    hotChecks: records.length - final.length,
    finalEntries: final.length,
    alerts: records.filter((r) => r.hasIssue).length,
    openAlerts: records.filter((r) => r.alertStatus === 'open' || r.alertStatus === 'acknowledged').length,
    dispositions,
    piecesInspected: final.reduce((n, r) => n + (r.inspectedPieces ?? (r.counts ? 0 : r.pieces.length)), 0),
    primeRate: allPieces ? round((100 * dispositions[0].pieces) / allPieces) : null,
    defects: [...defectCounts].map(([name, count]) => ({ name, count })).sort(byCount),
    outOfTolerance: [...tolerance.values()]
      .filter((t) => t.outside > 0)
      .sort((a, b) => b.outside - a.outside || a.name.localeCompare(b.name)),
    reasons: [...reasonCounts].map(([reason, count]) => ({ reason, count })).sort(byCount),
    daily: [...days.values()].sort((a, b) => a.date.localeCompare(b.date)),
  };
}

/** Header line for a campaign: "3 · 2026-12-07 · D · 40 planned blooms". */
export function campaignLabel(plan: Pick<Plan, 'planNo' | 'date' | 'shift' | 'lines'>): string {
  return [plan.planNo, plan.date, plan.shift, `${plan.lines.reduce((n, l) => n + l.blooms, 0)} planned blooms`].join(' · ');
}

/** Option label for the campaign picker: "3 · 2026-12-07 · D · UC 152 × 152 × 23". */
export function campaignOption(plan: Pick<Plan, 'planNo' | 'date' | 'shift' | 'lines'>): string {
  return [plan.planNo, plan.date, plan.shift, [...new Set(plan.lines.map((l) => l.section))].join(', ')]
    .filter(Boolean)
    .join(' · ');
}

export const hasText = (value: unknown): boolean => trimmed(value) !== '';
