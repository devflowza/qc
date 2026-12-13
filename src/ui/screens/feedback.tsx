'use client';

/**
 * Alerts and feedback to Production: every hot-saw finding that raised an
 * alert or carried a message for the mill, with its follow-up.
 */
import { useMemo, useState } from 'react';
import type { Inspection } from '@/domain/types';
import { plantDateTime } from '@/domain/util';
import { Chip, ErrorBox, Loading, SelectField, dashIfEmpty, useLoad } from '../kit';
import { AlertChip, InspectionDialog } from '../records';
import { useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

const FILTERS = [
  ['waiting', 'Waiting: open or acknowledged'],
  ['open', 'Open'],
  ['acknowledged', 'Acknowledged by Production'],
  ['closed', 'Closed'],
  ['feedback', 'Entries with feedback text'],
  ['all', 'All hot-saw entries'],
] as const;

const PERIODS = [
  ['1', 'Today'],
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
] as const;

function shown(record: Inspection, filter: string): boolean {
  const alert = record.hasIssue && record.alertStatus !== 'none';
  switch (filter) {
    case 'waiting':
      return alert && record.alertStatus !== 'closed';
    case 'open':
    case 'acknowledged':
    case 'closed':
      return alert && record.alertStatus === filter;
    case 'feedback':
      return Boolean(record.feedback);
    default:
      return true;
  }
}

export function FeedbackScreen() {
  const { can, me, reloadAlerts } = useSession();
  const [days, setDays] = useState('7');
  const [filter, setFilter] = useState<string>('waiting');
  const { data, error, reload } = useLoad<Inspection[]>(can('feedback') ? '/feedback' : null, { days });
  const [open, setOpen] = useState<string | null>(null);
  const rows = useMemo(() => (data ?? []).filter((r) => shown(r, filter)), [data, filter]);
  if (!can('feedback')) return <NoAccess what="Alerts and feedback to Production are not part of your user level." />;
  const zone = me.settings.timeZone;
  return (
    <>
      <PageHead
        title="Alerts & feedback"
        lead="Profile findings raised at the hot saw and the feedback given to Production. Production acknowledges an alert with the action taken; QC closes it when the profile is back within limits."
      />
      <div className="row no-print" style={{ marginBottom: 14 }}>
        <SelectField label="Show" value={filter} onChange={setFilter} options={FILTERS} />
        <SelectField label="Period" value={days} onChange={setDays} options={PERIODS} hint="Alerts still waiting are always listed." />
        <button
          type="button"
          style={{ alignSelf: 'center' }}
          onClick={() => {
            reload();
            reloadAlerts();
          }}
        >
          Refresh
        </button>
      </div>
      <ErrorBox error={error} />
      {!data && !error ? <Loading /> : null}
      {data ? (
        <section className="panel">
          <h3>
            {rows.length} {rows.length === 1 ? 'entry' : 'entries'}
          </h3>
          {rows.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Record</th>
                    <th>Date / time</th>
                    <th>Campaign</th>
                    <th>Section · grade</th>
                    <th>Heat / bloom</th>
                    <th>Finding</th>
                    <th>Feedback to Production</th>
                    <th>Follow-up</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((r) => (
                    <tr key={r.id} className="clickable" tabIndex={0} onClick={() => setOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && setOpen(r.id)}>
                      <td className="mono nowrap">{r.recordNo}</td>
                      <td className="nowrap">
                        {r.date} {r.inspectionTime}
                        <br />
                        <span className="muted">Shift {r.shift}</span>
                      </td>
                      <td>{dashIfEmpty(r.planNo)}</td>
                      <td>
                        {r.section}
                        <br />
                        <span className="muted">{r.grade}</span>
                      </td>
                      <td className="mono">
                        {r.heat}
                        <br />
                        {r.bloom}
                      </td>
                      <td>{dashIfEmpty(r.issueText)}</td>
                      <td>
                        {r.feedback ? (
                          <>
                            {r.feedback}
                            <br />
                            <span className="muted">
                              To {dashIfEmpty(r.recipient)}
                              {r.feedbackTime ? ` at ${r.feedbackTime}` : ''} · by {r.inspector}
                            </span>
                          </>
                        ) : (
                          '—'
                        )}
                      </td>
                      <td>
                        <AlertChip record={r} />
                        {!r.hasIssue ? <Chip tone="pass">No alert</Chip> : null}
                        {r.ackAt ? (
                          <div className="muted">
                            {r.ackNote} — {r.ackByName}, {plantDateTime(r.ackAt, zone)}
                          </div>
                        ) : null}
                        {r.closedAt ? (
                          <div className="muted">
                            {r.closeNote} — {r.closedByName}, {plantDateTime(r.closedAt, zone)}
                          </div>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">Nothing to show for this selection.</p>
          )}
          <p className="hint stack">Select a row to read the full entry{can('acknowledgeAlerts', 'full') ? ' and acknowledge the alert' : can('feedback', 'full') ? ' and close the alert' : ''}.</p>
        </section>
      ) : null}
      {open ? <InspectionDialog id={open} onClose={() => setOpen(null)} onChanged={reload} /> : null}
    </>
  );
}
