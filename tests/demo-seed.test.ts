import { describe, expect, it } from 'vitest';
import { createApi } from '@/core/api';
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from '@/core/demo-seed';
import { createMemoryRepo } from '@/core/memory-repo';
import { ROLES } from '@/domain/permissions';
import { testPlatform } from './helpers/app';

describe('demonstration data', () => {
  it('is created through the services, once, and covers every user level', async () => {
    const repo = createMemoryRepo();
    const platform = testPlatform('2026-12-10T08:30:00.000Z');

    expect(await seedDemo(repo, platform)).toBe(true);
    expect(await seedDemo(repo, platform)).toBe(false);

    const users = await repo.list('user');
    expect(users.map((u) => u.username).sort()).toEqual(DEMO_USERS.map((u) => u.username).sort());
    expect(new Set(users.map((u) => u.role))).toEqual(new Set(ROLES));

    const plans = await repo.findPlans({});
    expect(plans.map((p) => `${p.planNo}:${p.status}`).sort()).toEqual([
      'RP-2026-048:completed',
      'RP-2026-049:rolling',
      'RP-2026-050:rolling',
      'RP-2026-051:planned',
    ]);

    const sets = await repo.list('limitSet');
    expect(sets.map((s) => s.status).sort()).toEqual(['approved', 'pending']);

    const records = await repo.findInspections({});
    expect(records.length).toBeGreaterThanOrEqual(15);
    const alerts = records.filter((r) => r.hasIssue && r.stage === 'hot').map((r) => r.alertStatus);
    expect(alerts.sort()).toEqual(['acknowledged', 'closed', 'open']);
    expect(records.some((r) => r.correctionCount > 0)).toBe(true);
    expect(records.some((r) => r.reviewStatus === 'reviewed')).toBe(true);

    // Nothing is dated in the future, and every write left an audit entry.
    const now = platform.now().toISOString();
    expect(records.every((r) => r.savedAt <= now)).toBe(true);
    const audit = await repo.findAudit({ limit: 500, offset: 0 });
    expect(audit.total).toBeGreaterThan(records.length);
    expect(audit.rows.every((entry) => entry.at <= now)).toBe(true);
  });

  it('lets each demonstration user sign in', async () => {
    const repo = createMemoryRepo();
    const platform = testPlatform();
    await seedDemo(repo, platform);
    const api = createApi({ repo, platform });
    for (const user of DEMO_USERS) {
      const response = await api.handle({
        method: 'POST',
        path: '/auth/login',
        query: {},
        body: { username: user.username, password: DEMO_PASSWORD },
        token: null,
        ip: '',
        userAgent: 'vitest',
      });
      expect(response.status, user.username).toBe(200);
    }
  });
});
