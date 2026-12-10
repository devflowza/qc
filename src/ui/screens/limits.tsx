'use client';

/**
 * Inspection limits (tolerance management).
 *
 * The entry form is the prototype's "New limit set". What the full system
 * adds: every set is versioned, and only a version approved by the QC Manager
 * is offered on the inspection screens. Approved versions are never edited;
 * a change is a new version that replaces the old one when approved.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { INITIAL_CHECKS, STAGES, STAGE_KEYS, type Stage } from '@/domain/constants';
import { standardProfile } from '@/domain/limits';
import { LIMIT_STATUS_LABELS, type LimitSet, type LimitSetStatus } from '@/domain/types';
import { isNumber, plantDateTime } from '@/domain/util';
import { api } from '@/platform/api';
import { Chip, Dialog, ErrorBox, Loading, SelectField, TextAreaField, TextField, dashIfEmpty, useAction, useFeedback, useLoad } from '../kit';
import { SectionPicker, shapeFor } from '../pickers';
import { useLookups, useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

type Row = { key: number; name: string; unit: string; nominal: string; min: string; max: string };
type FormState = { id: string; version: number | null; locked: boolean; stage: Stage; section: string; standard: string; revision: string; clause: string; notes: string; rows: Row[] };

const text = (value: number | null | undefined) => (value === null || value === undefined ? '' : String(value));

const TONES: Partial<Record<LimitSetStatus, 'pass' | 'fail' | 'warn' | 'plum'>> = {
  approved: 'pass',
  pending: 'warn',
  rejected: 'fail',
  draft: 'plum',
};

const STATUS_FILTERS: Array<readonly [string, string]> = [
  ['current', 'In use and in preparation'],
  ['pending', 'Awaiting approval'],
  ['approved', 'Approved'],
  ['draft', 'Drafts'],
  ['history', 'Superseded, retired and rejected'],
  ['all', 'All versions'],
];

/** Keys for the editable rows: unique for as long as the page is open. */
let rowKey = 0;
const nextKey = (): number => (rowKey += 1);

