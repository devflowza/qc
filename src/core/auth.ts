/**
 * Sign-in, sessions and passwords.
 *
 * - Passwords are stored only as salted scrypt hashes (see Platform).
 * - A session is a random 256-bit token; the database holds only its SHA-256.
 * - A session ends after a period without activity (idle timeout) and, however
 *   active, after a fixed maximum life.
 * - Repeated failures lock the account for a while and throttle the device.
 */
import { isRole, type Role } from '@/domain/permissions';
import type { Session, Settings, User, UserRecord } from '@/domain/types';
import { trimmed } from '@/domain/util';
import { audit, changes, iso, snapshot, type AuthedCtx, type Ctx } from './context';
import { newUserRecord } from './defaults';
import { ApiError, duplicate, forbidden, invalid, notFound, stale, tooMany, unauthenticated } from './errors';

/** Failed sign-ins from one device address before it must wait. */
const DEVICE_FAILURE_LIMIT = 20;
const DEVICE_WINDOW_MINUTES = 15;
/** Activity is written to the session at most this often. */
const TOUCH_INTERVAL_SECONDS = 60;

const minutesFrom = (date: Date, minutes: number): string => new Date(date.getTime() + minutes * 60_000).toISOString();

export function publicUser(record: UserRecord): User {
  const { passwordHash: _hash, ...user } = record;
  void _hash;
  return user;
}

/** The password rules in one sentence, for the change-password screen. */
export function passwordPolicyText(settings: Settings): string {
  const parts = [`at least ${settings.passwordMinLength} characters`];
  if (settings.passwordRequireMixedCase) parts.push('upper- and lower-case letters');
  if (settings.passwordRequireDigit) parts.push('a number');
  if (settings.passwordRequireSymbol) parts.push('a symbol');
  return `Use ${parts.join(', ')}. Do not include your username.`;
}

/** Why a password is not acceptable; empty when it is. */
export function passwordProblems(password: string, settings: Settings, username = ''): string[] {
  const problems: string[] = [];
  if (password.length < settings.passwordMinLength) problems.push(`Use at least ${settings.passwordMinLength} characters.`);
  if (password.length > 128) problems.push('Use at most 128 characters.');
  if (settings.passwordRequireMixedCase && !(/[a-z]/.test(password) && /[A-Z]/.test(password))) {
    problems.push('Include both upper- and lower-case letters.');
  }
  if (settings.passwordRequireDigit && !/\d/.test(password)) problems.push('Include at least one number.');
  if (settings.passwordRequireSymbol && !/[^A-Za-z0-9\s]/.test(password)) problems.push('Include at least one symbol.');
  if (username && password.toLowerCase().includes(username.toLowerCase())) problems.push('Do not include your username.');
  return problems;
}

function checkPassword(password: unknown, settings: Settings, username: string, field: string): string {
  const value = typeof password === 'string' ? password : '';
  const problems = passwordProblems(value, settings, username);
  if (problems.length) throw invalid(problems.join(' '), field);
  return value;
}

let decoyHash: Promise<string> | null = null;

