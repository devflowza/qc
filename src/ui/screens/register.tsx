'use client';

/**
 * Inspection register and reports.
 *
 * Filters, report layouts and wording follow the QC team's prototype: Detail
 * (summary table, profile check reports and one block per entry), Summary and
 * Statistics, each printable and downloadable as CSV. Added: shift, decision
 * and follow-up filters, and opening an entry to review or correct it.
 */
import { useEffect, useMemo, useState } from 'react';
import type { RegisterResult } from '@/core/inspections';
import { DECISIONS, SAMPLING_MODES, STAGES, STAGE_KEYS, STATISTICS_METRICS } from '@/domain/constants';
import {
  REPORT_MODES,
  campaignLabel,
  measurementStatistics,
  statisticGroups,
  summaryData,
  windowLabel,
  type RegisterFilter,
  type ReportMode,
  type Table,
} from '@/domain/reports';
import type { Plan } from '@/domain/types';
import { addDays, plantToday } from '@/domain/util';
import { api, capabilities, saveFile } from '@/platform/api';
import { useQueryValue } from '@/platform/nav';
import { Dialog, ErrorBox, Field, Loading, SelectField, TextField, dashIfEmpty, useAction, useFeedback, useLoad } from '../kit';
import { SectionOptions } from '../pickers';
import { EntriesTable, InspectionDialog, InspectionReports } from '../records';
import { useLookups, useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

const ONLY_OPTIONS = [
  ['alerts', 'Hot-saw entries with a profile issue'],
  ['unreviewed', 'Awaiting QC Manager review'],
  ['corrected', 'Decision corrected'],
] as const;

const FULL_STEP = 40;

function useDebounced<T>(value: T, ms: number): T {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = window.setTimeout(() => setSettled(value), ms);
    return () => window.clearTimeout(timer);
  }, [value, ms]);
  return settled;
}

