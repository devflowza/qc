/**
 * What every service call receives, and the audit helper they all use.
 */
import type { AuditAction, Session, Settings, User } from '@/domain/types';
import type { Platform, Repo } from './ports';

export type Ctx = {
  repo: Repo;
  platform: Platform;
  settings: Settings;
  /** The signed-in user; null only on public routes. */
  user: User | null;
  session: Session | null;
  ip: string;
  userAgent: string;
};

export type AuthedCtx = Ctx & { user: User; session: Session };

export const iso = (ctx: Pick<Ctx, 'platform'>): string => ctx.platform.now().toISOString();

type AuditInput = {
  action: AuditAction;
  entityType: string;
  entityId?: string;
  entityLabel?: string;
  summary: string;
  before?: Record<string, unknown> | null;
  after?: Record<string, unknown> | null;
  /** For events with no signed-in user yet (failed sign-in). */
  actor?: { id: string | null; username: string; fullName: string; role: string };
};

/** Appends one line to the audit log. */
export async function audit(ctx: Ctx, input: AuditInput): Promise<void> {
  const actor = input.actor ?? {
    id: ctx.user?.id ?? null,
    username: ctx.user?.username ?? '',
    fullName: ctx.user?.fullName ?? '',
    role: ctx.user?.role ?? '',
  };
  await ctx.repo.insertAudit({
    id: ctx.platform.uuid(),
    at: iso(ctx),
    userId: actor.id,
    username: actor.username,
    userName: actor.fullName,
    role: actor.role,
    action: input.action,
    entityType: input.entityType,
    entityId: input.entityId ?? '',
    entityLabel: input.entityLabel ?? '',
    summary: input.summary,
    before: input.before ?? null,
    after: input.after ?? null,
    ip: ctx.ip,
  });
}

const NOISE = new Set(['updatedAt', 'version', 'passwordHash', 'createdAt', 'id']);

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a ?? null) === JSON.stringify(b ?? null);

/**
 * The fields that differ between two versions of a record, as the
 * previous-value / updated-value pair the audit log shows.
 */
export function changes<T extends object>(
  before: T,
  after: T,
): { before: Record<string, unknown>; after: Record<string, unknown>; fields: string[] } {
  const a = before as Record<string, unknown>;
  const b = after as Record<string, unknown>;
  const fields = [...new Set([...Object.keys(a), ...Object.keys(b)])].filter((k) => !NOISE.has(k) && !same(a[k], b[k]));
  return {
    before: Object.fromEntries(fields.map((k) => [k, a[k] ?? null])),
    after: Object.fromEntries(fields.map((k) => [k, b[k] ?? null])),
    fields,
  };
}

/** A record without the fields that must never be written to the audit log. */
export function snapshot<T extends object>(record: T): Record<string, unknown> {
  return Object.fromEntries(Object.entries(record).filter(([k]) => k !== 'passwordHash'));
}
