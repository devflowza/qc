'use client';

/**
 * Administration: users and access levels, the audit log, system settings,
 * the signed-in user's own account, and the access matrix.
 */
import { Fragment, useState, type FormEvent } from 'react';
import type { Me } from '@/core/api';
import type { StoreStats } from '@/core/ports';
import {
  PERMISSION_KEYS,
  PERMISSION_MATRIX,
  ROLES,
  ROLE_LABELS,
  ROLE_RESPONSIBILITIES,
  ROLE_SHORT_LABELS,
  type Level,
  type Role,
} from '@/domain/permissions';
import { AUDIT_ACTION_LABELS, type AuditAction, type AuditEntry, type BackupRun, type Settings, type User } from '@/domain/types';
import { plantDateTime } from '@/domain/util';
import { api } from '@/platform/api';
import { useNavigate } from '@/platform/nav';
import { Check, Chip, Dialog, ErrorBox, Loading, SelectField, TextField, dashIfEmpty, useAction, useFeedback, useLoad } from '../kit';
import { useSession } from '../session';
import { NoAccess, PageHead } from '../shell';

const ROLE_OPTIONS = ROLES.map((role) => [role, ROLE_LABELS[role]] as const);

// ---------------------------------------------------------------- users

type UserForm = { id: string; version: number | null; username: string; fullName: string; initials: string; role: Role | ''; active: boolean; password: string };

function userStatus(user: User, now: number): { text: string; tone?: 'pass' | 'fail' | 'warn' } {
  if (!user.active) return { text: 'Deactivated' };
  if (user.lockedUntil && Date.parse(user.lockedUntil) > now) return { text: 'Locked', tone: 'fail' };
  if (user.mustChangePassword) return { text: 'Temporary password', tone: 'warn' };
  return { text: 'Active', tone: 'pass' };
}

