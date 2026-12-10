'use client';

/**
 * Rolling plan: the planned bloom quantities by section and grade that
 * inspections are recorded against. The form and the plan cards follow the QC
 * team's prototype; status, editing and search are added.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { PLAN_STATUS_LABELS, type Plan, type PlanStatus } from '@/domain/types';
import { plantToday } from '@/domain/util';
import { api } from '@/platform/api';
import { Link } from '@/platform/nav';
import { Chip, ErrorBox, Loading, SelectField, TextAreaField, TextField, dashIfEmpty, useAction, useFeedback, useLoad } from '../kit';
import { GradePicker, SectionOptions } from '../pickers';
import { useLookups, useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

type LineState = { key: number; id: string; section: string; grade: string; heat: string; blooms: string };
type FormState = { id: string; version: number | null; planNo: string; date: string; shift: string; preparedBy: string; remarks: string; lines: LineState[] };

const STATUS_FILTERS = [
  ['', 'All plans'],
  ['planned', 'Planned'],
  ['rolling', 'Rolling'],
  ['completed', 'Completed'],
  ['cancelled', 'Cancelled'],
] as const;

const NEXT_STATUS: Record<PlanStatus, Array<{ to: PlanStatus; label: string; confirm?: string }>> = {
  planned: [
    { to: 'rolling', label: 'Start rolling' },
    { to: 'cancelled', label: 'Cancel plan', confirm: 'A cancelled plan no longer appears in the campaign lists of the inspection screens.' },
  ],
  rolling: [
    { to: 'completed', label: 'Mark completed' },
    { to: 'cancelled', label: 'Cancel plan', confirm: 'A cancelled plan no longer appears in the campaign lists of the inspection screens.' },
  ],
  completed: [{ to: 'rolling', label: 'Reopen' }],
  cancelled: [{ to: 'planned', label: 'Reopen' }],
};

/** Keys for the editable rows: unique for as long as the page is open. */
let rowKey = 0;
const nextKey = (): number => (rowKey += 1);

