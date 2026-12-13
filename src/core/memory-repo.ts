/**
 * In-memory storage adapter.
 *
 * Used by the fast automated tests and by the single-file demonstration build
 * (where it lives in the browser tab). Behaviour mirrors the PostgreSQL adapter:
 * values are copied on the way in and out, natural keys are unique without
 * regard to case, and a failed transaction leaves nothing behind.
 */
import { searchKeys } from '@/domain/reports';
import type {
  AuditEntry,
  BackupRun,
  DecisionCorrection,
  Inspection,
  LoginAttempt,
  Plan,
  Session,
  Settings,
} from '@/domain/types';
import { traceKey } from '@/domain/util';
import {
  DuplicateError,
  KINDS,
  naturalKey,
  type AuditQuery,
  type EntityMap,
  type InspectionQuery,
  type Kind,
  type PlanQuery,
  type Repo,
} from './ports';

type State = {
  settings: Partial<Settings> | null;
  entities: { [K in Kind]: Map<string, EntityMap[K]> };
  counters: Map<string, number>;
  inspections: Map<string, Inspection>;
  corrections: DecisionCorrection[];
  audit: AuditEntry[];
  sessions: Map<string, Session>;
  loginAttempts: LoginAttempt[];
  backups: BackupRun[];
};

const copy = <T>(value: T): T => (value === undefined || value === null ? value : structuredClone(value));

function emptyState(): State {
  return {
    settings: null,
    entities: Object.fromEntries(KINDS.map((k) => [k, new Map()])) as State['entities'],
    counters: new Map(),
    inspections: new Map(),
    corrections: [],
    audit: [],
    sessions: new Map(),
    loginAttempts: [],
    backups: [],
  };
}

const contains = (haystack: unknown, needle: string): boolean => traceKey(haystack).includes(needle);

export type MemoryRepo = Repo & {
  /** Serialises everything (used by the demonstration build to survive a reload). */
  dump(): string;
  load(serialised: string): void;
};

