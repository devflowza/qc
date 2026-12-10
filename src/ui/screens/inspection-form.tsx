'use client';

/**
 * Hot-saw profile and final piece inspection entry.
 *
 * The form follows the QC team's prototype field for field. Limits, pass/fail
 * results and the save rules come from the same domain code the server runs,
 * so what the inspector sees while typing is what the server will decide.
 */
import { memo, useCallback, useEffect, useMemo, useRef, useState, type FormEvent } from 'react';
import type { Lookups } from '@/core/inspections';
import {
  DECISIONS,
  ENTRY_MODES,
  MAX_PIECES_PER_ENTRY,
  MEASUREMENT_BASES,
  SAMPLING_MODES,
  STAGES,
  STANDARD_LIMIT_ID,
  STATUS,
  SURFACE_CONDITIONS,
  reasonsFor,
  type EntryMode,
  type Stage,
} from '@/domain/constants';
import { ValidationError, alertIssue, planLineAt, prepareInspection, type InspectionInput } from '@/domain/inspection';
import { profilesFor } from '@/domain/limit-sets';
import {
  assess,
  effectiveCheck,
  lengthModeOptions,
  preferredProfile,
  visibleChecks,
  type Check,
  type LimitProfile,
} from '@/domain/limits';
import type { Inspection } from '@/domain/types';
import { isNumber, plantTimeNow, plantToday } from '@/domain/util';
import { api } from '@/platform/api';
import { Check as CheckBox, ErrorBox, Loading, SelectField, TextAreaField, TextField, statusTone, useFeedback } from '../kit';
import { GradePicker, SectionPicker, shapeFor } from '../pickers';
import { RecentEntries } from '../records';
import { SectionDiagram } from '../section-diagram';
import { useLookups, useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

type PieceState = {
  key: number;
  id: string;
  bar: string;
  surface: string;
  decision: string;
  reason: string;
  remarks: string;
  defectId: string;
  defectValue: string;
  values: Record<string, string>;
};

type CountState = { bundles: string; pieces: string; remarks: string; defectId: string; defectValue: string };

type FormState = {
  planNo: string;
  planLine: string;
  date: string;
  shift: string;
  inspectionTime: string;
  location: string;
  heat: string;
  section: string;
  grade: string;
  instruments: string;
  limitSetId: string;
  /** The section the limit set was chosen for; the choice lapses when the section changes. */
  limitFor: string;
  reportNo: string;
  bloom: string;
  sample: string;
  raiseAlert: boolean;
  basis: string;
  feedback: string;
  recipient: string;
  feedbackTime: string;
  entryMode: EntryMode;
  bundle: string;
  sampling: string;
  inspectedPieces: string;
  ordered: string;
  lengthMode: string;
  alertReview: string;
  total: string;
  pieces: PieceState[];
  counts: Record<string, CountState>;
  clientRef: string;
};

let pieceKey = 0;
const blankPiece = (): PieceState => ({
  key: (pieceKey += 1),
  id: '',
  bar: '',
  surface: '',
  decision: '',
  reason: '',
  remarks: '',
  defectId: '',
  defectValue: '',
  values: {},
});
const blankCounts = (): Record<string, CountState> =>
  Object.fromEntries(DECISIONS.map((d) => [d, { bundles: '', pieces: '', remarks: '', defectId: '', defectValue: '' }]));
const newRef = (): string =>
  typeof crypto !== 'undefined' && 'randomUUID' in crypto ? crypto.randomUUID() : `ref-${Date.now()}-${Math.random()}`;

function blankForm(stage: Stage, timeZone: string, locations: string[]): FormState {
  const now = new Date();
  const preferred = stage === 'hot' ? 'Hot saw' : 'Cold saw';
  return {
    planNo: '',
    planLine: '',
    date: plantToday(now, timeZone),
    shift: '',
    inspectionTime: plantTimeNow(now, timeZone),
    location: locations.includes(preferred) ? preferred : '',
    heat: '',
    section: '',
    grade: '',
    instruments: '',
    limitSetId: '',
    limitFor: '',
    reportNo: '',
    bloom: '',
    sample: '',
    raiseAlert: false,
    basis: '',
    feedback: '',
    recipient: '',
    feedbackTime: '',
    entryMode: 'detail',
    bundle: '',
    sampling: '',
    inspectedPieces: '',
    ordered: '',
    lengthMode: '',
    alertReview: '',
    total: '1',
    pieces: [blankPiece()],
    counts: blankCounts(),
    clientRef: newRef(),
  };
}

const pieceHasEntries = (p: PieceState): boolean =>
  Boolean(p.decision || p.remarks || p.defectId || p.surface || p.id || p.bar || Object.values(p.values).some(isNumber));

// ---------------------------------------------------------------- measurement table

type RowProps = {
  check: Check;
  value: string;
  status: string;
  pieceIndex: number;
  keypad: boolean;
  onValue: (name: string, value: string) => void;
  onFocus: (pieceIndex: number, name: string) => void;
};

function gaugePosition(value: string, check: Check): { left: number; out: boolean } | null {
  if (!isNumber(value) || !isNumber(check.min) || !isNumber(check.max)) return null;
  const min = Number(check.min);
  const max = Number(check.max);
  if (max <= min) return null;
  // The band between the limits takes the middle 76% of the bar.
  const ratio = (Number(value) - min) / (max - min);
  return { left: Math.min(Math.max(12 + ratio * 76, 2), 98), out: ratio < 0 || ratio > 1 };
}

const MeasureRow = memo(function MeasureRow({ check, value, status, pieceIndex, keypad, onValue, onFocus }: RowProps) {
  const tone = statusTone(status);
  const gauge = gaugePosition(value, check);
  const show = (v: unknown) => (isNumber(v) ? String(v) : '—');
  return (
    <tr className={tone === 'pass' ? 'm-pass' : tone === 'fail' ? 'm-fail' : tone === 'warn' ? 'm-pending' : undefined}>
      <td>
        {check.name}
        {check.optional ? <small className="muted"> (optional)</small> : null}
      </td>
      <td>{check.unit}</td>
      <td className="num">{show(check.nominal)}</td>
      <td className="num">{show(check.min)}</td>
      <td className="num">{show(check.max)}</td>
      <td>
        <input
          type="text"
          inputMode={keypad ? 'none' : 'decimal'}
          autoComplete="off"
          className="num"
          aria-label={check.name}
          data-reading={`${pieceIndex}:${check.name}`}
          value={value}
          onChange={(event) => onValue(check.name, event.target.value.replace(',', '.'))}
          onFocus={() => onFocus(pieceIndex, check.name)}
          aria-invalid={value !== '' && !isNumber(value) ? true : undefined}
        />
      </td>
      <td className="result">
        <output>{value !== '' && !isNumber(value) ? 'Enter a number' : status}</output>
        {gauge ? (
          <div className={`gauge${gauge.out ? ' out' : ''}`} aria-hidden="true">
            <i style={{ left: `${gauge.left}%` }} />
          </div>
        ) : null}
      </td>
    </tr>
  );
});

type PieceProps = {
  index: number;
  final: boolean;
  piece: PieceState;
  checks: Check[];
  ordered: string;
  lengthMode: string;
  basis: string;
  stage: Stage;
  active: LimitProfile | null;
  defects: Lookups['defects'];
  keypad: boolean;
  onChange: (index: number, patch: Partial<PieceState>) => void;
  onFocus: (pieceIndex: number, name: string) => void;
};

const PiecePanel = memo(function PiecePanel(props: PieceProps) {
  const { index, final, piece, checks, ordered, lengthMode, basis, stage, active, defects, keypad, onChange, onFocus } = props;
  const set = useCallback((patch: Partial<PieceState>) => onChange(index, patch), [onChange, index]);
  const values = piece.values;
  const onValue = useCallback(
    (name: string, value: string) => onChange(index, { values: { ...values, [name]: value } }),
    [onChange, index, values],
  );
  const rows = checks.map((check) => {
    const limit = effectiveCheck(check, values, ordered, lengthMode);
    const value = values[check.name] ?? '';
    return { limit, value, status: assess(value, limit, { stage, basis, active }) };
  });
  const outside = rows.filter((r) => r.status === STATUS.outside).length;
  const defect = defects.find((d) => d.id === piece.defectId);
  const refinish = piece.decision === 'Refinish';
  const unit = defect?.unit ? `(${defect.unit})` : refinish ? '(mm)' : '';
  return (
    <section className="panel piece">
      <div className="piece-head">
        <h3>{final ? `Cut piece ${index + 1}` : 'Hot-saw sample measurements'}</h3>
        {outside ? <span className="chip fail">{outside} reading(s) outside limits</span> : null}
      </div>
      {final ? (
        <div className="grid">
          <TextField label="Cut piece ID" value={piece.id} onChange={(id) => set({ id })} required maxLength={80} />
          <TextField label="Parent rolled-bar ID" value={piece.bar} onChange={(bar) => set({ bar })} required maxLength={80} />
        </div>
      ) : null}
      <div className="scroll stack">
        <table>
          <thead>
            <tr>
              <th>Characteristic</th>
              <th>Unit</th>
              <th className="num">Nominal</th>
              <th className="num">Minimum</th>
              <th className="num">Maximum</th>
              <th>Actual</th>
              <th>Result</th>
            </tr>
          </thead>
          <tbody>
            {rows.map(({ limit, value, status }) => (
              <MeasureRow
                key={limit.name}
                check={limit}
                value={value}
                status={status}
                pieceIndex={index}
                keypad={keypad}
                onValue={onValue}
                onFocus={onFocus}
              />
            ))}
          </tbody>
        </table>
      </div>
      <div className="grid stack">
        <SelectField
          label="Surface condition"
          value={piece.surface}
          onChange={(surface) => set({ surface })}
          options={SURFACE_CONDITIONS}
          placeholder="Select"
          required
        />
        <SelectField
          label="Inspector decision"
          value={piece.decision}
          onChange={(decision) => set({ decision, reason: reasonsFor(decision).includes(piece.reason) ? piece.reason : '' })}
          options={DECISIONS}
          placeholder="Select disposition"
          required
        />
        <SelectField
          label="Reason"
          value={piece.reason}
          onChange={(reason) => set({ reason })}
          options={reasonsFor(piece.decision)}
          placeholder="Select reason"
          disabled={!piece.decision || piece.decision === 'Prime'}
        />
        <SelectField
          label="Defect"
          value={piece.defectId}
          onChange={(defectId) => set({ defectId })}
          options={defects.map((d) => [d.id, d.name] as const)}
          placeholder="Select if applicable"
          required={refinish}
        />
        <TextField
          label={<>Defect value {unit}</>}
          value={piece.defectValue}
          onChange={(defectValue) => set({ defectValue })}
          inputMode="decimal"
          required={refinish}
        />
        <TextAreaField
          className="wide"
          label={final ? 'Inspector remarks' : 'Remarks / other observations'}
          value={piece.remarks}
          onChange={(remarks) => set({ remarks })}
        />
      </div>
    </section>
  );
});

// ---------------------------------------------------------------- on-screen keypad

function Keypad(props: { label: string; value: string; onValue: (value: string) => void; onNext: () => void; onClose: () => void }) {
  const { value, onValue } = props;
  const press = (key: string) => {
    if (key === '⌫') onValue(value.slice(0, -1));
    else if (key === '.') onValue(value.includes('.') ? value : `${value || '0'}.`);
    else if (key === '±') onValue(value.startsWith('-') ? value.slice(1) : `-${value}`);
    else onValue(value + key);
  };
  return (
    <div className="keypad no-print" role="group" aria-label="Number keypad">
      <div className="spread">
        <div className="target">{props.label}</div>
        <button type="button" className="ghost small" onClick={props.onClose} aria-label="Hide keypad">
          ✕
        </button>
      </div>
      <div className="value" aria-live="polite">
        {value || ' '}
      </div>
      <div className="keys">
        {['7', '8', '9', '4', '5', '6', '1', '2', '3', '±', '0', '.'].map((key) => (
          <button type="button" key={key} onClick={() => press(key)}>
            {key}
          </button>
        ))}
        <button type="button" onClick={() => press('⌫')} aria-label="Delete last digit">
          ⌫
        </button>
        <button type="button" className="primary" style={{ gridColumn: 'span 2' }} onClick={props.onNext}>
          Next reading
        </button>
      </div>
    </div>
  );
}

// ---------------------------------------------------------------- the form

const draftKey = (stage: Stage, userId: string) => `qc-draft-${stage}-${userId}`;

function readDraft(stage: Stage, userId: string): FormState | null {
  try {
    const raw = window.localStorage.getItem(draftKey(stage, userId));
    const draft = raw ? (JSON.parse(raw) as FormState) : null;
    return draft && Array.isArray(draft.pieces) && draft.pieces.length ? draft : null;
  } catch {
    return null;
  }
}

function writeDraft(stage: Stage, userId: string, form: FormState | null): void {
  try {
    if (form) window.localStorage.setItem(draftKey(stage, userId), JSON.stringify(form));
    else window.localStorage.removeItem(draftKey(stage, userId));
  } catch {
    // Storage is unavailable (private mode): the draft simply is not kept.
  }
}

/** The form to open with: an entry that was being typed when the tablet was closed or the page reloaded, else a blank one. */
function startingForm(stage: Stage, userId: string, timeZone: string, locations: string[]): FormState {
  const blank = blankForm(stage, timeZone, locations);
  const draft = readDraft(stage, userId);
  if (!draft) return blank;
  pieceKey = Math.max(pieceKey, ...draft.pieces.map((p) => p.key));
  return { ...blank, ...draft };
}

function readKeypad(): boolean {
  try {
    return window.localStorage.getItem('qc-keypad') === '1';
  } catch {
    return false;
  }
}

const NO_ALERTS: Inspection[] = [];

function InspectionForm({ stage, lookups }: { stage: Stage; lookups: Lookups }) {
  const final = stage === 'final';
  const { me, reloadAlerts, reloadLookups } = useSession();
  const { confirm, toast } = useFeedback();
  const zone = me.settings.timeZone;
  const [form, setForm] = useState<FormState>(() => startingForm(stage, me.user.id, zone, lookups.locations));
  const [restored, setRestored] = useState(() => readDraft(stage, me.user.id) !== null);
  const [error, setError] = useState<string>('');
  const [busy, setBusy] = useState(false);
  const [saved, setSaved] = useState<Inspection | null>(null);
  const [alertState, setAlertState] = useState<{ scope: string; rows: Inspection[] }>({ scope: '', rows: NO_ALERTS });
  const [alertTick, setAlertTick] = useState(0);
  const [keypadOn, setKeypadOn] = useState(readKeypad);
  const [focus, setFocus] = useState<{ piece: number; name: string } | null>(null);
  const errorRef = useRef<HTMLDivElement>(null);

  const patch = useCallback((change: Partial<FormState>) => setForm((f) => ({ ...f, ...change })), []);

  // Keep the entry being typed, so that a closed tablet or a reloaded page does not lose it.
  useEffect(() => {
    const timer = window.setTimeout(() => writeDraft(stage, me.user.id, form), 400);
    return () => window.clearTimeout(timer);
  }, [form, stage, me.user.id]);

  // ---- what the selection means
  const plan = lookups.plans.find((p) => p.planNo === form.planNo) ?? null;
  const line = planLineAt(plan, form.planLine);
  const section = String(plan ? (line?.section ?? '') : form.section);
  const grade = String(plan ? (line?.grade ?? '') : form.grade);
  const shape = useMemo(() => shapeFor(lookups, section), [lookups, section]);
  const { builtin, matches } = useMemo(
    () => profilesFor(shape, section, stage, lookups.limitSets),
    [shape, section, stage, lookups.limitSets],
  );
  const options = useMemo(() => (builtin ? [...matches, builtin] : matches), [builtin, matches]);
  // The limits in force: the inspector's own choice (which may be "limits pending") while the
  // section stays the same and the choice is still offered, otherwise the preselected set.
  const chosen = form.limitFor === section && (form.limitSetId === '' || options.some((o) => o.id === form.limitSetId));
  const limitSetId = chosen ? form.limitSetId : preferredProfile(matches, builtin, '');
  const active = options.find((o) => o.id === limitSetId) ?? null;
  const checks = useMemo(() => visibleChecks(stage, active, shape), [stage, active, shape]);
  const lengthModes = lengthModeOptions(active);
  // An order basis the selected limits do not offer has to be chosen again.
  const lengthMode = lengthModes.some(([value]) => value === form.lengthMode) ? form.lengthMode : '';
  const summary = final && form.entryMode !== 'detail';

  // ---- profile alerts the final inspector must cross-check
  const alertScope = final && plan && line ? `${plan.planNo}#${form.planLine}` : '';
  const alertQuery = final && plan && line ? JSON.stringify([plan.planNo, section, grade, form.heat, form.bloom]) : '';
  useEffect(() => {
    if (!alertQuery) return;
    let live = true;
    const [planNo, s, g, heat, bloom] = JSON.parse(alertQuery) as string[];
    const timer = window.setTimeout(() => {
      api
        .get<Inspection[]>('/alerts/matching', { planNo, section: s, grade: g, heat, bloom })
        .then((rows) => live && setAlertState({ scope: alertScope, rows }))
        .catch(() => undefined);
    }, 250);
    return () => {
      live = false;
      window.clearTimeout(timer);
    };
  }, [alertQuery, alertScope, alertTick]);
  // Alerts of the selected planned line; while a narrower search is running the last list stays.
  const alerts = alertScope && alertState.scope === alertScope ? alertState.rows : NO_ALERTS;
  const alertSignature = alerts.map((r) => r.id).sort().join('|');
  const shownAlerts = useRef('');
  useEffect(() => {
    if (shownAlerts.current !== alertSignature && shownAlerts.current !== '') patch({ alertReview: '' });
    shownAlerts.current = alertSignature;
  }, [alertSignature, patch]);

  // ---- changing the campaign or line clears readings, after asking
  const hasEntries = form.pieces.some(pieceHasEntries) || (final && DECISIONS.some((d) => form.counts[d].bundles || form.counts[d].pieces));
  const changeCampaign = async (change: Partial<FormState>) => {
    if (
      hasEntries &&
      !(await confirm({
        title: 'Change the planned line?',
        message: 'Changing the planned inspection line clears the current measurements and dispositions. Continue?',
        action: 'Change and clear',
      }))
    ) {
      return;
    }
    const nextPlan = lookups.plans.find((p) => p.planNo === (change.planNo ?? form.planNo)) ?? null;
    const nextLine = planLineAt(nextPlan, change.planLine ?? '');
    setForm((f) => ({
      ...f,
      ...change,
      heat: nextLine?.heat || (line && f.heat === line.heat ? '' : f.heat),
      section: nextPlan ? '' : f.section,
      grade: nextPlan ? '' : f.grade,
      alertReview: '',
      pieces: hasEntries ? [blankPiece()] : f.pieces,
      total: hasEntries ? '1' : f.total,
      counts: hasEntries ? blankCounts() : f.counts,
    }));
  };

  const changePiece = useCallback(
    (index: number, change: Partial<PieceState>) =>
      setForm((f) => ({ ...f, pieces: f.pieces.map((p, i) => (i === index ? { ...p, ...change } : p)) })),
    [],
  );
  const changeCount = (decision: string, change: Partial<CountState>) =>
    setForm((f) => ({ ...f, counts: { ...f.counts, [decision]: { ...f.counts[decision], ...change } } }));

  const setRows = () => {
    const total = Number(form.total);
    if (!Number.isInteger(total) || total < 1 || total > MAX_PIECES_PER_ENTRY) {
      setError(`Enter a whole number of cut pieces from 1 to ${MAX_PIECES_PER_ENTRY}.`);
      return;
    }
    if (form.pieces.slice(total).some(pieceHasEntries)) {
      setError('The removed rows contain entries. Clear those rows before reducing the piece count.');
      return;
    }
    setError('');
    setForm((f) => ({
      ...f,
      pieces: Array.from({ length: total }, (_, i) => f.pieces[i] ?? blankPiece()),
    }));
  };

  // ---- on-screen keypad
  const onFocus = useCallback((piece: number, name: string) => setFocus({ piece, name }), []);
  const focusedValue = focus ? (form.pieces[focus.piece]?.values[focus.name] ?? '') : '';
  const moveNext = () => {
    if (!focus) return;
    const inputs = [...document.querySelectorAll<HTMLInputElement>('input[data-reading]')];
    const at = inputs.findIndex((el) => el.dataset.reading === `${focus.piece}:${focus.name}`);
    const next = inputs[at + 1];
    if (next) next.focus();
    else setFocus(null);
  };
  const toggleKeypad = (on: boolean) => {
    setKeypadOn(on);
    try {
      window.localStorage.setItem('qc-keypad', on ? '1' : '0');
    } catch {
      // Preference is not kept.
    }
  };

  // ---- save
  const buildInput = (): InspectionInput & { clientRef: string } => ({
    stage,
    planNo: form.planNo,
    planLine: form.planLine,
    date: form.date,
    shift: form.shift,
    inspectionTime: form.inspectionTime,
    location: form.location,
    heat: form.heat,
    section,
    grade,
    instruments: form.instruments,
    limitSetId,
    reportNo: form.reportNo,
    bloom: form.bloom,
    sample: form.sample,
    raiseAlert: form.raiseAlert,
    basis: form.basis,
    feedback: form.feedback,
    recipient: form.recipient,
    feedbackTime: form.feedbackTime,
    entryMode: form.entryMode,
    bundle: form.bundle,
    sampling: form.sampling,
    inspectedPieces: form.inspectedPieces,
    ordered: form.ordered,
    lengthMode,
    alertReview: form.alertReview,
    total: summary ? undefined : form.total,
    pieces: summary
      ? undefined
      : form.pieces.map((p) => ({
          id: p.id,
          bar: p.bar,
          surface: p.surface,
          decision: p.decision,
          reason: p.reason,
          remarks: p.remarks,
          defectId: p.defectId,
          defectValue: p.defectValue,
          values: p.values,
        })),
    counts: summary
      ? DECISIONS.map((decision) => ({ decision, ...form.counts[decision] })).map((row) => ({
          ...row,
          bundles: row.bundles === '' ? 0 : Number(row.bundles),
          pieces: row.pieces === '' ? 0 : Number(row.pieces),
        }))
      : undefined,
    clientRef: form.clientRef,
  });

  const fail = (message: string) => {
    setError(message);
    window.setTimeout(() => errorRef.current?.scrollIntoView({ block: 'center', behavior: 'smooth' }), 0);
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    const input = buildInput();
    try {
      // The same rules the server applies, checked here first so the answer is immediate.
      prepareInspection(input, {
        plan,
        shape,
        limit: active,
        defects: lookups.defects,
        activeAlerts: alerts,
        inspector: { id: me.user.id, name: me.user.fullName, username: me.user.username },
      });
    } catch (caught) {
      if (caught instanceof ValidationError) return fail(caught.message);
      throw caught;
    }
    setBusy(true);
    setError('');
    try {
      const record = await api.post<Inspection>('/inspections', input);
      setSaved(record);
      toast(`Inspection saved · ${record.recordNo}`);
      writeDraft(stage, me.user.id, null);
      setRestored(false);
      // Keep the campaign and traceability context for the next sample; clear what belongs to this one.
      setForm((f) => ({
        ...f,
        inspectionTime: plantTimeNow(new Date(), zone),
        bloom: final ? f.bloom : '',
        sample: '',
        raiseAlert: false,
        feedback: '',
        recipient: '',
        feedbackTime: '',
        bundle: '',
        inspectedPieces: '',
        alertReview: '',
        total: '1',
        pieces: [blankPiece()],
        counts: blankCounts(),
        clientRef: newRef(),
      }));
      setFocus(null);
      if (record.hasIssue) reloadAlerts();
      if (plan?.status === 'planned') void reloadLookups();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    } catch (caught) {
      fail(caught instanceof Error ? caught.message : String(caught));
    } finally {
      setBusy(false);
    }
  };

  const discard = () => {
    writeDraft(stage, me.user.id, null);
    setForm(blankForm(stage, zone, lookups.locations));
    setRestored(false);
    setError('');
  };

  const campaignContext = plan
    ? [
        plan.planNo,
        plan.date,
        plan.shift,
        line?.section,
        line?.grade,
        line?.heat ? `Planned heat ${line.heat}` : null,
        line ? `${line.blooms} planned blooms` : null,
      ]
        .filter(Boolean)
        .join(' · ')
    : final
      ? lookups.plans.length
        ? 'Select the campaign you are inspecting.'
        : 'Create a rolling plan before entering final inspection.'
      : '';

  const limitNote = active
    ? `Verified by ${active.verified} · ${active.standard} · ${active.revision} · ${active.clause}`
    : plan && !line
      ? 'Select the planned section / grade to load its nominal values and limits.'
      : options.length
        ? 'Select an applicable verified limit set.'
        : 'No verified limits available. Add a section-specific set in Inspection limits.';

  const countRows = DECISIONS.map((decision) => ({ decision, ...form.counts[decision] }));
  const countTotals = `${countRows.reduce((n, r) => n + (Number(r.bundles) || 0), 0)} bundles · ${countRows.reduce((n, r) => n + (Number(r.pieces) || 0), 0)} pieces`;

  return (
    <form onSubmit={submit} noValidate>
      {saved ? (
        <div className="success-box stack" role="status">
          Inspection saved · <span className="mono">{saved.recordNo}</span> · {saved.section} · {saved.grade}
          {saved.hasIssue ? ' · profile alert raised for final cross-check and sent to Production' : ''}
        </div>
      ) : null}
      {restored ? (
        <div className="note stack spread">
          <span>An entry you had not saved was restored on this device.</span>
          <button type="button" className="small" onClick={discard}>
            Discard and start again
          </button>
        </div>
      ) : null}

      <section className="panel">
        <h3>Rolling campaign</h3>
        <div className="grid two">
          <SelectField
            label="Campaign / rolling plan"
            name="planNo"
            value={form.planNo}
            onChange={(planNo) => void changeCampaign({ planNo, planLine: '' })}
            options={lookups.plans.map((p) => [p.planNo, [p.planNo, p.date, p.shift].filter(Boolean).join(' · ')] as const)}
            placeholder={final ? 'Select campaign' : 'Select if applicable'}
            required={final}
          />
          <SelectField
            label="Planned section / grade"
            name="planLine"
            value={form.planLine}
            onChange={(planLine) => void changeCampaign({ planLine })}
            options={(plan?.lines ?? []).map((l) => [String(l.lineNo), `${l.lineNo}. ${l.section} · ${l.grade}${l.heat ? ` · heat ${l.heat}` : ''}`] as const)}
            placeholder={plan ? 'Select planned line' : ''}
            disabled={!plan}
            required={Boolean(plan)}
          />
        </div>
        {campaignContext ? <p className="muted stack" style={{ marginBottom: 0 }}>{campaignContext}</p> : null}
      </section>

      {final ? (
        <section className="panel">
          <div className="spread">
            <h3 style={{ margin: 0 }}>Profile alerts for final cross-check</h3>
            <button type="button" className="small" onClick={() => setAlertTick((n) => n + 1)}>
              Refresh alerts
            </button>
          </div>
          <div className="stack">
            {alerts.length ? (
              <ul className="alert-list">
                {alerts.map((r) => (
                  <li key={r.id}>
                    <strong>{[r.date, r.inspectionTime, `Bloom ${r.bloom}`, `Heat ${r.heat}`, r.recordNo].filter(Boolean).join(' · ')}</strong>
                    <br />
                    {r.issueText || alertIssue(r)}
                  </li>
                ))}
              </ul>
            ) : (
              <p className="muted">
                {line ? 'No matching profile issues recorded for this selection.' : 'Select the campaign and planned line to check for profile issues.'}
              </p>
            )}
            {alerts.length ? (
              <TextAreaField
                label="Cross-check outcome / remarks"
                name="alertReview"
                value={form.alertReview}
                onChange={(alertReview) => patch({ alertReview })}
                required
              />
            ) : null}
          </div>
        </section>
      ) : null}

      <section className="panel">
        <div className="cols side">
          <div>
            <h3>Traceability</h3>
            <div className="grid">
              <TextField label="Inspection date" name="date" type="date" value={form.date} onChange={(date) => patch({ date })} required />
              <SelectField label="Shift" name="shift" value={form.shift} onChange={(shift) => patch({ shift })} options={lookups.shifts} placeholder="Select shift" required />
              <TextField label="Inspection time" name="inspectionTime" type="time" value={form.inspectionTime} onChange={(inspectionTime) => patch({ inspectionTime })} required />
              <SelectField label="Inspection location" name="location" value={form.location} onChange={(location) => patch({ location })} options={lookups.locations} placeholder="Select location" required />
              <TextField label="Inspector" value={me.user.fullName} onChange={() => undefined} disabled hint="Recorded from your sign-in" />
              <TextField label="Heat number" name="heat" value={form.heat} onChange={(heat) => patch({ heat })} required maxLength={60} />
              {plan ? (
                <>
                  <TextField label="Section designation" value={section} onChange={() => undefined} disabled />
                  <TextField label="Grade" value={grade} onChange={() => undefined} disabled />
                </>
              ) : (
                <>
                  <SectionPicker lookups={lookups} value={form.section} onChange={(s) => patch({ section: s })} required />
                  <GradePicker grades={lookups.grades} value={form.grade} onChange={(g) => patch({ grade: g })} required />
                </>
              )}
              {final ? (
                <>
                  <SelectField
                    label="Final inspection entry"
                    name="entryMode"
                    value={form.entryMode}
                    onChange={(entryMode) => patch({ entryMode: entryMode as EntryMode })}
                    options={Object.entries(ENTRY_MODES) as Array<[string, string]>}
                  />
                  <TextField label="Bundle number(s), if applicable" name="bundle" value={form.bundle} onChange={(bundle) => patch({ bundle })} maxLength={120} />
                  <TextField label="Bloom ID, if traceable" name="bloom" value={form.bloom} onChange={(bloom) => patch({ bloom })} maxLength={60} />
                  <SelectField label="Inspection basis" name="sampling" value={form.sampling} onChange={(sampling) => patch({ sampling })} options={SAMPLING_MODES} placeholder="Select inspection basis" required />
                  {summary ? (
                    <TextField label="Pieces physically inspected" name="inspectedPieces" value={form.inspectedPieces} onChange={(inspectedPieces) => patch({ inspectedPieces })} inputMode="numeric" required />
                  ) : (
                    <>
                      <TextField label="Ordered cut length (mm)" name="ordered" value={form.ordered} onChange={(ordered) => patch({ ordered })} inputMode="decimal" required />
                      <SelectField label="Length tolerance basis" name="lengthMode" value={lengthMode} onChange={(value) => patch({ lengthMode: value })} options={lengthModes} placeholder="Select order basis" />
                    </>
                  )}
                </>
              ) : (
                <>
                  <TextField label="Profile report no." name="reportNo" value={form.reportNo} onChange={(reportNo) => patch({ reportNo })} maxLength={60} />
                  <TextField label="Bloom ID" name="bloom" value={form.bloom} onChange={(bloom) => patch({ bloom })} required maxLength={60} />
                  <TextField label="Hot-saw sample ID" name="sample" value={form.sample} onChange={(sample) => patch({ sample })} required maxLength={60} />
                  <SelectField
                    label="Flag for final cross-check"
                    name="raiseAlert"
                    value={form.raiseAlert ? 'yes' : ''}
                    onChange={(v) => patch({ raiseAlert: v === 'yes' })}
                    options={[
                      ['', 'Automatic when an issue is found'],
                      ['yes', 'Flag this bloom'],
                    ]}
                  />
                  <SelectField label="Measurement basis" name="basis" value={form.basis} onChange={(basis) => patch({ basis })} options={MEASUREMENT_BASES} placeholder="Select basis" required />
                </>
              )}
              <TextField label="Instrument IDs" name="instruments" value={form.instruments} onChange={(instruments) => patch({ instruments })} list={lookups.instruments} maxLength={160} />
              {summary ? null : (
                <SelectField
                  label="Verified limit set"
                  name="profile"
                  value={limitSetId}
                  onChange={(value) => patch({ limitSetId: value, limitFor: section })}
                  options={options.map((o) => [o.id, [o.code ? `${o.code} v${o.versionNo}` : '', o.standard, o.revision, o.clause].filter(Boolean).join(' · ')] as const)}
                  placeholder="Limits pending"
                />
              )}
            </div>
            {summary ? null : <p className={`stack${active ? ' muted' : ' warn'}`} style={{ marginBottom: 0 }}>{limitNote}</p>}
            {active?.id === STANDARD_LIMIT_ID && form.basis === 'As measured hot' ? (
              <p className="warn stack" style={{ marginBottom: 0 }}>
                Readings taken hot are recorded but not judged against cold limits: the sample cannot be Prime on this basis.
              </p>
            ) : null}
          </div>
          <SectionDiagram shape={shape} section={section} grade={grade} />
        </div>
      </section>

      {summary ? (
        <section className="panel">
          <h3>Totals by decision</h3>
          <p>Enter counts by disposition. If the bundles and pieces refer to the same material, enter both counts on the same row.</p>
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Decision</th>
                  {form.entryMode !== 'pieces' ? <th>Bundles</th> : null}
                  {form.entryMode !== 'bundles' ? <th>Pieces</th> : null}
                  <th>Defect / measured value</th>
                  <th>Reason / remarks</th>
                </tr>
              </thead>
              <tbody>
                {countRows.map((row) => {
                  const defect = lookups.defects.find((d) => d.id === row.defectId);
                  const used = Boolean(Number(row.bundles) || Number(row.pieces));
                  const refinish = used && row.decision === 'Refinish';
                  return (
                    <tr key={row.decision}>
                      <th scope="row">{row.decision}</th>
                      {form.entryMode !== 'pieces' ? (
                        <td>
                          <input className="num" inputMode="numeric" aria-label={`${row.decision} bundles`} value={row.bundles} onChange={(e) => changeCount(row.decision, { bundles: e.target.value })} />
                        </td>
                      ) : null}
                      {form.entryMode !== 'bundles' ? (
                        <td>
                          <input className="num" inputMode="numeric" aria-label={`${row.decision} pieces`} value={row.pieces} onChange={(e) => changeCount(row.decision, { pieces: e.target.value })} />
                        </td>
                      ) : null}
                      <td>
                        <div className="row" style={{ flexWrap: 'nowrap' }}>
                          <select aria-label={`${row.decision} defect`} value={row.defectId} required={refinish} onChange={(e) => changeCount(row.decision, { defectId: e.target.value })}>
                            <option value="">Select if applicable</option>
                            {lookups.defects.map((d) => (
                              <option key={d.id} value={d.id}>
                                {d.name}
                              </option>
                            ))}
                          </select>
                          <input
                            className="num"
                            style={{ maxWidth: 110 }}
                            inputMode="decimal"
                            aria-label={`${row.decision} defect value ${defect?.unit ?? ''}`}
                            placeholder={defect?.unit || (refinish ? 'mm' : 'value')}
                            value={row.defectValue}
                            onChange={(e) => changeCount(row.decision, { defectValue: e.target.value })}
                          />
                        </div>
                      </td>
                      <td>
                        <input aria-label={`${row.decision} reason or remarks`} value={row.remarks} onChange={(e) => changeCount(row.decision, { remarks: e.target.value })} />
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
          <p className="stack mono" aria-live="polite" style={{ marginBottom: 0 }}>
            {countTotals}
          </p>
        </section>
      ) : (
        <>
          {final ? (
            <section className="panel">
              <h3>Cold-saw piece count</h3>
              <div className="row" style={{ alignItems: 'flex-end' }}>
                <div style={{ width: 200 }}>
                  <TextField label="Total cut pieces" name="total" value={form.total} onChange={(total) => patch({ total })} inputMode="numeric" required />
                </div>
                <button type="button" onClick={setRows}>
                  Set piece rows from total
                </button>
                <CheckBox label="On-screen number keypad" checked={keypadOn} onChange={toggleKeypad} />
              </div>
            </section>
          ) : (
            <div className="row no-print" style={{ justifyContent: 'flex-end' }}>
              <CheckBox label="On-screen number keypad" checked={keypadOn} onChange={toggleKeypad} />
            </div>
          )}
          {form.pieces.map((piece, index) => (
            <PiecePanel
              key={piece.key}
              index={index}
              final={final}
              piece={piece}
              checks={checks}
              ordered={form.ordered}
              lengthMode={lengthMode}
              basis={form.basis}
              stage={stage}
              active={active}
              defects={lookups.defects}
              keypad={keypadOn}
              onChange={changePiece}
              onFocus={onFocus}
            />
          ))}
        </>
      )}

      {final ? null : (
        <section className="panel">
          <h3>Feedback to Production</h3>
          <div className="grid">
            <TextField label="Communicated to" name="recipient" value={form.recipient} onChange={(recipient) => patch({ recipient })} maxLength={120} />
            <TextField label="Time communicated" name="feedbackTime" type="time" value={form.feedbackTime} onChange={(feedbackTime) => patch({ feedbackTime })} />
            <TextAreaField className="wide" label="Finding or adjustment requested" name="feedback" value={form.feedback} onChange={(feedback) => patch({ feedback })} required hint="Shown to Production on the Alerts & feedback screen." />
          </div>
        </section>
      )}

      <div ref={errorRef}>{error ? <ErrorBox error={error} /> : null}</div>
      <div className="actions stack">
        <button className="primary" type="submit" disabled={busy}>
          {busy ? 'Saving…' : 'Save inspection'}
        </button>
        <button type="button" onClick={discard} disabled={busy}>
          Clear form
        </button>
      </div>

      {keypadOn && focus && !summary ? (
        <Keypad
          label={`${final ? `Piece ${focus.piece + 1} · ` : ''}${focus.name}`}
          value={focusedValue}
          onValue={(value) => changePiece(focus.piece, { values: { ...form.pieces[focus.piece].values, [focus.name]: value } })}
          onNext={moveNext}
          onClose={() => setFocus(null)}
        />
      ) : null}
    </form>
  );
}

export function InspectionScreen({ stage }: { stage: Stage }) {
  const { can } = useSession();
  const lookups = useLookups();
  const key = stage === 'final' ? 'finalInspection' : 'hotInspection';
  const lead =
    stage === 'final'
      ? 'Select the rolling campaign, review any profile alerts, then record the pieces inspected and your disposition.'
      : 'Record a profile sample taken from a bloom at the hot saw. Capture the feedback given to Production during rolling.';
  if (!can(key)) return <NoAccess what={`${STAGES[stage]} is not part of your user level.`} />;
  return (
    <>
      <PageHead title={STAGES[stage]} lead={lead} />
      {can(key, 'full') ? (
        lookups ? (
          <InspectionForm key={stage} stage={stage} lookups={lookups} />
        ) : (
          <Loading what="Loading sections, grades and limits" />
        )
      ) : (
        <p className="note">
          Your user level can view {STAGES[stage].toLowerCase()} entries. Recording is done by QC Inspectors and the QC
          Manager.
        </p>
      )}
      <RecentEntries stage={stage} />
    </>
  );
}