/** Signs a user in and opens a session. Returns the secret token for the cookie. */
export async function login(
  ctx: Ctx,
  body: { username?: unknown; password?: unknown },
): Promise<{ token: string; user: User; expiresAt: string }> {
  const { repo, platform, settings } = ctx;
  const username = trimmed(body.username).toLowerCase();
  const password = typeof body.password === 'string' ? body.password : '';
  if (!username || !password) throw invalid('Enter your username and password.', username ? 'password' : 'username');

  const now = platform.now();
  const at = now.toISOString();
  // Without a known address (no trusted proxy header) the per-device limit cannot tell devices apart.
  if (ctx.ip && (await repo.countFailedLogins(ctx.ip, minutesFrom(now, -DEVICE_WINDOW_MINUTES))) >= DEVICE_FAILURE_LIMIT) {
    throw tooMany('Too many failed sign-in attempts from this device. Wait a few minutes and try again.');
  }

  const record = await repo.getByKey('user', username);
  const failed = async (reason: string, user: UserRecord | null) => {
    await repo.insertLoginAttempt({ at, username, ip: ctx.ip, success: false });
    await audit(ctx, {
      action: 'login_failed',
      entityType: 'session',
      entityId: user?.id ?? '',
      entityLabel: username,
      summary: reason,
      actor: { id: user?.id ?? null, username, fullName: user?.fullName ?? '', role: user?.role ?? '' },
    });
  };

  if (!record) {
    // Spend the same time as a real check so a missing account cannot be told apart.
    decoyHash ??= platform.hashPassword('not-a-real-account');
    await platform.verifyPassword(password, await decoyHash);
    await failed('Unknown username', null);
    throw unauthenticated('Incorrect username or password.', 'bad_credentials');
  }

  if (record.lockedUntil && record.lockedUntil > at) {
    await failed('Account is locked', record);
    throw new ApiError(
      423,
      'locked',
      `This account is locked after too many failed attempts. Try again after ${settings.lockoutMinutes} minutes or ask the administrator to unlock it.`,
    );
  }

  if (!(await platform.verifyPassword(password, record.passwordHash))) {
    const attempts = record.failedAttempts + 1;
    const lock = attempts >= settings.lockoutThreshold;
    await repo.update(
      'user',
      {
        ...record,
        failedAttempts: lock ? 0 : attempts,
        lockedUntil: lock ? minutesFrom(now, settings.lockoutMinutes) : record.lockedUntil,
        version: record.version + 1,
      },
      record.version,
    );
    await failed(lock ? 'Wrong password; account locked' : 'Wrong password', record);
    if (lock) {
      await audit(ctx, {
        action: 'lockout',
        entityType: 'user',
        entityId: record.id,
        entityLabel: record.username,
        summary: `Locked for ${settings.lockoutMinutes} minutes after ${attempts} failed sign-ins`,
        actor: { id: record.id, username: record.username, fullName: record.fullName, role: record.role },
      });
    }
    throw unauthenticated('Incorrect username or password.', 'bad_credentials');
  }

  if (!record.active) {
    await failed('Account is deactivated', record);
    throw forbidden('This account has been deactivated. Contact the system administrator.', 'deactivated');
  }

  const updated: UserRecord = {
    ...record,
    failedAttempts: 0,
    lockedUntil: null,
    lastLoginAt: at,
    version: record.version + 1,
  };
  await repo.update('user', updated, record.version);

  const token = platform.randomToken();
  const session: Session = {
    id: platform.uuid(),
    tokenHash: await platform.sha256(token),
    userId: record.id,
    createdAt: at,
    lastSeenAt: at,
    expiresAt: minutesFrom(now, settings.sessionMaxHours * 60),
    ip: ctx.ip,
    userAgent: ctx.userAgent.slice(0, 300),
    revokedAt: null,
  };
  await repo.insertSession(session);
  await repo.insertLoginAttempt({ at, username, ip: ctx.ip, success: true });
  await audit(ctx, {
    action: 'login',
    entityType: 'session',
    entityId: session.id,
    entityLabel: record.username,
    summary: 'Signed in',
    actor: { id: record.id, username: record.username, fullName: record.fullName, role: record.role },
  });
  return { token, user: publicUser(updated), expiresAt: session.expiresAt };
}

/**
 * The user behind a session token, or null when the session is unknown,
 * revoked, expired, idle for too long, or its user is deactivated.
 * `activity` is false for background polling, which must not keep a session alive.
 */
