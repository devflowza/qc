'use client';

/**
 * The signed-in user, their permissions, the pick-lists the entry screens
 * share, and the open-alert count shown in the header.
 */
import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, type ReactNode } from 'react';
import type { Me } from '@/core/api';
import type { Lookups } from '@/core/inspections';
import type { Level, PermissionKey } from '@/domain/permissions';
import { api, onSignedOut } from '@/platform/api';
import { currentPath, useNavigate, usePath } from '@/platform/nav';

export type AlertSummary = { open: number; acknowledged: number };

type SessionValue = {
  me: Me;
  can: (key: PermissionKey, level?: Exclude<Level, 'none'>) => boolean;
  /** Re-reads the user and settings (after a password or settings change). */
  refresh: () => Promise<void>;
  signOut: (reason?: string) => Promise<void>;
  lookups: Lookups | null;
  /** Loads the pick-lists again (after master data or plans change). */
  reloadLookups: () => Promise<Lookups | null>;
  alerts: AlertSummary | null;
  reloadAlerts: () => void;
};

const SessionContext = createContext<SessionValue | null>(null);

export function useSession(): SessionValue {
  const value = useContext(SessionContext);
  if (!value) throw new Error('SessionProvider is missing');
  return value;
}

/** The pick-lists, loaded on first use. */
export function useLookups(): Lookups | null {
  const { lookups, reloadLookups } = useSession();
  useEffect(() => {
    if (!lookups) void reloadLookups();
  }, [lookups, reloadLookups]);
  return lookups;
}

const ALERT_POLL_MS = 30_000;
const HEARTBEAT_MS = 4 * 60_000;

export function SessionProvider({ children, fallback }: { children: ReactNode; fallback: ReactNode }) {
  const [me, setMe] = useState<Me | null>(null);
  const [lookups, setLookups] = useState<Lookups | null>(null);
  const [alerts, setAlerts] = useState<AlertSummary | null>(null);
  const navigate = useNavigate();
  const path = usePath();

  const toLogin = useCallback(
    (reason?: string) => {
      const params = new URLSearchParams();
      if (reason) params.set('reason', reason);
      const here = currentPath();
      if (here !== '/' && !here.startsWith('/login')) params.set('next', here);
      const query = params.toString();
      navigate(`/login${query ? `?${query}` : ''}`, { replace: true });
    },
    [navigate],
  );

  const refresh = useCallback(async () => {
    setMe(await api.get<Me>('/auth/me'));
  }, []);

  useEffect(() => {
    let live = true;
    api
      .get<Me>('/auth/me')
      .then((user) => live && setMe(user))
      .catch(() => live && toLogin());
    const stop = onSignedOut(() => {
      setMe(null);
      toLogin('expired');
    });
    return () => {
      live = false;
      stop();
    };
  }, [toLogin]);

  // A temporary password must be changed before anything else.
  const mustChange = me?.user.mustChangePassword ?? false;
  useEffect(() => {
    if (mustChange && path !== '/account') navigate('/account', { replace: true });
  }, [mustChange, path, navigate]);

  const signOut = useCallback(
    async (reason?: string) => {
      try {
        await api.post('/auth/logout');
      } catch {
        // Already signed out on the server: nothing more to do.
      }
      setMe(null);
      setLookups(null);
      toLogin(reason);
    },
    [toLogin],
  );

  const reloadLookups = useCallback(async () => {
    try {
      const next = await api.get<Lookups>('/lookups');
      setLookups(next);
      return next;
    } catch {
      return null;
    }
  }, []);

  const role = me?.user.role;
  const permissions = me?.permissions;
  const can = useCallback(
    (key: PermissionKey, level: Exclude<Level, 'none'> = 'view') => {
      const granted = permissions?.[key] ?? 'none';
      return level === 'view' ? granted !== 'none' : granted === 'full';
    },
    [permissions],
  );

  // Open-alert count for the header, polled quietly.
  const seesAlerts = Boolean(role) && can('feedback') && !mustChange;
  const [alertTick, setAlertTick] = useState(0);
  useEffect(() => {
    if (!seesAlerts) return;
    let live = true;
    const load = () =>
      api
        .get<AlertSummary>('/alerts/summary', undefined, { background: true })
        .then((summary) => live && setAlerts(summary))
        .catch(() => undefined);
    void load();
    const timer = window.setInterval(load, ALERT_POLL_MS);
    return () => {
      live = false;
      window.clearInterval(timer);
    };
  }, [seesAlerts, alertTick]);
  const reloadAlerts = useCallback(() => setAlertTick((n) => n + 1), []);

  const value = useMemo<SessionValue | null>(
    () => (me ? { me, can, refresh, signOut, lookups, reloadLookups, alerts, reloadAlerts } : null),
    [me, can, refresh, signOut, lookups, reloadLookups, alerts, reloadAlerts],
  );

  if (!value) return <>{fallback}</>;
  return (
    <SessionContext.Provider value={value}>
      <IdleGuard minutes={value.me.settings.idleTimeoutMinutes} onExpire={() => void signOut('idle')} />
      {children}
    </SessionContext.Provider>
  );
}

/**
 * Signs the user out after the configured time without touching the screen,
 * with a one-minute warning. While the user is working, a quiet request keeps
 * the server session alive even if they are only typing.
 */
function IdleGuard({ minutes, onExpire }: { minutes: number; onExpire: () => void }) {
  const lastActivity = useRef(0);
  const lastBeat = useRef(0);
  const [secondsLeft, setSecondsLeft] = useState<number | null>(null);
  const expire = useRef(onExpire);
  useEffect(() => {
    expire.current = onExpire;
  }, [onExpire]);

  useEffect(() => {
    lastActivity.current = Date.now();
    lastBeat.current = Date.now();
    const mark = () => {
      lastActivity.current = Date.now();
    };
    const events = ['pointerdown', 'keydown', 'wheel', 'touchstart'] as const;
    events.forEach((name) => window.addEventListener(name, mark, { passive: true }));
    const timer = window.setInterval(() => {
      const now = Date.now();
      const idleFor = now - lastActivity.current;
      const limit = minutes * 60_000;
      if (idleFor >= limit) {
        window.clearInterval(timer);
        expire.current();
        return;
      }
      setSecondsLeft(limit - idleFor <= 60_000 ? Math.ceil((limit - idleFor) / 1000) : null);
      if (lastActivity.current > lastBeat.current && now - lastBeat.current > HEARTBEAT_MS) {
        lastBeat.current = now;
        api.get('/auth/me').catch(() => undefined);
      }
    }, 1000);
    return () => {
      events.forEach((name) => window.removeEventListener(name, mark));
      window.clearInterval(timer);
    };
  }, [minutes]);

  if (secondsLeft === null) return null;
  return (
    <div className="toasts" style={{ bottom: 'auto', top: 18 }}>
      <div className="toast bad" role="alert">
        You will be signed out in {secondsLeft} s because the screen has not been used. Touch the screen or press a key to
        stay signed in.
      </div>
    </div>
  );
}
