'use client';

/**
 * Dashboard: what happened in the period, what is waiting, and the quickest
 * way to the next entry. Every figure is computed from the inspection records.
 */
import { useState, type ReactNode } from 'react';
import type { Dashboard } from '@/core/inspections';
import { PLAN_STATUS_LABELS } from '@/domain/types';
import { addDays } from '@/domain/util';
import { Link } from '@/platform/nav';
import { Icon, type IconName } from '../icons';
import { Chip, ErrorBox, Loading, SelectField, useLoad } from '../kit';
import { AlertChip, EntriesTable, InspectionDialog } from '../records';
import { useSession } from '../session';
import { PageHead } from '../shell';

const PERIODS: Array<readonly [string, string]> = [
  ['1', 'Today'],
  ['7', 'Last 7 days'],
  ['30', 'Last 30 days'],
  ['90', 'Last 90 days'],
];

function Stat({ value, label, icon, tone, href, go }: { value: ReactNode; label: string; icon: IconName; tone?: 'attention' | 'good'; href?: string; go?: string }) {
  const body = (
    <>
      <strong>{value}</strong>
      <span className="stat-icon">
        <Icon name={icon} />
      </span>
      <span className="stat-label">{label}</span>
      {href && go ? <span className="stat-go">{go}</span> : null}
    </>
  );
  const className = `stat${tone ? ` ${tone}` : ''}`;
  return href ? (
    <Link href={href} className={className}>
      {body}
    </Link>
  ) : (
    <div className={className}>{body}</div>
  );
}

function Bars({ rows, tone, empty }: { rows: Array<{ label: string; value: number; text?: string }>; tone?: 'fail' | 'pass'; empty: string }) {
  if (!rows.length) return <p className="muted">{empty}</p>;
  const max = Math.max(...rows.map((r) => r.value), 1);
  return (
    <div className="bars">
      {rows.map((row) => (
        <div className="bar-row" key={row.label}>
          <span>{row.label}</span>
          <span className={`bar${tone ? ` ${tone}` : ''}`}>
            <i style={{ width: `${Math.max((100 * row.value) / max, 2)}%` }} />
          </span>
          <span className="mono">{row.text ?? row.value}</span>
        </div>
      ))}
    </div>
  );
}

function DailyChart({ daily, from, to }: { daily: Dashboard['stats']['daily']; from: string; to: string }) {
  const max = Math.max(...daily.map((d) => d.prime + d.other), 0);
  if (!max) return <p className="muted">No final inspection pieces were recorded in this period.</p>;
  // Every day of the period gets its place, so a day without inspections shows as a gap.
  const recorded = new Map(daily.map((d) => [d.date, d]));
  const days: Dashboard['stats']['daily'] = [];
  for (let date = from; date <= to && days.length < 100; date = addDays(date, 1)) {
    days.push(recorded.get(date) ?? { date, hot: 0, final: 0, alerts: 0, prime: 0, other: 0 });
  }
  const height = (n: number) => `${Math.round((100 * n) / max)}px`;
  const labelEvery = days.length > 45 ? 14 : days.length > 16 ? 7 : 1;
  const dense = days.length > 16;
  return (
    <>
      <div className={`days${dense ? ' dense' : ''}`} role="img" aria-label="Pieces dispositioned per day: Prime and other decisions">
        {days.map((day, index) => (
          <div className="day" key={day.date} title={`${day.date}: ${day.prime} Prime, ${day.other} other; ${day.hot} profile checks, ${day.final} final entries`}>
            <span className="mono">{dense ? '' : day.prime + day.other || ''}</span>
            <div className="col">
              <i className="prime" style={{ height: height(day.prime) }} />
              <i className="other" style={{ height: height(day.other) }} />
            </div>
            <span className="date">{(days.length - 1 - index) % labelEvery === 0 ? day.date.slice(5) : '\u00a0'}</span>
          </div>
        ))}
      </div>
      <div className="legend stack">
        <span>
          <i style={{ background: 'var(--pass)' }} />
          Prime pieces
        </span>
        <span>
          <i style={{ background: 'var(--accent)' }} />
          Non Prime, Cut Bar, Refinish and Hold pieces
        </span>
      </div>
    </>
  );
}