export async function resolveSession(
  ctx: Pick<Ctx, 'repo' | 'platform' | 'settings'>,
  token: string | null,
  activity: boolean,
): Promise<{ user: User; session: Session } | null> {
  if (!token) return null;
  const { repo, platform, settings } = ctx;
  const session = await repo.getSessionByTokenHash(await platform.sha256(token));
  if (!session || session.revokedAt) return null;
  const now = platform.now();
  const at = now.toISOString();
  if (session.expiresAt <= at) return null;
  if (minutesFrom(new Date(session.lastSeenAt), settings.idleTimeoutMinutes) <= at) return null;
  const record = await repo.get('user', session.userId);
  if (!record || !record.active) return null;
  if (activity && now.getTime() - new Date(session.lastSeenAt).getTime() > TOUCH_INTERVAL_SECONDS * 1000) {
    await repo.touchSession(session.id, at);
    session.lastSeenAt = at;
  }
  return { user: publicUser(record), session };
}

export async function logout(ctx: AuthedCtx): Promise<void> {
  await ctx.repo.revokeSessions({ id: ctx.session.id }, iso(ctx));
  await audit(ctx, {
    action: 'logout',
    entityType: 'session',
    entityId: ctx.session.id,
    entityLabel: ctx.user.username,
    summary: 'Signed out',
  });
}

export async function changePassword(
  ctx: AuthedCtx,
  body: { currentPassword?: unknown; newPassword?: unknown },
): Promise<User> {
  const { repo, platform } = ctx;
  const record = await repo.get('user', ctx.user.id);
  if (!record) throw notFound('User');
  const current = typeof body.currentPassword === 'string' ? body.currentPassword : '';
  if (!(await platform.verifyPassword(current, record.passwordHash))) {
    throw invalid('The current password is not correct.', 'currentPassword');
  }
  const next = checkPassword(body.newPassword, ctx.settings, record.username, 'newPassword');
  if (next === current) throw invalid('Choose a password different from the current one.', 'newPassword');
  const at = iso(ctx);
  const updated: UserRecord = {
    ...record,
    passwordHash: await platform.hashPassword(next),
    mustChangePassword: false,
    passwordChangedAt: at,
    updatedAt: at,
    version: record.version + 1,
  };
  if (!(await repo.update('user', updated, record.version))) throw stale();
  // Any other device signed in with the old password is signed out.
  await repo.revokeSessions({ userId: record.id, exceptId: ctx.session.id }, at);
  await audit(ctx, {
    action: 'password_change',
    entityType: 'user',
    entityId: record.id,
    entityLabel: record.username,
    summary: 'Changed own password',
  });
  return publicUser(updated);
}

// ------------------------------------------------------------------ user administration

const USERNAME = /^[a-z0-9][a-z0-9._-]{2,31}$/;

function readRole(value: unknown): Role {
  if (!isRole(value)) throw invalid('Select the user level.', 'role');
  return value;
}

export async function listUsers(ctx: AuthedCtx): Promise<User[]> {
  return (await ctx.repo.list('user')).map(publicUser).sort((a, b) => a.username.localeCompare(b.username));
}

export async function createUser(
  ctx: AuthedCtx,
  body: { username?: unknown; fullName?: unknown; initials?: unknown; role?: unknown; password?: unknown },
): Promise<User> {
  const username = trimmed(body.username).toLowerCase();
  if (!USERNAME.test(username)) {
    throw invalid('Use 3 to 32 letters, numbers, dots, dashes or underscores for the username.', 'username');
  }
  const fullName = trimmed(body.fullName);
  if (!fullName) throw invalid('Enter the full name.', 'fullName');
  const role = readRole(body.role);
  const password = checkPassword(body.password, ctx.settings, username, 'password');
  if (await ctx.repo.getByKey('user', username)) throw duplicate('This username is already taken.', 'username');
  const record = newUserRecord(ctx.platform, {
    username,
    fullName,
    initials: trimmed(body.initials).slice(0, 6),
    role,
    passwordHash: await ctx.platform.hashPassword(password),
    mustChangePassword: true,
  });
  await ctx.repo.insert('user', record);
  await audit(ctx, {
    action: 'create',
    entityType: 'user',
    entityId: record.id,
    entityLabel: record.username,
    summary: `Created user ${record.fullName} (${role})`,
    after: snapshot(publicUser(record)),
  });
  return publicUser(record);
}

