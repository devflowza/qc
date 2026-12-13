'use client';

import { useEffect, useState, type FormEvent } from 'react';
import type { Me } from '@/core/api';
import { api } from '@/platform/api';
import { useNavigate, useQueryValue } from '@/platform/nav';
import { BrandMark, Icon } from '../icons';
import { ErrorBox, TextField, useAction } from '../kit';

const REASONS: Record<string, string> = {
  idle: 'You were signed out because the screen was not used for a while.',
  expired: 'Your session has ended. Sign in again to continue.',
};

/** Only same-site paths are followed after sign-in. */
const safeNext = (next: string): string => (next.startsWith('/') && !next.startsWith('//') ? next : '/');

/** What the server tells a visitor who has not signed in: whether a session exists, and the names for this page. */
type SessionProbe = { signedIn: boolean; orgName?: string; orgUnit?: string; appTitle?: string };

export function LoginScreen({ orgLine = 'Al Jazeera Steel Products · Medium Sections Mill', title = 'QC Inspection System' }) {
  const navigate = useNavigate();
  const next = safeNext(useQueryValue('next'));
  const reason = useQueryValue('reason');
  const [username, setUsername] = useState('');
  const [password, setPassword] = useState('');
  const [names, setNames] = useState({ orgLine, title });
  const { busy, error, run } = useAction();

  // Already signed in (for example the page was opened in a second tab): go straight in.
  useEffect(() => {
    api
      .get<SessionProbe>('/auth/session', undefined, { background: true })
      .then((session) => {
        if (session.signedIn) return navigate(next, { replace: true });
        // The administrator may have renamed the organisation or the system in Settings.
        if (session.orgName && session.appTitle) {
          setNames({ orgLine: [session.orgName, session.orgUnit].filter(Boolean).join(' · '), title: session.appTitle });
        }
      })
      .catch(() => undefined);
  }, [navigate, next]);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const me = await run(() => api.post<Me>('/auth/login', { username, password }));
    if (me) navigate(me.user.mustChangePassword ? '/account' : next, { replace: true });
  };

  return (
    <div className="login-page">
      <div className="login-card">
        <div className="login-side">
          <div className="brand">
            <BrandMark />
            <div>
              <small>{names.orgLine}</small>
            </div>
          </div>
          <h1>{names.title}</h1>
          <ul>
            <li>
              <Icon name="hot" />
              Hot-saw profile checks judged against approved limits as you type
            </li>
            <li>
              <Icon name="alerts" />
              Alerts to Production the moment a reading is outside limits
            </li>
            <li>
              <Icon name="trace" />
              Every piece traceable from rolling plan to final decision
            </li>
          </ul>
        </div>
        <form className="login" onSubmit={submit}>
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
      </div>
    </div>
  );
}
