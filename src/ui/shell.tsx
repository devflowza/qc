'use client';

/**
 * The frame around every signed-in screen: the side rail with the organisation
 * and every screen the user level may open, and the bar with the signed-in user.
 */
import { Fragment, useEffect, useState, type ReactNode } from 'react';
import { ROLE_LABELS } from '@/domain/permissions';
import { capabilities } from '@/platform/api';
import { Link, usePath } from '@/platform/nav';
import { BrandMark, Icon, type IconName } from './icons';
import { FeedbackProvider, Loading } from './kit';
import { SessionProvider, useSession } from './session';

type Item = { href: string; label: string; icon: IconName; show: boolean; count?: number };
type Group = { title: string; items: Item[] };

const isCurrent = (path: string, href: string) => (href === '/' ? path === '/' : path === href || path.startsWith(`${href}/`));

function NavLink({ item, onPick }: { item: Item; onPick: () => void }) {
  const path = usePath();
  return (
    <Link href={item.href} className="nav-link" aria-current={isCurrent(path, item.href) ? 'page' : undefined} onClick={onPick}>
      <Icon name={item.icon} />
      {item.label}
      {item.count ? <span className="count-dot">{item.count}</span> : null}
    </Link>
  );
}

function useGroups(): Group[] {
  const { can, alerts } = useSession();
  const groups: Group[] = [
    {
      title: 'Inspect',
      items: [
        { href: '/', label: 'Dashboard', icon: 'dashboard', show: true },
        { href: '/hot', label: 'Hot-saw profile', icon: 'hot', show: can('hotInspection') },
        { href: '/final', label: 'Final piece inspection', icon: 'final', show: can('finalInspection') },
        { href: '/feedback', label: 'Alerts & feedback', icon: 'alerts', show: can('feedback'), count: alerts?.open },
      ],
    },
    {
      title: 'Plan and report',
      items: [
        { href: '/plans', label: 'Rolling plan', icon: 'plans', show: can('plans') },
        { href: '/register', label: 'Register & reports', icon: 'register', show: can('reports') },
        { href: '/trace', label: 'Traceability', icon: 'trace', show: can('traceability') },
      ],
    },
    {
      title: 'Master data',
      items: [
        { href: '/sections', label: 'Section master', icon: 'sections', show: can('masterData') },
        { href: '/grades', label: 'Grade master', icon: 'grades', show: can('masterData') },
        { href: '/defects', label: 'Defect master', icon: 'defects', show: can('masterData') },
        { href: '/limits', label: 'Inspection limits', icon: 'limits', show: can('masterData') },
        { href: '/lists', label: 'Shifts, locations & instruments', icon: 'lists', show: can('masterData') },
      ],
    },
    {
      title: 'Administration',
      items: [
        { href: '/users', label: 'Users', icon: 'users', show: can('users') },
        { href: '/audit', label: 'Audit log', icon: 'audit', show: can('audit') },
        { href: '/settings', label: 'Settings', icon: 'settings', show: can('settings') },
        { href: '/access', label: 'Access matrix', icon: 'access', show: true },
      ],
    },
  ];
  return groups.map((g) => ({ ...g, items: g.items.filter((i) => i.show) })).filter((g) => g.items.length);
}

const initials = (name: string) =>
  name
    .split(/\s+/)
    .filter(Boolean)
    .map((part) => part[0])
    .slice(0, 2)
    .join('')
    .toUpperCase();

function Frame({ children }: { children: ReactNode }) {
  const { me, signOut } = useSession();
  const { settings, user } = me;
  const groups = useGroups();
  const path = usePath();
  const [menuOpen, setMenuOpen] = useState(false);
  const locked = user.mustChangePassword;
  const close = () => setMenuOpen(false);

  useEffect(() => {
    if (!menuOpen) return;
    const key = (event: KeyboardEvent) => event.key === 'Escape' && setMenuOpen(false);
    document.addEventListener('keydown', key);
    return () => document.removeEventListener('keydown', key);
  }, [menuOpen]);

  const here = groups.flatMap((g) => g.items.map((item) => ({ group: g.title, item }))).find(({ item }) => isCurrent(path, item.href));
  const orgLine = [settings.orgName, settings.orgUnit].filter(Boolean).join(' · ');

  return (
    <div className={`app${menuOpen ? ' menu-open' : ''}`}>
      <aside className="rail" id="app-rail">
        <div className="brand">
          <BrandMark />
          <div>
            <strong>{settings.appTitle}</strong>
            <small>{orgLine}</small>
          </div>
        </div>
        {locked ? null : (
          <nav className="app-nav" aria-label="Main">
            {groups.map((group) => (
              <Fragment key={group.title}>
                <div className="nav-title">{group.title}</div>
                {group.items.map((item) => (
                  <NavLink key={item.href} item={item} onPick={close} />
                ))}
              </Fragment>
            ))}
          </nav>
        )}
      </aside>
      {menuOpen ? <button type="button" className="rail-shade" aria-label="Close the menu" onClick={close} /> : null}
      <div className="work">
        <div className="topbar">
          <div className="crumbs">
            {locked ? null : (
              <button type="button" className="menu-button small" aria-expanded={menuOpen} aria-controls="app-rail" onClick={() => setMenuOpen((v) => !v)}>
                <Icon name="menu" />
                Menu
              </button>
            )}
            {here ? (
              <>
                <span>{here.group}</span>
                <span aria-hidden="true">/</span>
                <strong>{here.item.label}</strong>
              </>
            ) : null}
          </div>
          <div className="who">
            {capabilities.demo ? <span className="chip warn">Demonstration data</span> : null}
            <span className="avatar" aria-hidden="true">
              {initials(user.fullName)}
            </span>
            <span>
              <span className="name">{user.fullName}</span>
              <span className="role">{ROLE_LABELS[user.role]}</span>
            </span>
            <Link href="/account" className="button small">
              My account
            </Link>
            <button type="button" className="small" onClick={() => void signOut()}>
              Sign out
            </button>
          </div>
        </div>
        <main>
          <div className="print-only print-head">
            <small>{orgLine}</small>
            <h1>{settings.appTitle}</h1>
          </div>
          {children}
        </main>
      </div>
    </div>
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
        <Frame>{children}</Frame>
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