async function activeAdmins(ctx: AuthedCtx): Promise<number> {
  return (await ctx.repo.list('user')).filter((u) => u.active && u.role === 'admin').length;
}

export async function updateUser(
  ctx: AuthedCtx,
  id: string,
  body: { fullName?: unknown; initials?: unknown; role?: unknown; active?: unknown; version?: unknown },
): Promise<User> {
  const record = await ctx.repo.get('user', id);
  if (!record) throw notFound('User');
  const fullName = trimmed(body.fullName ?? record.fullName);
  if (!fullName) throw invalid('Enter the full name.', 'fullName');
  const role = body.role === undefined ? record.role : readRole(body.role);
  const active = body.active === undefined ? record.active : Boolean(body.active);
  if (record.id === ctx.user.id && (role !== record.role || !active)) {
    throw invalid('You cannot change your own level or deactivate your own account. Ask another administrator.');
  }
  if (record.role === 'admin' && record.active && (role !== 'admin' || !active) && (await activeAdmins(ctx)) <= 1) {
    throw invalid('The system needs at least one active administrator.');
  }
  const at = iso(ctx);
  const updated: UserRecord = {
    ...record,
    fullName,
    initials: trimmed(body.initials ?? record.initials).slice(0, 6),
    role,
    active,
    updatedAt: at,
    version: record.version + 1,
  };
  const expected = Number(body.version ?? record.version);
  if (!(await ctx.repo.update('user', updated, expected))) throw stale();
  if (!active || role !== record.role) await ctx.repo.revokeSessions({ userId: record.id }, at);
  const diff = changes(publicUser(record), publicUser(updated));
  await audit(ctx, {
    action: 'update',
    entityType: 'user',
    entityId: record.id,
    entityLabel: record.username,
    summary:
      record.active && !active
        ? 'Deactivated user'
        : !record.active && active
          ? 'Reactivated user'
          : `Changed ${diff.fields.join(', ') || 'nothing'}`,
    before: diff.before,
    after: diff.after,
  });
  return publicUser(updated);
}

/** An administrator sets a temporary password; the user must change it at next sign-in. */
export async function resetPassword(ctx: AuthedCtx, id: string, body: { password?: unknown }): Promise<User> {
  const record = await ctx.repo.get('user', id);
  if (!record) throw notFound('User');
  const password = checkPassword(body.password, ctx.settings, record.username, 'password');
  const at = iso(ctx);
  const updated: UserRecord = {
    ...record,
    passwordHash: await ctx.platform.hashPassword(password),
    mustChangePassword: true,
    failedAttempts: 0,
    lockedUntil: null,
    passwordChangedAt: at,
    updatedAt: at,
    version: record.version + 1,
  };
  if (!(await ctx.repo.update('user', updated, record.version))) throw stale();
  await ctx.repo.revokeSessions({ userId: record.id, exceptId: ctx.session.id }, at);
  await audit(ctx, {
    action: 'password_reset',
    entityType: 'user',
    entityId: record.id,
    entityLabel: record.username,
    summary: 'Password reset by administrator; change required at next sign-in',
  });
  return publicUser(updated);
}

export async function unlockUser(ctx: AuthedCtx, id: string): Promise<User> {
  const record = await ctx.repo.get('user', id);
  if (!record) throw notFound('User');
  const updated: UserRecord = {
    ...record,
    failedAttempts: 0,
    lockedUntil: null,
    updatedAt: iso(ctx),
    version: record.version + 1,
  };
  if (!(await ctx.repo.update('user', updated, record.version))) throw stale();
  await audit(ctx, {
    action: 'update',
    entityType: 'user',
    entityId: record.id,
    entityLabel: record.username,
    summary: 'Unlocked account',
  });
  return publicUser(updated);
}