export function DashboardScreen() {
  const { me, can } = useSession();
  const [days, setDays] = useState('7');
  const { data, error, reload } = useLoad<Dashboard>('/dashboard', { days });
  const [open, setOpen] = useState<string | null>(null);
  const stats = data?.stats;
  const openCount = data ? data.openAlerts.filter((a) => a.alertStatus === 'open').length : 0;
  return (
    <>
      <PageHead title="Dashboard" lead={`Signed in as ${me.user.fullName}. Figures cover the selected period at ${me.settings.orgUnit || me.settings.orgName}.`}>
        {can('hotInspection', 'full') ? (
          <Link href="/hot" className="button primary">
            New hot-saw profile check
          </Link>
        ) : null}
        {can('finalInspection', 'full') ? (
          <Link href="/final" className="button primary">
            New final inspection
          </Link>
        ) : null}
        {can('plans', 'full') && !can('hotInspection', 'full') ? (
          <Link href="/plans" className="button primary">
            Rolling plans
          </Link>
        ) : null}
      </PageHead>

      <div className="row no-print" style={{ marginBottom: 14 }}>
        <SelectField label="Period" value={days} onChange={setDays} options={PERIODS} />
        <button type="button" onClick={reload} style={{ alignSelf: 'end' }}>
          Refresh
        </button>
        {data ? (
          <span className="muted" style={{ alignSelf: 'end' }}>
            {data.from === data.to ? data.from : `${data.from} to ${data.to}`}
          </span>
        ) : null}
      </div>

      <ErrorBox error={error} />
      {!data && !error ? <Loading what="Loading the dashboard" /> : null}

      {data && stats ? (
        <>
          {data.truncated ? (
            <p className="warn">
              The period holds more entries than one report loads, so these figures cover the most recent entries only.
              Choose a shorter period for exact figures.
            </p>
          ) : null}
          <div className="stats">
            <Stat icon="hot" value={stats.hotChecks} label="Hot-saw profile checks" />
            <Stat icon="final" value={stats.finalEntries} label="Final inspection entries" />
            <Stat icon="pieces" value={stats.piecesInspected} label="Pieces physically inspected" />
            <Stat
              icon="rate"
              value={stats.primeRate === null ? '—' : `${stats.primeRate.toFixed(1)}%`}
              label="Prime rate (pieces)"
              tone={stats.primeRate !== null && stats.primeRate >= 95 ? 'good' : undefined}
            />
            <Stat
              icon="alerts"
              value={openCount}
              label="Profile alerts open"
              tone={openCount ? 'attention' : undefined}
              href={openCount && can('feedback') ? '/feedback' : undefined}
              go="Open alerts"
            />
            <Stat
              icon="review"
              value={data.unreviewed}
              label="Entries awaiting QC Manager review"
              href={data.unreviewed && can('reports') ? '/register' : undefined}
              go="Open the register"
            />
            {can('masterData') ? (
              <Stat
                icon="limits"
                value={data.pendingLimits}
                label="Limit sets awaiting approval"
                href={data.pendingLimits ? '/limits' : undefined}
                go="Open limits"
              />
            ) : null}
          </div>

          <div className="cols stack">
            <section className="panel">
              <h3>Pieces dispositioned per day</h3>
              <DailyChart daily={stats.daily} from={data.from} to={data.to} />
            </section>
            <section className="panel">
              <h3>Disposition of inspected material</h3>
              <Bars
                tone="pass"
                empty="No final inspection entries in this period."
                rows={stats.dispositions
                  .filter((d) => d.pieces || d.bundles)
                  .map((d) => ({
                    label: d.decision,
                    value: d.pieces || d.bundles,
                    text: [d.pieces ? `${d.pieces} pc` : '', d.bundles ? `${d.bundles} bdl` : ''].filter(Boolean).join(' · '),
                  }))}
              />
            </section>
          </div>

          <div className="cols">
            <section className="panel">
              <h3>Readings outside limits</h3>
              <Bars
                tone="fail"
                empty="No readings outside limits in this period."
                rows={stats.outOfTolerance.slice(0, 8).map((t) => ({
                  label: `${t.name} (${t.stage})`,
                  value: t.outside,
                  text: `${t.outside} of ${t.judged}`,
                }))}
              />
            </section>
            <section className="panel">
              <h3>Defects recorded</h3>
              <Bars empty="No defects recorded in this period." rows={stats.defects.slice(0, 8).map((d) => ({ label: d.name, value: d.count }))} />
              {stats.reasons.length ? (
                <>
                  <h4 className="stack">Reasons for decisions other than Prime</h4>
                  <Bars empty="" rows={stats.reasons.slice(0, 6).map((r) => ({ label: r.reason, value: r.count }))} />
                </>
              ) : null}
            </section>
          </div>

          <div className="cols">
            <section className="panel">
              <div className="spread">
                <h3 style={{ margin: 0 }}>Profile alerts waiting</h3>
                {can('feedback') ? (
                  <Link href="/feedback" className="button small">
                    Alerts &amp; feedback
                  </Link>
                ) : null}
              </div>
              {data.openAlerts.length ? (
                <ul className="alert-list stack">
                  {data.openAlerts.slice(0, 8).map((a) => (
                    <li key={a.id}>
                      <button type="button" className="alert-item" onClick={() => setOpen(a.id)}>
                        <span className="head">
                          <strong className="mono">{a.recordNo}</strong>
                          <AlertChip record={a} />
                        </span>
                        <span className="meta">
                          {[`${a.date} ${a.inspectionTime}`, a.section, a.bloom ? `Bloom ${a.bloom}` : '', a.heat ? `Heat ${a.heat}` : ''].filter(Boolean).join(' · ')}
                        </span>
                        <span>{a.issueText}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="muted stack">No profile alerts are waiting.</p>
              )}
            </section>
            <section className="panel">
              <div className="spread">
                <h3 style={{ margin: 0 }}>Campaigns planned or rolling</h3>
                {can('plans') ? (
                  <Link href="/plans" className="button small">
                    Rolling plans
                  </Link>
                ) : null}
              </div>
              {data.plans.length ? (
                <div className="scroll stack">
                  <table>
                    <thead>
                      <tr>
                        <th>Plan</th>
                        <th>Date</th>
                        <th>Shift</th>
                        <th>Sections</th>
                        <th className="num">Blooms</th>
                        <th>Status</th>
                      </tr>
                    </thead>
                    <tbody>
                      {data.plans.map((p) => (
                        <tr key={p.id}>
                          <td className="mono">{p.planNo}</td>
                          <td className="nowrap">{p.date}</td>
                          <td>{p.shift}</td>
                          <td>{[...new Set(p.lines.map((l) => l.section))].join(', ')}</td>
                          <td className="num">{p.lines.reduce((n, l) => n + l.blooms, 0)}</td>
                          <td>
                            <Chip tone={p.status === 'rolling' ? 'info' : undefined}>{PLAN_STATUS_LABELS[p.status]}</Chip>
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              ) : (
                <p className="muted stack">No campaign is planned or rolling.</p>
              )}
            </section>
          </div>

          <section className="panel">
            <div className="spread">
              <h3 style={{ margin: 0 }}>Latest entries</h3>
              {can('reports') ? (
                <Link href="/register" className="button small">
                  Register &amp; reports
                </Link>
              ) : null}
            </div>
            <div className="stack">
              <EntriesTable records={data.recent} onOpen={setOpen} />
            </div>
          </section>
        </>
      ) : null}
      {open ? <InspectionDialog id={open} onClose={() => setOpen(null)} onChanged={reload} /> : null}
    </>
  );
}
