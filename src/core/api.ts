/**
 * The application programming interface, independent of any web framework.
 *
 * Every route is one line in ROUTES with the permission it needs, so access
 * control is declared in one place and checked on every request. The Next.js
 * route handler (src/app/api) and the demonstration build both call handle().
 */
import { ValidationError } from '@/domain/inspection';
import { PERMISSION_MATRIX, can, permissionsFor, type Level, type PermissionKey } from '@/domain/permissions';
import type { Settings, User } from '@/domain/types';
import { isIsoDate, plantInstant, trimmed } from '@/domain/util';
import * as auth from './auth';
import { audit, changes, type AuthedCtx, type Ctx } from './context';
import { withDefaults } from './defaults';
import { ApiError, invalid, notFound } from './errors';
import * as inspections from './inspections';
import * as masters from './masters';
import * as plans from './plans';
import { DuplicateError, type Platform, type Repo } from './ports';

export type ApiRequest = {
  method: string;
  /** Path below /api, e.g. "/plans/123". */
  path: string;
  query: Record<string, string>;
  body: unknown;
  /** Session token from the cookie. */
  token: string | null;
  ip: string;
  userAgent: string;
  /** Background polling: must not count as user activity. */
  background?: boolean;
};

export type ApiResponse = {
  status: number;
  body?: unknown;
  /** A file to download instead of JSON. */
  file?: { content: string; contentType: string; filename: string };
  /** Start a session (set the cookie) or end it (clear the cookie). */
  session?: { token: string; expiresAt: string } | 'clear';
};

type Access = 'public' | 'user' | ReadonlyArray<readonly [PermissionKey, Exclude<Level, 'none'>]>;
type Input = { params: Record<string, string>; query: Record<string, string>; body: Record<string, unknown>; token: string | null };
type Reply = { reply: ApiResponse };

export type RouteDef = {
  method: 'GET' | 'POST' | 'PUT' | 'DELETE';
  path: string;
  /** 'public', 'user' (any signed-in user) or the permissions of which one is enough. */
  access: Access;
  /** Reachable while a password change is still due. */
  always?: boolean;
  // eslint-disable-next-line @typescript-eslint/no-explicit-any
  run: (ctx: AuthedCtx, input: Input) => Promise<any>;
};

const reply = (response: ApiResponse): Reply => ({ reply: response });
const need = (key: PermissionKey, level: Exclude<Level, 'none'> = 'view') => [[key, level]] as const;

/** What every screen may know about the configuration. */
export type PublicSettings = Pick<
  Settings,
  'orgName' | 'orgUnit' | 'appTitle' | 'timeZone' | 'idleTimeoutMinutes' | 'shifts' | 'locations' | 'instruments'
>;

export type Me = {
  user: User;
  permissions: Record<PermissionKey, Level>;
  settings: PublicSettings;
  passwordPolicy: string;
  serverTime: string;
};

function me(ctx: AuthedCtx, user: User = ctx.user): Me {
  const { orgName, orgUnit, appTitle, timeZone, idleTimeoutMinutes, shifts, locations, instruments } = ctx.settings;
  return {
    user,
    permissions: permissionsFor(user.role),
    settings: { orgName, orgUnit, appTitle, timeZone, idleTimeoutMinutes, shifts, locations, instruments },
    passwordPolicy: auth.passwordPolicyText(ctx.settings),
    serverTime: ctx.platform.now().toISOString(),
  };
}

// ------------------------------------------------------------------ settings, audit log, system

function wholeNumber(value: unknown, label: string, min: number, max: number): number {
  const n = Number(value);
  if (!Number.isInteger(n) || n < min || n > max) throw invalid(`${label} must be a whole number from ${min} to ${max}.`);
  return n;
}

