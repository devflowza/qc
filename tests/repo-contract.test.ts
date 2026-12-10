/**
 * Storage contract.
 *
 * Every behaviour the services rely on is checked against the in-memory
 * adapter and, with QC_TEST_PG=1, against PostgreSQL (see tests/helpers/pg.ts).
 * Both adapters must pass the same tests.
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '@/core/defaults';
import { createMemoryRepo } from '@/core/memory-repo';
import { DuplicateError, naturalKey, type EntityMap, type Kind, type Repo } from '@/core/ports';
import type { Inspection, Plan } from '@/domain/types';
import {
  at,
  finalInspection,
  hotInspection,
  hotIssue,
  makeAudit,
  makeBackup,
  makeCorrection,
  makeDefect,
  makeGrade,
  makeLimitSet,
  makePlan,
  makeSection,
  makeSession,
  makeUser,
  totalsInspection,
  uid,
} from './helpers/fixtures';
import { PG_ENABLED, TEST_APP_ROLE, freshPgRepo, testPool, testUrlAs } from './helpers/pg';
import { migrate, pendingMigrations } from '@/server/pg/migrate';
import { createPool } from '@/server/pg/pool';
import { createPgRepo } from '@/server/pg/repo';

const adapters: Array<{ name: string; open: () => Promise<Repo> }> = [
  { name: 'memory', open: async () => createMemoryRepo() },
];
if (PG_ENABLED) adapters.push({ name: 'postgres', open: freshPgRepo });

/** The value as it travels over the API: undefined dropped, nothing else changed. */
const plain = <T>(value: T): T => JSON.parse(JSON.stringify(value));

const ids = (rows: Array<{ id: string }>): string[] => rows.map((row) => row.id);

type Entity = EntityMap[Kind];
type Case = {
  kind: Kind;
  make: (overrides?: Record<string, unknown>) => Entity;
  /** The field holding the natural key. */
  field: string;
  /** A valid change to the record. */
  change: () => Record<string, unknown>;
};

const cases: Case[] = [
  {
    kind: 'user',
    make: makeUser,
    field: 'username',
    change: () => ({ fullName: 'Deepa N. Nair', role: 'qc_manager', lockedUntil: at(45), lastLoginAt: at(5), failedAttempts: 2 }),
  },
  {
    kind: 'section',
    make: makeSection,
    field: 'designation',
    change: () => ({ active: false, family: 'Custom', catalogue: 'custom', tableCode: null, dims: [] }),
  },
  {
    kind: 'grade',
    make: makeGrade,
    field: 'name',
    change: () => ({ yieldMin: null, tensileMax: 580.5, notes: 'Thickness up to 16 mm', active: false }),
  },
  { kind: 'defect', make: makeDefect, field: 'name', change: () => ({ unit: '', category: 'Other', active: false }) },
  {
    kind: 'limitSet',
    make: makeLimitSet,
    field: 'code',
    change: () => ({
      status: 'pending',
      submittedByName: 'Deepa Nair',
      submittedAt: at(30),
      checks: [
        { name: 'Section depth', unit: 'mm', nominal: 200, min: 199, max: 202 },
        { name: 'Web thickness', unit: 'mm', min: 5.1 },
      ],
    }),
  },
  {
    kind: 'plan',
    make: makePlan,
    field: 'planNo',
    change: () => ({
      status: 'rolling',
      remarks: 'Roll change at 14:00',
      lines: [{ id: uid('line'), lineNo: 1, section: 'HEA 200', grade: 'S355J2', heat: 'H30001', blooms: 12 }],
    }),
  },
];