function ReportTable({ rows }: { rows: Table }) {
  const [head, ...body] = rows;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            {head.map((title) => (
              <th key={String(title)} scope="col">
                {title}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {body.map((row, i) => (
            <tr key={i}>
              {row.map((value, j) => (
                <td key={j}>{dashIfEmpty(value)}</td>
              ))}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

export function RegisterScreen() {
  const { can, me } = useSession();
  const lookups = useLookups();
  const { toast } = useFeedback();
  const allowed = can('reports');
  const today = plantToday(new Date(), me.settings.timeZone);
  const fromLink = useQueryValue('campaign');
  const [mode, setMode] = useState<ReportMode>('Detail');
  const [filter, setFilter] = useState<RegisterFilter>(() => (fromLink ? { campaign: fromLink } : { from: addDays(today, -30), to: today }));
  const [parameters, setParameters] = useState<string[]>([]);
  const [metrics, setMetrics] = useState<string[]>(STATISTICS_METRICS.map(([key]) => key));
  const [open, setOpen] = useState<string | null>(null);
  const [full, setFull] = useState(FULL_STEP);
  const [csvText, setCsvText] = useState<{ content: string; filename: string } | null>(null);
  const exporting = useAction();

  const query = useDebounced(filter, 350);
  const { data, error, loading, reload } = useLoad<RegisterResult>(allowed ? '/register' : null, query);
  const plans = useLoad<Plan[]>(allowed && can('plans') ? '/plans' : null);
  const records = useMemo(() => data?.records ?? [], [data]);

  const set = (key: keyof RegisterFilter, value: string) => {
    setFull(FULL_STEP);
    setFilter((f) => {
      const next = { ...f };
      if (value) next[key] = value;
      else delete next[key];
      return next;
    });
  };

  const summary = useMemo(() => summaryData(records), [records]);
  const groups = useMemo(() => statisticGroups(records), [records]);
  const parameterNames = useMemo(() => [...groups.keys()].sort(), [groups]);
  const statistics = useMemo(() => {
    const chosen = new Set(parameters.filter((p) => groups.has(p)));
    const columns = STATISTICS_METRICS.filter(([key]) => metrics.includes(key));
    const rows: Table = [['Parameter', ...columns.map(([, label]) => label)]];
    for (const [name, values] of groups) {
      if (chosen.size && !chosen.has(name)) continue;
      const stats = measurementStatistics(values);
      rows.push([name, ...columns.map(([key]) => stats[key])]);
    }
    return rows;
  }, [groups, parameters, metrics]);

  if (!allowed) return <NoAccess what="Reports are not part of your user level." />;

  const campaign = plans.data?.find((p) => p.planNo === filter.campaign);
  const label = windowLabel(filter);
  const nothing = !records.length || (mode === 'Statistics' && (statistics.length === 1 || metrics.length === 0));

  const exportCsv = async () => {
    const file = await exporting.run(() =>
      api.file('/reports/csv', {
        ...query,
        mode,
        parameters: mode === 'Statistics' ? parameters.filter((p) => groups.has(p)).join('|') : undefined,
        metrics: mode === 'Statistics' ? metrics.join('|') : undefined,
      }),
    );
    if (!file) return;
    const outcome = await saveFile(file);
    if (outcome === 'saved') toast(`${file.filename} downloaded.`);
    // Where the page cannot save files, the CSV is shown for copying instead.
    else if (outcome === 'unavailable') setCsvText(file);
  };

  const copyCsv = async () => {
    if (!csvText) return;
    try {
      await navigator.clipboard.writeText(csvText.content);
      toast('CSV copied. Paste it into a spreadsheet.');
    } catch {
      toast('Copying is not allowed here. Select the text and copy it.', true);
    }
  };

  return (
    <>
      <PageHead title="Inspection register & reports" />
      <section className="panel no-print">
        <div className="grid">
          <SelectField label="View" value={mode} onChange={(m) => setMode(m as ReportMode)} options={REPORT_MODES} />
          <SelectField
            label="Rolling campaign"
            value={filter.campaign ?? ''}
            onChange={(v) => set('campaign', v)}
            options={(plans.data ?? []).map((p) => p.planNo)}
            placeholder="All campaigns"
          />
          <SelectField label="Stage" value={filter.stage ?? ''} onChange={(v) => set('stage', v)} options={STAGE_KEYS.map((key) => [key, STAGES[key]] as const)} placeholder="All stages" />
          <Field label="Section">
            {(field) => (
              <select {...field} value={filter.section ?? ''} onChange={(e) => set('section', e.target.value)}>
                <option value="">All sections</option>
                <SectionOptions lookups={lookups} />
              </select>
            )}
          </Field>
          <SelectField label="Grade" value={filter.grade ?? ''} onChange={(v) => set('grade', v)} options={lookups?.grades ?? []} placeholder="All grades" />
          <SelectField label="Final inspection basis" value={filter.sampling ?? ''} onChange={(v) => set('sampling', v)} options={SAMPLING_MODES} placeholder="All sampling modes" />
          <SelectField label="Shift" value={filter.shift ?? ''} onChange={(v) => set('shift', v)} options={me.settings.shifts} placeholder="All shifts" />
          <SelectField label="Decision" value={filter.decision ?? ''} onChange={(v) => set('decision', v)} options={DECISIONS} placeholder="All decisions" />
          <SelectField label="Follow-up" value={filter.only ?? ''} onChange={(v) => set('only', v)} options={ONLY_OPTIONS} placeholder="All entries" />
          <TextField label="Traceability search" value={filter.query ?? ''} onChange={(v) => set('query', v)} placeholder="Heat, bundle, bloom, bar or piece" />
          <TextField label="From date" type="date" value={filter.from ?? ''} onChange={(v) => set('from', v)} />
          <TextField label="To date" type="date" value={filter.to ?? ''} onChange={(v) => set('to', v)} />
          <TextField label="Daily start time" type="time" value={filter.fromTime ?? ''} onChange={(v) => set('fromTime', v)} />
          <TextField label="Daily end time" type="time" value={filter.toTime ?? ''} onChange={(v) => set('toTime', v)} />
        </div>
        <p className="muted">
          Use the same start and end date for a daily report. Time filters use the entered inspection time. The register opens on
          the last 31 days; clear or change the dates for another period.
        </p>
        {mode === 'Statistics' ? (
          <section>
            <div className="grid two">
              <Field label="Measurement parameters">
                {(field) => (
                  <select {...field} multiple size={5} value={parameters} onChange={(e) => setParameters(Array.from(e.target.selectedOptions, (o) => o.value))}>
                    {parameterNames.map((name) => (
                      <option key={name}>{name}</option>
                    ))}
                  </select>
                )}
              </Field>
              <Field label="Statistics to show">
                {(field) => (
                  <select {...field} multiple size={5} value={metrics} onChange={(e) => setMetrics(Array.from(e.target.selectedOptions, (o) => o.value))}>
                    {STATISTICS_METRICS.map(([key, text]) => (
                      <option key={key} value={key}>
                        {text}
                      </option>
                    ))}
                  </select>
                )}
              </Field>
            </div>
            <p className="muted">Select the parameters and statistics to include. An empty parameter selection includes all displayed parameters.</p>
          </section>
        ) : null}
        <ErrorBox error={exporting.error} />
        <div className="actions stack">
          {capabilities.print ? (
            <button type="button" className="primary" disabled={nothing} onClick={() => window.print()}>
              Print / Save as PDF
            </button>
          ) : null}
          <button type="button" className={capabilities.print ? undefined : 'primary'} disabled={nothing || exporting.busy} onClick={() => void exportCsv()}>
            {exporting.busy ? 'Preparing…' : capabilities.download ? 'Download CSV' : 'Export CSV'}
          </button>
          <button type="button" onClick={() => (setFilter({}), setFull(FULL_STEP))}>
            Clear filters
          </button>
          <button type="button" onClick={reload}>
            Refresh
          </button>
        </div>
      </section>

      <ErrorBox error={error} />
      {!data && !error ? <Loading what="Loading the register" /> : null}
      {data ? (
        <div id="report" aria-busy={loading}>
          <section className="panel">
            <h3>{mode} report</h3>
            <p className="print-only">
              {me.settings.orgName}
              {me.settings.orgUnit ? ` · ${me.settings.orgUnit}` : ''} · {me.settings.appTitle} · printed {today} by {me.user.fullName}
            </p>
            {campaign ? (
              <p>
                <strong>Rolling campaign</strong> {campaignLabel(campaign)}
              </p>
            ) : filter.campaign ? (
              <p>
                <strong>Rolling campaign</strong> {filter.campaign}
              </p>
            ) : null}
            {label ? <p>{label}</p> : null}
            <p>{records.length} inspection records</p>
            {data.truncated ? (
              <p className="warn">
                More than {data.limit} entries match, so this report holds the most recent {data.limit}. Narrow the dates or
                filters for a complete report.
              </p>
            ) : null}
            {mode === 'Statistics' ? (
              <>
                <ReportTable rows={statistics} />
                <p>
                  Compliance uses readings with evaluated limits. Statistics describe measured samples. Use the section and grade
                  filters for comparable groups.
                </p>
              </>
            ) : (
              <ReportTable rows={summary} />
            )}
          </section>

          {mode === 'Detail' && records.length ? (
            <>
              <section className="panel no-print">
                <h3>Entries</h3>
                <p className="muted">Select an entry to read it in full{can('reviewInspections', 'full') ? ', mark it reviewed or correct its decision' : ''}.</p>
                <EntriesTable records={records.slice(0, 300)} onOpen={setOpen} />
                {records.length > 300 ? <p className="hint stack">The first 300 entries are listed. Narrow the filters to list the others.</p> : null}
              </section>
              <InspectionReports records={records.slice(0, full)} />
              {records.length > full ? (
                <section className="panel no-print">
                  <p>
                    {full} of {records.length} entries are shown in full. Printing includes only the entries shown.
                  </p>
                  <div className="actions">
                    <button type="button" onClick={() => setFull((n) => n + 200)}>
                      Show 200 more
                    </button>
                    <button type="button" onClick={() => setFull(records.length)}>
                      Show all {records.length}
                    </button>
                  </div>
                </section>
              ) : null}
            </>
          ) : null}
        </div>
      ) : null}

      {open ? <InspectionDialog id={open} onClose={() => setOpen(null)} onChanged={reload} /> : null}
      {csvText ? (
        <Dialog
          large
          title={csvText.filename}
          onClose={() => setCsvText(null)}
          footer={
            <>
              <button type="button" onClick={() => void copyCsv()}>
                Copy
              </button>
              <button type="button" className="primary" onClick={() => setCsvText(null)}>
                Close
              </button>
            </>
          }
        >
          <p className="muted">This page cannot save files here. Copy the text into a spreadsheet; the installed system downloads the file directly.</p>
          <textarea readOnly rows={16} value={csvText.content} className="mono" onFocus={(e) => e.currentTarget.select()} />
        </Dialog>
      ) : null}
    </>
  );
}
