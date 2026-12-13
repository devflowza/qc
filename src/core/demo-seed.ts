/**
 * Demonstration data: one user per access level and a week of plans, limit
 * sets, profile checks, alerts and final inspections.
 *
 * Used when the application runs without a database (QC_STORAGE=memory), by
 * the browser tests and by the single-file demonstration. Every record is
 * created through the same services the screens call, so it obeys the same
 * rules and leaves the same audit trail. Never run against the plant database.
 */
import type { Stage } from '@/domain/constants';
import { profilesFor, shapeOfSection } from '@/domain/limit-sets';
import { effectiveCheck, visibleChecks, type LimitProfile } from '@/domain/limits';
import type { Role } from '@/domain/permissions';
import type { Inspection, Plan, Session, User } from '@/domain/types';
import { addDays, isNumber, plantInstant, plantTimeNow, plantToday } from '@/domain/util';
import type { AuthedCtx } from './context';
import { newUserRecord, seedMasterData, withDefaults } from './defaults';
import * as inspections from './inspections';
import * as masters from './masters';
import * as plans from './plans';
import type { Platform, Repo } from './ports';

/** Password of every demonstration account. */
export const DEMO_PASSWORD = 'MsmDemo2026';

export const DEMO_USERS: ReadonlyArray<{ username: string; fullName: string; role: Role }> = [
  { username: 'admin', fullName: 'System Administrator', role: 'admin' },
  { username: 'qcmanager', fullName: 'Salim Al Harthy', role: 'qc_manager' },
  { username: 'inspector', fullName: 'Deepak Nair', role: 'inspector' },
  { username: 'inspector2', fullName: 'Ahmed Al Balushi', role: 'inspector' },
  { username: 'planner', fullName: 'Rashid Al Amri', role: 'production' },
  { username: 'viewer', fullName: 'Fatma Al Zadjali', role: 'viewer' },
];

type Push = 'high' | 'low';