describe.each(adapters)('storage contract: $name', ({ name, open }) => {
  let repo: Repo;
  beforeEach(async () => {
    repo = await open();
  });

  const insert = <K extends Kind>(kind: K, entity: Entity) => repo.insert(kind, entity as EntityMap[K]);
  const update = <K extends Kind>(kind: K, entity: Entity, expected: number) =>
    repo.update(kind, entity as EntityMap[K], expected);

  async function campaign(overrides: Partial<Plan> = {}): Promise<Plan> {
    const plan = makePlan(overrides);
    await repo.insert('plan', plan);
    return plan;
  }

  async function store(...records: Inspection[]): Promise<void> {
    for (const record of records) await repo.insertInspection(record);
  }

  // ---------------------------------------------------------------- settings and counters

  describe('settings and running numbers', () => {
    it('has no settings until some are saved, then keeps the last saved document', async () => {
      expect(await repo.loadSettings()).toBeNull();
      await repo.saveSettings(DEFAULT_SETTINGS);
      expect(await repo.loadSettings()).toEqual(DEFAULT_SETTINGS);
      const changed = { ...DEFAULT_SETTINGS, shifts: ['Day', 'Night'], idleTimeoutMinutes: 20, instruments: [] };
      await repo.saveSettings(changed);
      expect(await repo.loadSettings()).toEqual(changed);
    });

    it('counts each running number separately: 1, 2, 3', async () => {
      expect(await repo.nextNumber('inspection_hot')).toBe(1);
      expect(await repo.nextNumber('inspection_hot')).toBe(2);
      expect(await repo.nextNumber('inspection_final')).toBe(1);
      expect(await repo.nextNumber('inspection_hot')).toBe(3);
    });
  });

  // ---------------------------------------------------------------- versioned records

  describe.each(cases)('$kind records', ({ kind, make, field, change }) => {
    const keyOf = (entity: Entity) => naturalKey(kind, entity as EntityMap[typeof kind]);

    it('stores a record and reads it back by id and by key, whatever the letter case', async () => {
      const entity = make();
      await insert(kind, entity);
      expect(plain(await repo.get(kind, entity.id))).toStrictEqual(plain(entity));
      expect(plain(await repo.getByKey(kind, keyOf(entity)))).toStrictEqual(plain(entity));
      expect((await repo.getByKey(kind, `  ${keyOf(entity).toUpperCase()} `))?.id).toBe(entity.id);
      expect((await repo.getByKey(kind, keyOf(entity).toLowerCase()))?.id).toBe(entity.id);
      expect(await repo.get(kind, 'no-such-id')).toBeNull();
      expect(await repo.getByKey(kind, 'no such key')).toBeNull();
    });

    it('lists records in the order they were first stored, also after a change', async () => {
      const [a, b, c] = [make(), make(), make()];
      for (const entity of [a, b, c]) await insert(kind, entity);
      expect(ids(await repo.list(kind))).toEqual(ids([a, b, c]));
      expect(await update(kind, { ...a, ...change(), version: 2 } as Entity, 1)).toBe(true);
      expect(ids(await repo.list(kind))).toEqual(ids([a, b, c]));
      expect(plain(await repo.list(kind))[1]).toStrictEqual(plain(b));
    });

    it('refuses a second record with the same key or the same id', async () => {
      const entity = make();
      await insert(kind, entity);
      const sameKey = { ...make(), [field]: String((entity as unknown as Record<string, unknown>)[field]).toUpperCase() };
      const sameId = { ...make(), id: entity.id };
      for (const clash of [sameKey, sameId] as Entity[]) {
        const error = await insert(kind, clash).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DuplicateError);
        expect((error as DuplicateError).kind).toBe(kind);
      }
      expect((await insert(kind, sameKey as Entity).catch((e: unknown) => e)) as DuplicateError).toMatchObject({
        key: keyOf(sameKey as Entity),
      });
      expect(await repo.list(kind)).toHaveLength(1);
      expect(plain(await repo.get(kind, entity.id))).toStrictEqual(plain(entity));
    });

    it('changes a record only when it is still at the expected version', async () => {
      const entity = make();
      await insert(kind, entity);
      const changed = { ...entity, ...change(), updatedAt: at(60), version: 2 } as Entity;
      expect(await update(kind, changed, 7)).toBe(false);
      expect(plain(await repo.get(kind, entity.id))).toStrictEqual(plain(entity));
      expect(await update(kind, changed, 1)).toBe(true);
      expect(plain(await repo.get(kind, entity.id))).toStrictEqual(plain(changed));
      // The same request again is stale: the stored copy has moved to version 2.
      expect(await update(kind, { ...changed, version: 3 } as Entity, 1)).toBe(false);
      expect(await update(kind, { ...make(), id: 'no-such-id' } as Entity, 1)).toBe(false);
      expect(await repo.list(kind)).toHaveLength(1);
    });

    it('refuses a change that would take the key of another record', async () => {
      const [first, second] = [make(), make()];
      await insert(kind, first);
      await insert(kind, second);
      const clash = { ...second, [field]: (first as unknown as Record<string, unknown>)[field], version: 2 } as Entity;
      await expect(update(kind, clash, 1)).rejects.toBeInstanceOf(DuplicateError);
      expect(plain(await repo.get(kind, second.id))).toStrictEqual(plain(second));
    });

    it('removes a record', async () => {
      const [keep, drop] = [make(), make()];
      await insert(kind, keep);
      await insert(kind, drop);
      await repo.remove(kind, drop.id);
      await repo.remove(kind, 'no-such-id');
      expect(await repo.get(kind, drop.id)).toBeNull();
      expect(await repo.getByKey(kind, keyOf(drop))).toBeNull();
      expect(ids(await repo.list(kind))).toEqual([keep.id]);
      // The key is free again.
      await insert(kind, { ...make(), [field]: (drop as unknown as Record<string, unknown>)[field] } as Entity);
      expect(await repo.list(kind)).toHaveLength(2);
    });

    it('hands out copies: changing a returned record does not change the stored one', async () => {
      const entity = make();
      await insert(kind, entity);
      const read = (await repo.get(kind, entity.id)) as unknown as Record<string, unknown>;
      read[field] = 'changed in memory only';
      read.version = 99;
      expect(plain(await repo.get(kind, entity.id))).toStrictEqual(plain(entity));
    });
  });

  describe('records with rows of their own', () => {
    it('keeps the lines of a rolling plan in order through edits', async () => {
      const plan = await campaign();
      const [first, second] = plan.lines;
      const added = { id: uid('line'), lineNo: 3, section: 'HEB 160', grade: 'S355J2', heat: 'H24990', blooms: 8 };
      // Swap the two lines, change one, add a third.
      const edited: Plan = {
        ...plan,
        lines: [{ ...second, lineNo: 1, blooms: 30 }, { ...first, lineNo: 2 }, added],
        version: 2,
      };
      expect(await repo.update('plan', edited, 1)).toBe(true);
      expect((await repo.get('plan', plan.id))?.lines).toEqual(edited.lines);
      // Remove the middle line; the order of the rest follows the array, not the line number.
      const trimmed: Plan = { ...edited, lines: [added, { ...second, lineNo: 1, blooms: 30 }], version: 3 };
      expect(await repo.update('plan', trimmed, 2)).toBe(true);
      expect((await repo.get('plan', plan.id))?.lines).toEqual(trimmed.lines);
      expect((await repo.findPlans({}))[0].lines).toEqual(trimmed.lines);
      const empty: Plan = { ...trimmed, lines: [], version: 4 };
      expect(await repo.update('plan', empty, 3)).toBe(true);
      expect((await repo.get('plan', plan.id))?.lines).toEqual([]);
    });

    it('finds a limit set version by its code and version number', async () => {
      const v1 = makeLimitSet({ code: 'LS-0004', versionNo: 1, status: 'approved' });
      const v2 = makeLimitSet({ code: 'LS-0004', versionNo: 2, supersedesId: v1.id });
      await repo.insert('limitSet', v1);
      await repo.insert('limitSet', v2);
      expect((await repo.getByKey('limitSet', 'ls-0004 V2'))?.id).toBe(v2.id);
      expect((await repo.getByKey('limitSet', 'LS-0004 v1'))?.id).toBe(v1.id);
      expect(await repo.getByKey('limitSet', 'LS-0004 v3')).toBeNull();
      await expect(repo.insert('limitSet', makeLimitSet({ code: 'ls-0004', versionNo: 2 }))).rejects.toBeInstanceOf(
        DuplicateError,
      );
    });

    it('keeps blank, missing and flagged limits of a limit set apart', async () => {
      const set = makeLimitSet();
      await repo.insert('limitSet', set);
      const read = (await repo.get('limitSet', set.id))!;
      const byName = Object.fromEntries(read.checks.map((check) => [check.name, check]));
      expect(byName['Flange width']).toStrictEqual({ name: 'Flange width', unit: 'mm', nominal: null, min: 99.25, max: null });
      expect(Object.keys(plain(byName.Straightness)).sort()).toEqual(['max', 'name', 'unit']);
      expect(Object.hasOwn(byName.Sweep, 'rate')).toBe(true);
      expect(byName.Sweep.rate).toBeNull();
      expect(Object.hasOwn(plain(byName['Section depth']), 'rate')).toBe(false);
      expect(byName.Camber).toMatchObject({ rate: 0.0015, profileBase: 'Straightness' });
      expect(byName.Twist.optional).toBe(false);
    });
  });

  // ---------------------------------------------------------------- rolling plans

  describe('finding rolling plans', () => {
    let plans: Record<'old' | 'mid' | 'today' | 'late' | 'next', Plan>;
    beforeEach(async () => {
      plans = {
        old: await campaign({ planNo: 'RP-2026-090', date: '2026-11-28', status: 'completed', createdAt: at(1) }),
        mid: await campaign({ planNo: 'RP-2026-100', date: '2026-12-09', status: 'cancelled', createdAt: at(2) }),
        today: await campaign({ planNo: 'RP-2026-101', date: '2026-12-10', status: 'rolling', createdAt: at(3) }),
        late: await campaign({
          planNo: 'rp-2026-102',
          date: '2026-12-10',
          status: 'planned',
          createdAt: at(4),
          lines: [{ id: uid('line'), lineNo: 1, section: 'HEA 200', grade: 'S355J2', heat: '', blooms: 10 }],
        }),
        next: await campaign({ planNo: 'XP-7', date: '2026-12-12', status: 'planned', createdAt: at(5) }),
      };
    });

    it('lists the newest rolling date first, and the newest entry first within a date', async () => {
      expect(ids(await repo.findPlans({}))).toEqual(ids([plans.next, plans.late, plans.today, plans.mid, plans.old]));
      expect(ids(await repo.findPlans({ limit: 2 }))).toEqual(ids([plans.next, plans.late]));
    });

    it('filters by date range, status, plan number, section and grade', async () => {
      const found = async (query: Parameters<Repo['findPlans']>[0]) => ids(await repo.findPlans(query));
      expect(await found({ from: '2026-12-09', to: '2026-12-10' })).toEqual(ids([plans.late, plans.today, plans.mid]));
      expect(await found({ from: '2026-12-11' })).toEqual([plans.next.id]);
      expect(await found({ to: '2026-11-28' })).toEqual([plans.old.id]);
      expect(await found({ statuses: ['planned', 'rolling'] })).toEqual(ids([plans.next, plans.late, plans.today]));
      expect(await found({ statuses: [] })).toEqual([]);
      expect(await found({ text: ' rp-2026-10 ' })).toEqual(ids([plans.late, plans.today, plans.mid]));
      expect(await found({ text: 'RP-2026-102' })).toEqual([plans.late.id]);
      expect(await found({ text: '%' })).toEqual([]);
      expect(await found({ section: 'HEA 200' })).toEqual([plans.late.id]);
      expect(await found({ grade: 'S355JR' })).toEqual(ids([plans.next, plans.today, plans.mid, plans.old]));
      expect(await found({ section: 'IPE 200', statuses: ['completed'], to: '2026-12-01' })).toEqual([plans.old.id]);
      expect(await found({ section: 'ipe 200' })).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- inspections

  describe('inspection entries', () => {
    it('reads every kind of entry back exactly as it was stored', async () => {
      const plan = await campaign();
      const hot = hotInspection(plan);
      const issue = hotIssue(plan);
      await store(hot, issue);
      const final = finalInspection(plan, { alerts: [issue], record: { clientRef: 'tablet-3:7f3a' } });
      const totals = totalsInspection(plan);
      const pending = hotInspection(plan, {
        input: { planLine: 2, limitSetId: '', heat: 'H24990' },
        piece: { surface: 'Pending', decision: 'Hold', reason: 'Limits or order requirement pending', values: {} },
      });
      await store(final, totals, pending);

      // The samples cover what the services store.
      expect(issue.hasIssue).toBe(true);
      expect(issue.pieces[0].defect).toEqual({ id: 'camber', name: 'Camber', unit: 'mm', value: 3.5 });
      expect(final.profileAlerts).toEqual([issue.id]);
      expect(final.pieces).toHaveLength(2);
      expect(totals.counts).toHaveLength(3);
      expect(totals.pieces).toEqual([]);
      expect(pending.limits).toBeNull();
      expect(hot.counts).toBeNull();

      for (const record of [hot, issue, final, totals, pending]) {
        expect(plain(await repo.getInspection(record.id))).toStrictEqual(plain(record));
      }
      const all = await repo.findInspections({});
      expect(plain(all.find((r) => r.id === final.id))).toStrictEqual(plain(final));
      expect(await repo.getInspection('no-such-id')).toBeNull();
    });

    it('keeps follow-up details, corrected decisions and limit snapshots of a QC limit set', async () => {
      const plan = await campaign();
      const set = makeLimitSet({ status: 'approved', decidedByName: 'Fatma Al Hinai', decidedAt: at(1) });
      await repo.insert('limitSet', set);
      const base = finalInspection(plan);
      const record: Inspection = {
        ...base,
        limits: {
          id: set.id,
          source: 'qc',
          standard: set.standard,
          revision: set.revision,
          clause: set.clause,
          verified: 'Fatma Al Hinai',
          code: set.code,
          versionNo: 1,
        },
        pieces: base.pieces.map((piece, i) => (i === 0 ? { ...piece, decision: 'Hold', originalDecision: 'Prime' } : piece)),
        alertStatus: 'closed',
        ackByName: 'Salim Al Balushi',
        ackAt: at(30),
        ackNote: 'Roll gap corrected',
        closedByName: 'Deepa Nair',
        closedAt: at(45),
        closeNote: 'Next sample within limits',
        reviewStatus: 'reviewed',
        reviewedByName: 'Fatma Al Hinai',
        reviewedAt: at(90),
        reviewNote: 'Checked against the gauge record',
        correctionCount: 1,
      };
      await store(record);
      expect(plain(await repo.getInspection(record.id))).toStrictEqual(plain(record));
    });

    it('finds an entry by the key the browser attached to the save', async () => {
      const plan = await campaign();
      const first = hotInspection(plan, { record: { clientRef: 'tablet-3:0001' } });
      const second = hotInspection(plan);
      const third = hotInspection(plan);
      await store(first, second, third);
      expect((await repo.getInspectionByClientRef('tablet-3:0001'))?.id).toBe(first.id);
      expect(await repo.getInspectionByClientRef('tablet-3:0002')).toBeNull();
      // Entries saved without a key are never matched by an empty key.
      expect(second.clientRef).toBe('');
      expect(await repo.getInspectionByClientRef('')).toBeNull();
    });

    it('refuses an entry whose id, record number or browser key is already stored', async () => {
      const plan = await campaign();
      const stored = hotInspection(plan, { record: { clientRef: 'tablet-3:0001' } });
      await store(stored);
      const clashes: Array<[Partial<Inspection>, string]> = [
        [{ id: stored.id }, stored.id],
        [{ recordNo: stored.recordNo }, stored.recordNo],
        [{ clientRef: 'tablet-3:0001' }, 'tablet-3:0001'],
      ];
      for (const [overrides, key] of clashes) {
        const error = await repo.insertInspection(hotInspection(plan, { record: overrides })).catch((e: unknown) => e);
        expect(error).toBeInstanceOf(DuplicateError);
        expect(error).toMatchObject({ kind: 'inspection', key });
      }
      expect(await repo.findInspections({})).toHaveLength(1);
      expect((await repo.stats()).pieces).toBe(1);
    });

    it('lists the newest entry first; entries saved at the same moment by record number, highest first', async () => {
      const plan = await campaign();
      const same = at(100);
      const a = hotInspection(plan, { record: { recordNo: 'HS-000002', savedAt: same } });
      const b = finalInspection(plan, { record: { recordNo: 'FI-000009', savedAt: same } });
      const c = hotInspection(plan, { record: { recordNo: 'HS-000010', savedAt: same } });
      const newest = finalInspection(plan, { record: { recordNo: 'FI-000001', savedAt: at(101) } });
      const oldest = hotInspection(plan, { record: { recordNo: 'HS-000999', savedAt: at(99.5) } });
      await store(a, b, c, newest, oldest);
      expect(ids(await repo.findInspections({}))).toEqual(ids([newest, c, a, b, oldest]));
      expect(ids(await repo.findInspections({ limit: 2 }))).toEqual(ids([newest, c]));
      expect(ids(await repo.findInspections({ limit: 0 }))).toHaveLength(5);
    });

    describe('filters', () => {
      let plan: Plan;
      let other: Plan;
      let r: Record<'hot' | 'issue' | 'acked' | 'final' | 'totals' | 'elsewhere', Inspection>;
      const found = async (query: Parameters<Repo['findInspections']>[0]) => ids(await repo.findInspections(query));

      beforeEach(async () => {
        plan = await campaign({ planNo: 'RP-2026-101' });
        other = await campaign({ planNo: 'RP-2026-077', date: '2026-12-08' });
        const hot = hotInspection(plan, { record: { savedAt: at(1), reportNo: 'PR-0101' } });
        const issue = hotIssue(plan, {
          input: { bloom: 'BL-0008', reportNo: 'PR-0102' },
          record: { savedAt: at(2), shift: 'B' },
        });
        const acked = hotIssue(other, {
          input: { bloom: 'BL-0300', heat: 'H_100%', date: '2026-12-08', reportNo: 'PR-0090' },
          record: { savedAt: at(3), alertStatus: 'acknowledged', ackByName: 'Salim Al Balushi', ackAt: at(4) },
        });
        await store(hot, issue, acked);
        const final = finalInspection(plan, { alerts: [issue], record: { savedAt: at(5) } });
        const totals = totalsInspection(plan, { record: { savedAt: at(6) } });
        const elsewhere = finalInspection(other, {
          input: { date: '2026-12-09', bundle: 'bdl-900', bloom: '' },
          record: { savedAt: at(7), section: 'HEA 200', grade: 'S355J2', shift: 'C', heat: 'H24990' },
        });
        await store(final, totals, elsewhere);
        r = { hot, issue, acked, final, totals, elsewhere };
      });

      it('by stage, campaign, section, grade and shift', async () => {
        expect(await found({ stage: 'hot' })).toEqual(ids([r.acked, r.issue, r.hot]));
        expect(await found({ stage: 'final' })).toEqual(ids([r.elsewhere, r.totals, r.final]));
        expect(await found({ planNo: ' rp-2026-101 ' })).toEqual(ids([r.totals, r.final, r.issue, r.hot]));
        expect(await found({ planNo: 'RP-2026' })).toEqual([]);
        expect(await found({ section: 'HEA 200' })).toEqual([r.elsewhere.id]);
        expect(await found({ section: 'hea 200' })).toEqual([]);
        expect(await found({ grade: 'S275JR' })).toEqual(ids([r.totals, r.final, r.acked, r.issue, r.hot]));
        expect(await found({ shift: 'B' })).toEqual(ids([r.totals, r.issue]));
        expect(await found({ stage: 'hot', planNo: 'RP-2026-101', shift: 'A' })).toEqual([r.hot.id]);
      });

      it('by inspection date, both ends included', async () => {
        expect(await found({ from: '2026-12-10' })).toEqual(ids([r.totals, r.final, r.issue, r.hot]));
        expect(await found({ to: '2026-12-09' })).toEqual(ids([r.elsewhere, r.acked]));
        expect(await found({ from: '2026-12-09', to: '2026-12-10' })).toEqual(
          ids([r.elsewhere, r.final, r.issue, r.hot]),
        );
        expect(await found({ from: '2026-12-11', to: '2026-12-11' })).toEqual([r.totals.id]);
        expect(await found({ from: '2027-01-01' })).toEqual([]);
      });

      it('by ids, alert flag and alert status', async () => {
        expect(await found({ ids: [r.hot.id, r.totals.id, 'no-such-id'] })).toEqual(ids([r.totals, r.hot]));
        expect(await found({ ids: [] })).toEqual([]);
        expect(await found({ hasIssue: true })).toEqual(ids([r.acked, r.issue]));
        expect(await found({ hasIssue: false })).toEqual(ids([r.elsewhere, r.totals, r.final, r.hot]));
        expect(await found({ alertStatuses: ['open', 'acknowledged'] })).toEqual(ids([r.acked, r.issue]));
        expect(await found({ alertStatuses: ['open'] })).toEqual([r.issue.id]);
        expect(await found({ alertStatuses: [] })).toEqual([]);
        expect(await found({ stage: 'hot', hasIssue: true, alertStatuses: ['open', 'acknowledged'], limit: 1 })).toEqual([
          r.acked.id,
        ]);
      });

      it('final entries that cross-checked a hot-saw alert', async () => {
        expect(await found({ crossChecked: r.issue.id })).toEqual([r.final.id]);
        expect(await found({ crossChecked: r.hot.id })).toEqual([]);
      });

      it('by traceability search over record, report, plan, heat, bloom, bundle, section, piece and bar', async () => {
        expect(await found({ text: r.issue.recordNo.toLowerCase() })).toEqual([r.issue.id]);
        expect(await found({ text: 'pr-010' })).toEqual(ids([r.issue, r.hot]));
        expect(await found({ text: 'RP-2026-077' })).toEqual(ids([r.elsewhere, r.acked]));
        expect(await found({ text: 'h24871' })).toEqual(ids([r.totals, r.final, r.issue, r.hot]));
        expect(await found({ text: 'BL-0008' })).toEqual([r.issue.id]);
        expect(await found({ text: 'BDL-9' })).toEqual([r.elsewhere.id]);
        expect(await found({ text: ' hea 2 ' })).toEqual([r.elsewhere.id]);
        expect(await found({ text: 'p-002' })).toEqual(ids([r.elsewhere, r.final]));
        expect(await found({ text: 'bar-0007-b' })).toEqual(ids([r.elsewhere, r.final]));
        expect(await found({ text: 'HS-S-01' })).toEqual(ids([r.acked, r.issue, r.hot]));
        expect(await found({ text: r.totals.id.toUpperCase() })).toEqual([r.totals.id]);
        expect(await found({ text: 'no such thing' })).toEqual([]);
        expect(await found({ text: '   ' })).toHaveLength(6);
        expect(await found({ text: 'bar-0007', stage: 'final', planNo: 'RP-2026-101' })).toEqual([r.final.id]);
      });

      it('treats % and _ in a search as ordinary characters', async () => {
        expect(await found({ text: '_100%' })).toEqual([r.acked.id]);
        expect(await found({ text: '%' })).toEqual([r.acked.id]);
        expect(await found({ text: 'H_1' })).toEqual([r.acked.id]);
        expect(await found({ text: 'H_4' })).toEqual([]);
        expect(await found({ text: '\\' })).toEqual([]);
      });
    });

    it('changes follow-up fields of one entry and nothing else', async () => {
      const plan = await campaign();
      const issue = hotIssue(plan);
      const untouched = hotIssue(plan);
      await store(issue, untouched);
      await repo.updateInspection(issue.id, {
        alertStatus: 'acknowledged',
        ackByName: 'Salim Al Balushi',
        ackAt: at(30),
        ackNote: 'Roll gap corrected',
      });
      await repo.updateInspection(issue.id, {
        alertStatus: 'closed',
        closedByName: 'Deepa Nair',
        closedAt: at(50),
        closeNote: 'Next sample within limits',
        reviewStatus: 'reviewed',
        reviewedByName: 'Fatma Al Hinai',
        reviewedAt: at(70),
        reviewNote: '',
        correctionCount: 2,
        hasIssue: false,
        issueText: '',
      });
      await repo.updateInspection(issue.id, {});
      await repo.updateInspection('no-such-id', { reviewNote: 'nobody home' });
      expect(plain(await repo.getInspection(issue.id))).toStrictEqual(
        plain({
          ...issue,
          alertStatus: 'closed',
          ackByName: 'Salim Al Balushi',
          ackAt: at(30),
          ackNote: 'Roll gap corrected',
          closedByName: 'Deepa Nair',
          closedAt: at(50),
          closeNote: 'Next sample within limits',
          reviewStatus: 'reviewed',
          reviewedByName: 'Fatma Al Hinai',
          reviewedAt: at(70),
          reviewNote: '',
          correctionCount: 2,
          hasIssue: false,
          issueText: '',
        }),
      );
      expect(plain(await repo.getInspection(untouched.id))).toStrictEqual(plain(untouched));
      // A timestamp can be cleared again.
      await repo.updateInspection(issue.id, { ackAt: null, alertStatus: 'open' });
      expect((await repo.getInspection(issue.id))?.ackAt).toBeNull();
    });

    it('corrects the decision of one piece', async () => {
      const plan = await campaign();
      const final = finalInspection(plan);
      await store(final);
      const [first, second] = final.pieces;
      await repo.updatePiece(final.id, second.pk, {
        decision: 'Non Prime',
        reason: 'Section height outside limits',
        remarks: 'Concession refused',
        originalDecision: 'Refinish',
      });
      await repo.updatePiece(final.id, 'no-such-piece', { decision: 'Hold', reason: '', remarks: '', originalDecision: 'Prime' });
      await repo.updatePiece('no-such-id', first.pk, { decision: 'Hold', reason: '', remarks: '', originalDecision: 'Prime' });
      const read = (await repo.getInspection(final.id))!;
      expect(plain(read.pieces[0])).toStrictEqual(plain(first));
      expect(plain(read.pieces[1])).toStrictEqual(
        plain({
          ...second,
          decision: 'Non Prime',
          reason: 'Section height outside limits',
          remarks: 'Concession refused',
          originalDecision: 'Refinish',
        }),
      );
    });

    it('replaces the totals by decision and the piece total with them', async () => {
      const plan = await campaign();
      const totals = totalsInspection(plan);
      const detail = finalInspection(plan);
      await store(totals, detail);
      const counts = [
        { pk: uid('count'), decision: 'Prime', bundles: 4, pieces: 200, remarks: '', defect: null, originalDecision: null },
        {
          pk: uid('count'),
          decision: 'Non Prime',
          bundles: 2,
          pieces: 42,
          remarks: 'Regraded after re-measurement',
          defect: { id: 'sweep', name: 'Sweep', unit: 'mm', value: null },
          originalDecision: 'Refinish',
        },
      ];
      await repo.replaceCounts(totals.id, counts);
      await repo.replaceCounts('no-such-id', counts);
      expect(plain(await repo.getInspection(totals.id))).toStrictEqual(plain({ ...totals, counts, total: 242 }));
      // An entry made piece by piece has no totals until some are stored.
      expect((await repo.getInspection(detail.id))?.counts).toBeNull();
      await repo.replaceCounts(detail.id, []);
      expect(plain(await repo.getInspection(detail.id))).toStrictEqual(plain({ ...detail, counts: [], total: 0 }));
    });

    it('lists the decision corrections of an entry, oldest first', async () => {
      const plan = await campaign();
      const final = finalInspection(plan);
      const totals = totalsInspection(plan);
      await store(final, totals);
      const first = makeCorrection(final, { correctedAt: at(200) });
      const elsewhere = makeCorrection(totals, {
        piecePk: null,
        countPk: totals.counts![0].pk,
        target: 'Totals by decision',
        oldDecision: 'Prime 5 bundles / 220 pieces',
        newDecision: 'Prime 4 bundles / 200 pieces',
      });
      // Stored later with an earlier time: the order is the order of storing.
      const second = makeCorrection(final, { piecePk: final.pieces[1].pk, correctedAt: at(150) });
      for (const correction of [first, elsewhere, second]) await repo.insertCorrection(correction);
      expect(plain(await repo.listCorrections(final.id))).toStrictEqual(plain([first, second]));
      expect(plain(await repo.listCorrections(totals.id))).toStrictEqual(plain([elsewhere]));
      expect(await repo.listCorrections('no-such-id')).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- audit log

  describe('audit log', () => {
    it('returns the newest entries first, a page at a time, with the total', async () => {
      const entries = [1, 2, 3, 4, 5].map((n) => makeAudit({ at: at(n), summary: `Change ${n}` }));
      // Stored last but dated first: the log is ordered as written.
      const backdated = makeAudit({ at: at(0), summary: 'Clock was adjusted' });
      for (const entry of [...entries, backdated]) await repo.insertAudit(entry);
      const first = await repo.findAudit({ limit: 4, offset: 0 });
      expect(first.total).toBe(6);
      expect(ids(first.rows)).toEqual(ids([backdated, entries[4], entries[3], entries[2]]));
      const second = await repo.findAudit({ limit: 4, offset: 4 });
      expect(second.total).toBe(6);
      expect(ids(second.rows)).toEqual(ids([entries[1], entries[0]]));
      expect((await repo.findAudit({ limit: 4, offset: 40 })).rows).toEqual([]);
      expect(await repo.findAudit({ limit: 0, offset: 0 })).toEqual({ rows: [], total: 6 });
    });

    it('keeps previous and updated values, also when there are none', async () => {
      const full = makeAudit({
        before: { status: 'draft', checks: [{ name: 'Section depth', min: 198, max: null }], nested: { a: [1, 2, { b: null }] } },
        after: { status: 'approved', note: 'Ünïcode “quotes” and \\ backslash' },
      });
      const bare = makeAudit({ userId: null, username: 'ghost', userName: '', role: '', action: 'login_failed', before: null, after: null });
      await repo.insertAudit(full);
      await repo.insertAudit(bare);
      const { rows } = await repo.findAudit({ limit: 10, offset: 0 });
      expect(plain(rows)).toStrictEqual(plain([bare, full]));
    });

    it('filters by user, action, kind of record, text and time', async () => {
      const login = makeAudit({ at: at(10), action: 'login', entityType: 'session', entityId: 's-1', entityLabel: 'fatma', summary: 'Signed in' });
      const plan = makeAudit({ at: at(20), username: 'salim', userName: 'Salim Al Balushi', role: 'production', entityId: 'plan-77', entityLabel: 'RP-2026-077', summary: 'Changed blooms' });
      const limit = makeAudit({ at: at(30), action: 'approve', entityType: 'limit_set', entityId: 'limits_9', entityLabel: 'LS-0004 v2 · IPE 200', summary: 'Approved limits for IPE 200 (100%)' });
      const other = makeAudit({ at: at(40), username: 'deepa', userName: 'Deepa Nair', role: 'inspector', action: 'create', entityType: 'inspection', entityId: 'insp-5', entityLabel: 'HS-000005', summary: 'Saved hot-saw profile check' });
      for (const entry of [login, plan, limit, other]) await repo.insertAudit(entry);
      const found = async (query: Partial<Parameters<Repo['findAudit']>[0]>) => {
        const result = await repo.findAudit({ limit: 50, offset: 0, ...query });
        expect(result.total).toBe(result.rows.length);
        return ids(result.rows);
      };
      expect(await found({ user: 'FATMA' })).toEqual(ids([limit, login]));
      expect(await found({ user: 'al balushi' })).toEqual([plan.id]);
      expect(await found({ user: ' deepa ' })).toEqual([other.id]);
      expect(await found({ action: 'approve' })).toEqual([limit.id]);
      expect(await found({ entityType: 'plan' })).toEqual([plan.id]);
      expect(await found({ text: 'rp-2026' })).toEqual([plan.id]);
      expect(await found({ text: 'INSP-5' })).toEqual([other.id]);
      expect(await found({ text: 'approved limits' })).toEqual([limit.id]);
      expect(await found({ text: '100%' })).toEqual([limit.id]);
      expect(await found({ text: '_' })).toEqual([limit.id]);
      expect(await found({ from: at(20), to: at(30) })).toEqual(ids([limit, plan]));
      expect(await found({ from: at(30.001) })).toEqual([other.id]);
      expect(await found({ to: at(10) })).toEqual([login.id]);
      expect(await found({ user: 'fatma', action: 'login', from: at(5) })).toEqual([login.id]);
      expect(await found({ user: 'fatma', entityType: 'inspection' })).toEqual([]);
    });
  });

  // ---------------------------------------------------------------- sessions and sign-in attempts

  describe('sessions', () => {
    it('finds a session by the hash of its token and records activity', async () => {
      const user = makeUser();
      await repo.insert('user', user);
      const session = makeSession(user.id);
      await repo.insertSession(session);
      expect(plain(await repo.getSessionByTokenHash(session.tokenHash))).toStrictEqual(plain(session));
      expect(await repo.getSessionByTokenHash('unknown-hash')).toBeNull();
      await repo.touchSession(session.id, at(42));
      await repo.touchSession('no-such-id', at(42));
      expect(plain(await repo.getSessionByTokenHash(session.tokenHash))).toStrictEqual(
        plain({ ...session, lastSeenAt: at(42) }),
      );
    });

    it('ends one session, or all sessions of a user except the current one', async () => {
      const [user, colleague] = [makeUser(), makeUser()];
      await repo.insert('user', user);
      await repo.insert('user', colleague);
      const [current, tablet, office] = [makeSession(user.id), makeSession(user.id), makeSession(user.id)];
      const theirs = makeSession(colleague.id);
      for (const session of [current, tablet, office, theirs]) await repo.insertSession(session);
      const revokedAt = async (session: { tokenHash: string }) =>
        (await repo.getSessionByTokenHash(session.tokenHash))?.revokedAt;

      await repo.revokeSessions({ id: tablet.id }, at(10));
      expect(await revokedAt(tablet)).toBe(at(10));
      expect(await revokedAt(current)).toBeNull();

      await repo.revokeSessions({ userId: user.id, exceptId: current.id }, at(20));
      expect(await revokedAt(office)).toBe(at(20));
      expect(await revokedAt(current)).toBeNull();
      // Already ended: the first time stands.
      expect(await revokedAt(tablet)).toBe(at(10));
      expect(await revokedAt(theirs)).toBeNull();

      await repo.revokeSessions({}, at(25));
      expect(await revokedAt(current)).toBeNull();
      expect(await revokedAt(theirs)).toBeNull();

      await repo.revokeSessions({ userId: user.id }, at(30));
      expect(await revokedAt(current)).toBe(at(30));
      expect(await revokedAt(theirs)).toBeNull();
    });

    it('clears out sessions that expired or were ended before a given time', async () => {
      const user = makeUser();
      await repo.insert('user', user);
      const expired = makeSession(user.id, { expiresAt: at(50) });
      const ended = makeSession(user.id, { revokedAt: at(40) });
      const endedLately = makeSession(user.id, { revokedAt: at(70) });
      const live = makeSession(user.id, { expiresAt: at(600) });
      for (const session of [expired, ended, endedLately, live]) await repo.insertSession(session);
      await repo.purgeSessions(at(60));
      const present = async (session: { tokenHash: string }) => (await repo.getSessionByTokenHash(session.tokenHash)) !== null;
      expect([await present(expired), await present(ended), await present(endedLately), await present(live)]).toEqual([
        false,
        false,
        true,
        true,
      ]);
    });

    it('counts failed sign-ins per device address since a given time', async () => {
      const attempt = (minutes: number, ip: string, success: boolean) =>
        repo.insertLoginAttempt({ at: at(minutes), username: 'deepa', ip, success });
      await attempt(1, '10.0.0.7', false);
      await attempt(5, '10.0.0.7', false);
      await attempt(6, '10.0.0.7', true);
      await attempt(7, '10.0.0.8', false);
      await attempt(9, '10.0.0.7', false);
      expect(await repo.countFailedLogins('10.0.0.7', at(0))).toBe(3);
      expect(await repo.countFailedLogins('10.0.0.7', at(5))).toBe(2);
      expect(await repo.countFailedLogins('10.0.0.7', at(5.001))).toBe(1);
      expect(await repo.countFailedLogins('10.0.0.8', at(0))).toBe(1);
      expect(await repo.countFailedLogins('10.0.0.9', at(0))).toBe(0);
      await repo.purgeLoginAttempts(at(5));
      expect(await repo.countFailedLogins('10.0.0.7', at(0))).toBe(2);
      expect(await repo.countFailedLogins('10.0.0.8', at(0))).toBe(1);
    });
  });

  // ---------------------------------------------------------------- backups and statistics

  describe('backups and statistics', () => {
    it('lists backup runs, the latest first', async () => {
      const first = makeBackup({ startedAt: at(0), finishedAt: at(3) });
      const failed = makeBackup({ startedAt: at(1440), finishedAt: at(1441), status: 'failed', sizeBytes: null, message: 'disk full' });
      const running = makeBackup({ startedAt: at(2880), finishedAt: null, status: 'running', sizeBytes: null });
      for (const run of [failed, first, running]) await repo.insertBackupRun(run);
      expect(plain(await repo.listBackupRuns(10))).toStrictEqual(plain([running, failed, first]));
      expect(ids(await repo.listBackupRuns(2))).toEqual(ids([running, failed]));
      expect(await repo.listBackupRuns(0)).toEqual([]);
    });

    it('counts what is stored', async () => {
      const empty = await repo.stats();
      expect(empty).toMatchObject({ users: 0, sections: 0, plans: 0, inspections: 0, pieces: 0, measurements: 0, auditEntries: 0 });
      await repo.insert('user', makeUser());
      await repo.insert('section', makeSection());
      await repo.insert('section', makeSection());
      const plan = await campaign();
      const hot = hotInspection(plan);
      const final = finalInspection(plan);
      const totals = totalsInspection(plan);
      await store(hot, final, totals);
      await repo.insertAudit(makeAudit());
      const stats = await repo.stats();
      expect(stats).toMatchObject({
        users: 1,
        sections: 2,
        plans: 1,
        inspections: 3,
        pieces: 3,
        measurements: hot.pieces[0].measurements.length + final.pieces[0].measurements.length * 2,
        auditEntries: 1,
      });
      if (name === 'postgres') expect(stats.databaseBytes).toBeGreaterThan(1_000_000);
      else expect(stats.databaseBytes).toBeNull();
    });
  });

  // ---------------------------------------------------------------- transactions

  describe('transactions', () => {
    it('keeps every write when the work succeeds', async () => {
      const plan = makePlan();
      const result = await repo.transaction(async (tx) => {
        await tx.insert('plan', plan);
        await tx.insertInspection(hotInspection(plan));
        await tx.insertAudit(makeAudit());
        return tx.nextNumber('inspection_hot');
      });
      expect(result).toBe(1);
      expect(await repo.get('plan', plan.id)).not.toBeNull();
      expect(await repo.findInspections({})).toHaveLength(1);
      expect((await repo.findAudit({ limit: 10, offset: 0 })).total).toBe(1);
      expect(await repo.nextNumber('inspection_hot')).toBe(2);
    });

    it('keeps nothing when the work fails, and passes the error on', async () => {
      const kept = await campaign();
      await repo.saveSettings(DEFAULT_SETTINGS);
      expect(await repo.nextNumber('inspection_hot')).toBe(1);
      const user = makeUser();
      const plan = makePlan();
      const failure = new Error('the save was interrupted');
      await expect(
        repo.transaction(async (tx) => {
          await tx.insert('user', user);
          await tx.insert('plan', plan);
          await tx.update('plan', { ...kept, remarks: 'changed inside', version: 2 }, 1);
          await tx.insertInspection(hotInspection(kept));
          await tx.insertAudit(makeAudit());
          await tx.insertSession(makeSession(user.id));
          await tx.saveSettings({ ...DEFAULT_SETTINGS, shifts: ['X'] });
          await tx.nextNumber('inspection_hot');
          // Inside the transaction its own writes are visible.
          expect((await tx.get('plan', kept.id))?.remarks).toBe('changed inside');
          expect(await tx.findInspections({})).toHaveLength(1);
          throw failure;
        }),
      ).rejects.toBe(failure);
      expect(await repo.get('user', user.id)).toBeNull();
      expect(await repo.get('plan', plan.id)).toBeNull();
      expect(plain(await repo.get('plan', kept.id))).toStrictEqual(plain(kept));
      expect(await repo.findInspections({})).toEqual([]);
      expect((await repo.findAudit({ limit: 10, offset: 0 })).total).toBe(0);
      expect(await repo.loadSettings()).toEqual(DEFAULT_SETTINGS);
      expect(await repo.nextNumber('inspection_hot')).toBe(2);
    });

    it('treats a transaction inside a transaction as part of the outer one', async () => {
      const [outer, inner, after] = [makePlan(), makePlan(), makePlan()];
      await expect(
        repo.transaction(async (tx) => {
          await tx.insert('plan', outer);
          await tx.transaction(async (nested) => {
            await nested.insert('plan', inner);
          });
          throw new Error('outer work failed');
        }),
      ).rejects.toThrow('outer work failed');
      expect(await repo.list('plan')).toEqual([]);

      await repo.transaction(async (tx) => {
        await tx.insert('plan', outer);
        await tx
          .transaction(async (nested) => {
            await nested.insert('plan', inner);
            throw new Error('inner work failed');
          })
          .catch(() => undefined);
        await tx.insert('plan', after);
      });
      expect(ids(await repo.list('plan'))).toEqual(ids([outer, inner, after]));
    });

    it('carries on after a duplicate is refused inside a transaction', async () => {
      const existing = await campaign({ planNo: 'RP-2026-101' });
      const second = await campaign({ planNo: 'RP-2026-102' });
      const added = makePlan({ planNo: 'RP-2026-103' });
      const user = makeUser();
      await repo.insert('user', user);
      const stored = hotInspection(existing, { record: { clientRef: 'tablet-3:0001' } });
      await store(stored);

      await repo.transaction(async (tx) => {
        await expect(tx.insert('plan', makePlan({ planNo: 'rp-2026-101' }))).rejects.toBeInstanceOf(DuplicateError);
        await expect(
          tx.update('plan', { ...second, planNo: 'RP-2026-101', version: 2 }, 1),
        ).rejects.toBeInstanceOf(DuplicateError);
        await expect(tx.insert('user', makeUser({ username: user.username.toUpperCase() }))).rejects.toBeInstanceOf(
          DuplicateError,
        );
        await expect(
          tx.insertInspection(hotInspection(existing, { record: { clientRef: 'tablet-3:0001' } })),
        ).rejects.toBeInstanceOf(DuplicateError);
        await tx.insert('plan', added);
        expect(await tx.update('plan', { ...second, remarks: 'still editable', version: 2 }, 1)).toBe(true);
      });
      expect(ids(await repo.list('plan'))).toEqual(ids([existing, second, added]));
      expect((await repo.get('plan', second.id))?.remarks).toBe('still editable');
      expect(await repo.findInspections({})).toHaveLength(1);
    });

    it('runs calls made side by side inside a transaction, and rolls them back together', async () => {
      const plans = [makePlan(), makePlan(), makePlan()];
      const numbers = await repo.transaction(async (tx) => {
        const [, , , a, b] = await Promise.all([
          tx.insert('plan', plans[0]),
          tx.insert('plan', plans[1]),
          tx.insert('plan', plans[2]),
          tx.nextNumber('limit_set'),
          tx.nextNumber('limit_set'),
        ]);
        const [listed, found] = await Promise.all([tx.list('plan'), tx.findPlans({})]);
        expect(listed).toHaveLength(3);
        expect(found).toHaveLength(3);
        return [a, b].sort();
      });
      expect(numbers).toEqual([1, 2]);
      expect(await repo.list('plan')).toHaveLength(3);

      await expect(
        repo.transaction(async (tx) => {
          await Promise.all(plans.map((plan) => tx.remove('plan', plan.id)));
          expect(await tx.list('plan')).toEqual([]);
          throw new Error('changed my mind');
        }),
      ).rejects.toThrow('changed my mind');
      expect(await repo.list('plan')).toHaveLength(3);
    });

    it('includes calls made on the repository itself while a transaction is open', async () => {
      const [viaHandle, direct] = [makePlan(), makePlan()];
      await expect(
        repo.transaction(async (tx) => {
          await tx.insert('plan', viaHandle);
          // Not through `tx`, but still inside the transaction.
          await repo.insert('plan', direct);
          expect(await repo.list('plan')).toHaveLength(2);
          throw new Error('rolled back');
        }),
      ).rejects.toThrow('rolled back');
      expect(await repo.list('plan')).toEqual([]);
    });

    it('can be used again after a failed transaction', async () => {
      await repo.transaction(async () => {
        throw new Error('first attempt');
      }).catch(() => undefined);
      const plan = makePlan();
      await repo.transaction(async (tx) => {
        await tx.insert('plan', plan);
      });
      expect(ids(await repo.list('plan'))).toEqual([plan.id]);
    });
  });
});

// ------------------------------------------------------------------ PostgreSQL only

describe.runIf(PG_ENABLED)('PostgreSQL adapter', () => {
  let repo: Repo;
  beforeEach(async () => {
    repo = await freshPgRepo();
  });

  const rejection = async (work: Promise<unknown>): Promise<{ message: string; code?: string }> =>
    work.then(
      () => ({ message: 'no error' }),
      (error) => error,
    );

  it('applies each migration once', async () => {
    const pool = testPool();
    expect(await pendingMigrations(pool)).toEqual([]);
    expect(await migrate(pool, { appRole: TEST_APP_ROLE })).toEqual([]);
    const applied = await pool.query('select id from schema_migration order by id');
    expect(applied.rows.map((row) => row.id)).toContain('0001_initial');
    // Several processes starting together do not collide.
    const together = [1, 2, 3].map(() => migrate(pool, { appRole: TEST_APP_ROLE }));
    expect(await Promise.all(together)).toEqual([[], [], []]);
  });

  it('never changes or removes audit log entries', async () => {
    const pool = testPool();
    await repo.insertAudit(makeAudit());
    for (const statement of [
      `update audit_log set summary = 'tampered'`,
      'delete from audit_log',
      'truncate table audit_log',
    ]) {
      expect((await rejection(pool.query(statement))).message).toMatch(/append-only/);
    }
    expect((await repo.findAudit({ limit: 10, offset: 0 })).rows[0].summary).toBe('Changed remarks');
  });

  it('lets the application role read and write rows, but only add to the audit log', async () => {
    const owner = testPool();
    const exists = await owner.query('select 1 from pg_roles where rolname = $1', [TEST_APP_ROLE]);
    if (!exists.rows.length) return; // Role not created on this machine: nothing to check.
    const app = createPool(testUrlAs(TEST_APP_ROLE, TEST_APP_ROLE), { allowExitOnIdle: true, max: 2 });
    try {
      const appRepo = createPgRepo(app);
      const plan = makePlan();
      await appRepo.insert('plan', plan);
      await appRepo.insertInspection(hotInspection(plan));
      await appRepo.insertAudit(makeAudit());
      expect(await appRepo.nextNumber('inspection_hot')).toBe(1);
      expect((await appRepo.findAudit({ limit: 10, offset: 0 })).total).toBe(1);
      await appRepo.remove('plan', makePlan().id);
      for (const statement of [
        `update audit_log set summary = 'tampered'`,
        'delete from audit_log',
        'truncate table audit_log',
        'alter table audit_log disable trigger user',
        'drop table audit_log',
        'create table scratch (id int)',
        `insert into schema_migration (id) values ('9999_fake')`,
      ]) {
        expect((await rejection(app.query(statement))).code, statement).toBe('42501');
      }
      // With nothing to apply, starting up as the application role is fine.
      expect(await migrate(app, { appRole: TEST_APP_ROLE })).toEqual([]);
    } finally {
      await app.end();
    }
  });

  it('links an entry to its plan line and to the QC limit set version it was judged against', async () => {
    const pool = testPool();
    const plan = makePlan();
    await repo.insert('plan', plan);
    const set = makeLimitSet({ status: 'approved' });
    await repo.insert('limitSet', set);
    const standard = hotInspection(plan);
    const custom = finalInspection(plan, {
      record: {
        limits: { id: set.id, source: 'qc', standard: set.standard, revision: set.revision, clause: set.clause, verified: 'Fatma Al Hinai', code: set.code, versionNo: 1 },
      },
    });
    await repo.insertInspection(standard);
    await repo.insertInspection(custom);
    const rows = await pool.query('select id, plan_id, plan_line_id, limit_set_id from inspection order by seq');
    expect(rows.rows).toEqual([
      { id: standard.id, plan_id: plan.id, plan_line_id: plan.lines[0].id, limit_set_id: null },
      { id: custom.id, plan_id: plan.id, plan_line_id: plan.lines[0].id, limit_set_id: set.id },
    ]);
    // Readings are stored as numbers too, for queries and BI tools.
    const depth = await pool.query(
      `select actual, actual_value, nominal, min_value, max_value from measurement
       where inspection_id = $1 and name = 'Section depth'`,
      [standard.id],
    );
    expect(depth.rows).toEqual([{ actual: '200.4', actual_value: 200.4, nominal: 200, min_value: 198, max_value: 204 }]);
    // A plan or limit set that entries refer to cannot be deleted from under them.
    expect((await rejection(repo.remove('plan', plan.id))).code).toBe('23503');
    expect((await rejection(repo.remove('limitSet', set.id))).code).toBe('23503');
  });

  it('gives every concurrent save its own running number', async () => {
    const numbers = await Promise.all(
      Array.from({ length: 24 }, () => repo.transaction((tx) => tx.nextNumber('inspection_final'))),
    );
    expect([...numbers].sort((a, b) => a - b)).toEqual(Array.from({ length: 24 }, (_unused, i) => i + 1));
  });

  it('keeps two concurrent edits of the same record apart: one wins, one is stale', async () => {
    const plan = makePlan();
    await repo.insert('plan', plan);
    const results = await Promise.all([
      repo.update('plan', { ...plan, remarks: 'first editor', version: 2 }, 1),
      repo.update('plan', { ...plan, remarks: 'second editor', version: 2 }, 1),
    ]);
    expect(results.filter(Boolean)).toHaveLength(1);
    expect((await repo.get('plan', plan.id))?.version).toBe(2);
  });

  it('stores text with characters PostgreSQL cannot hold by leaving them out', async () => {
    const plan = makePlan({ remarks: 'before\u0000after' });
    await repo.insert('plan', plan);
    expect((await repo.get('plan', plan.id))?.remarks).toBe('beforeafter');
    await repo.insertAudit(makeAudit({ after: { note: 'a\u0000b' } }));
    expect((await repo.findAudit({ limit: 1, offset: 0 })).rows[0].after).toEqual({ note: 'ab' });
  });
});
