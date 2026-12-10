'use client';

/**
 * The frame around every signed-in screen: the header with the organisation,
 * the navigation each user level is allowed to see, and the user menu.
 */
import { useEffect, useRef, useState, type ReactNode } from 'react';
import { ROLE_LABELS } from '@/domain/permissions';
import { capabilities } from '@/platform/api';
import { Link, usePath } from '@/platform/nav';
import { FeedbackProvider, Loading } from './kit';
import { SessionProvider, useSession } from './session';

type Item = { href: string; label: string; show: boolean; count?: number };

function NavLink({ item, onPick }: { item: Item; onPick?: () => void }) {
  const path = usePath();
  const current = item.href === '/' ? path === '/' : path === item.href || path.startsWith(`${item.href}/`);
  return (
    <Link href={item.href} className="nav-link" aria-current={current ? 'page' : undefined} onClick={onPick}>
      {item.label}
      {item.count ? <span className="count-dot">{item.count}</span> : null}
    </Link>
  );
}

function NavGroup({ label, items, edge }: { label: string; items: Item[]; edge?: boolean }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const path = usePath();
  const visible = items.filter((i) => i.show);
  useEffect(() => {
    if (!open) return;
    const close = (event: Event) => {
      if (!ref.current?.contains(event.target as Node)) setOpen(false);
    };
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setOpen(false);
    document.addEventListener('pointerdown', close);
    document.addEventListener('keydown', key);
    return () => {
      document.removeEventListener('pointerdown', close);
      document.removeEventListener('keydown', key);
    };
  }, [open]);
  if (!visible.length) return null;
  const active = visible.some((i) => path === i.href);
  return (
    <div className="nav-group" ref={ref}>
      <button
        type="button"
        className="nav-link"
        aria-expanded={open}
        aria-current={active ? 'true' : undefined}
        onClick={() => setOpen((v) => !v)}
      >
        {label} ▾
      </button>
      {open ? (
        <div className={`nav-menu${edge ? ' right-edge' : ''}`}>
          {visible.map((item) => (
            <NavLink key={item.href} item={item} onPick={() => setOpen(false)} />
          ))}
        </div>
      ) : null}
    </div>
  );
}

function Header() {
  const { me, can, signOut, alerts } = useSession();
  const { settings, user } = me;
  const locked = user.mustChangePassword;
  const main: Item[] = [
    { href: '/', label: 'Dashboard', show: true },
    { href: '/hot', label: 'Hot-saw profile', show: can('hotInspection') },
    { href: '/final', label: 'Final piece inspection', show: can('finalInspection') },
    { href: '/feedback', label: 'Alerts & feedback', show: can('feedback'), count: alerts?.open },
    { href: '/plans', label: 'Rolling plan', show: can('plans') },
    { href: '/register', label: 'Register & reports', show: can('reports') },
    { href: '/trace', label: 'Traceability', show: can('traceability') },
  ];
  const masters: Item[] = [
    { href: '/sections', label: 'Section master', show: can('masterData') },
    { href: '/grades', label: 'Grade master', show: can('masterData') },
    { href: '/defects', label: 'Defect master', show: can('masterData') },
    { href: '/limits', label: 'Inspection limits', show: can('masterData') },
    { href: '/lists', label: 'Shifts, locations & instruments', show: can('masterData') },
  ];
  const admin: Item[] = [
    { href: '/users', label: 'Users', show: can('users') },
    { href: '/audit', label: 'Audit log', show: can('audit') },
    { href: '/settings', label: 'Settings', show: can('settings') },
    { href: '/access', label: 'Access matrix', show: true },
  ];
  return (
    <header className="app-header">
      <div className="top">
        <div>
          <small>
            {settings.orgName}
            {settings.orgUnit ? ` · ${settings.orgUnit}` : ''}
          </small>
          <h1>{settings.appTitle}</h1>
        </div>
        <div className="who">
          {capabilities.demo ? <span className="chip warn">Demonstration data</span> : null}
          <span>
            <span className="name">{user.fullName}</span> <span className="role">· {ROLE_LABELS[user.role]}</span>
          </span>
          <Link href="/account" className="nav-link small">
            My account
          </Link>
          <button type="button" className="ghost small" onClick={() => void signOut()}>
            Sign out
          </button>
        </div>
      </div>
      {locked ? null : (
        <nav className="app-nav" aria-label="Main">
          {main
            .filter((i) => i.show)
            .map((item) => (
              <NavLink key={item.href} item={item} />
            ))}
          <NavGroup label="Master data" items={masters} />
          <NavGroup label="Administration" items={admin} edge />
        </nav>
      )}
    </header>
  );
}

export function AppShell({ children }: { children: ReactNode }) {
  return (
    <FeedbackProvider>
      <SessionProvider
        fallback={
          <main>
            <Loading what="Opening the QC Inspection System" />
          </main>
        }
      >
        <Header />
        <main>{children}</main>
      </SessionProvider>
    </FeedbackProvider>
  );
}

/** Title, one-line purpose and actions at the top of a screen. */
export function PageHead({ title, lead, children }: { title: string; lead?: ReactNode; children?: ReactNode }) {
  return (
    <div className="page-head">
      <div>
        <h2>{title}</h2>
        {lead ? <p className="muted">{lead}</p> : null}
      </div>
      {children ? <div className="actions no-print">{children}</div> : null}
    </div>
  );
}

/** Shown when a user opens a screen their level may not use. */
export function NoAccess({ what }: { what: string }) {
  return (
    <div className="panel">
      <h3>Not available for your user level</h3>
      <p className="muted">
        {what} Ask the system administrator if you need this access. The access matrix under Administration shows what
        each user level can do.
      </p>
    </div>
  );
}
