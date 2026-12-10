'use client';

/**
 * Traceability: follow a piece, bar, heat, bloom, bundle or plan number through
 * the chain  plan → in-process checks → source bar → finished pieces → final decision.
 */
import { useMemo, useState, type FormEvent, type ReactNode } from 'react';
import type { TraceResult } from '@/core/inspections';
import { DECISIONS, STATUS } from '@/domain/constants';
import { defectText, dispositionSummary } from '@/domain/inspection';
import { PLAN_STATUS_LABELS, type Inspection, type InspectionPiece } from '@/domain/types';
import { useQueryValue } from '@/platform/nav';
import { Check, Chip, ErrorBox, Loading, TextField, dashIfEmpty, decisionTone, useLoad } from '../kit';
import { AlertChip, DecisionChips, EntriesTable, InspectionDialog } from '../records';
import { useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

type Campaign = TraceResult['campaigns'][number];
const ROW_CAP = 150;

function Step({ title, children }: { title: string; children: ReactNode }) {
  return (
    <div className="chain-step">
      <h4>{title}</h4>
      {children}
    </div>
  );
}

function CampaignChain({ campaign, result, onOpen }: { campaign: Campaign; result: TraceResult; onOpen: (id: string) => void }) {
  const [whole, setWhole] = useState(false);
  const { plan, records } = campaign;

  const view = useMemo(() => {
    const ids = new Set(records.map((r) => r.id));
    const matches = result.matches.filter((m) => ids.has(m.inspectionId));
    const matchedIds = new Set(matches.map((m) => m.inspectionId));
    const matchedPieces = new Set(matches.map((m) => m.piecePk).filter(Boolean) as string[]);
    // A hit on the plan number or section names the whole campaign: nothing to narrow.
    const narrow = matchedIds.size > 0 && matches.some((m) => m.kind !== 'Plan' && m.kind !== 'Section');
    let hot = records.filter((r) => r.stage === 'hot');
    let final = records.filter((r) => r.stage === 'final');
    if (narrow && !whole) {
      const matched = records.filter((r) => matchedIds.has(r.id));
      const heats = new Set(matched.map((r) => r.heat.toLowerCase()).filter(Boolean));
      const related = (r: Inspection) => matchedIds.has(r.id) || heats.has(r.heat.toLowerCase());
      hot = hot.filter(related);
      final = matched.some((r) => r.stage === 'final') ? final.filter((r) => matchedIds.has(r.id)) : final.filter(related);
    }
    const pieces = final.flatMap((r) => r.pieces.map((p) => ({ r, p })));
    pieces.sort((a, b) => Number(matchedPieces.has(b.p.pk)) - Number(matchedPieces.has(a.p.pk)));
    const bars = new Map<string, Array<{ r: Inspection; p: InspectionPiece }>>();
    for (const row of pieces) {
      const key = row.p.bar || '(bar not recorded)';
      if (!bars.has(key)) bars.set(key, []);
      bars.get(key)!.push(row);
    }
    const totals = DECISIONS.map((decision) => {
      const rows = final.flatMap((r) => dispositionSummary(r)).filter((d) => d.decision === decision);
      return { decision, pieces: rows.reduce((n, d) => n + d.pieces, 0), bundles: rows.reduce((n, d) => n + d.bundles, 0) };
    }).filter((t) => t.pieces || t.bundles);
    return { hot, final, pieces, bars: [...bars], totals, matchedIds, matchedPieces, narrow };
  }, [records, result.matches, whole]);

  const { hot, final, pieces, bars, totals, matchedIds, matchedPieces, narrow } = view;
  const lines = plan?.lines ?? [];
  const usedLines = new Set([...hot, ...final].map((r) => r.planLine));

  return (
    <section className="panel">
      <div className="spread">
        <h3 style={{ margin: 0 }}>
          Campaign {campaign.planNo}
          {plan ? ` · ${plan.date} · ${plan.shift}` : ''}
        </h3>
        {narrow ? <Check label={`Show the whole campaign (${records.length} entries)`} checked={whole} onChange={setWhole} /> : null}
      </div>
      <div className="chain stack">
        <Step title="1 · Rolling plan">
          {plan ? (
            <>
              <p>
                Prepared by {plan.preparedBy} · {lines.reduce((n, l) => n + l.blooms, 0)} planned blooms · <Chip>{PLAN_STATUS_LABELS[plan.status]}</Chip>
              </p>
              <div className="scroll">
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Line</th>
                      <th>Section</th>
                      <th>Grade</th>
                      <th>Planned heat</th>
                      <th className="num">Planned blooms</th>
                    </tr>
                  </thead>
                  <tbody>
                    {lines.map((l) => (
                      <tr key={l.id} className={narrow && !whole && usedLines.has(String(l.lineNo)) ? 'hit' : undefined}>
                        <td>{l.lineNo}</td>
                        <td>{l.section}</td>
                        <td>{l.grade}</td>
                        <td className="mono">{dashIfEmpty(l.heat)}</td>
                        <td className="num">{l.blooms}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="muted">The plan record is no longer available; the entries below still carry its number.</p>
          )}
        </Step>

        <Step title={`2 · In-process profile checks (${hot.length})`}>
          {hot.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Record</th>
                    <th>Date / time</th>
                    <th>Heat</th>
                    <th>Bloom</th>
                    <th>Hot-saw sample</th>
                    <th>Inspector</th>
                    <th>Result</th>
                    <th>Feedback to Production</th>
                  </tr>
                </thead>
                <tbody>
                  {hot.slice(0, ROW_CAP).map((r) => (
                    <tr key={r.id} className={`clickable${matchedIds.has(r.id) ? ' hit' : ''}`} tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
                      <td className="mono nowrap">{r.recordNo}</td>
                      <td className="nowrap">
                        {r.date} {r.inspectionTime}
                      </td>
                      <td className="mono">{r.heat}</td>
                      <td className="mono">{dashIfEmpty(r.bloom)}</td>
                      <td className="mono">{dashIfEmpty(r.sample)}</td>
                      <td>{r.inspector}</td>
                      <td>
                        {r.hasIssue ? (
                          <>
                            <AlertChip record={r} /> {r.issueText}
                          </>
                        ) : (
                          <Chip tone="pass">No issue</Chip>
                        )}
                      </td>
                      <td>{dashIfEmpty(r.feedback)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">No hot-saw profile check is recorded for this selection.</p>
          )}
          {hot.length > ROW_CAP ? <p className="hint">The first {ROW_CAP} checks are listed. Use Register &amp; reports for the complete list.</p> : null}
        </Step>

        <Step title={`3 · Source bars (${bars.length})`}>
          {bars.length ? (
            <div className="scroll">
              <table className="compact">
                <thead>
                  <tr>
                    <th>Parent rolled bar</th>
                    <th>Heat</th>
                    <th>Bloom</th>
                    <th>Bundle</th>
                    <th className="num">Cut pieces inspected</th>
                    <th>Decisions</th>
                  </tr>
                </thead>
                <tbody>
                  {bars.slice(0, ROW_CAP).map(([bar, rows]) => (
                    <tr key={bar} className={rows.some(({ p }) => matchedPieces.has(p.pk)) ? 'hit' : undefined}>
                      <td className="mono">{bar}</td>
                      <td className="mono">{[...new Set(rows.map(({ r }) => r.heat))].join(', ')}</td>
                      <td className="mono">{[...new Set(rows.map(({ r }) => r.bloom).filter(Boolean))].join(', ') || '—'}</td>
                      <td className="mono">{[...new Set(rows.map(({ r }) => r.bundle).filter(Boolean))].join(', ') || '—'}</td>
                      <td className="num">{rows.length}</td>
                      <td>
                        {[...new Set(rows.map(({ p }) => p.decision))].map((d) => (
                          <Chip key={d} tone={decisionTone(d)}>
                            {d} {rows.filter(({ p }) => p.decision === d).length}
                          </Chip>
                        ))}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="muted">
              {final.length
                ? 'These final entries were recorded as totals by decision, without individual bar IDs.'
                : 'No final inspection is recorded for this selection yet.'}
            </p>
          )}
        </Step>

        <Step title={`4 · Finished pieces (${pieces.length})`}>
          {pieces.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Cut piece ID</th>
                    <th>Parent rolled bar</th>
                    <th>Final entry</th>
                    <th>Date / time</th>
                    <th>Bundle</th>
                    <th>Readings outside limits</th>
                    <th>Defect</th>
                    <th>Decision</th>
                  </tr>
                </thead>
                <tbody>
                  {pieces.slice(0, ROW_CAP).map(({ r, p }) => {
                    const outside = p.measurements.filter((m) => m.status === STATUS.outside).map((m) => `${m.name} ${m.actual}`);
                    return (
                      <tr key={p.pk} className={`clickable${matchedPieces.has(p.pk) ? ' hit' : ''}`} tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
                        <td className="mono">{dashIfEmpty(p.id)}</td>
                        <td className="mono">{dashIfEmpty(p.bar)}</td>
                        <td className="mono nowrap">{r.recordNo}</td>
                        <td className="nowrap">
                          {r.date} {r.inspectionTime}
                        </td>
                        <td className="mono">{dashIfEmpty(r.bundle)}</td>
                        <td>{outside.join('; ') || '—'}</td>
                        <td>{dashIfEmpty(defectText(p.defect))}</td>
                        <td>
                          <Chip tone={decisionTone(p.decision)}>{p.decision}</Chip>
                          {p.originalDecision ? <span className="muted"> was {p.originalDecision}</span> : null}
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          ) : final.length ? (
            <EntriesTable records={final.slice(0, ROW_CAP)} onOpen={onOpen} hits={matchedIds} />
          ) : (
            <p className="muted">No finished piece is recorded for this selection yet.</p>
          )}
          {pieces.length > ROW_CAP ? <p className="hint">The first {ROW_CAP} pieces are listed; matching pieces come first.</p> : null}
        </Step>

        <Step title="5 · Final decision">
          {totals.length ? (
            <>
              <div className="row">
                {totals.map((t) => (
                  <Chip key={t.decision} tone={decisionTone(t.decision)}>
                    {t.decision}: {[t.pieces ? `${t.pieces} pieces` : '', t.bundles ? `${t.bundles} bundles` : ''].filter(Boolean).join(' · ')}
                  </Chip>
                ))}
              </div>
              <div className="scroll stack">
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Final entry</th>
                      <th>Date</th>
                      <th>Inspector</th>
                      <th>Bundle</th>
                      <th>Decision</th>
                      <th>Cross-check of profile alerts</th>
                      <th>QC Manager</th>
                    </tr>
                  </thead>
                  <tbody>
                    {final.slice(0, ROW_CAP).map((r) => (
                      <tr key={r.id} className={`clickable${matchedIds.has(r.id) ? ' hit' : ''}`} tabIndex={0} onClick={() => onOpen(r.id)} onKeyDown={(e) => e.key === 'Enter' && onOpen(r.id)}>
                        <td className="mono nowrap">{r.recordNo}</td>
                        <td className="nowrap">{r.date}</td>
                        <td>{r.inspector}</td>
                        <td className="mono">{dashIfEmpty(r.bundle)}</td>
                        <td>
                          <DecisionChips record={r} />
                        </td>
                        <td>{dashIfEmpty(r.alertReview)}</td>
                        <td>
                          {r.correctionCount ? <Chip tone="plum">Corrected</Chip> : null}
                          {r.reviewStatus === 'reviewed' ? <Chip tone="pass">Reviewed</Chip> : <span className="muted">Not yet reviewed</span>}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          ) : (
            <p className="muted">No final decision is recorded for this selection yet.</p>
          )}
        </Step>
      </div>
    </section>
  );
}

export function TraceScreen() {
  const { can } = useSession();
  const linked = useQueryValue('q');
  const [text, setText] = useState(linked);
  const [search, setSearch] = useState(linked);
  const allowed = can('traceability');
  const { data, error, loading } = useLoad<TraceResult>(allowed && search.trim().length >= 2 ? '/trace' : null, { q: search });
  const [open, setOpen] = useState<string | null>(null);
  if (!allowed) return <NoAccess what="Traceability search is not part of your user level." />;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setSearch(text.trim());
  };
  const kinds = data ? [...new Set(data.matches.map((m) => m.kind))] : [];
  return (
    <>
      <PageHead
        title="Traceability"
        lead="Enter a cut piece ID, rolled-bar ID, heat, bloom, bundle or plan number to follow the material from the rolling plan to the final decision."
      />
      <form className="panel no-print" onSubmit={submit}>
        <div className="row">
          <div style={{ flex: '1 1 320px' }}>
            <TextField label="Piece, bar, heat, bloom, bundle or plan number" name="q" value={text} onChange={setText} placeholder="For example H24871 or B-0412-07" required />
          </div>
          <button className="primary" type="submit" style={{ alignSelf: 'end' }}>
            Trace
          </button>
        </div>
        {text.trim().length === 1 ? <p className="hint">Enter at least 2 characters.</p> : null}
      </form>
      <ErrorBox error={error} />
      {loading && search ? <Loading what="Tracing" /> : null}
      {data && !loading ? (
        <>
          <section className="panel">
            <h3>
              {data.matches.length
                ? `${data.matches.length} match${data.matches.length === 1 ? '' : 'es'} for “${data.query}”`
                : data.campaigns.length
                  ? `Campaigns matching “${data.query}”`
                  : `Nothing found for “${data.query}”`}
            </h3>
            {data.matches.length ? (
              <>
                <p className="muted">Matched as: {kinds.join(', ')}. Matching rows are highlighted in the chain below.</p>
                <div className="scroll">
                  <table className="compact">
                    <thead>
                      <tr>
                        <th>Matched</th>
                        <th>Value</th>
                        <th>Inspection entry</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.matches.slice(0, 40).map((m, i) => (
                        <tr key={i} className="clickable" tabIndex={0} onClick={() => setOpen(m.inspectionId)} onKeyDown={(e) => e.key === 'Enter' && setOpen(m.inspectionId)}>
                          <td>{m.kind}</td>
                          <td className="mono">{m.value}</td>
                          <td className="mono">{m.recordNo}</td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {data.matches.length > 40 ? <p className="hint">The first 40 matches are listed.</p> : null}
              </>
            ) : !data.campaigns.length ? (
              <p className="muted">Check the number, or search with fewer characters: any part of an ID matches.</p>
            ) : null}
            {data.truncated ? <p className="warn stack">Many records match. Enter more characters of the ID for a complete trace.</p> : null}
          </section>
          {data.campaigns.map((campaign) => (
            <CampaignChain key={campaign.planNo} campaign={campaign} result={data} onOpen={setOpen} />
          ))}
          {data.unlinked.length ? (
            <section className="panel">
              <h3>Entries not linked to a rolling plan</h3>
              <EntriesTable records={data.unlinked} onOpen={setOpen} />
            </section>
          ) : null}
        </>
      ) : null}
      {open ? <InspectionDialog id={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