function PlanForm(props: { editing: Plan | null; onSaved: (plan: Plan) => void; onCancel: () => void }) {
  const { me } = useSession();
  const lookups = useLookups();
  const blankLine = (): LineState => ({ key: nextKey(), id: '', section: '', grade: '', heat: '', blooms: '' });
  const [form, setForm] = useState<FormState>(() =>
    props.editing
      ? {
          id: props.editing.id,
          version: props.editing.version,
          planNo: props.editing.planNo,
          date: props.editing.date,
          shift: props.editing.shift,
          preparedBy: props.editing.preparedBy,
          remarks: props.editing.remarks,
          lines: props.editing.lines.map((l) => ({ key: nextKey(), id: l.id, section: l.section, grade: l.grade, heat: l.heat, blooms: String(l.blooms) })),
        }
      : {
          id: '',
          version: null,
          planNo: '',
          date: plantToday(new Date(), me.settings.timeZone),
          shift: '',
          preparedBy: me.user.fullName,
          remarks: '',
          lines: [blankLine()],
        },
  );
  const { busy, error, run } = useAction();
  const patch = (change: Partial<FormState>) => setForm((f) => ({ ...f, ...change }));
  const patchLine = (key: number, change: Partial<LineState>) =>
    setForm((f) => ({ ...f, lines: f.lines.map((l) => (l.key === key ? { ...l, ...change } : l)) }));
  const total = form.lines.reduce((n, l) => n + (Number(l.blooms) || 0), 0);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(() =>
      api.post<Plan>('/plans', {
        id: form.id || undefined,
        version: form.version ?? undefined,
        planNo: form.planNo,
        date: form.date,
        shift: form.shift,
        preparedBy: form.preparedBy,
        remarks: form.remarks,
        lines: form.lines.map((l) => ({ id: l.id || undefined, section: l.section, grade: l.grade, heat: l.heat, blooms: Number(l.blooms) })),
      }),
    );
    if (saved) props.onSaved(saved);
  };

  return (
    <form className="panel" onSubmit={submit} noValidate>
      {props.editing ? <h3>Change rolling plan {props.editing.planNo}</h3> : <h3>New rolling plan</h3>}
      <div className="grid">
        <TextField label="Plan number" name="planNo" value={form.planNo} onChange={(planNo) => patch({ planNo })} required maxLength={40} />
        <TextField label="Rolling date" name="date" type="date" value={form.date} onChange={(date) => patch({ date })} required />
        <SelectField label="Shift" name="shift" value={form.shift} onChange={(shift) => patch({ shift })} options={me.settings.shifts} placeholder="Select shift" required />
        <TextField label="Prepared by" name="preparedBy" value={form.preparedBy} onChange={(preparedBy) => patch({ preparedBy })} required maxLength={80} />
      </div>
      <div className="scroll stack">
        <table>
          <thead>
            <tr>
              <th>Section</th>
              <th>Grade</th>
              <th>Heat number (if known)</th>
              <th>Planned blooms</th>
              <th />
            </tr>
          </thead>
          <tbody>
            {form.lines.map((line) => (
              <tr key={line.key}>
                <td>
                  <select aria-label="Section" required value={line.section} onChange={(e) => patchLine(line.key, { section: e.target.value })}>
                    <option value="">Select section</option>
                    {line.section && !lookups?.sections.some((s) => s.designation === line.section) ? <option>{line.section}</option> : null}
                    <SectionOptions lookups={lookups} />
                  </select>
                </td>
                <td>
                  <GradePicker bare grades={lookups?.grades ?? []} value={line.grade} onChange={(grade) => patchLine(line.key, { grade })} required />
                </td>
                <td>
                  <input aria-label="Heat number" value={line.heat} maxLength={60} onChange={(e) => patchLine(line.key, { heat: e.target.value })} />
                </td>
                <td>
                  <input
                    aria-label="Planned blooms"
                    className="num"
                    type="number"
                    inputMode="numeric"
                    min="1"
                    step="1"
                    required
                    value={line.blooms}
                    onChange={(e) => patchLine(line.key, { blooms: e.target.value })}
                  />
                </td>
                <td>
                  <button
                    type="button"
                    className="small"
                    disabled={form.lines.length === 1}
                    onClick={() => setForm((f) => ({ ...f, lines: f.lines.filter((l) => l.key !== line.key) }))}
                  >
                    Remove
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p aria-live="polite">{total} planned blooms</p>
      <TextAreaField label="Planning remarks" name="remarks" value={form.remarks} onChange={(remarks) => patch({ remarks })} />
      <div className="stack">
        <ErrorBox error={error} />
      </div>
      <div className="actions stack">
        <button type="button" onClick={() => setForm((f) => ({ ...f, lines: [...f.lines, blankLine()] }))}>
          Add section / grade
        </button>
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save rolling plan'}
        </button>
        {props.editing ? (
          <button type="button" onClick={props.onCancel}>
            Cancel
          </button>
        ) : null}
      </div>
    </form>
  );
}

function PlanCard(props: { plan: Plan; onEdit: () => void; onChanged: () => void }) {
  const { plan } = props;
  const { can } = useSession();
  const { confirm, toast } = useFeedback();
  const { busy, error, run } = useAction();
  const edit = can('plans', 'full');
  const setStatus = async (to: PlanStatus, label: string, warning?: string) => {
    if (warning && !(await confirm({ title: `${label}: ${plan.planNo}`, message: warning, action: label, danger: true }))) return;
    const done = await run(() => api.post<Plan>(`/plans/${plan.id}/status`, { status: to, version: plan.version }));
    if (done) {
      toast(`Plan ${plan.planNo}: ${PLAN_STATUS_LABELS[done.status]}.`);
      props.onChanged();
    }
  };
  const remove = async () => {
    const ok = await confirm({
      title: `Delete rolling plan ${plan.planNo}`,
      message: 'A plan can be deleted only while no inspection is recorded against it. The deletion is written to the audit log.',
      action: 'Delete plan',
      danger: true,
    });
    if (!ok) return;
    const done = await run(() => api.del(`/plans/${plan.id}`));
    if (done !== undefined) {
      toast(`Rolling plan ${plan.planNo} deleted.`);
      props.onChanged();
    }
  };
  return (
    <section className="panel">
      <div className="spread">
        <h3 style={{ margin: 0 }}>
          {plan.planNo} · {plan.date} · {plan.shift}
        </h3>
        <Chip tone={plan.status === 'rolling' ? 'plum' : plan.status === 'completed' ? 'pass' : plan.status === 'cancelled' ? 'fail' : undefined}>
          {PLAN_STATUS_LABELS[plan.status]}
        </Chip>
      </div>
      <p>
        {plan.preparedBy} · {plan.lines.reduce((n, l) => n + l.blooms, 0)} planned blooms
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Line</th>
              <th>Section</th>
              <th>Grade</th>
              <th>Heat</th>
              <th className="num">Planned blooms</th>
            </tr>
          </thead>
          <tbody>
            {plan.lines.map((l) => (
              <tr key={l.id}>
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
      {plan.remarks ? <p>{plan.remarks}</p> : null}
      <ErrorBox error={error} />
      <div className="actions stack no-print">
        {can('reports') ? (
          <Link href={`/register?campaign=${encodeURIComponent(plan.planNo)}`} className="button small">
            Entries in register
          </Link>
        ) : null}
        {edit && plan.status !== 'cancelled' ? (
          <button type="button" className="small" onClick={props.onEdit} disabled={busy}>
            Change
          </button>
        ) : null}
        {edit
          ? NEXT_STATUS[plan.status].map((step) => (
              <button key={step.to} type="button" className="small" disabled={busy} onClick={() => void setStatus(step.to, step.label, step.confirm)}>
                {step.label}
              </button>
            ))
          : null}
        {edit ? (
          <button type="button" className="small danger" disabled={busy} onClick={() => void remove()}>
            Delete
          </button>
        ) : null}
      </div>
    </section>
  );
}

export function PlansScreen() {
  const { can, reloadLookups } = useSession();
  const { toast } = useFeedback();
  const [status, setStatus] = useState('');
  const [text, setText] = useState('');
  const [search, setSearch] = useState('');
  const { data, error, reload } = useLoad<Plan[]>(can('plans') ? '/plans' : null, { status, text: search });
  const [editing, setEditing] = useState<Plan | null>(null);
  const [formKey, setFormKey] = useState(0);
  const plans = useMemo(() => data ?? [], [data]);
  if (!can('plans')) return <NoAccess what="Rolling plans are not part of your user level." />;
  const refresh = () => {
    reload();
    void reloadLookups();
  };
  return (
    <>
      <PageHead title="Rolling plan" lead="Declare the planned bloom quantities by section and grade before rolling." />
      {can('plans', 'full') ? (
        <PlanForm
          key={`${editing?.id ?? 'new'}-${formKey}`}
          editing={editing}
          onCancel={() => setEditing(null)}
          onSaved={() => {
            toast('Rolling plan saved.');
            setEditing(null);
            setFormKey((n) => n + 1);
            refresh();
          }}
        />
      ) : (
        <p className="note">Your user level can view rolling plans. Plans are prepared by Production / Planning, the QC Manager and the Administrator.</p>
      )}
      <form
        className="row no-print"
        style={{ margin: '4px 0 14px' }}
        onSubmit={(event) => {
          event.preventDefault();
          setSearch(text);
        }}
      >
        <SelectField label="Status" value={status} onChange={setStatus} options={STATUS_FILTERS} />
        <TextField label="Find plan number" value={text} onChange={setText} />
        <button type="submit" style={{ alignSelf: 'end' }}>
          Search
        </button>
      </form>
      <ErrorBox error={error} />
      {!data && !error ? <Loading what="Loading rolling plans" /> : null}
      {data && !plans.length ? <p className="muted">No rolling plans match this selection.</p> : null}
      {plans.map((plan) => (
        <PlanCard
          key={plan.id}
          plan={plan}
          onChanged={refresh}
          onEdit={() => {
            setEditing(plan);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
        />
      ))}
    </>
  );
}