export function UsersScreen() {
  const { can, me } = useSession();
  const { toast, confirm } = useFeedback();
  const allowed = can('users');
  const { data, error, reload } = useLoad<User[]>(allowed ? '/users' : null);
  const [form, setForm] = useState<UserForm | null>(null);
  const [resetting, setResetting] = useState<User | null>(null);
  const [password, setPassword] = useState('');
  const action = useAction();
  const [now] = useState(() => Date.now());
  if (!allowed) return <NoAccess what="User management belongs to the Administrator." />;
  const zone = me.settings.timeZone;

  const save = async () => {
    if (!form) return;
    const done = await action.run(() =>
      form.id
        ? api.put<User>(`/users/${form.id}`, { fullName: form.fullName, initials: form.initials, role: form.role, active: form.active, version: form.version })
        : api.post<User>('/users', { username: form.username, fullName: form.fullName, initials: form.initials, role: form.role, password: form.password }),
    );
    if (done) {
      toast(form.id ? `User ${done.username} updated.` : `User ${done.username} created. They must change the temporary password at first sign-in.`);
      setForm(null);
      reload();
    }
  };
  const reset = async () => {
    if (!resetting) return;
    const done = await action.run(() => api.post<User>(`/users/${resetting.id}/reset-password`, { password }));
    if (done) {
      toast(`Password of ${done.username} reset. Their other sessions are signed out and they must choose a new password.`);
      setResetting(null);
      setPassword('');
      reload();
    }
  };
  const unlock = async (user: User) => {
    const done = await action.run(() => api.post<User>(`/users/${user.id}/unlock`));
    if (done) {
      toast(`Account ${done.username} unlocked.`);
      reload();
    }
  };
  const setActive = async (user: User, active: boolean) => {
    if (!active) {
      const ok = await confirm({
        title: `Deactivate ${user.fullName}`,
        message: 'The user is signed out and can no longer sign in. Their past entries and audit trail stay as they are.',
        action: 'Deactivate',
        danger: true,
      });
      if (!ok) return;
    }
    const done = await action.run(() => api.put<User>(`/users/${user.id}`, { active, version: user.version }));
    if (done) {
      toast(active ? `Account ${done.username} activated.` : `Account ${done.username} deactivated.`);
      reload();
    }
  };

  return (
    <>
      <PageHead title="Users & access levels" lead="Each person signs in with their own account. The access level decides what they can see and do; every action is recorded under their name.">
        <button
          type="button"
          className="primary"
          onClick={() => (action.clear(), setForm({ id: '', version: null, username: '', fullName: '', initials: '', role: '', active: true, password: '' }))}
        >
          Add user
        </button>
      </PageHead>
      <section className="panel">
        <ErrorBox error={error ?? (form || resetting ? null : action.error)} />
        {data ? (
          <div className="scroll">
            <table>
              <thead>
                <tr>
                  <th>Username</th>
                  <th>Full name</th>
                  <th>Initials</th>
                  <th>Access level</th>
                  <th>Status</th>
                  <th>Last sign-in</th>
                  <th />
                </tr>
              </thead>
              <tbody>
                {data.map((u) => {
                  const status = userStatus(u, now);
                  return (
                    <tr key={u.id}>
                      <td className="mono">{u.username}</td>
                      <td>{u.fullName}</td>
                      <td>{dashIfEmpty(u.initials)}</td>
                      <td>{ROLE_LABELS[u.role]}</td>
                      <td>
                        <Chip tone={status.tone}>{status.text}</Chip>
                      </td>
                      <td className="nowrap">{u.lastLoginAt ? plantDateTime(u.lastLoginAt, zone) : 'Never'}</td>
                      <td>
                        <div className="actions">
                          <button
                            type="button"
                            className="small"
                            onClick={() => (action.clear(), setForm({ id: u.id, version: u.version, username: u.username, fullName: u.fullName, initials: u.initials, role: u.role, active: u.active, password: '' }))}
                          >
                            Change
                          </button>
                          <button type="button" className="small" onClick={() => (action.clear(), setPassword(''), setResetting(u))}>
                            Reset password
                          </button>
                          {status.text === 'Locked' ? (
                            <button type="button" className="small" onClick={() => void unlock(u)}>
                              Unlock
                            </button>
                          ) : null}
                          {u.id !== me.user.id ? (
                            <button type="button" className={`small${u.active ? ' danger' : ''}`} onClick={() => void setActive(u, !u.active)}>
                              {u.active ? 'Deactivate' : 'Activate'}
                            </button>
                          ) : null}
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : error ? null : (
          <Loading />
        )}
        <p className="hint stack">
          Accounts are deactivated rather than deleted so that past entries keep their author. Password rule: {me.passwordPolicy}
        </p>
      </section>

      {form ? (
        <Dialog
          title={form.id ? `User ${form.username}` : 'Add user'}
          onClose={() => setForm(null)}
          footer={
            <>
              <button type="button" onClick={() => setForm(null)}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={action.busy} onClick={() => void save()}>
                {form.id ? 'Save user' : 'Create user'}
              </button>
            </>
          }
        >
          <div className="grid two">
            <TextField
              label="Username"
              value={form.username}
              onChange={(username) => setForm({ ...form, username })}
              disabled={Boolean(form.id)}
              required
              autoComplete="off"
              hint={form.id ? 'A username cannot change.' : '3 to 32 letters, numbers, dots, dashes or underscores.'}
            />
            <TextField label="Full name" value={form.fullName} onChange={(fullName) => setForm({ ...form, fullName })} required maxLength={80} />
            <TextField label="Initials" value={form.initials} onChange={(initials) => setForm({ ...form, initials })} maxLength={6} />
            <SelectField label="Access level" value={form.role} onChange={(role) => setForm({ ...form, role: role as Role })} options={ROLE_OPTIONS} placeholder="Select access level" required />
            {form.id ? null : (
              <TextField
                className="wide"
                label="Temporary password"
                type="password"
                autoComplete="new-password"
                value={form.password}
                onChange={(value) => setForm({ ...form, password: value })}
                required
                hint={`${me.passwordPolicy} The user must replace it at first sign-in.`}
              />
            )}
          </div>
          {form.role ? <p className="note stack">{ROLE_RESPONSIBILITIES[form.role]}</p> : null}
          {form.id && form.id !== me.user.id ? (
            <div className="stack">
              <Check label="Account active" checked={form.active} onChange={(active) => setForm({ ...form, active })} />
            </div>
          ) : null}
          <ErrorBox error={action.error} />
        </Dialog>
      ) : null}

      {resetting ? (
        <Dialog
          title={`Reset password: ${resetting.fullName}`}
          onClose={() => setResetting(null)}
          footer={
            <>
              <button type="button" onClick={() => setResetting(null)}>
                Cancel
              </button>
              <button type="button" className="primary" disabled={action.busy} onClick={() => void reset()}>
                Reset password
              </button>
            </>
          }
        >
          <TextField
            label="New temporary password"
            type="password"
            autoComplete="new-password"
            value={password}
            onChange={setPassword}
            required
            hint={`${me.passwordPolicy} The user must replace it at next sign-in; the account is also unlocked.`}
          />
          <ErrorBox error={action.error} />
        </Dialog>
      ) : null}
    </>
  );
}

// ---------------------------------------------------------------- audit log

const ENTITY_TYPES: Array<readonly [string, string]> = [
  ['inspection', 'Inspection'],
  ['plan', 'Rolling plan'],
  ['limit_set', 'Inspection limits'],
  ['section', 'Section'],
  ['grade', 'Grade'],
  ['defect', 'Defect'],
  ['user', 'User'],
  ['session', 'Sign-in'],
  ['settings', 'Settings'],
  ['report', 'Report export'],
];
const ENTITY_LABELS = Object.fromEntries(ENTITY_TYPES);

type AuditPage = { rows: AuditEntry[]; total: number; page: number; pageSize: number };

const show = (value: unknown): string =>
  value === null || value === undefined || value === '' ? '—' : typeof value === 'object' ? JSON.stringify(value) : String(value);

function AuditDetail({ entry }: { entry: AuditEntry }) {
  const keys = [...new Set([...Object.keys(entry.before ?? {}), ...Object.keys(entry.after ?? {})])];
  if (!keys.length) return <p className="muted">No field values were recorded for this action.</p>;
  return (
    <table className="compact">
      <thead>
        <tr>
          <th>Field</th>
          <th>Before</th>
          <th>After</th>
        </tr>
      </thead>
      <tbody>
        {keys.map((key) => (
          <tr key={key}>
            <td>{key}</td>
            <td className="mono">{entry.before ? show(entry.before[key]) : '—'}</td>
            <td className="mono">{entry.after ? show(entry.after[key]) : '—'}</td>
          </tr>
        ))}
      </tbody>
    </table>
  );
}

export function AuditScreen() {
  const { can, me } = useSession();
  const allowed = can('audit');
  const [draft, setDraft] = useState({ user: '', action: '', entityType: '', text: '', from: '', to: '' });
  const [query, setQuery] = useState(draft);
  const [page, setPage] = useState(1);
  const { data, error, loading } = useLoad<AuditPage>(allowed ? '/audit' : null, { ...query, page, pageSize: 50 });
  const [open, setOpen] = useState<string | null>(null);
  if (!allowed) return <NoAccess what="The audit log is available to the Administrator and the QC Manager." />;
  const zone = me.settings.timeZone;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    setPage(1);
    setQuery(draft);
  };
  const pages = data ? Math.max(Math.ceil(data.total / data.pageSize), 1) : 1;
  return (
    <>
      <PageHead title="Audit log" lead="Who created, changed, approved, corrected or exported what, and when. Entries cannot be edited or deleted." />
      <form className="panel no-print" onSubmit={submit}>
        <div className="grid">
          <TextField label="User" value={draft.user} onChange={(user) => setDraft({ ...draft, user })} placeholder="Username or name" />
          <SelectField
            label="Action"
            value={draft.action}
            onChange={(action) => setDraft({ ...draft, action })}
            options={(Object.keys(AUDIT_ACTION_LABELS) as AuditAction[]).map((key) => [key, AUDIT_ACTION_LABELS[key]] as const)}
            placeholder="All actions"
          />
          <SelectField label="Record type" value={draft.entityType} onChange={(entityType) => setDraft({ ...draft, entityType })} options={ENTITY_TYPES} placeholder="All records" />
          <TextField label="Search" value={draft.text} onChange={(text) => setDraft({ ...draft, text })} placeholder="Record number or text" />
          <TextField label="From date" type="date" value={draft.from} onChange={(from) => setDraft({ ...draft, from })} />
          <TextField label="To date" type="date" value={draft.to} onChange={(to) => setDraft({ ...draft, to })} />
        </div>
        <div className="actions stack">
          <button className="primary" type="submit">
            Show
          </button>
        </div>
      </form>
      <section className="panel">
        <ErrorBox error={error} />
        {!data && !error ? <Loading /> : null}
        {data ? (
          <>
            <p className="muted">
              {data.total} {data.total === 1 ? 'entry' : 'entries'}
              {pages > 1 ? ` · page ${data.page} of ${pages}` : ''}
            </p>
            <div className="scroll" aria-busy={loading}>
              <table>
                <thead>
                  <tr>
                    <th>Date and time</th>
                    <th>User</th>
                    <th>Action</th>
                    <th>Record</th>
                    <th>What happened</th>
                    <th>Address</th>
                  </tr>
                </thead>
                <tbody>
                  {data.rows.map((e) => (
                    <Fragment key={e.id}>
                      <tr className="clickable" tabIndex={0} onClick={() => setOpen(open === e.id ? null : e.id)} onKeyDown={(ev) => ev.key === 'Enter' && setOpen(open === e.id ? null : e.id)}>
                        <td className="nowrap">{plantDateTime(e.at, zone)}</td>
                        <td>
                          {e.userName || e.username || '—'}
                          {e.role ? <span className="muted"> · {ROLE_SHORT_LABELS[e.role as Role] ?? e.role}</span> : null}
                        </td>
                        <td>{AUDIT_ACTION_LABELS[e.action] ?? e.action}</td>
                        <td>
                          {ENTITY_LABELS[e.entityType] ?? e.entityType}
                          {e.entityLabel ? <span className="mono"> {e.entityLabel}</span> : null}
                        </td>
                        <td>{e.summary}</td>
                        <td className="mono">{dashIfEmpty(e.ip)}</td>
                      </tr>
                      {open === e.id ? (
                        <tr>
                          <td colSpan={6}>
                            <AuditDetail entry={e} />
                          </td>
                        </tr>
                      ) : null}
                    </Fragment>
                  ))}
                </tbody>
              </table>
            </div>
            {!data.rows.length ? <p className="muted stack">No audit entries match this selection.</p> : null}
            <p className="hint stack">Select a row to see the values before and after the change.</p>
            {pages > 1 ? (
              <div className="actions stack no-print">
                <button type="button" disabled={page <= 1} onClick={() => setPage((n) => n - 1)}>
                  Newer
                </button>
                <button type="button" disabled={page >= pages} onClick={() => setPage((n) => n + 1)}>
                  Older
                </button>
              </div>
            ) : null}
          </>
        ) : null}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- settings

const megabytes = (bytes: number | null) => (bytes === null ? '—' : `${(bytes / 1_048_576).toFixed(1)} MB`);

function SettingsForm({ settings, onSaved }: { settings: Settings; onSaved: (next: Settings) => void }) {
  const [form, setForm] = useState(() => ({
    orgName: settings.orgName,
    orgUnit: settings.orgUnit,
    appTitle: settings.appTitle,
    timeZone: settings.timeZone,
    idleTimeoutMinutes: String(settings.idleTimeoutMinutes),
    sessionMaxHours: String(settings.sessionMaxHours),
    passwordMinLength: String(settings.passwordMinLength),
    passwordRequireMixedCase: settings.passwordRequireMixedCase,
    passwordRequireDigit: settings.passwordRequireDigit,
    passwordRequireSymbol: settings.passwordRequireSymbol,
    lockoutThreshold: String(settings.lockoutThreshold),
    lockoutMinutes: String(settings.lockoutMinutes),
    reportRecordLimit: String(settings.reportRecordLimit),
  }));
  const { busy, error, run } = useAction();
  const text = (key: keyof typeof form) => ({ value: form[key] as string, onChange: (value: string) => setForm({ ...form, [key]: value }) });
  const flag = (key: keyof typeof form) => ({ checked: form[key] as boolean, onChange: (checked: boolean) => setForm({ ...form, [key]: checked }) });
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const done = await run(() => api.put<Settings>('/settings', form));
    if (done) onSaved(done);
  };
  return (
    <form onSubmit={save}>
      <section className="panel">
        <h3>Organisation</h3>
        <div className="grid two">
          <TextField label="Organisation name" {...text('orgName')} required maxLength={80} />
          <TextField label="Mill or unit" {...text('orgUnit')} maxLength={80} />
          <TextField label="System title" {...text('appTitle')} required maxLength={60} />
          <TextField label="Plant time zone" {...text('timeZone')} required hint="Dates, shifts and daily reports follow this zone, for example Asia/Muscat." />
        </div>
      </section>
      <section className="panel">
        <h3>Sign-in security</h3>
        <div className="grid">
          <TextField label="Automatic sign-out after (minutes idle)" inputMode="numeric" {...text('idleTimeoutMinutes')} hint="5 to 240" />
          <TextField label="Longest session (hours)" inputMode="numeric" {...text('sessionMaxHours')} hint="1 to 24" />
          <TextField label="Minimum password length" inputMode="numeric" {...text('passwordMinLength')} hint="8 to 64" />
          <TextField label="Failed sign-ins before lockout" inputMode="numeric" {...text('lockoutThreshold')} hint="3 to 20" />
          <TextField label="Lockout duration (minutes)" inputMode="numeric" {...text('lockoutMinutes')} hint="1 to 1440" />
        </div>
        <div className="row stack">
          <Check label="Password needs upper and lower case letters" {...flag('passwordRequireMixedCase')} />
          <Check label="Password needs a digit" {...flag('passwordRequireDigit')} />
          <Check label="Password needs a symbol" {...flag('passwordRequireSymbol')} />
        </div>
      </section>
      <section className="panel">
        <h3>Reports</h3>
        <div className="grid">
          <TextField label="Most entries in one report" inputMode="numeric" {...text('reportRecordLimit')} hint="500 to 20000. Larger reports need narrower dates." />
        </div>
        <div className="stack">
          <ErrorBox error={error} />
        </div>
        <div className="actions stack">
          <button className="primary" type="submit" disabled={busy}>
            Save settings
          </button>
        </div>
      </section>
    </form>
  );
}

export function SettingsScreen() {
  const { can, me, refresh } = useSession();
  const { toast } = useFeedback();
  const allowed = can('settings');
  const settings = useLoad<Settings>(allowed ? '/settings' : null);
  const system = useLoad<{ stats: StoreStats; backups: BackupRun[] }>(allowed ? '/system' : null);
  if (!allowed) return <NoAccess what="System settings belong to the Administrator." />;
  const zone = me.settings.timeZone;
  const stats = system.data?.stats;
  const lastGood = system.data?.backups.find((b) => b.status === 'ok');
  return (
    <>
      <PageHead title="System settings" lead="Organisation details, sign-in security and the state of the database and its backups." />
      <ErrorBox error={settings.error} />
      {settings.data ? (
        <SettingsForm
          key={JSON.stringify(settings.data)}
          settings={settings.data}
          onSaved={(next) => {
            settings.set(next);
            toast('Settings saved.');
            void refresh();
          }}
        />
      ) : settings.error ? null : (
        <Loading />
      )}
      <section className="panel">
        <div className="spread">
          <h3 style={{ margin: 0 }}>Database and backups</h3>
          <button type="button" className="small" onClick={system.reload}>
            Refresh
          </button>
        </div>
        <ErrorBox error={system.error} />
        {stats ? (
          <div className="kv stack">
            {(
              [
                ['Users', stats.users],
                ['Sections', stats.sections],
                ['Rolling plans', stats.plans],
                ['Inspection entries', stats.inspections],
                ['Pieces and samples', stats.pieces],
                ['Measurements', stats.measurements],
                ['Audit entries', stats.auditEntries],
                ['Database size', megabytes(stats.databaseBytes)],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <strong>{label}</strong>
                <span className="mono">{value}</span>
              </div>
            ))}
          </div>
        ) : null}
        {system.data ? (
          <>
            <h4 className="stack">Automatic daily backups</h4>
            {lastGood ? (
              <p>
                Last successful backup: <strong>{plantDateTime(lastGood.finishedAt ?? lastGood.startedAt, zone)}</strong> ({megabytes(lastGood.sizeBytes)})
              </p>
            ) : (
              <p className="warn">No successful backup has been recorded yet. Check the backup service of the server.</p>
            )}
            {system.data.backups.length ? (
              <div className="scroll">
                <table className="compact">
                  <thead>
                    <tr>
                      <th>Started</th>
                      <th>Finished</th>
                      <th>File</th>
                      <th className="num">Size</th>
                      <th>Result</th>
                    </tr>
                  </thead>
                  <tbody>
                    {system.data.backups.map((b) => (
                      <tr key={b.id}>
                        <td className="nowrap">{plantDateTime(b.startedAt, zone)}</td>
                        <td className="nowrap">{b.finishedAt ? plantDateTime(b.finishedAt, zone) : '—'}</td>
                        <td className="mono">{dashIfEmpty(b.fileName)}</td>
                        <td className="num">{megabytes(b.sizeBytes)}</td>
                        <td>
                          <Chip tone={b.status === 'ok' ? 'pass' : b.status === 'failed' ? 'fail' : 'warn'}>{b.status === 'ok' ? 'Completed' : b.status === 'failed' ? 'Failed' : 'Running'}</Chip>
                          {b.message ? <span className="muted"> {b.message}</span> : null}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
            <p className="hint stack">The server takes a backup every night and keeps it on its own backup volume. Have IT copy the backups to another machine as well: the backup and restore guide describes that copy and how to restore one.</p>
          </>
        ) : system.error ? null : (
          <Loading />
        )}
      </section>
    </>
  );
}

// ---------------------------------------------------------------- my account

export function AccountScreen() {
  const { me, refresh } = useSession();
  const { toast } = useFeedback();
  const navigate = useNavigate();
  const [current, setCurrent] = useState('');
  const [next, setNext] = useState('');
  const [again, setAgain] = useState('');
  const { busy, error, run } = useAction();
  const [mismatch, setMismatch] = useState(false);
  const forced = me.user.mustChangePassword;
  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setMismatch(next !== again);
    if (next !== again) return;
    const done = await run(() => api.post<Me>('/auth/password', { currentPassword: current, newPassword: next }));
    if (done) {
      setCurrent('');
      setNext('');
      setAgain('');
      toast('Password changed. Other devices signed in with this account were signed out.');
      await refresh();
      if (forced) navigate('/', { replace: true });
    }
  };
  return (
    <>
      <PageHead title="My account" />
      {forced ? <p className="warn">You signed in with a temporary password. Choose your own password to continue.</p> : null}
      <section className="panel">
        <div className="kv">
          <div>
            <strong>Name</strong>
            {me.user.fullName}
          </div>
          <div>
            <strong>Username</strong>
            <span className="mono">{me.user.username}</span>
          </div>
          <div>
            <strong>Access level</strong>
            {ROLE_LABELS[me.user.role]}
          </div>
          <div>
            <strong>Last sign-in</strong>
            {me.user.lastLoginAt ? plantDateTime(me.user.lastLoginAt, me.settings.timeZone) : '—'}
          </div>
        </div>
        <p className="muted stack">{ROLE_RESPONSIBILITIES[me.user.role]}</p>
      </section>
      <form className="panel" onSubmit={submit} style={{ maxWidth: 560 }}>
        <h3>Change password</h3>
        <div style={{ display: 'grid', gap: 12 }}>
          <TextField label={forced ? 'Temporary password' : 'Current password'} name="currentPassword" type="password" autoComplete="current-password" value={current} onChange={setCurrent} required />
          <TextField label="New password" name="newPassword" type="password" autoComplete="new-password" value={next} onChange={setNext} required hint={me.passwordPolicy} />
          <TextField
            label="New password again"
            name="confirmPassword"
            type="password"
            autoComplete="new-password"
            value={again}
            onChange={setAgain}
            required
            error={mismatch ? 'The two new passwords are not the same.' : undefined}
          />
          <ErrorBox error={error} />
          <div className="actions">
            <button className="primary" type="submit" disabled={busy}>
              Change password
            </button>
          </div>
        </div>
      </form>
    </>
  );
}

// ---------------------------------------------------------------- access matrix

const MARK: Record<Level, string> = { full: '✓', view: 'View', none: '–' };

export function AccessScreen() {
  const { me } = useSession();
  return (
    <>
      <PageHead title="Access matrix" lead="What each of the five user levels can do. The system checks this table on every request; the menus show only what your level allows." />
      <section className="panel">
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>Function</th>
                {ROLES.map((role) => (
                  <th key={role} style={{ textAlign: 'center' }} className={role === me.user.role ? 'pass' : undefined}>
                    {ROLE_SHORT_LABELS[role]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {PERMISSION_KEYS.map((key) => {
                const row = PERMISSION_MATRIX[key];
                return (
                  <tr key={key}>
                    <td>
                      {row.label}
                      {row.note ? <div className="hint">{row.note}</div> : null}
                    </td>
                    {ROLES.map((role) => (
                      <td key={role} style={{ textAlign: 'center' }} className={row[role] === 'full' ? 'pass' : row[role] === 'none' ? 'muted' : undefined}>
                        {MARK[row[role]]}
                      </td>
                    ))}
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="hint stack">✓ full access · View = read only · – no access. Your level: {ROLE_LABELS[me.user.role]}.</p>
      </section>
      <section className="panel">
        <h3>User levels</h3>
        <div className="scroll">
          <table>
            <thead>
              <tr>
                <th>User level</th>
                <th>Responsibilities</th>
              </tr>
            </thead>
            <tbody>
              {ROLES.map((role) => (
                <tr key={role}>
                  <td className="nowrap">
                    <strong>{ROLE_LABELS[role]}</strong>
                  </td>
                  <td>{ROLE_RESPONSIBILITIES[role]}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </section>
    </>
  );
}