function LimitForm(props: { editing: LimitSet | null; onDone: (message: string) => void; onCancel: () => void }) {
  const { can } = useSession();
  const lookups = useLookups();
  const row = (name = '', unit = 'mm', nominal = '', min = '', max = ''): Row => ({ key: nextKey(), name, unit, nominal, min, max });
  const starting = (stage: Stage) => INITIAL_CHECKS[stage].map((name) => row(name));
  const [form, setForm] = useState<FormState>(() => {
    const e = props.editing;
    return e
      ? {
          id: e.id,
          version: e.version,
          locked: Boolean(e.supersedesId),
          stage: e.stage,
          section: e.section,
          standard: e.standard,
          revision: e.revision,
          clause: e.clause,
          notes: e.notes,
          rows: e.checks.map((c) => row(c.name, c.unit, text(c.nominal), text(c.min), text(c.max))),
        }
      : { id: '', version: null, locked: false, stage: 'hot', section: '', standard: '', revision: '', clause: '', notes: '', rows: starting('hot') };
  });
  const { busy, error, run } = useAction();
  const patch = (change: Partial<FormState>) => setForm((f) => ({ ...f, ...change }));
  const patchRow = (key: number, change: Partial<Row>) => setForm((f) => ({ ...f, rows: f.rows.map((r) => (r.key === key ? { ...r, ...change } : r)) }));
  const untouched = form.rows.every((r) => !r.nominal && !r.min && !r.max);

  const loadStandard = () => {
    const shape = shapeFor(lookups, form.section);
    // Only the characteristics the standard limits. The entry screen itself splits
    // flange readings by position and offers the observations without limits.
    const checks = (standardProfile(shape, form.stage)?.checks ?? []).filter((c) => isNumber(c.min) || isNumber(c.max));
    if (checks.length) patch({ rows: checks.map((c) => row(c.name, c.unit, text(c.nominal), text(c.min), text(c.max))) });
  };
  const standardAvailable = Boolean(form.section) && Boolean(standardProfile(shapeFor(lookups, form.section), form.stage));

  const save = async (then: 'draft' | 'submit' | 'approve') => {
    const done = await run(async () => {
      const draft = await api.post<LimitSet>('/limit-sets', {
        id: form.id || undefined,
        version: form.version ?? undefined,
        stage: form.stage,
        section: form.section,
        standard: form.standard,
        revision: form.revision,
        clause: form.clause,
        notes: form.notes,
        checks: form.rows.map(({ name, unit, nominal, min, max }) => ({ name, unit, nominal, min, max })),
      });
      // Keep the form pointed at the saved draft in case the next step fails.
      patch({ id: draft.id, version: draft.version });
      if (then === 'submit') return api.post<LimitSet>(`/limit-sets/${draft.id}/submit`);
      if (then === 'approve') return api.post<LimitSet>(`/limit-sets/${draft.id}/approve`, {});
      return draft;
    });
    if (!done) return;
    props.onDone(
      then === 'approve'
        ? 'Verified limit set saved.'
        : then === 'submit'
          ? `${done.code} v${done.versionNo} submitted for QC Manager approval.`
          : `Draft ${done.code} v${done.versionNo} saved.`,
    );
  };

  const submit = (event: FormEvent) => {
    event.preventDefault();
    void save(can('approveLimits', 'full') ? 'approve' : 'submit');
  };

  return (
    <form className="panel" onSubmit={submit} noValidate>
      <h3>{props.editing ? `Change ${props.editing.code} v${props.editing.versionNo}` : 'New limit set'}</h3>
      <div className="grid">
        <SelectField
          label="Stage"
          name="stage"
          value={form.stage}
          disabled={form.locked}
          onChange={(stage) => patch({ stage: stage as Stage, rows: props.editing || !untouched ? form.rows : starting(stage as Stage) })}
          options={STAGE_KEYS.map((key) => [key, STAGES[key]] as const)}
        />
        <SectionPicker lookups={lookups} value={form.section} onChange={(section) => patch({ section })} disabled={form.locked} required />
        <TextField label="Standard / drawing" name="standard" value={form.standard} onChange={(standard) => patch({ standard })} required maxLength={120} />
        <TextField label="Edition / revision" name="revision" value={form.revision} onChange={(revision) => patch({ revision })} required maxLength={60} />
        <TextField label="Clause / table reference" name="clause" value={form.clause} onChange={(clause) => patch({ clause })} required maxLength={120} />
        <TextField label="Verified by" value="" onChange={() => undefined} disabled placeholder="The approving QC Manager" hint="Recorded at approval" />
      </div>
      {form.locked ? <p className="hint">A new version keeps the section and stage of the set it replaces.</p> : null}
      <p>
        Include each required characteristic and specify the measurement basis in its name where applicable, such as sweep
        over the full cut length. Use separate rows for checks at multiple locations.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Characteristic</th>
              <th>Unit</th>
              <th>Nominal</th>
              <th>Minimum</th>
              <th>Maximum</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {form.rows.map((r) => (
              <tr key={r.key}>
                <td>
                  <input aria-label="Characteristic" required value={r.name} maxLength={80} onChange={(e) => patchRow(r.key, { name: e.target.value })} />
                </td>
                <td>
                  <input aria-label="Unit" required value={r.unit} maxLength={16} onChange={(e) => patchRow(r.key, { unit: e.target.value })} />
                </td>
                {(['nominal', 'min', 'max'] as const).map((field) => (
                  <td key={field}>
                    <input
                      className="num"
                      aria-label={field === 'nominal' ? 'Nominal' : field === 'min' ? 'Minimum' : 'Maximum'}
                      inputMode="decimal"
                      value={r[field]}
                      onChange={(e) => patchRow(r.key, { [field]: e.target.value })}
                    />
                  </td>
                ))}
                <td>
                  <button type="button" className="small" onClick={() => setForm((f) => ({ ...f, rows: f.rows.filter((x) => x.key !== r.key) }))}>
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="stack">
        <TextAreaField label="Notes for the approver" value={form.notes} onChange={(notes) => patch({ notes })} rows={2} />
      </div>
      <div className="stack">
        <ErrorBox error={error} />
      </div>
      <div className="actions stack">
        <button type="button" onClick={() => setForm((f) => ({ ...f, rows: [...f.rows, row()] }))}>
          Add characteristic
        </button>
        {standardAvailable ? (
          <button type="button" onClick={loadStandard} title="Fills the table with the characteristics and limits the supplied standard gives for this section">
            Start from the standard limits
          </button>
        ) : null}
        <button type="button" disabled={busy} onClick={() => void save('draft')}>
          Save draft
        </button>
        {can('approveLimits', 'full') ? (
          <button className="primary" type="submit" disabled={busy}>
            Save verified set
          </button>
        ) : (
          <button className="primary" type="submit" disabled={busy}>
            Submit for approval
          </button>
        )}
        {props.editing ? (
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

type NoteRequest = { set: LimitSet; action: 'approve' | 'reject' | 'retire' };

const NOTE_TEXT: Record<NoteRequest['action'], { title: string; label: string; button: string; done: string; required: boolean }> = {
  approve: { title: 'Approve limits', label: 'Approval note', button: 'Approve', done: 'approved and now offered on the inspection screens.', required: false },
  reject: { title: 'Reject limits', label: 'Reason for rejecting', button: 'Reject', done: 'rejected and returned to its author.', required: true },
  retire: { title: 'Retire limits', label: 'Reason for retiring', button: 'Retire', done: 'retired. It is no longer offered on the inspection screens.', required: true },
};

function NoteDialog({ request, onClose, onDone }: { request: NoteRequest; onClose: () => void; onDone: (message: string) => void }) {
  const [note, setNote] = useState('');
  const { busy, error, run } = useAction();
  const words = NOTE_TEXT[request.action];
  const label = `${request.set.code} v${request.set.versionNo}`;
  const go = async () => {
    const done = await run(() => api.post<LimitSet>(`/limit-sets/${request.set.id}/${request.action}`, { note }));
    if (done) onDone(`${label} ${words.done}`);
  };
  return (
    <Dialog
      title={`${words.title}: ${label}`}
      onClose={onClose}
      footer={
        <>
          <button type="button" onClick={onClose}>
            Cancel
          </button>
          <button type="button" className={request.action === 'approve' ? 'primary' : 'danger'} disabled={busy} onClick={() => void go()}>
            {words.button}
          </button>
        </>
      }
    >
      <p>
        {request.set.section} · {STAGES[request.set.stage]} · {request.set.standard} · {request.set.revision} · {request.set.clause}
      </p>
      {request.action === 'approve' ? (
        <p className="muted">
          Your name is recorded as “Verified by” on every inspection judged against these limits. An earlier approved version
          of this set is superseded.
        </p>
      ) : null}
      <TextAreaField label={words.label} value={note} onChange={setNote} required={words.required} />
      <ErrorBox error={error} />
    </Dialog>
  );
}

function SetCard(props: { set: LimitSet; onEdit: () => void; onNote: (action: NoteRequest['action']) => void; onChanged: (message: string) => void }) {
  const { set } = props;
  const { can, me } = useSession();
  const { confirm } = useFeedback();
  const { busy, error, run } = useAction();
  const edit = can('masterData', 'full');
  const approver = can('approveLimits', 'full');
  const zone = me.settings.timeZone;
  const label = `${set.code} v${set.versionNo}`;
  const simple = async (path: string, message: string) => {
    const done = await run(() => api.post<LimitSet>(`/limit-sets/${set.id}/${path}`));
    if (done) props.onChanged(message.replace('{new}', `${done.code} v${done.versionNo}`));
  };
  const remove = async () => {
    const ok = await confirm({ title: `Delete ${label}`, message: 'Only versions that were never approved can be deleted.', action: 'Delete', danger: true });
    if (!ok) return;
    if ((await run(() => api.del(`/limit-sets/${set.id}`))) !== undefined) props.onChanged(`${label} deleted.`);
  };
  return (
    <details>
      <summary>
        <span className="mono">{label}</span> · {[set.section, STAGES[set.stage], set.standard, set.revision, set.clause, set.decidedByName && set.status === 'approved' ? set.decidedByName : ''].filter(Boolean).join(' · ')}{' '}
        <Chip tone={TONES[set.status]}>{LIMIT_STATUS_LABELS[set.status]}</Chip>
      </summary>
      <div className="scroll stack">
        <table>
          <thead>
            <tr>
              <th>Characteristic</th>
              <th>Unit</th>
              <th className="num">Nominal</th>
              <th className="num">Minimum</th>
              <th className="num">Maximum</th>
            </tr>
          </thead>
          <tbody>
            {set.checks.map((c) => (
              <tr key={c.name}>
                <td>{c.name}</td>
                <td>{c.unit}</td>
                <td className="num">{dashIfEmpty(c.nominal)}</td>
                <td className="num">{dashIfEmpty(c.min)}</td>
                <td className="num">{dashIfEmpty(c.max)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <div className="kv stack">
        <div>
          <strong>Prepared by</strong>
          {set.createdByName}, {plantDateTime(set.createdAt, zone)}
        </div>
        {set.submittedAt ? (
          <div>
            <strong>Submitted for approval</strong>
            {set.submittedByName}, {plantDateTime(set.submittedAt, zone)}
          </div>
        ) : null}
        {set.decidedAt ? (
          <div>
            <strong>{set.status === 'rejected' ? 'Rejected by' : set.status === 'retired' ? 'Retired by' : 'Verified by'}</strong>
            {set.decidedByName}, {plantDateTime(set.decidedAt, zone)}
            {set.decisionNote ? ` — ${set.decisionNote}` : ''}
          </div>
        ) : null}
        {set.notes ? (
          <div>
            <strong>Notes</strong>
            {set.notes}
          </div>
        ) : null}
      </div>
      <ErrorBox error={error} />
      <div className="actions stack no-print">
        {edit && (set.status === 'draft' || set.status === 'rejected') ? (
          <button type="button" className="small" disabled={busy} onClick={props.onEdit}>
            Change
          </button>
        ) : null}
        {edit && set.status === 'draft' && !approver ? (
          <button type="button" className="small" disabled={busy} onClick={() => void simple('submit', `${label} submitted for QC Manager approval.`)}>
            Submit for approval
          </button>
        ) : null}
        {approver && (set.status === 'draft' || set.status === 'pending') ? (
          <button type="button" className="small primary" disabled={busy} onClick={() => props.onNote('approve')}>
            Approve
          </button>
        ) : null}
        {approver && set.status === 'pending' ? (
          <button type="button" className="small" disabled={busy} onClick={() => props.onNote('reject')}>
            Reject
          </button>
        ) : null}
        {edit && set.status === 'approved' ? (
          <button type="button" className="small" disabled={busy} onClick={() => void simple('revise', 'Draft {new} created from the approved version. Change it, then submit it for approval.')}>
            Create new version
          </button>
        ) : null}
        {approver && set.status === 'approved' ? (
          <button type="button" className="small" disabled={busy} onClick={() => props.onNote('retire')}>
            Retire
          </button>
        ) : null}
        {edit && set.status !== 'approved' && set.status !== 'superseded' && set.status !== 'retired' ? (
          <button type="button" className="small danger" disabled={busy} onClick={() => void remove()}>
            Delete
          </button>
        ) : null}
      </div>
    </details>
  );
}

function matches(set: LimitSet, filter: string): boolean {
  switch (filter) {
    case 'current':
      return set.status === 'approved' || set.status === 'pending' || set.status === 'draft';
    case 'history':
      return set.status === 'superseded' || set.status === 'retired' || set.status === 'rejected';
    case 'all':
      return true;
    default:
      return set.status === filter;
  }
}

export function LimitsScreen() {
  const { can, reloadLookups } = useSession();
  const { toast } = useFeedback();
  const allowed = can('masterData');
  const { data, error, reload } = useLoad<LimitSet[]>(allowed ? '/limit-sets' : null);
  const [editing, setEditing] = useState<LimitSet | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [note, setNote] = useState<NoteRequest | null>(null);
  const [filter, setFilter] = useState('current');
  const [stage, setStage] = useState('');
  const [find, setFind] = useState('');
  const rows = useMemo(() => {
    const needle = find.trim().toLowerCase();
    return (data ?? [])
      .filter((s) => matches(s, filter) && (!stage || s.stage === stage))
      .filter((s) => !needle || [s.code, s.section, s.standard, s.clause].some((v) => v.toLowerCase().includes(needle)))
      .sort((a, b) => a.section.localeCompare(b.section, undefined, { numeric: true }) || a.code.localeCompare(b.code) || b.versionNo - a.versionNo);
  }, [data, filter, stage, find]);
  if (!allowed) return <NoAccess what="Inspection limits are not part of your user level." />;
  const edit = can('masterData', 'full');
  const done = (message: string) => {
    toast(message);
    setEditing(null);
    setNote(null);
    setFormKey((n) => n + 1);
    reload();
    void reloadLookups();
  };
  const waiting = (data ?? []).filter((s) => s.status === 'pending').length;
  return (
    <>
      <PageHead
        title="Inspection limits"
        lead="Enter limits from the applicable approved standard and section drawing. Use one-sided limits where required. Create a new set when the reference changes."
      />
      <p className="note">
        Limits are version-controlled. A set is offered on the inspection screens only after the QC Manager approves it; the
        approver is recorded as “Verified by” on every inspection judged against it. Approved versions are never edited: a
        change is a new version.
        {waiting ? (
          <strong>
            {' '}
            {waiting} {waiting === 1 ? 'version is' : 'versions are'} awaiting approval.
          </strong>
        ) : null}
      </p>
      {edit ? (
        <LimitForm key={`${editing?.id ?? 'new'}-${formKey}`} editing={editing} onDone={done} onCancel={() => setEditing(null)} />
      ) : (
        <p className="note">Your user level can view inspection limits. Limits are prepared by the QC Manager or an administrator and approved by the QC Manager.</p>
      )}
      <section className="panel">
        <h3>Saved limit sets</h3>
        <div className="grid no-print">
          <SelectField label="Show" value={filter} onChange={setFilter} options={STATUS_FILTERS} />
          <SelectField label="Stage" value={stage} onChange={setStage} options={STAGE_KEYS.map((key) => [key, STAGES[key]] as const)} placeholder="Both stages" />
          <TextField label="Find section, set or standard" value={find} onChange={setFind} />
        </div>
        <div className="stack">
          <ErrorBox error={error} />
          {!data && !error ? <Loading /> : null}
          {data && !rows.length ? <p className="muted">{data.length ? 'No limit sets match this selection.' : 'No verified limit sets saved.'}</p> : null}
          {rows.map((set) => (
            <SetCard
              key={set.id}
              set={set}
              onChanged={done}
              onNote={(action) => setNote({ set, action })}
              onEdit={() => {
                setEditing(set);
                window.scrollTo({ top: 0, behavior: 'smooth' });
              }}
            />
          ))}
        </div>
      </section>
      {note ? <NoteDialog request={note} onClose={() => setNote(null)} onDone={done} /> : null}
    </>
  );
}