async function updateSettings(ctx: AuthedCtx, body: Record<string, unknown>): Promise<Settings> {
  const current = ctx.settings;
  const text = (key: keyof Settings, label: string, max: number, required = true): string => {
    const value = trimmed(body[key] ?? current[key]).slice(0, max);
    if (required && !value) throw invalid(`Enter the ${label}.`, key);
    return value;
  };
  const count = (key: keyof Settings, label: string, min: number, max: number): number =>
    body[key] === undefined ? (current[key] as number) : wholeNumber(body[key], label, min, max);
  const flag = (key: keyof Settings): boolean => (body[key] === undefined ? (current[key] as boolean) : Boolean(body[key]));
  const timeZone = text('timeZone', 'time zone', 60);
  try {
    new Intl.DateTimeFormat('en', { timeZone });
  } catch {
    throw invalid('Enter a valid time zone, for example Asia/Muscat.', 'timeZone');
  }
  const updated: Settings = {
    ...current,
    orgName: text('orgName', 'organisation name', 80),
    orgUnit: text('orgUnit', 'mill or unit name', 80, false),
    appTitle: text('appTitle', 'system title', 60),
    timeZone,
    idleTimeoutMinutes: count('idleTimeoutMinutes', 'Automatic sign-out', 5, 240),
    sessionMaxHours: count('sessionMaxHours', 'Maximum session length', 1, 24),
    passwordMinLength: count('passwordMinLength', 'Minimum password length', 8, 64),
    passwordRequireMixedCase: flag('passwordRequireMixedCase'),
    passwordRequireDigit: flag('passwordRequireDigit'),
    passwordRequireSymbol: flag('passwordRequireSymbol'),
    lockoutThreshold: count('lockoutThreshold', 'Failed sign-ins before lockout', 3, 20),
    lockoutMinutes: count('lockoutMinutes', 'Lockout duration', 1, 1440),
    reportRecordLimit: count('reportRecordLimit', 'Entries per report', 500, 20000),
  };
  await ctx.repo.saveSettings(updated);
  const diff = changes(current, updated);
  await audit(ctx, {
    action: 'update',
    entityType: 'settings',
    entityId: 'system',
    entityLabel: 'System settings',
    summary: `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return updated;
}

/** The instant a calendar day starts at the plant. */
const startOfDay = (date: string, timeZone: string): Date => plantInstant(date, '00:00', timeZone);

async function auditLog(ctx: AuthedCtx, query: Record<string, string>) {
  const pageSize = Math.min(Math.max(Number(query.pageSize) || 50, 10), 200);
  const page = Math.max(Number(query.page) || 1, 1);
  const zone = ctx.settings.timeZone;
  const result = await ctx.repo.findAudit({
    user: trimmed(query.user) || undefined,
    action: trimmed(query.action) || undefined,
    entityType: trimmed(query.entityType) || undefined,
    text: trimmed(query.text) || undefined,
    from: isIsoDate(query.from) ? startOfDay(query.from, zone).toISOString() : undefined,
    to: isIsoDate(query.to) ? new Date(startOfDay(query.to, zone).getTime() + 86_400_000 - 1).toISOString() : undefined,
    limit: pageSize,
    offset: (page - 1) * pageSize,
  });
  return { ...result, page, pageSize };
}

// ------------------------------------------------------------------ routes

const id = (input: Input) => input.params.id;

export const ROUTES: RouteDef[] = [
  // Liveness check for the container platform: answers only when the database does.
  {
    method: 'GET',
    path: '/health',
    access: 'public',
    run: async (ctx) => {
      await ctx.repo.loadSettings();
      return { ok: true, time: ctx.platform.now().toISOString() };
    },
  },
  // Sign-in and the signed-in user
  {
    method: 'POST',
    path: '/auth/login',
    access: 'public',
    run: async (ctx, { body }) => {
      const result = await auth.login(ctx, body);
      const signedIn = { ...ctx, user: result.user } as AuthedCtx;
      return reply({ status: 200, body: me(signedIn), session: { token: result.token, expiresAt: result.expiresAt } });
    },
  },
  {
    method: 'POST',
    path: '/auth/logout',
    access: 'user',
    always: true,
    run: async (ctx) => {
      await auth.logout(ctx);
      return reply({ status: 200, body: { ok: true }, session: 'clear' });
    },
  },
  { method: 'GET', path: '/auth/me', access: 'user', always: true, run: async (ctx) => me(ctx) },
  // Lets the sign-in page ask whether this browser is already signed in, without an error when it is not.
  {
    method: 'GET',
    path: '/auth/session',
    access: 'public',
    // The three names are printed on the sign-in page, so anyone who can open it may read them.
    run: async (ctx, { token }) => ({
      signedIn: Boolean(await auth.resolveSession(ctx, token, false)),
      orgName: ctx.settings.orgName,
      orgUnit: ctx.settings.orgUnit,
      appTitle: ctx.settings.appTitle,
    }),
  },
  {
    method: 'POST',
    path: '/auth/password',
    access: 'user',
    always: true,
    run: async (ctx, { body }) => me(ctx, await auth.changePassword(ctx, body)),
  },

  { method: 'GET', path: '/lookups', access: 'user', run: (ctx) => inspections.lookups(ctx) },
  { method: 'GET', path: '/dashboard', access: 'user', run: (ctx, { query }) => inspections.dashboard(ctx, query) },

  // Master data
  { method: 'GET', path: '/sections', access: need('masterData'), run: (ctx) => ctx.repo.list('section') },
  { method: 'POST', path: '/sections', access: need('masterData', 'full'), run: (ctx, { body }) => masters.createSection(ctx, body) },
  { method: 'PUT', path: '/sections/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.updateSection(ctx, id(i), i.body) },
  { method: 'DELETE', path: '/sections/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.deleteSection(ctx, id(i)) },
  { method: 'GET', path: '/grades', access: need('masterData'), run: (ctx) => ctx.repo.list('grade') },
  { method: 'POST', path: '/grades', access: need('masterData', 'full'), run: (ctx, { body }) => masters.createGrade(ctx, body) },
  { method: 'PUT', path: '/grades/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.updateGrade(ctx, id(i), i.body) },
  { method: 'DELETE', path: '/grades/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.deleteGrade(ctx, id(i)) },
  { method: 'GET', path: '/defects', access: need('masterData'), run: (ctx) => ctx.repo.list('defect') },
  { method: 'POST', path: '/defects', access: need('masterData', 'full'), run: (ctx, { body }) => masters.createDefect(ctx, body) },
  { method: 'PUT', path: '/defects/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.updateDefect(ctx, id(i), i.body) },
  { method: 'DELETE', path: '/defects/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.deleteDefect(ctx, id(i)) },
  { method: 'PUT', path: '/lists', access: need('masterData', 'full'), run: (ctx, { body }) => masters.updateLists(ctx, body) },

  // Inspection limits: drafting needs master data rights, approval is the QC Manager's alone
  { method: 'GET', path: '/limit-sets', access: need('masterData'), run: (ctx) => ctx.repo.list('limitSet') },
  { method: 'POST', path: '/limit-sets', access: need('masterData', 'full'), run: (ctx, { body }) => masters.saveLimitDraft(ctx, body) },
  { method: 'POST', path: '/limit-sets/:id/submit', access: need('masterData', 'full'), run: (ctx, i) => masters.submitLimitSet(ctx, id(i)) },
  { method: 'POST', path: '/limit-sets/:id/revise', access: need('masterData', 'full'), run: (ctx, i) => masters.reviseLimitSet(ctx, id(i)) },
  { method: 'POST', path: '/limit-sets/:id/approve', access: need('approveLimits', 'full'), run: (ctx, i) => masters.approveLimitSet(ctx, id(i), i.body) },
  { method: 'POST', path: '/limit-sets/:id/reject', access: need('approveLimits', 'full'), run: (ctx, i) => masters.rejectLimitSet(ctx, id(i), i.body) },
  { method: 'POST', path: '/limit-sets/:id/retire', access: need('approveLimits', 'full'), run: (ctx, i) => masters.retireLimitSet(ctx, id(i), i.body) },
  { method: 'DELETE', path: '/limit-sets/:id', access: need('masterData', 'full'), run: (ctx, i) => masters.deleteLimitSet(ctx, id(i)) },

  // Rolling plans
  { method: 'GET', path: '/plans', access: need('plans'), run: (ctx, { query }) => plans.listPlans(ctx, query) },
  { method: 'POST', path: '/plans', access: need('plans', 'full'), run: (ctx, { body }) => plans.savePlan(ctx, body) },
  { method: 'POST', path: '/plans/:id/status', access: need('plans', 'full'), run: (ctx, i) => plans.setPlanStatus(ctx, id(i), i.body) },
  { method: 'DELETE', path: '/plans/:id', access: need('plans', 'full'), run: (ctx, i) => plans.deletePlan(ctx, id(i)) },

  // Inspections
  {
    method: 'POST',
    path: '/inspections',
    access: [
      ['hotInspection', 'full'],
      ['finalInspection', 'full'],
    ],
    run: (ctx, { body }) => inspections.createInspection(ctx, body as never),
  },
  { method: 'GET', path: '/inspections/:id', access: need('reports'), run: (ctx, i) => inspections.inspectionDetail(ctx, id(i)) },
  { method: 'POST', path: '/inspections/:id/review', access: need('reviewInspections', 'full'), run: (ctx, i) => inspections.reviewInspection(ctx, id(i), i.body) },
  { method: 'POST', path: '/inspections/:id/correct', access: need('correctDecision', 'full'), run: (ctx, i) => inspections.correctDecision(ctx, id(i), i.body) },
  { method: 'GET', path: '/register', access: need('reports'), run: (ctx, { query }) => inspections.register(ctx, query) },
  {
    method: 'GET',
    path: '/reports/csv',
    access: need('reports'),
    run: async (ctx, { query }) => {
      const file = await inspections.exportCsv(ctx, query);
      return reply({ status: 200, file: { content: file.content, contentType: 'text/csv; charset=utf-8', filename: file.filename } });
    },
  },
  { method: 'GET', path: '/trace', access: need('traceability'), run: (ctx, { query }) => inspections.trace(ctx, query) },

  // Profile alerts and feedback to Production
  { method: 'GET', path: '/alerts/matching', access: need('finalInspection'), run: (ctx, { query }) => inspections.matchingAlerts(ctx, query) },
  { method: 'GET', path: '/feedback', access: need('feedback'), run: (ctx, { query }) => inspections.listFeedback(ctx, query) },
  { method: 'GET', path: '/alerts/summary', access: need('feedback'), run: (ctx) => inspections.alertSummary(ctx) },
  { method: 'POST', path: '/alerts/:id/acknowledge', access: need('acknowledgeAlerts', 'full'), run: (ctx, i) => inspections.acknowledgeAlert(ctx, id(i), i.body) },
  { method: 'POST', path: '/alerts/:id/close', access: need('feedback', 'full'), run: (ctx, i) => inspections.closeAlert(ctx, id(i), i.body) },

  // Administration
  { method: 'GET', path: '/users', access: need('users'), run: (ctx) => auth.listUsers(ctx) },
  { method: 'POST', path: '/users', access: need('users', 'full'), run: (ctx, { body }) => auth.createUser(ctx, body) },
  { method: 'PUT', path: '/users/:id', access: need('users', 'full'), run: (ctx, i) => auth.updateUser(ctx, id(i), i.body) },
  { method: 'POST', path: '/users/:id/reset-password', access: need('users', 'full'), run: (ctx, i) => auth.resetPassword(ctx, id(i), i.body) },
  { method: 'POST', path: '/users/:id/unlock', access: need('users', 'full'), run: (ctx, i) => auth.unlockUser(ctx, id(i)) },
  { method: 'GET', path: '/settings', access: need('settings'), run: async (ctx) => ctx.settings },
  { method: 'PUT', path: '/settings', access: need('settings', 'full'), run: (ctx, { body }) => updateSettings(ctx, body) },
  { method: 'GET', path: '/audit', access: need('audit'), run: (ctx, { query }) => auditLog(ctx, query) },
  {
    method: 'GET',
    path: '/system',
    access: need('settings'),
    run: async (ctx) => ({ stats: await ctx.repo.stats(), backups: await ctx.repo.listBackupRuns(30) }),
  },
  { method: 'GET', path: '/access-matrix', access: 'user', run: async () => PERMISSION_MATRIX },
];

type Compiled = RouteDef & { pattern: RegExp; names: string[] };

function compile(route: RouteDef): Compiled {
  const names: string[] = [];
  const source = route.path.replace(/:([a-z]+)/gi, (_, name: string) => {
    names.push(name);
    return '([^/]+)';
  });
  return { ...route, pattern: new RegExp(`^${source}$`), names };
}

export const mayUse = (user: User, access: Access): boolean =>
  access === 'public' || access === 'user' || access.some(([key, level]) => can(user.role, key, level));

export type Api = { handle(request: ApiRequest): Promise<ApiResponse>; routes: RouteDef[] };

export function createApi(deps: { repo: Repo; platform: Platform; log?: (error: unknown) => void }): Api {
  const { repo, platform } = deps;
  const compiled = ROUTES.map(compile);

  const fail = (error: ApiError, clear = false): ApiResponse => ({
    status: error.status,
    body: { error: { code: error.code, message: error.message, field: error.field } },
    ...(clear ? { session: 'clear' as const } : {}),
  });

  async function handle(request: ApiRequest): Promise<ApiResponse> {
    try {
      const path = request.path.replace(/\/+$/, '') || '/';
      const candidates = compiled.filter((r) => r.pattern.test(path));
      const route = candidates.find((r) => r.method === request.method.toUpperCase());
      if (!route) {
        return fail(
          candidates.length
            ? new ApiError(405, 'method_not_allowed', 'This action is not available here.')
            : notFound('This address'),
        );
      }
      const values = route.pattern.exec(path)!.slice(1).map(decodeURIComponent);
      const input: Input = {
        params: Object.fromEntries(route.names.map((name, i) => [name, values[i]])),
        query: request.query,
        body: request.body && typeof request.body === 'object' && !Array.isArray(request.body) ? (request.body as Record<string, unknown>) : {},
        token: request.token,
      };
      const base: Ctx = {
        repo,
        platform,
        settings: withDefaults(await repo.loadSettings()),
        user: null,
        session: null,
        ip: request.ip,
        userAgent: request.userAgent,
      };

      let ctx = base as AuthedCtx;
      if (route.access !== 'public') {
        const signedIn = await auth.resolveSession(base, request.token, !request.background);
        if (!signedIn) {
          return fail(
            new ApiError(
              401,
              request.token ? 'session_expired' : 'unauthenticated',
              request.token ? 'Your session has ended. Sign in again to continue.' : 'Sign in to continue.',
            ),
            Boolean(request.token),
          );
        }
        ctx = { ...base, ...signedIn };
        if (signedIn.user.mustChangePassword && !route.always) {
          return fail(new ApiError(403, 'password_change_required', 'Change your temporary password to continue.'));
        }
        if (!mayUse(signedIn.user, route.access)) {
          return fail(new ApiError(403, 'forbidden', 'Your user level does not allow this action.'));
        }
      }

      const result = await route.run(ctx, input);
      if (result && typeof result === 'object' && 'reply' in result) return (result as Reply).reply;
      return { status: 200, body: result ?? { ok: true } };
    } catch (error) {
      if (error instanceof ApiError) return fail(error);
      if (error instanceof ValidationError) return fail(new ApiError(400, 'invalid', error.message, error.field));
      if (error instanceof DuplicateError) {
        return fail(new ApiError(409, 'duplicate', 'A record with the same number or name already exists.'));
      }
      deps.log?.(error);
      return fail(
        new ApiError(
          500,
          'internal',
          'The server could not complete this action. Try again; if it keeps happening, tell the system administrator.',
        ),
      );
    }
  }

  return { handle, routes: ROUTES };
}