export async function seedDemo(repo: Repo, platform: Platform): Promise<boolean> {
  await seedMasterData(repo, platform);
  if ((await repo.list('user')).length > 0) return false;

  const settings = withDefaults(await repo.loadSettings());
  const zone = settings.timeZone;
  // The newest campaign is "today's" once the morning entries could have been made, else yesterday's.
  const calendarDay = plantToday(platform.now(), zone);
  const today = plantTimeNow(platform.now(), zone) >= '10:30' ? calendarDay : addDays(calendarDay, -1);
  const day = (offset: number) => addDays(today, offset);

  // The records are written at the time they describe, never later than now.
  const latest = platform.now();
  let clock = latest;
  const timed: Platform = {
    hashPassword: (password) => platform.hashPassword(password),
    verifyPassword: (password, hash) => platform.verifyPassword(password, hash),
    randomToken: () => platform.randomToken(),
    sha256: (text) => platform.sha256(text),
    uuid: () => platform.uuid(),
    now: () => clock,
  };

  clock = plantInstant(day(-9), '08:00', zone);
  const passwordHash = await platform.hashPassword(DEMO_PASSWORD);
  const users = new Map<string, User>();
  for (const person of DEMO_USERS) {
    const { passwordHash: _hash, ...user } = newUserRecord(timed, { ...person, passwordHash, mustChangePassword: false });
    void _hash;
    await repo.insert('user', { ...user, passwordHash });
    users.set(person.username, user);
  }

  const as = (username: string, date: string, time: string): AuthedCtx => {
    const wanted = plantInstant(date, time, zone);
    clock = wanted > latest ? latest : wanted;
    const user = users.get(username)!;
    const at = clock.toISOString();
    const session: Session = { id: 'demonstration-data', tokenHash: '', userId: user.id, createdAt: at, lastSeenAt: at, expiresAt: at, ip: '', userAgent: 'Demonstration data', revokedAt: null };
    return { repo, platform: timed, settings, user, session, ip: '', userAgent: 'Demonstration data' };
  };

  // Small repeatable variation so readings look measured, not copied.
  let state = 20261210;
  const vary = () => {
    state = (state * 1103515245 + 12345) % 2147483648;
    return state / 2147483648 - 0.5;
  };
  const defects = await repo.list('defect');
  const defectId = (name: string) => defects.find((d) => d.name === name)?.id ?? '';
  const limitSets = () => repo.list('limitSet');

  async function profileFor(section: string, stage: Stage, limitSetId: string) {
    const row = await repo.getByKey('section', section);
    const shape = shapeOfSection(row);
    const { builtin, matches } = profilesFor(shape, section, stage, await limitSets());
    const profile: LimitProfile | null = limitSetId === 'en-default' ? builtin : (matches.find((m) => m.id === limitSetId) ?? null);
    return { shape, profile };
  }

  /** Readings inside the limits, except the characteristics pushed outside. */
  async function readings(section: string, stage: Stage, limitSetId: string, options: { ordered?: number; mode?: string; push?: Record<string, Push> } = {}) {
    const { shape, profile } = await profileFor(section, stage, limitSetId);
    const values: Record<string, string> = {};
    if (stage === 'final' && options.ordered) values['Cut length'] = String(options.ordered + Math.round(10 + vary() * 30));
    for (const base of visibleChecks(stage, profile, shape)) {
      const check = effectiveCheck(base, values, options.ordered, options.mode);
      if (values[check.name] !== undefined && !options.push?.[check.name]) continue;
      const decimals = check.unit === 'kg/m' ? 2 : 1;
      const min = isNumber(check.min) ? Number(check.min) : null;
      const max = isNumber(check.max) ? Number(check.max) : null;
      const nominal = isNumber(check.nominal) ? Number(check.nominal) : null;
      const push = options.push?.[check.name];
      let value: number | null = null;
      if (push && min !== null && max !== null) value = push === 'high' ? max + (max - min) * 0.22 : min - (max - min) * 0.22;
      else if (push && max !== null) value = max * 1.3;
      else if (check.informational) value = nominal === null ? Math.abs(vary()) * 1.6 : nominal * (1 + vary() * 0.02);
      else if (min === 0 && max !== null && !nominal) value = max * (0.12 + Math.abs(vary()) * 0.9);
      else if (min !== null && max !== null) {
        const centre = nominal !== null && nominal >= min && nominal <= max ? nominal : (min + max) / 2;
        value = Math.min(max, Math.max(min, centre + vary() * (max - min) * 0.3));
      } else if (max !== null) value = max * (0.3 + Math.abs(vary()) * 0.5);
      else if (min !== null) value = min * 1.04;
      else if (nominal !== null) value = nominal;
      if (value !== null) values[check.name] = value.toFixed(decimals);
    }
    return values;
  }

  // ------------------------------------------------------------------ inspection limits

  let ctx = as('qcmanager', day(-8), '09:30');
  const customer = await masters.saveLimitDraft(ctx, {
    stage: 'hot',
    section: 'IPE 200',
    standard: 'Customer specification CS-114',
    revision: 'Rev. B',
    clause: 'Table 2: reduced section tolerances',
    notes: 'Tighter depth and flange width for the structural order; other characteristics as EN 10034.',
    checks: [
      { name: 'Section depth', unit: 'mm', nominal: 200, min: 199, max: 202 },
      { name: 'Flange width — DS', unit: 'mm', nominal: 100, min: 99, max: 102 },
      { name: 'Flange width — OS', unit: 'mm', nominal: 100, min: 99, max: 102 },
      { name: 'Web thickness', unit: 'mm', nominal: 5.6, min: 5.1, max: 6.1 },
      { name: 'Flange thickness — DS top', unit: 'mm', nominal: 8.5, min: 7.8, max: 9.8 },
      { name: 'Flange thickness — DS bottom', unit: 'mm', nominal: 8.5, min: 7.8, max: 9.8 },
      { name: 'Flange thickness — OS top', unit: 'mm', nominal: 8.5, min: 7.8, max: 9.8 },
      { name: 'Flange thickness — OS bottom', unit: 'mm', nominal: 8.5, min: 7.8, max: 9.8 },
      { name: 'Out of square', unit: 'mm', nominal: 0, min: 0, max: 1.2 },
    ],
  });
  await masters.approveLimitSet(as('qcmanager', day(-8), '09:45'), customer.id, { note: 'Checked against the customer specification.' });

  ctx = as('admin', day(-1), '15:20');
  const pending = await masters.saveLimitDraft(ctx, {
    stage: 'final',
    section: 'UPN 200',
    standard: 'EN 10279 with order requirement',
    revision: '2000 / order ACK-2291',
    clause: 'Table 3; length per order',
    notes: 'Minimum length order: 12 000 mm, minus tolerance not permitted.',
    checks: [
      { name: 'Cut length', unit: 'mm', nominal: 12000, min: 12000, max: 12100 },
      { name: 'Straightness over full cut length', unit: 'mm', nominal: 0, min: 0, max: 24 },
      { name: 'Out of square', unit: 'mm', nominal: 0, min: 0, max: 2 },
      { name: 'Web flatness', unit: 'mm', nominal: 0, min: 0, max: 1 },
    ],
  });
  await masters.submitLimitSet(as('admin', day(-1), '15:25'), pending.id);

  // ------------------------------------------------------------------ rolling plans

  const plan = (username: string, date: string, time: string, body: Record<string, unknown>): Promise<Plan> =>
    plans.savePlan(as(username, date, time), body);
  const p48 = await plan('planner', day(-7), '14:10', {
    planNo: 'RP-2026-048',
    date: day(-6),
    shift: 'A',
    preparedBy: 'Rashid Al Amri',
    remarks: 'Structural order; IPE 200 to customer specification CS-114.',
    lines: [
      { section: 'IPE 200', grade: 'S275JR', heat: 'H24871', blooms: 40 },
      { section: 'IPE 220', grade: 'S275JR', heat: 'H24872', blooms: 30 },
    ],
  });
  await plan('planner', day(-4), '13:40', {
    planNo: 'RP-2026-049',
    date: day(-3),
    shift: 'B',
    preparedBy: 'Rashid Al Amri',
    remarks: '',
    lines: [{ section: 'UPN 200', grade: 'S355JR', heat: 'H24903', blooms: 36 }],
  });
  await plan('planner', day(-1), '16:05', {
    planNo: 'RP-2026-050',
    date: today,
    shift: 'A',
    preparedBy: 'Rashid Al Amri',
    remarks: 'Roll change before start; first bloom to be profile checked.',
    lines: [{ section: 'IPE 240', grade: 'S355JR', heat: 'H24931', blooms: 45 }],
  });
  await plan('planner', today, '07:15', {
    planNo: 'RP-2026-051',
    date: day(1),
    shift: 'A',
    preparedBy: 'Rashid Al Amri',
    remarks: '',
    lines: [
      { section: 'UPN 200', grade: 'S275JR', heat: '', blooms: 28 },
      { section: 'HE 200 A', grade: 'S355JR', heat: '', blooms: 20 },
    ],
  });

  // ------------------------------------------------------------------ inspections

  type HotInput = {
    who: string;
    date: string;
    time: string;
    shift: string;
    planNo: string;
    line?: number;
    section: string;
    heat: string;
    bloom: string;
    sample: string;
    reportNo: string;
    limitSetId?: string;
    push?: Record<string, Push>;
    surface?: string;
    defect?: string;
    decision?: string;
    reason?: string;
    remarks?: string;
    feedback: string;
    recipient?: string;
  };
  async function hot(entry: HotInput): Promise<Inspection> {
    const limitSetId = entry.limitSetId ?? 'en-default';
    const [hours, minutes] = entry.time.split(':').map(Number);
    return inspections.createInspection(as(entry.who, entry.date, entry.time), {
      stage: 'hot',
      planNo: entry.planNo,
      planLine: entry.line ?? 1,
      date: entry.date,
      shift: entry.shift,
      inspectionTime: entry.time,
      location: 'Hot saw',
      heat: entry.heat,
      limitSetId,
      reportNo: entry.reportNo,
      bloom: entry.bloom,
      sample: entry.sample,
      basis: 'Cooled sample',
      instruments: 'VC-014, MM-006',
      feedback: entry.feedback,
      recipient: entry.recipient ?? 'Mill shift foreman',
      feedbackTime: `${String(hours).padStart(2, '0')}:${String(Math.min(minutes + 8, 59)).padStart(2, '0')}`,
      pieces: [
        {
          surface: entry.surface ?? 'Acceptable',
          decision: entry.decision ?? 'Prime',
          reason: entry.reason,
          remarks: entry.remarks,
          defectId: entry.defect ? defectId(entry.defect) : undefined,
          values: await readings(entry.section, 'hot', limitSetId, { push: entry.push }),
        },
      ],
    });
  }

  type PieceSpec = { id: string; bar: string; decision?: string; reason?: string; remarks?: string; surface?: string; defect?: string; defectValue?: number; push?: Record<string, Push> };
  type FinalInput = {
    who: string;
    date: string;
    time: string;
    shift: string;
    planNo: string;
    line?: number;
    section: string;
    heat: string;
    bloom?: string;
    bundle: string;
    ordered: number;
    mode?: string;
    sampling?: string;
    alertReview?: string;
    pieces: PieceSpec[];
  };
  async function final(entry: FinalInput): Promise<Inspection> {
    const mode = entry.mode ?? 'symmetric';
    const pieces = [];
    for (const piece of entry.pieces) {
      pieces.push({
        id: piece.id,
        bar: piece.bar,
        surface: piece.surface ?? 'Acceptable',
        decision: piece.decision ?? 'Prime',
        reason: piece.reason,
        remarks: piece.remarks,
        defectId: piece.defect ? defectId(piece.defect) : undefined,
        defectValue: piece.defectValue,
        values: await readings(entry.section, 'final', 'en-default', { ordered: entry.ordered, mode, push: piece.push }),
      });
    }
    return inspections.createInspection(as(entry.who, entry.date, entry.time), {
      stage: 'final',
      planNo: entry.planNo,
      planLine: entry.line ?? 1,
      date: entry.date,
      shift: entry.shift,
      inspectionTime: entry.time,
      location: 'Cold saw',
      heat: entry.heat,
      limitSetId: 'en-default',
      entryMode: 'detail',
      bundle: entry.bundle,
      bloom: entry.bloom,
      sampling: entry.sampling ?? 'Random sampling',
      ordered: entry.ordered,
      lengthMode: mode,
      instruments: 'MT-021, SE-003',
      alertReview: entry.alertReview,
      total: pieces.length,
      pieces,
    });
  }

  const ok = 'Profile within limits; no adjustment requested.';

  // Campaign RP-2026-048: IPE 200 to the customer specification, then IPE 220.
  const c48 = { planNo: 'RP-2026-048', shift: 'A', heat: 'H24871', section: 'IPE 200', limitSetId: customer.id, reportNo: 'PR-0612' };
  await hot({ ...c48, who: 'inspector', date: day(-6), time: '08:20', bloom: 'BL-0003', sample: 'HS-0612-01', feedback: ok });
  await hot({ ...c48, who: 'inspector', date: day(-6), time: '10:40', bloom: 'BL-0014', sample: 'HS-0612-02', feedback: ok });
  const alert48 = await hot({
    ...c48,
    who: 'inspector',
    date: day(-6),
    time: '13:05',
    bloom: 'BL-0027',
    sample: 'HS-0612-03',
    push: { 'Flange thickness — OS top': 'high' },
    decision: 'Hold',
    reason: 'Suspected dimensional deviation',
    remarks: 'OS top flange heavy; DS within limits.',
    feedback: 'OS top flange thickness above the customer limit. Requested roll gap check on the finishing stand.',
  });
  await inspections.acknowledgeAlert(as('planner', day(-6), '13:30'), alert48.id, { note: 'Finishing stand gap corrected by 0.3 mm on the operator side at 13:25.' });
  await hot({ ...c48, who: 'inspector', date: day(-6), time: '14:10', bloom: 'BL-0031', sample: 'HS-0612-04', feedback: 'Flange thickness back within limits after the roll gap correction.' });
  await inspections.closeAlert(as('inspector', day(-6), '14:20'), alert48.id, { note: 'Next sample (bloom BL-0031) within limits on all flange positions.' });

  const f48a = await final({
    who: 'inspector2',
    date: day(-5),
    time: '09:30',
    shift: 'A',
    planNo: 'RP-2026-048',
    section: 'IPE 200',
    heat: 'H24871',
    bloom: 'BL-0003',
    bundle: 'BDL-4801',
    ordered: 12000,
    pieces: [
      { id: 'P-4801-01', bar: 'BAR-0003-A' },
      { id: 'P-4801-02', bar: 'BAR-0003-A' },
      { id: 'P-4801-03', bar: 'BAR-0003-B' },
      { id: 'P-4801-04', bar: 'BAR-0003-B', decision: 'Non Prime', reason: 'Length outside limits', push: { 'Cut length': 'low' }, defect: 'Short length', defectValue: 72, remarks: 'Cut short at the cold saw.' },
    ],
  });
  await inspections.createInspection(as('inspector2', day(-5), '15:10'), {
    stage: 'final',
    planNo: 'RP-2026-048',
    planLine: 1,
    date: day(-5),
    shift: 'A',
    inspectionTime: '15:10',
    location: 'Bundling / dispatch',
    heat: 'H24871',
    entryMode: 'both',
    bundle: 'BDL-4802 to BDL-4814',
    sampling: 'Random sampling',
    inspectedPieces: 26,
    counts: [
      { decision: 'Prime', bundles: 12, pieces: 144 },
      { decision: 'Hold', bundles: 1, pieces: 12, remarks: 'Suspected surface defect', defectId: defectId('Scale / pitting') },
    ],
  });
  await inspections.reviewInspection(as('qcmanager', day(-4), '08:40'), f48a.id, { note: 'Short piece downgraded; remainder released.' });

  const c48b = { planNo: 'RP-2026-048', line: 2, shift: 'A', heat: 'H24872', section: 'IPE 220', reportNo: 'PR-0613' };
  await hot({ ...c48b, who: 'inspector', date: day(-5), time: '09:15', bloom: 'BL-0044', sample: 'HS-0613-01', feedback: ok });
  await hot({ ...c48b, who: 'inspector', date: day(-5), time: '11:50', bloom: 'BL-0058', sample: 'HS-0613-02', feedback: ok });
  const f48b = await final({
    who: 'inspector2',
    date: day(-4),
    time: '10:20',
    shift: 'A',
    planNo: 'RP-2026-048',
    line: 2,
    section: 'IPE 220',
    heat: 'H24872',
    bloom: 'BL-0044',
    bundle: 'BDL-4820',
    ordered: 12000,
    pieces: [
      { id: 'P-4820-01', bar: 'BAR-0044-A' },
      { id: 'P-4820-02', bar: 'BAR-0044-A' },
      { id: 'P-4820-03', bar: 'BAR-0044-B' },
    ],
  });
  await inspections.reviewInspection(as('qcmanager', day(-4), '14:05'), f48b.id, {});
  await plans.setPlanStatus(as('planner', day(-4), '16:30'), p48.id, { status: 'completed' });

  // Campaign RP-2026-049: UPN 200, with a surface alert that Production has acknowledged.
  const c49 = { planNo: 'RP-2026-049', shift: 'B', heat: 'H24903', section: 'UPN 200', reportNo: 'PR-0614' };
  await hot({ ...c49, who: 'inspector2', date: day(-3), time: '16:20', bloom: 'BL-0102', sample: 'HS-0614-01', feedback: ok });
  const alert49 = await hot({
    ...c49,
    who: 'inspector2',
    date: day(-3),
    time: '18:45',
    bloom: 'BL-0117',
    sample: 'HS-0614-02',
    surface: 'Defect found',
    defect: 'Roll mark',
    decision: 'Hold',
    reason: 'Suspected surface defect',
    remarks: 'Repeating mark on the outer flange face, pitch about 1.9 m.',
    feedback: 'Repeating roll mark on the flange face. Requested inspection of the finishing rolls.',
  });
  await inspections.acknowledgeAlert(as('planner', day(-3), '19:05'), alert49.id, { note: 'Finishing roll dressed at the 19:00 stop; material from blooms BL-0110 to BL-0117 marked for inspection.' });
  await hot({ ...c49, who: 'inspector2', date: day(-3), time: '20:30', bloom: 'BL-0124', sample: 'HS-0614-03', feedback: 'No mark on the sample after roll dressing.' });
  const f49 = await final({
    who: 'inspector',
    date: day(-2),
    time: '11:15',
    shift: 'A',
    planNo: 'RP-2026-049',
    section: 'UPN 200',
    heat: 'H24903',
    bloom: 'BL-0117',
    bundle: 'BDL-4903',
    ordered: 12000,
    mode: 'plus',
    sampling: 'Continuous check after issue',
    alertReview: 'All pieces from bloom BL-0117 checked on both flange faces: mark found on two pieces, dressed or cropped.',
    pieces: [
      { id: 'P-4903-01', bar: 'BAR-0117-A' },
      { id: 'P-4903-02', bar: 'BAR-0117-A' },
      { id: 'P-4903-03', bar: 'BAR-0117-B', decision: 'Refinish', reason: 'Surface grinding or dressing', surface: 'Defect found', defect: 'Roll mark', defectValue: 0.3, remarks: 'Light mark, within grinding allowance.' },
      { id: 'P-4903-04', bar: 'BAR-0117-B', decision: 'Cut Bar', reason: 'Remove local surface defect', surface: 'Defect found', defect: 'Roll mark', defectValue: 0.9, remarks: 'Deep mark 0.8 m from the end; crop and re-measure.' },
      { id: 'P-4903-05', bar: 'BAR-0117-C' },
    ],
  });
  await inspections.correctDecision(as('qcmanager', day(-2), '15:40'), f49.id, {
    piecePk: f49.pieces[2].pk,
    decision: 'Prime',
    reason: '',
    remarks: 'Mark dressed; flange thickness 11.3 mm after grinding.',
    correctionReason: 'Re-inspected after dressing: surface acceptable and thickness within limits.',
  });
  await inspections.reviewInspection(as('qcmanager', day(-2), '15:45'), f49.id, { note: 'Piece 03 released after dressing.' });

  // Campaign RP-2026-050: today's rolling, with an alert still open.
  const c50 = { planNo: 'RP-2026-050', shift: 'A', heat: 'H24931', section: 'IPE 240', reportNo: 'PR-0615' };
  await hot({ ...c50, who: 'inspector', date: today, time: '07:40', bloom: 'BL-0201', sample: 'HS-0615-01', feedback: 'First bloom after roll change: profile within limits.' });
  await hot({ ...c50, who: 'inspector', date: today, time: '08:35', bloom: 'BL-0209', sample: 'HS-0615-02', feedback: ok });
  await hot({
    ...c50,
    who: 'inspector',
    date: today,
    time: '09:25',
    bloom: 'BL-0216',
    sample: 'HS-0615-03',
    push: { 'Web thickness': 'high' },
    decision: 'Hold',
    reason: 'Suspected dimensional deviation',
    remarks: 'Web heavy on two readings along the sample.',
    feedback: 'Web thickness above the upper limit. Requested check of the web roll gap before the next bloom.',
  });
  await final({
    who: 'inspector2',
    date: today,
    time: '09:50',
    shift: 'A',
    planNo: 'RP-2026-050',
    section: 'IPE 240',
    heat: 'H24931',
    bloom: 'BL-0201',
    bundle: 'BDL-5001',
    ordered: 12000,
    sampling: 'Continuous check after issue',
    alertReview: 'Bundle is from bloom BL-0201, rolled before the web thickness alert on bloom BL-0216. Web thickness checked on all three pieces: within limits.',
    pieces: [
      { id: 'P-5001-01', bar: 'BAR-0201-A' },
      { id: 'P-5001-02', bar: 'BAR-0201-A' },
      { id: 'P-5001-03', bar: 'BAR-0201-B', decision: 'Refinish', reason: 'Re-straighten for sweep or camber', push: { 'Straightness qxx': 'high' }, defect: 'Sweep', defectValue: 22 },
    ],
  });

  return true;
}
