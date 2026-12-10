/**
 * API tests: the routes, services and access rules, run over the in-memory
 * adapter (`npm run test:pg` runs the same suite over PostgreSQL).
 */
import { beforeEach, describe, expect, it } from 'vitest';
import { ROUTES, mayUse } from '@/core/api';
import { ROLES, can, type Role } from '@/domain/permissions';
import { CSV_HEADERS } from '@/domain/reports';
import type { Inspection, LimitSet, Plan, User } from '@/domain/types';
import {
  IPE200_HOT,
  PASSWORD,
  codeOf,
  finalBody,
  finalPiece,
  hotBody,
  makeApp,
  messageOf,
  planBody,
  type TestApp,
} from './helpers/app';
import { makeTestRepo } from './helpers/repos';

let app: TestApp;
beforeEach(async () => {
  app = await makeApp({ repo: await makeTestRepo() });
});

const ok = <T>(response: { status: number; body?: unknown }): T => {
  expect(response.status, JSON.stringify(response.body)).toBe(200);
  return response.body as T;
};

async function withPlan(): Promise<Plan> {
  return ok<Plan>(await (await app.as('production')).post('/plans', planBody()));
}

describe('sign-in and sessions', () => {
  it('signs in, reports the user and permissions, and signs out', async () => {
    const response = await app.anonymous.post('/auth/login', { username: 'Inspector', password: PASSWORD });
    const me = ok<{ user: User; permissions: Record<string, string> }>(response);
    expect(me.user.username).toBe('inspector');
    expect(me.user).not.toHaveProperty('passwordHash');
    expect(me.permissions.hotInspection).toBe('full');
    expect(me.permissions.users).toBe('none');
    const session = response.session as { token: string };
    const client = app.client(session.token);
    expect((await client.get('/auth/me')).status).toBe(200);
    expect((await client.post('/auth/logout')).session).toBe('clear');
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('tells the sign-in page whether the browser is signed in, without an error', async () => {
    expect(ok<{ signedIn: boolean }>(await app.anonymous.get('/auth/session')).signedIn).toBe(false);
    expect(ok<{ signedIn: boolean }>(await app.client('not-a-session').get('/auth/session')).signedIn).toBe(false);
    const viewer = await app.as('viewer');
    expect(ok<{ signedIn: boolean }>(await viewer.get('/auth/session')).signedIn).toBe(true);
  });

  it('gives the sign-in page the configured names and nothing else', async () => {
    const admin = await app.as('admin');
    const settings = ok<Record<string, unknown>>(await admin.get('/settings'));
    ok(await admin.put('/settings', { ...settings, orgName: 'Test Mill Company', orgUnit: '', appTitle: 'Inspection Desk' }));
    expect(ok(await app.anonymous.get('/auth/session'))).toEqual({
      signedIn: false,
      orgName: 'Test Mill Company',
      orgUnit: '',
      appTitle: 'Inspection Desk',
    });
  });

  it('rejects wrong passwords without saying whether the user exists', async () => {
    const wrong = await app.anonymous.post('/auth/login', { username: 'inspector', password: 'nope' });
    const unknown = await app.anonymous.post('/auth/login', { username: 'nobody', password: 'nope' });
    expect(wrong.status).toBe(401);
    expect(unknown.status).toBe(401);
    expect(messageOf(wrong)).toBe(messageOf(unknown));
  });

  it('locks the account after repeated failures and unlocks after the lockout time', async () => {
    for (let i = 0; i < 5; i += 1) await app.anonymous.post('/auth/login', { username: 'viewer', password: 'bad' });
    const locked = await app.anonymous.post('/auth/login', { username: 'viewer', password: PASSWORD });
    expect(locked.status).toBe(423);
    app.platform.advance(16);
    expect((await app.anonymous.post('/auth/login', { username: 'viewer', password: PASSWORD })).status).toBe(200);
    const log = ok<{ rows: Array<{ action: string }> }>(await (await app.as('admin')).get('/audit', { action: 'lockout' }));
    expect(log.rows).toHaveLength(1);
  });

  it('ends a session after the idle time, and background polling does not keep it alive', async () => {
    const client = await app.as('inspector');
    app.platform.advance(20);
    expect((await client.get('/auth/me')).status).toBe(200); // activity: the idle clock restarts
    app.platform.advance(20);
    const poll = await app.api.handle({ method: 'GET', path: '/auth/me', query: {}, body: null, token: client.token, ip: '', userAgent: '', background: true });
    expect(poll.status).toBe(200);
    app.platform.advance(20);
    const expired = await client.get('/auth/me');
    expect(expired.status).toBe(401);
    expect(codeOf(expired)).toBe('session_expired');
  });

  it('ends a session at its maximum life however active', async () => {
    const client = await app.as('inspector');
    for (let i = 0; i < 36; i += 1) {
      app.platform.advance(20);
      if (i < 35) expect((await client.get('/auth/me')).status).toBe(200);
    }
    expect((await client.get('/auth/me')).status).toBe(401);
  });

  it('enforces the password policy and forces a change after an administrator reset', async () => {
    const admin = await app.as('admin');
    const weak = await admin.post('/users', { username: 'new.inspector', fullName: 'New Inspector', role: 'inspector', password: 'short' });
    expect(weak.status).toBe(400);
    const created = ok<User>(await admin.post('/users', { username: 'new.inspector', fullName: 'New Inspector', role: 'inspector', password: 'Temp-Pass-2026' }));
    expect(created.mustChangePassword).toBe(true);

    const fresh = await app.as('new.inspector', 'Temp-Pass-2026');
    const blocked = await fresh.get('/lookups');
    expect(blocked.status).toBe(403);
    expect(codeOf(blocked)).toBe('password_change_required');
    expect((await fresh.post('/auth/password', { currentPassword: 'Temp-Pass-2026', newPassword: 'Temp-Pass-2026' })).status).toBe(400);
    expect((await fresh.post('/auth/password', { currentPassword: 'Temp-Pass-2026', newPassword: 'new.inspector-ABC-123' })).status).toBe(400);
    ok(await fresh.post('/auth/password', { currentPassword: 'Temp-Pass-2026', newPassword: 'Mill-Floor-7788' }));
    expect((await fresh.get('/lookups')).status).toBe(200);
  });

  it('signs a deactivated user out and refuses further sign-ins', async () => {
    const admin = await app.as('admin');
    const viewer = await app.as('viewer');
    const users = ok<User[]>(await admin.get('/users'));
    const target = users.find((u) => u.username === 'viewer')!;
    ok(await admin.put(`/users/${target.id}`, { active: false, version: target.version }));
    expect((await viewer.get('/auth/me')).status).toBe(401);
    const again = await app.anonymous.post('/auth/login', { username: 'viewer', password: PASSWORD });
    expect(again.status).toBe(403);
    expect(codeOf(again)).toBe('deactivated');
  });

  it('keeps at least one administrator and stops self-demotion', async () => {
    const admin = await app.as('admin');
    const self = ok<User[]>(await admin.get('/users')).find((u) => u.username === 'admin')!;
    expect((await admin.put(`/users/${self.id}`, { role: 'viewer' })).status).toBe(400);
    expect((await admin.put(`/users/${self.id}`, { active: false })).status).toBe(400);
  });
});

describe('access control on every route', () => {
  const placeholder = (path: string) => path.replace(/:id/g, '00000000-0000-0000-0000-000000000000');

  it('refuses every protected route without a session', async () => {
    for (const route of ROUTES.filter((r) => r.access !== 'public')) {
      const response = await app.api.handle({ method: route.method, path: placeholder(route.path), query: {}, body: {}, token: null, ip: '', userAgent: '' });
      expect(response.status, `${route.method} ${route.path}`).toBe(401);
    }
  });

  it('allows each user level exactly the routes its permissions grant', async () => {
    let checked = 0;
    for (const role of ROLES) {
      const client = await app.as(role);
      const user = { role } as User;
      for (const route of ROUTES.filter((r) => r.access !== 'public' && r.path !== '/auth/logout')) {
        const response = await app.api.handle({ method: route.method, path: placeholder(route.path), query: { q: 'zz' }, body: {}, token: client.token, ip: '', userAgent: '' });
        const allowed = mayUse(user, route.access);
        const label = `${role} ${route.method} ${route.path}`;
        if (allowed) expect(response.status, label).not.toBe(403);
        else expect(response.status, label).toBe(403);
        checked += 1;
      }
    }
    expect(checked).toBeGreaterThan(200);
    expect(app.errors).toEqual([]);
  });

  it('matches the permission matrix of the proposal for the key actions', () => {
    const table: Array<[string, Parameters<typeof can>[1], 'view' | 'full', Role[]]> = [
      ['Manage users', 'users', 'full', ['admin']],
      ['Maintain master data', 'masterData', 'full', ['admin', 'qc_manager']],
      ['View master data', 'masterData', 'view', ['admin', 'qc_manager', 'inspector', 'production']],
      ['Approve tolerance limits', 'approveLimits', 'full', ['qc_manager']],
      ['Maintain production plans', 'plans', 'full', ['admin', 'qc_manager', 'production']],
      ['View production plans', 'plans', 'view', ['admin', 'qc_manager', 'inspector', 'production', 'viewer']],
      ['Record in-process inspection', 'hotInspection', 'full', ['qc_manager', 'inspector']],
      ['Record final inspection', 'finalInspection', 'full', ['qc_manager', 'inspector']],
      ['View final inspection', 'finalInspection', 'view', ['admin', 'qc_manager', 'inspector', 'viewer']],
      ['Correct inspection decision', 'correctDecision', 'full', ['qc_manager']],
      ['Give feedback to Production', 'feedback', 'full', ['qc_manager', 'inspector']],
      ['See feedback to Production', 'feedback', 'view', ['qc_manager', 'inspector', 'production']],
      ['Reports and exports', 'reports', 'view', [...ROLES]],
      ['Traceability', 'traceability', 'view', [...ROLES]],
      ['Audit log', 'audit', 'view', ['admin', 'qc_manager']],
    ];
    for (const [label, key, level, allowed] of table) {
      expect(ROLES.filter((role) => can(role, key, level)), label).toEqual(allowed);
    }
  });
});

describe('master data', () => {
  it('starts with the catalogue, the grades and the defects of the prototype', async () => {
    const qc = await app.as('qc_manager');
    expect(ok<unknown[]>(await qc.get('/sections'))).toHaveLength(880);
    expect(ok<unknown[]>(await qc.get('/grades'))).toHaveLength(19);
    expect(ok<unknown[]>(await qc.get('/defects'))).toHaveLength(22);
  });

  it('adds a section with the prototype rules and wording', async () => {
    const qc = await app.as('qc_manager');
    expect(messageOf(await qc.post('/sections', { designation: 'T 80', family: '', reference: '' }))).toBe('Complete the section master fields.');
    expect(messageOf(await qc.post('/sections', { designation: 'ipe 200', family: 'IPE', reference: 'x' }))).toBe(
      'This section is already available. Add its verified limit set in Inspection limits.',
    );
    const added = ok<{ designation: string; catalogue: string }>(await qc.post('/sections', { designation: 'T 80', family: 'Tee', reference: 'DRG-118 rev B' }));
    expect(added.catalogue).toBe('custom');
    const lookups = ok<{ sections: Array<{ designation: string }> }>(await (await app.as('inspector')).get('/lookups'));
    expect(lookups.sections.some((s) => s.designation === 'T 80')).toBe(true);
  });

  it('requires a unique defect name', async () => {
    const qc = await app.as('qc_manager');
    expect(messageOf(await qc.post('/defects', { name: 'camber' }))).toBe('Enter a unique defect name.');
    ok(await qc.post('/defects', { name: 'Lamination trace', unit: 'mm', category: 'Surface' }));
  });

  it('keeps inspectors and planners to viewing master data', async () => {
    for (const role of ['inspector', 'production'] as const) {
      const client = await app.as(role);
      expect((await client.get('/grades')).status).toBe(200);
      expect((await client.post('/grades', { name: 'S690QL' })).status).toBe(403);
    }
    expect((await (await app.as('viewer')).get('/grades')).status).toBe(403);
  });
});

describe('inspection limits: versions and QC Manager approval', () => {
  const draft = (overrides: Record<string, unknown> = {}) => ({
    stage: 'hot',
    section: 'IPE 200',
    standard: 'AJSP MSM rolling instruction',
    revision: 'Rev 3',
    clause: 'Table 2',
    checks: [
      { name: 'Section depth', unit: 'mm', nominal: 200, min: 198.5, max: 203 },
      { name: 'Flange width', unit: 'mm', nominal: 100, min: 99, max: 103 },
    ],
    ...overrides,
  });

  it('applies the prototype validation to a limit set', async () => {
    const qc = await app.as('qc_manager');
    const noLimit = await qc.post('/limit-sets', draft({ checks: [{ name: 'Section depth', unit: 'mm' }] }));
    expect(messageOf(noLimit)).toBe('Enter the full reference and at least one valid limit for each characteristic.');
    const crossed = await qc.post('/limit-sets', draft({ checks: [{ name: 'Section depth', unit: 'mm', min: 5, max: 4 }] }));
    expect(crossed.status).toBe(400);
    const twice = await qc.post('/limit-sets', draft({ checks: [{ name: 'A', unit: 'mm', max: 1 }, { name: 'a', unit: 'mm', max: 2 }] }));
    expect(messageOf(twice)).toBe('Characteristic names must be unique.');
  });

  it('only offers limits to inspectors after the QC Manager approves them', async () => {
    const admin = await app.as('admin');
    const qc = await app.as('qc_manager');
    const inspector = await app.as('inspector');
    const set = ok<LimitSet>(await admin.post('/limit-sets', draft()));
    expect(set.status).toBe('draft');
    expect(set.code).toBe('LS-0001');
    ok(await admin.post(`/limit-sets/${set.id}/submit`));
    expect((await admin.post(`/limit-sets/${set.id}/approve`)).status).toBe(403);
    const before = ok<{ limitSets: LimitSet[] }>(await inspector.get('/lookups'));
    expect(before.limitSets).toHaveLength(0);

    const approved = ok<LimitSet>(await qc.post(`/limit-sets/${set.id}/approve`, { note: 'Checked against rolling instruction' }));
    expect(approved.status).toBe('approved');
    expect(approved.decidedByName).toBe('QC Manager Tester');
    const after = ok<{ limitSets: LimitSet[] }>(await inspector.get('/lookups'));
    expect(after.limitSets.map((s) => s.id)).toEqual([set.id]);
  });

  it('keeps the earlier version when a new version is approved, and links inspections to the version used', async () => {
    const qc = await app.as('qc_manager');
    const inspector = await app.as('inspector');
    await withPlan();
    const v1 = ok<LimitSet>(await qc.post('/limit-sets', draft()));
    ok(await qc.post(`/limit-sets/${v1.id}/approve`));
    const first = ok<Inspection>(await inspector.post('/inspections', hotBody({ limitSetId: v1.id }, { 'Section depth': '200', 'Flange width — DS': '100', 'Flange width — OS': '100' })));
    expect(first.limits).toMatchObject({ source: 'qc', code: 'LS-0001', versionNo: 1, verified: 'QC Manager Tester' });

    const v2 = ok<LimitSet>(await qc.post(`/limit-sets/${v1.id}/revise`));
    expect(v2).toMatchObject({ versionNo: 2, status: 'draft', supersedesId: v1.id, code: 'LS-0001' });
    expect((await qc.post(`/limit-sets/${v1.id}/revise`)).status).toBe(400);
    ok(await qc.post('/limit-sets', { ...draft({ checks: [{ name: 'Section depth', unit: 'mm', nominal: 200, min: 199, max: 202 }] }), id: v2.id }));
    ok(await qc.post(`/limit-sets/${v2.id}/approve`));

    const all = ok<LimitSet[]>(await qc.get('/limit-sets'));
    expect(all.find((s) => s.id === v1.id)!.status).toBe('superseded');
    expect(all.find((s) => s.id === v2.id)!.status).toBe('approved');
    // The old version can no longer be selected...
    expect((await inspector.post('/inspections', hotBody({ limitSetId: v1.id, sample: 'HS-S-02' }))).status).toBe(400);
    // ...but the entry recorded against it still shows it.
    const stored = ok<{ record: Inspection }>(await qc.get(`/inspections/${first.id}`));
    expect(stored.record.limits).toMatchObject({ id: v1.id, versionNo: 1 });
    expect((await qc.put('/limit-sets/x')).status).toBe(405);
  });

  it('needs a reason to reject, and lets the author correct and resubmit', async () => {
    const admin = await app.as('admin');
    const qc = await app.as('qc_manager');
    const set = ok<LimitSet>(await admin.post('/limit-sets', draft()));
    ok(await admin.post(`/limit-sets/${set.id}/submit`));
    expect((await qc.post(`/limit-sets/${set.id}/reject`, {})).status).toBe(400);
    const rejected = ok<LimitSet>(await qc.post(`/limit-sets/${set.id}/reject`, { note: 'Flange width maximum is wrong' }));
    expect(rejected.status).toBe('rejected');
    const fixed = ok<LimitSet>(await admin.post('/limit-sets', { ...draft(), id: set.id }));
    expect(fixed.status).toBe('draft');
  });

  it('deletes a draft or a rejected version, but not one that is waiting for approval', async () => {
    const admin = await app.as('admin');
    const qc = await app.as('qc_manager');
    const set = ok<LimitSet>(await admin.post('/limit-sets', draft()));
    ok(await admin.post(`/limit-sets/${set.id}/submit`));
    expect(messageOf(await admin.del(`/limit-sets/${set.id}`))).toBe(
      'This version is waiting for approval. It can be deleted once it has been rejected.',
    );
    ok(await qc.post(`/limit-sets/${set.id}/reject`, { note: 'Not needed' }));
    ok(await admin.del(`/limit-sets/${set.id}`));
    expect(ok<LimitSet[]>(await admin.get('/limit-sets'))).toHaveLength(0);
  });
});

describe('rolling plans', () => {
  it('saves a plan with the prototype rules', async () => {
    const planner = await app.as('production');
    expect(messageOf(await planner.post('/plans', { ...planBody(), lines: [] }))).toBe(
      'Enter the plan details and at least one section, grade and bloom quantity.',
    );
    const plan = await withPlan();
    expect(plan.status).toBe('planned');
    expect(plan.lines.map((l) => l.lineNo)).toEqual([1, 2]);
    expect(messageOf(await planner.post('/plans', planBody('rp-2026-101')))).toBe('This rolling plan number already exists.');
  });

  it('registers a grade typed on a plan so it is available everywhere', async () => {
    const planner = await app.as('production');
    ok(await planner.post('/plans', { ...planBody('RP-2026-102'), lines: [{ section: 'IPE 200', grade: 'S355J2+N', heat: '', blooms: 5 }] }));
    const lookups = ok<{ grades: string[] }>(await planner.get('/lookups'));
    expect(lookups.grades).toContain('S355J2+N');
  });

  it('protects plan lines that already have inspections', async () => {
    const planner = await app.as('production');
    const plan = await withPlan();
    ok(await (await app.as('inspector')).post('/inspections', hotBody()));
    const rolling = ok<Plan[]>(await planner.get('/plans')).find((p) => p.id === plan.id)!;
    expect(rolling.status).toBe('rolling');
    const changed = await planner.post('/plans', { ...planBody(), id: plan.id, lines: [{ section: 'IPE 220', grade: 'S275JR', heat: '', blooms: 40 }] });
    expect(changed.status).toBe(400);
    const extended = await planner.post('/plans', { ...planBody(), id: plan.id, lines: [...planBody().lines, { section: 'IPE 220', grade: 'S275JR', heat: '', blooms: 10 }] });
    expect(ok<Plan>(extended).lines).toHaveLength(3);
    expect((await planner.del(`/plans/${plan.id}`)).status).toBe(400);
  });

  it('refuses a stale update', async () => {
    const planner = await app.as('production');
    const plan = await withPlan();
    ok(await planner.post(`/plans/${plan.id}/status`, { status: 'rolling', version: plan.version }));
    const stale = await planner.post(`/plans/${plan.id}/status`, { status: 'completed', version: plan.version });
    expect(stale.status).toBe(409);
    expect(codeOf(stale)).toBe('stale');
  });
});

describe('hot-saw profile inspection', () => {
  beforeEach(async () => {
    await withPlan();
  });

  it('records a sample judged against the supplied standard', async () => {
    const record = ok<Inspection>(await (await app.as('inspector')).post('/inspections', hotBody()));
    expect(record.recordNo).toBe('HS-000001');
    expect(record.inspector).toBe('QC Inspector Tester');
    expect(record.limits).toMatchObject({ id: 'en-default', standard: 'EN 10034', verified: 'Supplied standard' });
    expect(record.hasIssue).toBe(false);
    expect(record.alertStatus).toBe('none');
    const depth = record.pieces[0].measurements.find((m) => m.name === 'Section depth')!;
    expect(depth).toMatchObject({ nominal: 200, min: 198, max: 204, actual: '200.4', status: 'Within limits' });
    expect(record.pieces[0].measurements.find((m) => m.name === 'Mass per metre')!.status).toBe('Recorded');
  });

  it('refuses Prime when a reading is outside limits, with the prototype wording', async () => {
    const inspector = await app.as('inspector');
    const response = await inspector.post('/inspections', hotBody({}, { ...IPE200_HOT, 'Section depth': '205.2' }));
    expect(messageOf(response)).toBe('Sample needs verified limits, all measurements within limits and acceptable surface condition for Prime.');
  });

  it('raises a profile alert when a reading is outside limits', async () => {
    const inspector = await app.as('inspector');
    const record = ok<Inspection>(
      await inspector.post(
        '/inspections',
        hotBody(
          {
            feedback: 'Section depth high. Reduce roll gap on finishing stand.',
            pieces: [{ surface: 'Acceptable', decision: 'Hold', reason: 'Suspected dimensional deviation', remarks: 'Recheck after adjustment', values: { ...IPE200_HOT, 'Section depth': '205.2' } }],
          },
        ),
      ),
    );
    expect(record.hasIssue).toBe(true);
    expect(record.alertStatus).toBe('open');
    expect(record.issueText).toContain('Section depth 205.2 mm (limits 198 to 204)');
  });

  it('holds pending checks to Hold and marks hot readings as such', async () => {
    const inspector = await app.as('inspector');
    const { 'Web thickness': _skip, ...partial } = IPE200_HOT;
    void _skip;
    const pending = await inspector.post('/inspections', hotBody({}, partial));
    expect(messageOf(pending)).toBe('Sample has pending physical checks. Complete the checks or record Hold with a reason.');
    const hot = await inspector.post('/inspections', hotBody({ basis: 'As measured hot' }));
    expect(messageOf(hot)).toContain('needs verified limits');
  });

  it('stores one entry when the same save is sent twice', async () => {
    const inspector = await app.as('inspector');
    const body = hotBody({ clientRef: 'c0ffee-0001' });
    const first = ok<Inspection>(await inspector.post('/inspections', body));
    const second = ok<Inspection>(await inspector.post('/inspections', body));
    expect(second.id).toBe(first.id);
    const register = ok<{ records: Inspection[] }>(await inspector.get('/register'));
    expect(register.records).toHaveLength(1);
  });

  it('does not let Production or the Viewer record inspections', async () => {
    for (const role of ['production', 'viewer', 'admin'] as const) {
      expect((await (await app.as(role)).post('/inspections', hotBody())).status).toBe(403);
    }
  });
});

describe('alerts, feedback to Production and final cross-check', () => {
  let alert: Inspection;
  beforeEach(async () => {
    await withPlan();
    alert = ok<Inspection>(
      await (await app.as('inspector')).post(
        '/inspections',
        hotBody({
          feedback: 'Flange thickness low on DS. Check roll wear.',
          pieces: [{ surface: 'Acceptable', decision: 'Hold', reason: 'Suspected dimensional deviation', remarks: '', values: { ...IPE200_HOT, 'Flange thickness — DS top': '7.1' } }],
        }),
      ),
    );
  });

  it('shows the feedback on the Production screen and follows it to closure', async () => {
    const production = await app.as('production');
    const feedback = ok<Inspection[]>(await production.get('/feedback'));
    expect(feedback[0]).toMatchObject({ id: alert.id, alertStatus: 'open', feedback: 'Flange thickness low on DS. Check roll wear.' });
    expect((await (await app.as('viewer')).get('/feedback')).status).toBe(403);

    expect((await production.post(`/alerts/${alert.id}/acknowledge`, {})).status).toBe(400);
    const acknowledged = ok<Inspection>(await production.post(`/alerts/${alert.id}/acknowledge`, { note: 'Finishing rolls changed at 11:05' }));
    expect(acknowledged).toMatchObject({ alertStatus: 'acknowledged', ackByName: 'Production / Planner Tester' });
    expect((await production.post(`/alerts/${alert.id}/close`, { note: 'x' })).status).toBe(403);
    const closed = ok<Inspection>(await (await app.as('inspector')).post(`/alerts/${alert.id}/close`, { note: 'Next sample within limits' }));
    expect(closed.alertStatus).toBe('closed');
  });

  it('makes the final inspector cross-check open alerts for the same material', async () => {
    const inspector = await app.as('inspector');
    const matching = ok<Inspection[]>(await inspector.get('/alerts/matching', { planNo: 'RP-2026-101', section: 'IPE 200', grade: 'S275JR', heat: 'H24871' }));
    expect(matching.map((r) => r.id)).toEqual([alert.id]);
    const missing = await inspector.post('/inspections', finalBody());
    expect(messageOf(missing)).toBe('Review the profile alerts and record your cross-check outcome before saving.');
    const saved = ok<Inspection>(await inspector.post('/inspections', finalBody({ alertReview: 'Flange thickness checked on 2 pieces: within limits.' })));
    expect(saved.profileAlerts).toEqual([alert.id]);
    const detail = ok<{ crossChecks: Array<{ recordNo: string }> }>(await inspector.get(`/inspections/${alert.id}`));
    expect(detail.crossChecks.map((c) => c.recordNo)).toEqual([saved.recordNo]);
  });

  it('stops asking for a cross-check once the alert is closed', async () => {
    const inspector = await app.as('inspector');
    ok(await inspector.post(`/alerts/${alert.id}/close`, { note: 'Resolved' }));
    const saved = ok<Inspection>(await inspector.post('/inspections', finalBody()));
    expect(saved.profileAlerts).toEqual([]);
  });
});

describe('final piece inspection', () => {
  beforeEach(async () => {
    await withPlan();
  });

  it('records pieces with their parent bar and judges length against the order', async () => {
    const record = ok<Inspection>(await (await app.as('inspector')).post('/inspections', finalBody()));
    expect(record.recordNo).toBe('FI-000001');
    expect(record.total).toBe(2);
    const length = record.pieces[0].measurements.find((m) => m.name === 'Cut length')!;
    expect(length).toMatchObject({ nominal: 12000, min: 11950, max: 12050, status: 'Within limits' });
    const straightness = record.pieces[0].measurements.find((m) => m.name === 'Straightness qxx')!;
    expect(straightness.max).toBeCloseTo(18.015, 3);
    expect(record.pieces[0]).toMatchObject({ id: 'P-001', bar: 'BAR-0007-A', decision: 'Prime' });
  });

  it('applies the prototype checks to piece rows', async () => {
    const inspector = await app.as('inspector');
    expect(messageOf(await inspector.post('/inspections', finalBody({ total: 3 })))).toBe('Set the piece rows from the total before saving.');
    expect(messageOf(await inspector.post('/inspections', finalBody({ pieces: [finalPiece(1), finalPiece(1)] })))).toBe(
      'Each cut piece needs a unique ID within this entry.',
    );
    expect(messageOf(await inspector.post('/inspections', finalBody({ pieces: [finalPiece(1), finalPiece(2, { decision: 'Non Prime' })] })))).toBe(
      'Select a reason for every non-Prime disposition.',
    );
    expect(messageOf(await inspector.post('/inspections', finalBody({ pieces: [finalPiece(1), finalPiece(2, { decision: 'Refinish', reason: 'Re-straighten for sweep or camber' })] })))).toBe(
      'Select a defect and enter its measured value for every Refinish entry.',
    );
    expect(messageOf(await inspector.post('/inspections', finalBody({ lengthMode: '' })))).toBe('Select the length tolerance basis for this order.');
    expect(messageOf(await inspector.post('/inspections', finalBody({ planNo: '' })))).toBe('Select the campaign you are inspecting.');
  });

  it('records totals by decision in each entry mode', async () => {
    const inspector = await app.as('inspector');
    const totals = (entryMode: string, counts: unknown[], extra: Record<string, unknown> = {}) =>
      inspector.post('/inspections', finalBody({ entryMode, pieces: undefined, total: undefined, inspectedPieces: 12, counts, ...extra }));
    const both = ok<Inspection>(
      await totals('both', [
        { decision: 'Prime', bundles: 4, pieces: 96 },
        { decision: 'Non Prime', bundles: 1, pieces: 6, remarks: 'Short length' },
      ]),
    );
    expect(both.counts).toHaveLength(2);
    expect(both.total).toBe(102);
    expect(both.limits).toBeNull();
    expect(messageOf(await totals('both', [{ decision: 'Prime', bundles: 4, pieces: 0 }]))).toBe(
      'Enter at least one bundle and one piece, or select a single-unit entry mode.',
    );
    expect(messageOf(await totals('pieces', [{ decision: 'Hold', pieces: 3 }]))).toBe('Enter a reason or remark for each non-Prime disposition.');
    expect(messageOf(await totals('pieces', [{ decision: 'Prime', pieces: 2.5 }]))).toBe('Enter whole bundle or piece counts by decision.');
    expect(messageOf(await totals('bundles', [{ decision: 'Prime', bundles: 2 }], { inspectedPieces: 0 }))).toBe(
      'Enter the sampling basis and number of pieces physically inspected.',
    );
  });
});

describe('QC Manager review and decision correction', () => {
  let entry: Inspection;
  beforeEach(async () => {
    await withPlan();
    entry = ok<Inspection>(await (await app.as('inspector')).post('/inspections', finalBody()));
  });

  it('lets only the QC Manager correct a decision, keeping the original and the reason', async () => {
    const body = { piecePk: entry.pieces[1].pk, decision: 'Non Prime', reason: 'Surface defect', remarks: 'Scale pit found at dispatch', correctionReason: 'Customer complaint review' };
    for (const role of ['inspector', 'admin', 'production', 'viewer'] as const) {
      expect((await (await app.as(role)).post(`/inspections/${entry.id}/correct`, body)).status).toBe(403);
    }
    const qc = await app.as('qc_manager');
    expect((await qc.post(`/inspections/${entry.id}/correct`, { ...body, correctionReason: '' })).status).toBe(400);
    const detail = ok<{ record: Inspection; corrections: Array<Record<string, string>> }>(await qc.post(`/inspections/${entry.id}/correct`, body));
    expect(detail.record.pieces[1]).toMatchObject({ decision: 'Non Prime', originalDecision: 'Prime', reason: 'Surface defect' });
    expect(detail.record.correctionCount).toBe(1);
    expect(detail.corrections[0]).toMatchObject({ oldDecision: 'Prime', newDecision: 'Non Prime', correctedByName: 'QC Manager Tester', correctionReason: 'Customer complaint review' });

    // A second correction still remembers the inspector's original decision.
    const again = ok<{ record: Inspection }>(await qc.post(`/inspections/${entry.id}/correct`, { ...body, decision: 'Hold', reason: 'Suspected surface defect' }));
    expect(again.record.pieces[1]).toMatchObject({ decision: 'Hold', originalDecision: 'Prime' });

    const log = ok<{ rows: Array<{ action: string; before: unknown; after: unknown; userName: string }> }>(await qc.get('/audit', { action: 'correct' }));
    expect(log.rows).toHaveLength(2);
    expect(log.rows[1]).toMatchObject({ before: { decision: 'Prime' }, after: { decision: 'Non Prime' }, userName: 'QC Manager Tester' });
    const filtered = ok<{ records: Inspection[] }>(await qc.get('/register', { only: 'corrected' }));
    expect(filtered.records.map((r) => r.id)).toEqual([entry.id]);
  });

  it('records the QC Manager review', async () => {
    const qc = await app.as('qc_manager');
    expect((await (await app.as('inspector')).post(`/inspections/${entry.id}/review`, {})).status).toBe(403);
    const reviewed = ok<Inspection>(await qc.post(`/inspections/${entry.id}/review`, { note: 'Checked against bundle tags' }));
    expect(reviewed).toMatchObject({ reviewStatus: 'reviewed', reviewedByName: 'QC Manager Tester' });
    expect(ok<{ records: Inspection[] }>(await qc.get('/register', { only: 'unreviewed' })).records).toHaveLength(0);
  });
});

describe('register, reports, traceability and audit log', () => {
  beforeEach(async () => {
    await withPlan();
    const inspector = await app.as('inspector');
    ok(await inspector.post('/inspections', hotBody()));
    ok(await inspector.post('/inspections', finalBody()));
    ok(await inspector.post('/inspections', finalBody({ shift: 'B', inspectionTime: '23:30', bundle: 'BDL-552', pieces: [finalPiece(3, { bar: 'BAR-0008-B' }), finalPiece(4, { bar: 'BAR-0008-B', decision: 'Cut Bar', reason: 'Recover shorter usable length', remarks: 'Cut to 6 m' })] })));
  });

  it('filters the register by stage, shift, decision, date and daily time window', async () => {
    const viewer = await app.as('viewer');
    const count = async (query: Record<string, string>) => ok<{ records: Inspection[] }>(await viewer.get('/register', query)).records.length;
    expect(await count({})).toBe(3);
    expect(await count({ stage: 'hot' })).toBe(1);
    expect(await count({ shift: 'B' })).toBe(1);
    expect(await count({ decision: 'Cut Bar' })).toBe(1);
    expect(await count({ decision: 'Prime' })).toBe(3);
    expect(await count({ from: '2026-12-11' })).toBe(0);
    expect(await count({ fromTime: '22:00', toTime: '06:00' })).toBe(1);
    expect(await count({ query: 'bar-0008' })).toBe(1);
    expect(await count({ campaign: 'rp-2026-101', section: 'IPE 200', grade: 'S275JR' })).toBe(3);
  });

  it('exports the register as CSV for Excel and records the export', async () => {
    const viewer = await app.as('viewer');
    const response = await viewer.get('/reports/csv', { mode: 'Detail', stage: 'final' });
    expect(response.status).toBe(200);
    const file = response.file!;
    expect(file.contentType).toContain('text/csv');
    expect(file.filename).toBe('msm-qc-detail-2026-12-10.csv');
    const lines = file.content.replace(/^﻿/, '').trim().split('\r\n');
    expect(lines[0]).toBe(CSV_HEADERS.map((h) => `"${h}"`).join(','));
    expect(lines).toHaveLength(1 + 4 * 5); // four pieces, five characteristics each
    const summary = await viewer.get('/reports/csv', { mode: 'Summary' });
    expect(summary.file!.content).toContain('"RP-2026-101","IPE 200","S275JR","1","0","2"');
    const log = ok<{ rows: Array<{ summary: string }> }>(await (await app.as('admin')).get('/audit', { action: 'export' }));
    expect(log.rows).toHaveLength(2);
  });

  it('traces a piece back through its bar, the in-process checks and the plan', async () => {
    const viewer = await app.as('viewer');
    expect((await viewer.get('/trace', { q: 'x' })).status).toBe(400);
    const result = ok<{ matches: Array<{ kind: string; value: string }>; campaigns: Array<{ plan: Plan; records: Inspection[] }> }>(await viewer.get('/trace', { q: 'P-004' }));
    expect(result.matches).toEqual([expect.objectContaining({ kind: 'Cut piece', value: 'P-004' })]);
    expect(result.campaigns).toHaveLength(1);
    expect(result.campaigns[0].plan.planNo).toBe('RP-2026-101');
    expect(result.campaigns[0].records.map((r) => r.stage).sort()).toEqual(['final', 'final', 'hot']);
    const byBar = ok<{ matches: Array<{ kind: string }> }>(await viewer.get('/trace', { q: 'BAR-0008-B' }));
    expect(byBar.matches.filter((m) => m.kind === 'Rolled bar')).toHaveLength(2);
    const byPlan = ok<{ campaigns: unknown[] }>(await viewer.get('/trace', { q: 'RP-2026' }));
    expect(byPlan.campaigns).toHaveLength(1);
  });

  it('summarises accepted and rejected quantities on the dashboard', async () => {
    const data = ok<{ stats: { hotChecks: number; finalEntries: number; primeRate: number; dispositions: Array<{ decision: string; pieces: number }> }; plans: Plan[] }>(
      await (await app.as('viewer')).get('/dashboard', { days: '7' }),
    );
    expect(data.stats).toMatchObject({ hotChecks: 1, finalEntries: 2, primeRate: 75 });
    expect(data.stats.dispositions.find((d) => d.decision === 'Cut Bar')!.pieces).toBe(1);
    expect(data.plans).toHaveLength(1);
  });

  it('keeps a searchable audit log of who did what, with previous and updated values', async () => {
    const admin = await app.as('admin');
    const all = ok<{ rows: Array<{ action: string; entityType: string; username: string }>; total: number }>(await admin.get('/audit', { pageSize: '200' }));
    expect(all.total).toBeGreaterThanOrEqual(8);
    const byUser = ok<{ rows: Array<{ username: string }> }>(await admin.get('/audit', { user: 'inspector', entityType: 'inspection' }));
    expect(byUser.rows).toHaveLength(3);
    expect(byUser.rows.every((r) => r.username === 'inspector')).toBe(true);
    const byRecord = ok<{ rows: Array<{ entityLabel: string }> }>(await admin.get('/audit', { text: 'FI-000002' }));
    expect(byRecord.rows.map((r) => r.entityLabel)).toEqual(['FI-000002']);
    const today = ok<{ total: number }>(await admin.get('/audit', { from: '2026-12-10', to: '2026-12-10' }));
    expect(today.total).toBe(all.total); // reading the audit log is not itself logged
    expect(ok<{ total: number }>(await admin.get('/audit', { from: '2026-12-11' })).total).toBe(0);
    expect((await (await app.as('inspector')).get('/audit')).status).toBe(403);
  });

  it('lets the administrator change settings within safe ranges', async () => {
    const admin = await app.as('admin');
    expect((await admin.put('/settings', { idleTimeoutMinutes: 1 })).status).toBe(400);
    const updated = ok<{ idleTimeoutMinutes: number }>(await admin.put('/settings', { idleTimeoutMinutes: 15 }));
    expect(updated.idleTimeoutMinutes).toBe(15);
    expect((await (await app.as('qc_manager')).put('/settings', { idleTimeoutMinutes: 20 })).status).toBe(403);
    ok(await (await app.as('qc_manager')).put('/lists', { shifts: ['Day', 'Night'] }));
    expect(ok<{ shifts: string[] }>(await admin.get('/lookups')).shifts).toEqual(['Day', 'Night']);
  });
});
