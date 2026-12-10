'use client';

/**
 * Master data: sections, grades, defects and the shift / location / instrument
 * pick-lists. The section and defect screens keep the prototype's fields and
 * messages; who registered a record comes from the sign-in.
 */
import { useMemo, useState, type FormEvent } from 'react';
import { CATALOGUE_LABELS, type CatalogueSource } from '@/domain/catalogue';
import { DEFECT_CATEGORIES, STAGE_KEYS, type Stage } from '@/domain/constants';
import { shapeOfSection } from '@/domain/limit-sets';
import { standardProfile } from '@/domain/limits';
import type { Defect, Grade, LimitSet, Section, Settings } from '@/domain/types';
import { api } from '@/platform/api';
import { Check, Chip, Dialog, ErrorBox, Loading, SelectField, TextAreaField, TextField, dashIfEmpty, useAction, useFeedback, useLoad } from '../kit';
import { useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

const VIEW_ONLY = 'Your user level can view master data. Changes are made by the QC Manager or an administrator.';

// ---------------------------------------------------------------- sections

/** What limits exist for a section and stage, worded as in the prototype. */
function availability(section: Section, stage: Stage, sets: LimitSet[]): string {
  const profile = standardProfile(shapeOfSection(section), stage);
  const own = sets.filter((s) => s.stage === stage && s.section === section.designation);
  const parts = [
    profile ? `${profile.standard}${profile.checks.some((c) => c.rate === null) ? ' (straightness limit required)' : ''}` : '',
    own.some((s) => s.status === 'approved')
      ? 'QC limit set available'
      : own.some((s) => s.status === 'draft' || s.status === 'pending')
        ? 'QC limit set in preparation'
        : '',
  ].filter(Boolean);
  return parts.join(' / ') || 'QC limit set required';
}

const PAGE = 60;

export function SectionsScreen() {
  const { can, me, reloadLookups } = useSession();
  const { toast, confirm } = useFeedback();
  const allowed = can('masterData');
  const sections = useLoad<Section[]>(allowed ? '/sections' : null);
  const limitSets = useLoad<LimitSet[]>(allowed ? '/limit-sets' : null);
  const [form, setForm] = useState({ designation: '', family: '', reference: '' });
  const { busy, error, run } = useAction();
  const [family, setFamily] = useState('');
  const [source, setSource] = useState('');
  const [text, setText] = useState('');
  const [shown, setShown] = useState(PAGE);
  const [editing, setEditing] = useState<Section | null>(null);

  const all = useMemo(() => sections.data ?? [], [sections.data]);
  const families = useMemo(() => [...new Set(all.map((s) => s.family))], [all]);
  const custom = all.filter((s) => s.catalogue === 'custom');
  const rows = useMemo(() => {
    const needle = text.trim().toLowerCase();
    return all.filter(
      (s) => (!family || s.family === family) && (!source || s.catalogue === source) && (!needle || s.designation.toLowerCase().includes(needle)),
    );
  }, [all, family, source, text]);

  if (!allowed) return <NoAccess what="Master data is not part of your user level." />;
  const edit = can('masterData', 'full');
  const changed = () => {
    sections.reload();
    void reloadLookups();
  };

  const add = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(() => api.post<Section>('/sections', form));
    if (saved) {
      setForm({ designation: '', family: '', reference: '' });
      toast('Section added. Use Inspection limits to add approved nominal values and tolerances.');
      changed();
    }
  };
  const toggle = async (section: Section) => {
    const done = await run(() => api.put<Section>(`/sections/${section.id}`, { active: !section.active, version: section.version }));
    if (done) {
      toast(done.active ? `${done.designation} is available in pick-lists.` : `${done.designation} is hidden from pick-lists.`);
      changed();
    }
  };
  const remove = async (section: Section) => {
    const ok = await confirm({
      title: `Delete section ${section.designation}`,
      message: 'A manually added section can be deleted while no plan, inspection or limit set uses it.',
      action: 'Delete section',
      danger: true,
    });
    if (!ok) return;
    if ((await run(() => api.del(`/sections/${section.id}`))) !== undefined) {
      toast(`Section ${section.designation} deleted.`);
      changed();
    }
  };

  return (
    <>
      <PageHead title="Section master" lead="Register a new section designation, then add its approved inspection limits for each applicable stage." />
      {edit ? (
        <form className="panel" onSubmit={add} noValidate>
          <div className="grid">
            <TextField label="Section designation" name="designation" value={form.designation} onChange={(designation) => setForm({ ...form, designation })} required maxLength={60} />
            <TextField label="Product family" name="family" value={form.family} onChange={(v) => setForm({ ...form, family: v })} required list={families} maxLength={60} />
            <TextField label="Drawing / catalogue reference" name="reference" value={form.reference} onChange={(reference) => setForm({ ...form, reference })} required maxLength={120} />
            <TextField label="Registered by" value={me.user.fullName} onChange={() => undefined} disabled hint="Recorded from your sign-in" />
          </div>
          <div className="stack">
            <ErrorBox error={error} />
          </div>
          <div className="actions stack">
            <button className="primary" type="submit" disabled={busy}>
              Add section
            </button>
          </div>
        </form>
      ) : (
        <p className="note">{VIEW_ONLY}</p>
      )}

      <section className="panel">
        <h3>Manually added sections</h3>
        {sections.data ? (
          custom.length ? (
            <div className="scroll">
              <table>
                <thead>
                  <tr>
                    <th>Section</th>
                    <th>Product family</th>
                    <th>Drawing / catalogue reference</th>
                    <th>Registered by</th>
                    <th>Pick-lists</th>
                    {edit ? <th /> : null}
                  </tr>
                </thead>
                <tbody>
                  {custom.map((s) => (
                    <tr key={s.id}>
                      <td>
                        <strong>{s.designation}</strong>
                      </td>
                      <td>{s.family}</td>
                      <td>{s.reference}</td>
                      <td>{dashIfEmpty(s.createdByName)}</td>
                      <td>{s.active ? <Chip tone="pass">Available</Chip> : <Chip>Hidden</Chip>}</td>
                      {edit ? (
                        <td>
                          <div className="actions">
                            <button type="button" className="small" onClick={() => setEditing(s)}>
                              Change
                            </button>
                            <button type="button" className="small" onClick={() => void toggle(s)}>
                              {s.active ? 'Hide' : 'Show'}
                            </button>
                            <button type="button" className="small danger" onClick={() => void remove(s)}>
                              Delete
                            </button>
                          </div>
                        </td>
                      ) : null}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No manually added sections.</p>
          )
        ) : (
          <Loading />
        )}
      </section>

      <section className="panel">
        <h3>Section availability ({all.length} designations)</h3>
        <ErrorBox error={sections.error ?? limitSets.error} />
        <div className="grid no-print">
          <SelectField label="Product family" value={family} onChange={(v) => (setFamily(v), setShown(PAGE))} options={families} placeholder="All families" />
          <SelectField
            label="Source"
            value={source}
            onChange={(v) => (setSource(v), setShown(PAGE))}
            options={(Object.keys(CATALOGUE_LABELS) as CatalogueSource[]).map((key) => [key, CATALOGUE_LABELS[key]] as const)}
            placeholder="All sources"
          />
          <TextField label="Find a designation" value={text} onChange={(v) => (setText(v), setShown(PAGE))} placeholder="For example IPE 200" />
        </div>
        <p className="muted stack">
          {rows.length} of {all.length} sections. Limits for catalogue sections are computed from the supplied standards; a QC limit set
          is needed where the table says so.
        </p>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Section</th>
                <th>Product family</th>
                <th>Source</th>
                <th>Hot-saw profile</th>
                <th>Final inspection</th>
                <th>Pick-lists</th>
                {edit ? <th /> : null}
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, shown).map((s) => (
                <tr key={s.id}>
                  <td className="nowrap">{s.designation}</td>
                  <td>{s.family}</td>
                  <td>{CATALOGUE_LABELS[s.catalogue]}</td>
                  {STAGE_KEYS.map((stage) => (
                    <td key={stage}>{availability(s, stage, limitSets.data ?? [])}</td>
                  ))}
                  <td>{s.active ? <Chip tone="pass">Available</Chip> : <Chip>Hidden</Chip>}</td>
                  {edit ? (
                    <td>
                      <button type="button" className="small" onClick={() => void toggle(s)} disabled={busy}>
                        {s.active ? 'Hide' : 'Show'}
                      </button>
                    </td>
                  ) : null}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {rows.length > shown ? (
          <div className="actions stack no-print">
            <button type="button" onClick={() => setShown((n) => n + 200)}>
              Show more ({rows.length - shown} remaining)
            </button>
          </div>
        ) : null}
      </section>

      {editing ? (
        <SectionDialog
          section={editing}
          families={families}
          onClose={() => setEditing(null)}
          onSaved={() => {
            setEditing(null);
            toast('Section updated.');
            changed();
          }}
        />
      ) : null}
    </>
  );
}

function SectionDialog(props: { section: Section; families: string[]; onClose: () => void; onSaved: () => void }) {
  const [family, setFamily] = useState(props.section.family);
  const [reference, setReference] = useState(props.section.reference);
  const { busy, error, run } = useAction();
  const save = async () => {
    const done = await run(() => api.put<Section>(`/sections/${props.section.id}`, { family, reference, version: props.section.version }));
    if (done) props.onSaved();
  };
  return (
    <Dialog
      title={`Section ${props.section.designation}`}
      onClose={props.onClose}
      footer={
        <>
          <button type="button" onClick={props.onClose}>
            Cancel
          </button>
          <button type="button" className="primary" disabled={busy} onClick={() => void save()}>
            Save
          </button>
        </>
      }
    >
      <div className="grid two">
        <TextField label="Product family" value={family} onChange={setFamily} list={props.families} required />
        <TextField label="Drawing / catalogue reference" value={reference} onChange={setReference} required />
      </div>
      <p className="hint">The designation cannot change once registered: plans, limits and inspections refer to it.</p>
      <ErrorBox error={error} />
    </Dialog>
  );
}

// ---------------------------------------------------------------- grades

type GradeForm = { id: string; version: number | null; name: string; standard: string; yieldMin: string; tensileMin: string; tensileMax: string; notes: string; active: boolean };

const gradeForm = (grade?: Grade): GradeForm => ({
  id: grade?.id ?? '',
  version: grade?.version ?? null,
  name: grade?.name ?? '',
  standard: grade?.standard ?? '',
  yieldMin: grade?.yieldMin?.toString() ?? '',
  tensileMin: grade?.tensileMin?.toString() ?? '',
  tensileMax: grade?.tensileMax?.toString() ?? '',
  notes: grade?.notes ?? '',
  active: grade?.active ?? true,
});

export function GradesScreen() {
  const { can, reloadLookups } = useSession();
  const { toast, confirm } = useFeedback();
  const allowed = can('masterData');
  const { data, error, reload } = useLoad<Grade[]>(allowed ? '/grades' : null);
  const [editing, setEditing] = useState<GradeForm | null>(null);
  const action = useAction();
  if (!allowed) return <NoAccess what="Master data is not part of your user level." />;
  const edit = can('masterData', 'full');
  const changed = () => {
    reload();
    void reloadLookups();
  };
  const save = async () => {
    if (!editing) return;
    const body = {
      name: editing.name,
      standard: editing.standard,
      yieldMin: editing.yieldMin === '' ? null : editing.yieldMin,
      tensileMin: editing.tensileMin === '' ? null : editing.tensileMin,
      tensileMax: editing.tensileMax === '' ? null : editing.tensileMax,
      notes: editing.notes,
      active: editing.active,
      version: editing.version ?? undefined,
    };
    const done = await action.run(() => (editing.id ? api.put<Grade>(`/grades/${editing.id}`, body) : api.post<Grade>('/grades', body)));
    if (done) {
      setEditing(null);
      toast(`Grade ${done.name} saved.`);
      changed();
    }
  };
  const remove = async (grade: Grade) => {
    const ok = await confirm({
      title: `Delete grade ${grade.name}`,
      message: 'A grade can be deleted while no plan or inspection uses it. Otherwise deactivate it.',
      action: 'Delete grade',
      danger: true,
    });
    if (!ok) return;
    if ((await action.run(() => api.del(`/grades/${grade.id}`))) !== undefined) {
      toast(`Grade ${grade.name} deleted.`);
      changed();
    }
  };
  return (
    <>
      <PageHead title="Grade master" lead="Steel grades offered on rolling plans and inspection entries. A grade typed as “Other grade…” on a plan or entry is registered here automatically.">
        {edit ? (
          <button type="button" className="primary" onClick={() => (action.clear(), setEditing(gradeForm()))}>
            Add grade
          </button>
        ) : null}
      </PageHead>
      {edit ? null : <p className="note">{VIEW_ONLY}</p>}
      <section className="panel">
        <ErrorBox error={error ?? (editing ? null : action.error)} />
        {data ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Grade</th>
                  <th>Standard</th>
                  <th className="num">Min. yield (MPa)</th>
                  <th className="num">Tensile (MPa)</th>
                  <th>Notes</th>
                  <th>Status</th>
                  {edit ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {data.map((g) => (
                  <tr key={g.id}>
                    <td>
                      <strong>{g.name}</strong>
                    </td>
                    <td>{dashIfEmpty(g.standard)}</td>
                    <td className="num">{dashIfEmpty(g.yieldMin)}</td>
                    <td className="num">{g.tensileMin !== null || g.tensileMax !== null ? `${g.tensileMin ?? '…'}–${g.tensileMax ?? '…'}` : '—'}</td>
                    <td>{dashIfEmpty(g.notes)}</td>
                    <td>{g.active ? <Chip tone="pass">Active</Chip> : <Chip>Inactive</Chip>}</td>
                    {edit ? (
                      <td>
                        <div className="actions">
                          <button type="button" className="small" onClick={() => (action.clear(), setEditing(gradeForm(g)))}>
                            Change
                          </button>
                          <button type="button" className="small danger" onClick={() => void remove(g)}>
                            Delete
                          </button>
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : error ? null : (
          <Loading />
        )}
        <p className="hint stack">Strength values are reference information from the product standard; they are not used to judge inspections.</p>
      </section>
      {editing ? (
        <Dialog
          title={editing.id ? `Grade ${editing.name}` : 'Add grade'}
          onClose={() => setEditing(null)}
          footer={
            <>
              <button type="button" onClick={() => setEditing(null)}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={action.busy} onClick={() => void save()}>
                Save grade
              </button>
            </>
          }
        >
          <div className="grid two">
            <TextField label="Grade name" value={editing.name} onChange={(name) => setEditing({ ...editing, name })} required maxLength={60} />
            <TextField label="Product standard" value={editing.standard} onChange={(standard) => setEditing({ ...editing, standard })} placeholder="For example EN 10025-2" />
            <TextField label="Minimum yield strength (MPa)" inputMode="decimal" value={editing.yieldMin} onChange={(yieldMin) => setEditing({ ...editing, yieldMin })} />
            <TextField label="Minimum tensile strength (MPa)" inputMode="decimal" value={editing.tensileMin} onChange={(tensileMin) => setEditing({ ...editing, tensileMin })} />
            <TextField label="Maximum tensile strength (MPa)" inputMode="decimal" value={editing.tensileMax} onChange={(tensileMax) => setEditing({ ...editing, tensileMax })} />
            <TextAreaField className="wide" label="Notes" value={editing.notes} onChange={(notes) => setEditing({ ...editing, notes })} />
          </div>
          <div className="stack">
            <Check label="Offered in pick-lists" checked={editing.active} onChange={(active) => setEditing({ ...editing, active })} />
          </div>
          <ErrorBox error={action.error} />
        </Dialog>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- defects

export function DefectsScreen() {
  const { can, reloadLookups } = useSession();
  const { toast, confirm } = useFeedback();
  const allowed = can('masterData');
  const { data, error, reload } = useLoad<Defect[]>(allowed ? '/defects' : null);
  const [form, setForm] = useState({ name: '', unit: '', category: 'Other' });
  const { busy, error: saveError, run } = useAction();
  if (!allowed) return <NoAccess what="Master data is not part of your user level." />;
  const edit = can('masterData', 'full');
  const changed = () => {
    reload();
    void reloadLookups();
  };
  const add = async (event: FormEvent) => {
    event.preventDefault();
    const saved = await run(() => api.post<Defect>('/defects', form));
    if (saved) {
      setForm({ name: '', unit: '', category: 'Other' });
      toast('Defect added to the inspection dropdowns.');
      changed();
    }
  };
  const toggle = async (defect: Defect) => {
    const done = await run(() => api.put<Defect>(`/defects/${defect.id}`, { active: !defect.active, version: defect.version }));
    if (done) {
      toast(done.active ? `${done.name} is offered in the inspection dropdowns.` : `${done.name} is no longer offered.`);
      changed();
    }
  };
  const remove = async (defect: Defect) => {
    const ok = await confirm({ title: `Delete defect ${defect.name}`, message: 'Past inspections keep the defect they recorded.', action: 'Delete defect', danger: true });
    if (!ok) return;
    if ((await run(() => api.del(`/defects/${defect.id}`))) !== undefined) {
      toast(`Defect ${defect.name} deleted.`);
      changed();
    }
  };
  return (
    <>
      <PageHead title="Defect master" lead="Add a defect and its measurement unit for the inspection dropdowns." />
      {edit ? (
        <form className="panel" onSubmit={add} noValidate>
          <div className="grid">
            <TextField label="Defect name" name="name" value={form.name} onChange={(name) => setForm({ ...form, name })} required maxLength={80} />
            <TextField label="Measurement unit, if applicable" name="unit" value={form.unit} onChange={(unit) => setForm({ ...form, unit })} maxLength={16} />
            <SelectField label="Category" value={form.category} onChange={(category) => setForm({ ...form, category })} options={DEFECT_CATEGORIES} />
          </div>
          <div className="stack">
            <ErrorBox error={saveError} />
          </div>
          <div className="actions stack">
            <button className="primary" type="submit" disabled={busy}>
              Add defect
            </button>
          </div>
        </form>
      ) : (
        <p className="note">{VIEW_ONLY}</p>
      )}
      <section className="panel">
        <h3>Available defects</h3>
        <ErrorBox error={error} />
        {data ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Defect</th>
                  <th>Unit</th>
                  <th>Category</th>
                  <th>Origin</th>
                  <th>Status</th>
                  {edit ? <th /> : null}
                </tr>
              </thead>
              <tbody>
                {data.map((d) => (
                  <tr key={d.id}>
                    <td>{d.name}</td>
                    <td>{dashIfEmpty(d.unit)}</td>
                    <td>{d.category}</td>
                    <td>{d.builtin ? 'Starting list' : 'Added by QC'}</td>
                    <td>{d.active ? <Chip tone="pass">Offered</Chip> : <Chip>Not offered</Chip>}</td>
                    {edit ? (
                      <td>
                        <div className="actions">
                          <button type="button" className="small" disabled={busy} onClick={() => void toggle(d)}>
                            {d.active ? 'Deactivate' : 'Activate'}
                          </button>
                          {d.builtin ? null : (
                            <button type="button" className="small danger" disabled={busy} onClick={() => void remove(d)}>
                              Delete
                            </button>
                          )}
                        </div>
                      </td>
                    ) : null}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        ) : error ? null : (
          <Loading />
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- pick-lists

const toLines = (items: string[]) => items.join('\n');
const fromLines = (text: string) =>
  text
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);

export function ListsScreen() {
  const { can, me, refresh, reloadLookups } = useSession();
  const { toast } = useFeedback();
  const [shifts, setShifts] = useState(toLines(me.settings.shifts));
  const [locations, setLocations] = useState(toLines(me.settings.locations));
  const [instruments, setInstruments] = useState(toLines(me.settings.instruments));
  const { busy, error, run } = useAction();
  if (!can('masterData')) return <NoAccess what="Master data is not part of your user level." />;
  const edit = can('masterData', 'full');
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const done = await run(() =>
      api.put<Settings>('/lists', { shifts: fromLines(shifts), locations: fromLines(locations), instruments: fromLines(instruments) }),
    );
    if (done) {
      toast('Pick-lists saved.');
      await refresh();
      void reloadLookups();
    }
  };
  return (
    <>
      <PageHead title="Shifts, locations & instruments" lead="The choices offered on rolling plans and inspection entries. Enter one per line. Past entries keep the value they were saved with." />
      {edit ? null : <p className="note">{VIEW_ONLY}</p>}
      <form className="panel" onSubmit={save}>
        <div className="grid two">
          <TextAreaField label="Shifts" value={shifts} onChange={setShifts} rows={6} disabled={!edit} required hint="For example A, B, C or Day, Night." />
          <TextAreaField label="Inspection locations" value={locations} onChange={setLocations} rows={6} disabled={!edit} required />
          <TextAreaField
            label="Measuring instruments"
            value={instruments}
            onChange={setInstruments}
            rows={6}
            disabled={!edit}
            hint="Instrument IDs suggested while typing on the entry screens, for example VC-014 (vernier caliper)."
          />
        </div>
        <div className="stack">
          <ErrorBox error={error} />
        </div>
        {edit ? (
          <div className="actions stack">
            <button className="primary" type="submit" disabled={busy}>
              Save pick-lists
            </button>
          </div>
        ) : null}
      </form>
    </>
  );
}