export function createMemoryRepo(): MemoryRepo {
  let state = emptyState();
  let inTransaction = false;

  const newestFirst = (a: Inspection, b: Inspection) =>
    a.savedAt === b.savedAt ? (a.recordNo < b.recordNo ? 1 : -1) : a.savedAt < b.savedAt ? 1 : -1;

  const repo: MemoryRepo = {
    async transaction(work) {
      if (inTransaction) return work(repo);
      const before = copy(state);
      inTransaction = true;
      try {
        return await work(repo);
      } catch (error) {
        state = before;
        throw error;
      } finally {
        inTransaction = false;
      }
    },

    async nextNumber(counter) {
      const next = (state.counters.get(counter) ?? 0) + 1;
      state.counters.set(counter, next);
      return next;
    },

    async loadSettings() {
      return copy(state.settings);
    },
    async saveSettings(settings) {
      state.settings = copy(settings);
    },

    async list(kind) {
      return [...state.entities[kind].values()].map(copy);
    },
    async get(kind, id) {
      return copy(state.entities[kind].get(id) ?? null);
    },
    async getByKey(kind, key) {
      const wanted = traceKey(key);
      for (const entity of state.entities[kind].values()) {
        if (traceKey(naturalKey(kind, entity)) === wanted) return copy(entity);
      }
      return null;
    },
    async insert(kind, entity) {
      const key = naturalKey(kind, entity);
      const table = state.entities[kind];
      if (table.has(entity.id) || (await repo.getByKey(kind, key))) throw new DuplicateError(kind, key);
      table.set(entity.id, copy(entity));
    },
    async update(kind, entity, expectedVersion) {
      const table = state.entities[kind];
      const stored = table.get(entity.id);
      if (!stored || stored.version !== expectedVersion) return false;
      const key = naturalKey(kind, entity);
      const clash = await repo.getByKey(kind, key);
      if (clash && clash.id !== entity.id) throw new DuplicateError(kind, key);
      table.set(entity.id, copy(entity));
      return true;
    },
    async remove(kind, id) {
      state.entities[kind].delete(id);
    },

    async findPlans(query: PlanQuery) {
      const text = traceKey(query.text);
      const rows = [...state.entities.plan.values()]
        .filter(
          (p: Plan) =>
            (!query.from || p.date >= query.from) &&
            (!query.to || p.date <= query.to) &&
            (!query.statuses || query.statuses.includes(p.status)) &&
            (!text || contains(p.planNo, text)) &&
            (!query.section || p.lines.some((l) => l.section === query.section)) &&
            (!query.grade || p.lines.some((l) => l.grade === query.grade)),
        )
        .sort((a, b) => (a.date === b.date ? (a.createdAt < b.createdAt ? 1 : -1) : a.date < b.date ? 1 : -1));
      return (query.limit ? rows.slice(0, query.limit) : rows).map(copy);
    },

    async insertInspection(record) {
      if (state.inspections.has(record.id)) throw new DuplicateError('inspection', record.id);
      for (const other of state.inspections.values()) {
        if (other.recordNo === record.recordNo) throw new DuplicateError('inspection', record.recordNo);
        if (record.clientRef && other.clientRef === record.clientRef) {
          throw new DuplicateError('inspection', record.clientRef);
        }
      }
      state.inspections.set(record.id, copy(record));
    },
    async getInspection(id) {
      return copy(state.inspections.get(id) ?? null);
    },
    async getInspectionByClientRef(clientRef) {
      if (!clientRef) return null;
      for (const record of state.inspections.values()) if (record.clientRef === clientRef) return copy(record);
      return null;
    },
    async findInspections(query: InspectionQuery) {
      const text = traceKey(query.text);
      const plan = traceKey(query.planNo);
      const rows = [...state.inspections.values()]
        .filter(
          (r) =>
            (!query.ids || query.ids.includes(r.id)) &&
            (!query.stage || r.stage === query.stage) &&
            (!plan || traceKey(r.planNo) === plan) &&
            (!query.section || r.section === query.section) &&
            (!query.grade || r.grade === query.grade) &&
            (!query.shift || r.shift === query.shift) &&
            (!query.from || r.date >= query.from) &&
            (!query.to || r.date <= query.to) &&
            (query.hasIssue === undefined || r.hasIssue === query.hasIssue) &&
            (!query.alertStatuses || query.alertStatuses.includes(r.alertStatus)) &&
            (!query.crossChecked || r.profileAlerts.includes(query.crossChecked)) &&
            (!text || searchKeys(r).some((v) => contains(v, text))),
        )
        .sort(newestFirst);
      return (query.limit ? rows.slice(0, query.limit) : rows).map(copy);
    },
    async updateInspection(id, patch) {
      const record = state.inspections.get(id);
      if (record) Object.assign(record, copy(patch));
    },
    async updatePiece(inspectionId, piecePk, patch) {
      const piece = state.inspections.get(inspectionId)?.pieces.find((p) => p.pk === piecePk);
      if (piece) Object.assign(piece, copy(patch));
    },
    async replaceCounts(inspectionId, counts) {
      const record = state.inspections.get(inspectionId);
      if (record) {
        record.counts = copy(counts);
        record.total = counts.reduce((n, row) => n + row.pieces, 0);
      }
    },
    async insertCorrection(correction) {
      state.corrections.push(copy(correction));
    },
    async listCorrections(inspectionId) {
      return state.corrections.filter((c) => c.inspectionId === inspectionId).map(copy);
    },

    async insertAudit(entry) {
      state.audit.push(copy(entry));
    },
    async findAudit(query: AuditQuery) {
      const user = traceKey(query.user);
      const text = traceKey(query.text);
      const rows = state.audit
        .filter(
          (e) =>
            (!user || contains(e.username, user) || contains(e.userName, user)) &&
            (!query.action || e.action === query.action) &&
            (!query.entityType || e.entityType === query.entityType) &&
            (!text || contains(e.entityLabel, text) || contains(e.entityId, text) || contains(e.summary, text)) &&
            (!query.from || e.at >= query.from) &&
            (!query.to || e.at <= query.to),
        )
        .reverse();
      return { rows: rows.slice(query.offset, query.offset + query.limit).map(copy), total: rows.length };
    },

    async insertSession(session) {
      state.sessions.set(session.id, copy(session));
    },
    async getSessionByTokenHash(tokenHash) {
      for (const session of state.sessions.values()) if (session.tokenHash === tokenHash) return copy(session);
      return null;
    },
    async touchSession(id, lastSeenAt) {
      const session = state.sessions.get(id);
      if (session) session.lastSeenAt = lastSeenAt;
    },
    async revokeSessions(target, at) {
      for (const session of state.sessions.values()) {
        const selected = target.id ? session.id === target.id : Boolean(target.userId) && session.userId === target.userId;
        if (selected && session.id !== target.exceptId && !session.revokedAt) session.revokedAt = at;
      }
    },
    async purgeSessions(before) {
      for (const [id, session] of state.sessions) {
        if (session.expiresAt < before || (session.revokedAt && session.revokedAt < before)) state.sessions.delete(id);
      }
    },
    async insertLoginAttempt(attempt) {
      state.loginAttempts.push(copy(attempt));
    },
    async countFailedLogins(ip, since) {
      return state.loginAttempts.filter((a) => !a.success && a.ip === ip && a.at >= since).length;
    },
    async purgeLoginAttempts(before) {
      state.loginAttempts = state.loginAttempts.filter((a) => a.at >= before);
    },

    async insertBackupRun(run) {
      state.backups.push(copy(run));
    },
    async listBackupRuns(limit) {
      return [...state.backups]
        .sort((a, b) => (a.startedAt < b.startedAt ? 1 : -1))
        .slice(0, limit)
        .map(copy);
    },

    async stats() {
      const inspections = [...state.inspections.values()];
      const pieces = inspections.flatMap((r) => r.pieces);
      return {
        users: state.entities.user.size,
        sections: state.entities.section.size,
        plans: state.entities.plan.size,
        inspections: inspections.length,
        pieces: pieces.length,
        measurements: pieces.reduce((n, p) => n + p.measurements.length, 0),
        auditEntries: state.audit.length,
        databaseBytes: null,
      };
    },

    dump() {
      return JSON.stringify({
        ...state,
        entities: Object.fromEntries(KINDS.map((k) => [k, [...state.entities[k].values()]])),
        counters: [...state.counters],
        inspections: [...state.inspections.values()],
        sessions: [...state.sessions.values()],
      });
    },
    load(serialised) {
      const raw = JSON.parse(serialised);
      const next = emptyState();
      next.settings = raw.settings ?? null;
      for (const kind of KINDS) {
        for (const entity of raw.entities?.[kind] ?? []) (next.entities[kind] as Map<string, unknown>).set(entity.id, entity);
      }
      next.counters = new Map(raw.counters ?? []);
      for (const record of raw.inspections ?? []) next.inspections.set(record.id, record);
      next.corrections = raw.corrections ?? [];
      next.audit = raw.audit ?? [];
      for (const session of raw.sessions ?? []) next.sessions.set(session.id, session);
      next.loginAttempts = raw.loginAttempts ?? [];
      next.backups = raw.backups ?? [];
      state = next;
    },
  };
  return repo;
}
