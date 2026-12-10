'use client';

/**
 * How a saved inspection is shown: the entry tables, the detail of one entry,
 * the hot-saw Profile Check Report, and the dialog where the QC Manager reviews
 * or corrects and where alerts are followed up. The report layouts follow the
 * QC team's prototype.
 */
import { useState } from 'react';
import type { InspectionDetail } from '@/core/inspections';
import { DECISIONS, STAGES, reasonsFor, type Stage } from '@/domain/constants';
import { alertIssue, defectText, dispositionSummary, hasProfileIssue } from '@/domain/inspection';
import { FLANGE_THICKNESS_POSITIONS, FLANGE_WIDTH_POSITIONS, massDeviation, measurementNotes } from '@/domain/limits';
import { PROFILE_COLUMNS, lengthModeLabel, profileSummaryRows, reportBlocks } from '@/domain/reports';
import type { Inspection, InspectionPiece } from '@/domain/types';
import { addDays, plantDateTime, plantToday } from '@/domain/util';
import { api } from '@/platform/api';
import {
  Chip,
  Dialog,
  ErrorBox,
  Loading,
  SelectField,
  TextAreaField,
  dashIfEmpty,
  decisionTone,
  statusTone,
  useAction,
  useFeedback,
  useLoad,
} from './kit';
import { useSession } from './session';

const cell = (value: unknown) => <td>{dashIfEmpty(value)}</td>;

export function AlertChip({ record }: { record: Pick<Inspection, 'hasIssue' | 'alertStatus'> }) {
  if (!record.hasIssue || record.alertStatus === 'none') return null;
  if (record.alertStatus === 'open') return <Chip tone="fail">Alert open</Chip>;
  if (record.alertStatus === 'acknowledged') return <Chip tone="warn">Alert acknowledged</Chip>;
  return <Chip>Alert closed</Chip>;
}

export function DecisionChips({ record }: { record: Inspection }) {
  return (
    <span className="row" style={{ gap: 4 }}>
      {dispositionSummary(record).map((d) => (
        <Chip key={d.decision} tone={decisionTone(d.decision)}>
          {d.decision}
          {record.stage === 'final' ? ` ${[d.bundles ? `${d.bundles} bdl` : '', d.pieces ? `${d.pieces} pc` : ''].filter(Boolean).join(' / ')}` : ''}
        </Chip>
      ))}
    </span>
  );
}

// ---------------------------------------------------------------- entry list

