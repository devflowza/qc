/**
 * Single-page demonstration of the QC Inspection System: every screen of the
 * application, running on sample data inside the browser tab. Built by
 * demo/build.ts into one HTML file.
 */
import { Fragment, StrictMode, useState, useSyncExternalStore, type ReactNode } from 'react';
import { createRoot } from 'react-dom/client';
import '@fontsource/ibm-plex-sans/latin-400.css';
import '@fontsource/ibm-plex-sans/latin-500.css';
import '@fontsource/ibm-plex-sans/latin-600.css';
import '@fontsource/ibm-plex-sans/latin-700.css';
import '@fontsource/ibm-plex-mono/latin-400.css';
import '@fontsource/ibm-plex-mono/latin-500.css';
import '@/ui/styles.css';
import './demo.css';
import { ROLE_LABELS } from '@/domain/permissions';
import { AccessScreen, AccountScreen, AuditScreen, SettingsScreen, UsersScreen } from '@/ui/screens/admin';
import { DashboardScreen } from '@/ui/screens/dashboard';
import { FeedbackScreen } from '@/ui/screens/feedback';
import { InspectionScreen } from '@/ui/screens/inspection-form';
import { LimitsScreen } from '@/ui/screens/limits';
import { LoginScreen } from '@/ui/screens/login';
import { DefectsScreen, GradesScreen, ListsScreen, SectionsScreen } from '@/ui/screens/masters';
import { PlansScreen } from '@/ui/screens/plans';
import { RegisterScreen } from '@/ui/screens/register';
import { TraceScreen } from '@/ui/screens/trace';
import { AppShell } from '@/ui/shell';
import { DEMO_ORG, DEMO_PASSWORD, DEMO_USERS, demoState, resetDemo, signInAs, watchDemo } from './platform/api';
import { Link, currentPath, go, usePath } from './platform/nav';

const SCREENS: Record<string, () => ReactNode> = {
  '/': () => <DashboardScreen />,
  '/hot': () => <InspectionScreen stage="hot" />,
  '/final': () => <InspectionScreen stage="final" />,
  '/feedback': () => <FeedbackScreen />,
  '/plans': () => <PlansScreen />,
  '/register': () => <RegisterScreen />,
  '/trace': () => <TraceScreen />,
  '/sections': () => <SectionsScreen />,
  '/grades': () => <GradesScreen />,
  '/defects': () => <DefectsScreen />,
  '/limits': () => <LimitsScreen />,
  '/lists': () => <ListsScreen />,
  '/users': () => <UsersScreen />,
  '/audit': () => <AuditScreen />,
  '/settings': () => <SettingsScreen />,
  '/account': () => <AccountScreen />,
  '/access': () => <AccessScreen />,
};

/** What each sample account is for, in the words of the proposal's user levels. */
const PURPOSE: Record<string, string> = {
  admin: 'Users, master data, settings, audit log',
  qcmanager: 'Approves limits, reviews entries, corrects decisions',
  inspector: 'Records hot-saw and final inspections',
  inspector2: 'Second inspector, for a second shift',
  planner: 'Rolling plans, answers profile alerts',
  viewer: 'Reads reports and traceability only',
};

function useDemo() {
  return useSyncExternalStore(watchDemo, demoState);
}

function DemoBar() {
  const demo = useDemo();
  const [busy, setBusy] = useState('');
  const enter = async (username: string) => {
    setBusy(username);
    try {
      await signInAs(username);
      if (currentPath().startsWith('/login')) go('/');
    } finally {
      setBusy('');
    }
  };
  const restart = () => {
    resetDemo();
    go('/login');
  };
  return (
    <aside className="demo-bar no-print" aria-label="Demonstration controls">
      <div className="demo-bar-text">
        <strong>Interactive demonstration</strong>
        <span>Sample data, kept only in this browser tab. Use it freely: nothing is sent or saved.</span>
      </div>
      <div className="demo-bar-users" role="group" aria-label="Sign in as">
        <span className="demo-bar-label">Sign in as</span>
        {DEMO_USERS.filter((user) => user.username !== 'inspector2').map((user) => (
          <button
            key={user.username}
            type="button"
            className={demo.username === user.username ? 'on' : undefined}
            aria-pressed={demo.username === user.username}
            title={`${user.fullName} · ${PURPOSE[user.username] ?? ''}`}
            disabled={busy !== ''}
            onClick={() => void enter(user.username)}
          >
            {ROLE_LABELS[user.role]}
          </button>
        ))}
        <button type="button" className="quiet" onClick={restart} disabled={busy !== ''} title="Discard every change and start again from the sample data">
          Reset data
        </button>
      </div>
    </aside>
  );
}

function SampleAccounts() {
  return (
    <section className="panel demo-accounts">
      <h3>Sample accounts</h3>
      <p className="muted">
        Choose a user level in the bar above, or sign in by hand with one of these usernames and the password{' '}
        <code>{DEMO_PASSWORD}</code>.
      </p>
      <div className="scroll">
        <table>
          <thead>
            <tr>
              <th>Username</th>
              <th>Name</th>
              <th>User level</th>
              <th>What to try</th>
            </tr>
          </thead>
          <tbody>
            {DEMO_USERS.map((user) => (
              <tr key={user.username}>
                <td className="mono">{user.username}</td>
                <td>{user.fullName}</td>
                <td>{ROLE_LABELS[user.role]}</td>
                <td>{PURPOSE[user.username]}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </section>
  );
}

function Missing() {
  return (
    <div className="panel">
      <h3>This screen does not exist</h3>
      <p>
        <Link href="/">Back to the dashboard</Link>
      </p>
    </div>
  );
}

function Demo() {
  const path = usePath();
  const demo = useDemo();
  const screen = SCREENS[path];
  return (
    <>
      <DemoBar />
      {path === '/login' ? (
        <Fragment key={`login-${demo.epoch}`}>
          <LoginScreen orgLine={DEMO_ORG ? `${DEMO_ORG} · Medium Sections Mill` : undefined} />
          <main className="demo-below-login">
            <SampleAccounts />
          </main>
        </Fragment>
      ) : (
        <AppShell key={`app-${demo.epoch}`}>
          <Fragment key={path}>{screen ? screen() : <Missing />}</Fragment>
        </AppShell>
      )}
    </>
  );
}

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <Demo />
  </StrictMode>,
);
