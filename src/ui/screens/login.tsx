'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { Me } from '@/core/api';
import { api } from '@/platform/api';
import { useNavigate, useQueryValue } from '@/platform/nav';
import { ErrorBox, TextField, useAction } from '../kit';

const REASONS: Record<string, string> = {
  idle: 'You were signed out because the screen was not used for a while.',
  expired: 'Your session has ended. Sign in again to continue.',
};

/** Only same-site paths are followed after sign-in. */
const safeNext = (next: string): string => (next.startsWith('/') && !next.startsWith('//') ? next : '/');

export function LoginScreen({ orgLine = 'Al Jazeera Steel Products · Medium Sections Mill', title = 'QC Inspection System' }) {
  const navigate = useNavigate();
  const next = safeNext(useQueryValue('next'));
  const reason = useQueryValue('reason');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const { busy, error, run } = useAction();

  // Already signed in (for example the page was opened in a second tab): go straight in.
  useEffect(() => {
    api
      .get<{ signedIn: boolean }>('/auth/session', undefined, { background: true })
      .then((session) => session.signedIn && navigate(next, { replace: true }))
      .catch(() => undefined);
  }, [navigate, next]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const me = await run(() => api.post<Me>('/auth/login', { username, password }));
    if (me) navigate(me.user.mustChangePassword ? '/account' : next, { replace: true });
  };

  return (
    <>
      <header className="app-header">
        <small>{orgLine}</small>
        <h1 style={{ marginBottom: 0 }}>{title}</h1>
      </header>
      <main>
        <form className="panel login" onSubmit={submit}>
          <h2>Sign in</h2>
          <p className="muted">Use your own account. Every entry and change is recorded under your name.</p>
          {REASONS[reason] && !error ? <p className="warn">{REASONS[reason]}</p> : null}
          <div style={{ display: 'grid', gap: 12 }}>
            <TextField label="Username" name="username" value={username} onChange={setUsername} required autoComplete="username" />
            <TextField
              label="Password"
              name="password"
              type="password"
              value={password}
              onChange={setPassword}
              required
              autoComplete="current-password"
            />
            <ErrorBox error={error} />
            <button className="primary" type="submit" disabled={busy}>
              {busy ? 'Signing in…' : 'Sign in'}
            </button>
          </div>
          <p className="muted stack" style={{ marginBottom: 0 }}>
            Forgotten password or locked account? Ask the system administrator to reset it.
          </p>
        </form>
      </main>
    </>
  );
}