export function EntriesTable({ records, onOpen, hits }: { records: Inspection[]; onOpen: (id: string) => void; hits?: Set<string> }) {
  if (!records.length) return <p className="muted">No inspection entries.</p>;
  return (
    <div className="scroll">
      <table>
        <thead>
          <tr>
            <th>Record</th>
            <th>Date / time</th>
            <th>Shift</th>
            <th>Campaign</th>
            <th>Section · grade</th>
            <th>Heat</th>
            <th>Bloom / bundle</th>
            <th>Decision</th>
            <th>Status</th>
          </tr>
        </thead>
        <tbody>
          {records.map((r) => (
            <tr
              key={r.id}
              className={`clickable${hits?.has(r.id) ? ' hit' : ''}`}
              onClick={() => onOpen(r.id)}
              onKeyDown={(event) => event.key === 'Enter' && onOpen(r.id)}
              tabIndex={0}
            >
              <td className="mono nowrap">{r.recordNo}</td>
              <td className="nowrap">
                {r.date} {r.inspectionTime}
              </td>
              <td>{r.shift}</td>
              <td>{dashIfEmpty(r.planNo)}</td>
              <td>
                {r.section} · {r.grade}
              </td>
              <td className="mono">{r.heat}</td>
              <td className="mono">{[r.bloom, r.bundle].filter(Boolean).join(' / ') || '—'}</td>
              <td>
                <DecisionChips record={r} />
              </td>
              <td>
                <span className="row" style={{ gap: 4 }}>
                  <AlertChip record={r} />
                  {r.correctionCount ? <Chip tone="plum">Corrected</Chip> : null}
                  {r.reviewStatus === 'reviewed' ? <Chip tone="pass">Reviewed</Chip> : null}
                </span>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

/** The latest entries of one stage, under the entry form. */
export function RecentEntries({ stage }: { stage: Stage }) {
  const { me } = useSession();
  const today = plantToday(new Date(), me.settings.timeZone);
  const { data, error, reload } = useLoad<{ records: Inspection[] }>('/register', { stage, from: addDays(today, -1) });
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section className="panel no-print">
      <div className="spread">
        <h3 style={{ margin: 0 }}>Entries since yesterday</h3>
        <button type="button" className="small" onClick={reload}>
          Refresh
        </button>
      </div>
      <div className="stack">
        <ErrorBox error={error} />
        {data ? <EntriesTable records={data.records.slice(0, 25)} onOpen={setOpen} /> : error ? null : <Loading />}
      </div>
      {open ? <InspectionDialog id={open} onClose={() => setOpen(null)} onChanged={reload} /> : null}
    </section>
  );
}

// ---------------------------------------------------------------- one entry in full

function CountsTable({ record }: { record: Inspection }) {
  return (
    <div className="scroll stack">
      <table>
        <thead>
          <tr>
            <th>Disposition</th>
            <th>Bundles</th>
            <th>Pieces</th>
            <th>Defect / measured value</th>
            <th>Reason / remarks</th>
          </tr>
        </thead>
        <tbody>
          {(record.counts ?? []).map((row) => (
            <tr key={row.pk}>
              {cell(row.decision)}
              {cell(row.bundles || '')}
              {cell(row.pieces || '')}
              {cell(defectText(row.defect))}
              {cell(row.remarks)}
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function PieceDetail({ piece }: { piece: InspectionPiece }) {
  return (
    <section className="piece stack">
      <p>
        <strong className="mono">{piece.id}</strong>
        {piece.bar ? ` · Parent bar ${piece.bar}` : ''} · {piece.decision}
        {piece.originalDecision ? ` (inspector recorded ${piece.originalDecision}; corrected by QC Manager)` : ''}
        {piece.defect ? ` · ${defectText(piece.defect)}` : ''} · Surface {piece.surface}
        {piece.reason ? ` · ${piece.reason}` : ''}
      </p>
      {piece.remarks ? (
        <p>
          <strong>Inspector remarks</strong> {piece.remarks}
        </p>
      ) : null}
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Characteristic</th>
              <th>Unit</th>
              <th>Nominal</th>
              <th>Min</th>
              <th>Max</th>
              <th>Actual</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {piece.measurements.map((m) => (
              <tr key={m.name}>
                {cell(m.name)}
                {cell(m.unit)}
                {cell(m.nominal)}
                {cell(m.min)}
                {cell(m.max)}
                <td className="mono">{dashIfEmpty(m.actual)}</td>
                <td className={statusTone(m.status) === 'pass' ? 'pass status' : statusTone(m.status) === 'fail' ? 'fail status' : undefined}>
                  {m.status}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

/** One entry as the prototype's detail report prints it, with the fields the full system adds. */
export function ReportDetail({ record: r, numberOf }: { record: Inspection; numberOf?: (id: string) => string }) {
  const zone = useSession().me.settings.timeZone;
  const details: Array<[string, unknown]> = [
    ['Rolling campaign', r.planNo],
    ['Planned line', r.planLine],
    ['Inspection basis', r.sampling],
    ['Pieces physically inspected', r.inspectedPieces],
    ['Profile alert IDs', r.profileAlerts.map((id) => numberOf?.(id) ?? id).join(', ')],
    ['Cross-check outcome', r.alertReview],
    ['Bloom alert', hasProfileIssue(r) ? r.issueText || alertIssue(r) : ''],
    ['Inspection time', r.inspectionTime],
    ['Profile report no.', r.reportNo],
    ['Heat', r.heat],
    ['Bundle', r.bundle],
    ['Section', r.section],
    ['Grade', r.grade],
    ['Shift', r.shift],
    ['Inspection location', r.location],
    ['Inspector', r.inspector],
    ['Submitted by', r.submittedBy],
    ['Bloom', r.bloom],
    ['Hot-saw sample', r.sample],
    ['Total cut pieces', r.total],
    ['Instrument IDs', r.instruments],
    ['Ordered cut length (mm)', r.ordered],
    ['Length tolerance basis', lengthModeLabel(r.lengthMode)],
    ['Measurement basis', r.basis],
    ['Entry method', r.counts ? 'Disposition totals' : 'Measurement record'],
    ['Standard', r.counts ? '' : r.limits?.standard || 'Limits pending'],
    ['Revision', r.limits?.revision],
    ['Clause / table', r.limits?.clause],
    ['Verified by', r.limits?.verified],
    ['QC limit set', r.limits?.code ? `${r.limits.code} v${r.limits.versionNo}` : ''],
    ['Production feedback', r.feedback],
    ['Communicated to', r.recipient],
    ['Time communicated', r.feedbackTime],
    ['Production response', r.ackAt ? `${r.ackNote} — ${r.ackByName}, ${plantDateTime(r.ackAt, zone)}` : ''],
    ['Alert closed', r.closedAt ? `${r.closeNote} — ${r.closedByName}, ${plantDateTime(r.closedAt, zone)}` : ''],
    ['QC Manager review', r.reviewedAt ? `${r.reviewedByName}, ${plantDateTime(r.reviewedAt, zone)}${r.reviewNote ? ` — ${r.reviewNote}` : ''}` : ''],
    ['Saved', plantDateTime(r.savedAt, zone)],
  ];
  return (
    <section className="panel">
      <h3>
        {STAGES[r.stage]} · {r.date} · <span className="mono">{r.recordNo}</span>
      </h3>
      <div className="kv">
        {details
          .filter(([, value]) => value !== '' && value !== null && value !== undefined)
          .map(([label, value]) => (
            <div key={label}>
              <strong>{label}</strong>
              {String(value)}
            </div>
          ))}
      </div>
      {r.counts ? (
        <CountsTable record={r} />
      ) : r.stage === 'final' ? (
        <div className="scroll stack">
          <table>
            <thead>
              <tr>
                <th>Cut piece ID</th>
                <th>Parent rolled bar</th>
                <th>Decision</th>
                <th>Reason</th>
                <th>Inspector remarks</th>
              </tr>
            </thead>
            <tbody>
              {r.pieces.map((p) => (
                <tr key={p.pk}>
                  <td className="mono">{dashIfEmpty(p.id)}</td>
                  <td className="mono">{dashIfEmpty(p.bar)}</td>
                  {cell(p.originalDecision ? `${p.decision} (was ${p.originalDecision})` : p.decision)}
                  {cell(p.reason)}
                  {cell(p.remarks)}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
      {r.pieces.map((p) => (
        <PieceDetail key={p.pk} piece={p} />
      ))}
    </section>
  );
}

function ProfileSummary({ record }: { record: Inspection }) {
  const rows = profileSummaryRows(record);
  return (
    <table>
      <thead>
        <tr>
          <th>Section / Grade</th>
          <th>Dimension</th>
          {PROFILE_COLUMNS.map((c) => (
            <th key={c.title} scope="col">
              {c.title}
            </th>
          ))}
          <th>Surface</th>
          <th>Remarks</th>
        </tr>
      </thead>
      <tbody>
        {rows.map((row, i) => (
          <tr key={row.label}>
            {i === 0 ? (
              <th rowSpan={3}>
                {record.section}
                <br />
                {record.grade}
              </th>
            ) : null}
            <th scope="row">{row.label}</th>
            {row.cells.map((value, j) => (
              <td key={j}>{value}</td>
            ))}
            {i === 0 ? (
              <>
                <td rowSpan={3}>See sample rows</td>
                <td rowSpan={3}>See sample rows</td>
              </>
            ) : null}
          </tr>
        ))}
      </tbody>
    </table>
  );
}

/** The hot-saw Profile Check Report: samples sharing a report number on one sheet. */
export function ProfileReport({ records, numberOf }: { records: Inspection[]; numberOf?: (id: string) => string }) {
  const first = records[0];
  const rows = records.flatMap((r) => r.pieces.map((p) => ({ r, p })));
  const single = rows.some(({ p }) => p.measurements.some((m) => m.name === 'Flange width' || m.name === 'Flange thickness'));
  const channel = Boolean(first.limits?.channel) || /^(UPN|UPE|PFC|CH|U |JIS C)/.test(first.section || '');
  return (
    <>
      <section className="panel profile-report">
        <h3>Profile Check Report</h3>
        <p>
          <strong>Date</strong> {first.date} &nbsp; <strong>Shift</strong> {first.shift} &nbsp; <strong>Report No.</strong>{' '}
          {first.reportNo || first.recordNo}
        </p>
        <div className="scroll">
          <ProfileSummary record={first} />
        </div>
        <p>DS = Drive Side &nbsp; OS = Operator Side &nbsp; Dimensions in mm. Mass in kg/m.</p>
        <p>
          <strong>Measurement notes</strong> {measurementNotes(first.limits, first.section)} Mark DS and OS on the sample
          before measurement where side-specific readings apply. Single-location flange readings appear in the inspection
          details.
        </p>
        <div className="scroll">
          <table className="profile-readings">
            <thead>
              <tr>
                <th rowSpan={3}>Sl. No.</th>
                <th rowSpan={3}>Time</th>
                <th rowSpan={3}>Bloom / Piece No.</th>
                <th rowSpan={3}>Heat No.</th>
                <th rowSpan={3}>Height h</th>
                <th colSpan={2}>Flange width b</th>
                <th colSpan={4}>Flange thickness t</th>
                <th rowSpan={3}>Web thickness s</th>
                <th rowSpan={3}>Out of square</th>
                <th rowSpan={3}>Web off (b1−b2)/2</th>
                <th colSpan={2}>Mass kg/m</th>
                <th rowSpan={3}>Surface</th>
                <th rowSpan={3}>Remarks</th>
              </tr>
              <tr>
                <th rowSpan={2}>DS</th>
                <th rowSpan={2}>OS</th>
                <th colSpan={2}>DS</th>
                <th colSpan={2}>OS</th>
                <th rowSpan={2}>Actual</th>
                <th rowSpan={2}>% deviation</th>
              </tr>
              <tr>
                <th>Top</th>
                <th>Bottom</th>
                <th>Top</th>
                <th>Bottom</th>
              </tr>
            </thead>
            <tbody>
              {rows.map(({ r, p }, i) => {
                const get = (name: string) => p.measurements.find((m) => m.name === name);
                const mass = get('Mass per metre');
                const readings = [
                  i + 1,
                  r.inspectionTime,
                  [r.bloom, p.id].filter(Boolean).join(' / '),
                  r.heat,
                  get('Section depth')?.actual,
                  ...FLANGE_WIDTH_POSITIONS.map((name) => get(name)?.actual),
                  ...FLANGE_THICKNESS_POSITIONS.map((name) => get(name)?.actual),
                  get('Web thickness')?.actual,
                  (get('Out of square') ?? get('Flanges out of square'))?.actual,
                  get('Web off-centre')?.actual,
                  mass?.actual,
                  massDeviation(mass?.actual, mass?.nominal),
                  p.surface,
                  p.remarks,
                ];
                return (
                  <tr key={p.pk}>
                    {readings.map((value, j) => (
                      <td key={j}>{dashIfEmpty(value)}</td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        {channel || single ? (
          <>
            <p>
              <strong>Single-location flange readings</strong>
            </p>
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Sl. No.</th>
                    <th>Flange width (mm)</th>
                    <th>Flange thickness (mm)</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map(({ p }, i) => (
                    <tr key={p.pk}>
                      <td>{i + 1}</td>
                      {['Flange width', 'Flange thickness'].map((name) => (
                        <td key={name}>{dashIfEmpty(p.measurements.find((m) => m.name === name)?.actual)}</td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </>
        ) : null}
      </section>
      {records.map((r) => (
        <ReportDetail key={r.id} record={r} numberOf={numberOf} />
      ))}
    </>
  );
}

/** The detail report: profile check reports for hot-saw samples, one block per final entry. */
export function InspectionReports({ records }: { records: Inspection[] }) {
  const numbers = new Map(records.map((r) => [r.id, r.recordNo]));
  const numberOf = (id: string) => numbers.get(id) ?? id;
  return (
    <>
      {reportBlocks(records).map((block) =>
        Array.isArray(block) ? (
          <ProfileReport key={block[0].id} records={block} numberOf={numberOf} />
        ) : (
          <ReportDetail key={block.id} record={block} numberOf={numberOf} />
        ),
      )}
    </>
  );
}

// ---------------------------------------------------------------- the entry dialog

type CountDraft = { decision: string; bundles: string; pieces: string; remarks: string };

function CorrectionForm({ detail, onDone, onCancel }: { detail: InspectionDetail; onDone: (next: InspectionDetail) => void; onCancel: () => void }) {
  const { record } = detail;
  const { busy, error, run } = useAction();
  const [piecePk, setPiecePk] = useState(record.pieces[0]?.pk ?? '');
  const piece = record.pieces.find((p) => p.pk === piecePk);
  const [decision, setDecision] = useState('');
  const [reason, setReason] = useState('');
  const [remarks, setRemarks] = useState(piece?.remarks ?? '');
  const [why, setWhy] = useState('');
  const [counts, setCounts] = useState<CountDraft[]>(() =>
    DECISIONS.map((d) => {
      const row = record.counts?.find((c) => c.decision === d);
      return { decision: d, bundles: row?.bundles ? String(row.bundles) : '', pieces: row?.pieces ? String(row.pieces) : '', remarks: row?.remarks ?? '' };
    }),
  );
  const save = async () => {
    const body = record.counts
      ? { counts: counts.map((c) => ({ ...c, bundles: Number(c.bundles) || 0, pieces: Number(c.pieces) || 0 })), correctionReason: why }
      : { piecePk, decision, reason, remarks, correctionReason: why };
    const next = await run(() => api.post<InspectionDetail>(`/inspections/${record.id}/correct`, body));
    if (next) onDone(next);
  };
  return (
    <section className="panel">
      <h3>Correct inspection decision</h3>
      <p className="muted">
        The inspector’s original decision stays on record. The correction, your name, the time and the reason are written
        to the audit log.
      </p>
      {record.counts ? (
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Decision</th>
                {record.entryMode !== 'pieces' ? <th>Bundles</th> : null}
                {record.entryMode !== 'bundles' ? <th>Pieces</th> : null}
                <th>Reason / remarks</th>
              </tr>
            </thead>
            <tbody>
              {counts.map((row, i) => {
                const change = (patch: Partial<CountDraft>) => setCounts((list) => list.map((c, j) => (j === i ? { ...c, ...patch } : c)));
                return (
                  <tr key={row.decision}>
                    <th scope="row">{row.decision}</th>
                    {record.entryMode !== 'pieces' ? (
                      <td>
                        <input className="num" inputMode="numeric" aria-label={`${row.decision} bundles`} value={row.bundles} onChange={(e) => change({ bundles: e.target.value })} />
                      </td>
                    ) : null}
                    {record.entryMode !== 'bundles' ? (
                      <td>
                        <input className="num" inputMode="numeric" aria-label={`${row.decision} pieces`} value={row.pieces} onChange={(e) => change({ pieces: e.target.value })} />
                      </td>
                    ) : null}
                    <td>
                      <input aria-label={`${row.decision} reason or remarks`} value={row.remarks} onChange={(e) => change({ remarks: e.target.value })} />
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      ) : (
        <div className="grid">
          {record.pieces.length > 1 ? (
            <SelectField
              label="Piece"
              value={piecePk}
              onChange={(pk) => {
                setPiecePk(pk);
                setRemarks(record.pieces.find((p) => p.pk === pk)?.remarks ?? '');
              }}
              options={record.pieces.map((p) => [p.pk, `${p.id} · ${p.decision}`] as const)}
            />
          ) : null}
          <SelectField
            label="Corrected decision"
            value={decision}
            onChange={(d) => {
              setDecision(d);
              setReason('');
            }}
            options={DECISIONS}
            placeholder={`Currently ${piece?.decision ?? ''}`}
            required
          />
          <SelectField label="Reason" value={reason} onChange={setReason} options={reasonsFor(decision)} placeholder="Select reason" disabled={!decision || decision === 'Prime'} />
          <TextAreaField className="wide" label="Remarks on the piece" value={remarks} onChange={setRemarks} />
        </div>
      )}
      <div className="stack">
        <TextAreaField label="Reason for the correction" value={why} onChange={setWhy} required hint="For example: re-inspection result, customer concession reference, entry error." />
      </div>
      <div className="stack">
        <ErrorBox error={error} />
      </div>
      <div className="actions stack">
        <button type="button" className="primary" onClick={() => void save()} disabled={busy}>
          {busy ? 'Saving…' : 'Save correction'}
        </button>
        <button type="button" onClick={onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </section>
  );
}

function NoteAction(props: { title: string; label: string; hint: string; action: string; onSave: (note: string) => Promise<unknown>; onCancel: () => void; optional?: boolean }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  return (
    <section className="panel">
      <h3>{props.title}</h3>
      <TextAreaField label={props.label} value={note} onChange={setNote} hint={props.hint} required={!props.optional} />
      <div className="stack">
        <ErrorBox error={error} />
      </div>
      <div className="actions stack">
        <button type="button" className="primary" disabled={busy} onClick={() => void run(() => props.onSave(note))}>
          {busy ? 'Saving…' : props.action}
        </button>
        <button type="button" onClick={props.onCancel} disabled={busy}>
          Cancel
        </button>
      </div>
    </section>
  );
}

/** One entry in full, with the follow-up actions the user's level allows. */
export function InspectionDialog({ id, onClose, onChanged }: { id: string; onClose: () => void; onChanged?: () => void }) {
  const { can, me, reloadAlerts } = useSession();
  const { toast } = useFeedback();
  const { data, error, reload, set } = useLoad<InspectionDetail>(`/inspections/${id}`);
  const [mode, setMode] = useState<'' | 'correct' | 'review' | 'acknowledge' | 'close'>('');
  const record = data?.record;
  const changed = (message: string) => {
    setMode('');
    toast(message);
    reload();
    reloadAlerts();
    onChanged?.();
  };
  const alertOpen = record?.stage === 'hot' && record.hasIssue && record.alertStatus !== 'none';
  return (
    <Dialog
      large
      title={record ? `${STAGES[record.stage]} · ${record.recordNo}` : 'Inspection entry'}
      onClose={onClose}
      footer={
        record ? (
          <>
            {!mode && alertOpen && record.alertStatus === 'open' && can('acknowledgeAlerts', 'full') ? (
              <button type="button" onClick={() => setMode('acknowledge')}>
                Acknowledge alert
              </button>
            ) : null}
            {!mode && alertOpen && record.alertStatus !== 'closed' && can('feedback', 'full') ? (
              <button type="button" onClick={() => setMode('close')}>
                Close alert
              </button>
            ) : null}
            {!mode && can('correctDecision', 'full') ? (
              <button type="button" onClick={() => setMode('correct')}>
                Correct decision
              </button>
            ) : null}
            {!mode && can('reviewInspections', 'full') && record.reviewStatus !== 'reviewed' ? (
              <button type="button" onClick={() => setMode('review')}>
                Mark reviewed
              </button>
            ) : null}
            <button type="button" className="primary" onClick={onClose}>
              Close
            </button>
          </>
        ) : null
      }
    >
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : null}
      {data && record ? (
        <>
          <div className="row">
            <DecisionChips record={record} />
            <AlertChip record={record} />
            {record.correctionCount ? <Chip tone="plum">Decision corrected</Chip> : null}
            <Chip tone={record.reviewStatus === 'reviewed' ? 'pass' : undefined}>
              {record.reviewStatus === 'reviewed' ? `Reviewed by ${record.reviewedByName}` : 'Awaiting QC Manager review'}
            </Chip>
          </div>
          {mode === 'correct' ? (
            <CorrectionForm
              detail={data}
              onCancel={() => setMode('')}
              onDone={(next) => {
                set(next);
                changed('Decision corrected and recorded in the audit log.');
              }}
            />
          ) : null}
          {mode === 'review' ? (
            <NoteAction
              title="QC Manager review"
              label="Review note"
              hint="Optional."
              optional
              action="Mark reviewed"
              onCancel={() => setMode('')}
              onSave={async (note) => {
                await api.post(`/inspections/${record.id}/review`, { note });
                changed('Entry marked as reviewed.');
              }}
            />
          ) : null}
          {mode === 'acknowledge' ? (
            <NoteAction
              title="Production response"
              label="Action taken or planned"
              hint="For example: roll gap adjusted on the finishing stand at 11:05."
              action="Acknowledge alert"
              onCancel={() => setMode('')}
              onSave={async (note) => {
                await api.post(`/alerts/${record.id}/acknowledge`, { note });
                changed('Alert acknowledged.');
              }}
            />
          ) : null}
          {mode === 'close' ? (
            <NoteAction
              title="Close profile alert"
              label="How the issue was resolved"
              hint="For example: next two samples within limits."
              action="Close alert"
              onCancel={() => setMode('')}
              onSave={async (note) => {
                await api.post(`/alerts/${record.id}/close`, { note });
                changed('Alert closed.');
              }}
            />
          ) : null}
          <ReportDetail record={record} numberOf={(alertId) => data.alerts.find((a) => a.id === alertId)?.recordNo ?? alertId} />
          {data.crossChecks.length ? (
            <section className="panel">
              <h3>Final inspection cross-checks of this alert</h3>
              <table>
                <thead>
                  <tr>
                    <th>Final entry</th>
                    <th>Date</th>
                    <th>Inspector</th>
                    <th>Bundle</th>
                    <th>Cross-check outcome</th>
                  </tr>
                </thead>
                <tbody>
                  {data.crossChecks.map((c) => (
                    <tr key={c.id}>
                      <td className="mono">{c.recordNo}</td>
                      {cell(c.date)}
                      {cell(c.inspector)}
                      {cell(c.bundle)}
                      {cell(c.alertReview)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
          {data.corrections.length ? (
            <section className="panel">
              <h3>Decision corrections</h3>
              <table>
                <thead>
                  <tr>
                    <th>When</th>
                    <th>By</th>
                    <th>Applies to</th>
                    <th>Previous</th>
                    <th>Corrected to</th>
                    <th>Reason for correction</th>
                  </tr>
                </thead>
                <tbody>
                  {data.corrections.map((c) => (
                    <tr key={c.id}>
                      <td className="nowrap">{plantDateTime(c.correctedAt, me.settings.timeZone)}</td>
                      {cell(c.correctedByName)}
                      {cell(c.target)}
                      {cell([c.oldDecision, c.oldReason].filter(Boolean).join(' · '))}
                      {cell([c.newDecision, c.newReason].filter(Boolean).join(' · '))}
                      {cell(c.correctionReason)}
                    </tr>
                  ))}
                </tbody>
              </table>
            </section>
          ) : null}
        </>
      ) : null}
    </Dialog>
  );
}
