/**
 * Test harness: the real API and services over the in-memory adapter, with a
 * clock the test controls and one user per user level.
 */
import { createHash, randomUUID } from 'node:crypto';
import { createApi, type ApiResponse } from '@/core/api';
import { newUserRecord, seedMasterData } from '@/core/defaults';
import { createMemoryRepo } from '@/core/memory-repo';
import type { Platform, Repo } from '@/core/ports';
import { ROLES, ROLE_LABELS, type Role } from '@/domain/permissions';

export const PASSWORD = 'Correct-Horse-42';

export type TestPlatform = Platform & { advance(minutes: number): void };

export function testPlatform(start = '2026-12-10T06:00:00.000Z'): TestPlatform {
  let now = new Date(start);
  let counter = 0;
  return {
    // Fast stand-in for scrypt: tests exercise the flow, not the hash.
    hashPassword: async (password) => `test$${password}`,
    verifyPassword: async (password, hash) => hash === `test$${password}`,
    randomToken: () => `token-${(counter += 1)}-${randomUUID()}`,
    sha256: async (text) => createHash('sha256').update(text).digest('hex'),
    uuid: () => randomUUID(),
    now: () => new Date(now),
    advance(minutes) {
      now = new Date(now.getTime() + minutes * 60_000);
    },
  };
}

export type Client = {
  get(path: string, query?: Record<string, string>): Promise<ApiResponse>;
  post(path: string, body?: unknown): Promise<ApiResponse>;
  put(path: string, body?: unknown): Promise<ApiResponse>;
  del(path: string): Promise<ApiResponse>;
  token: string | null;
};

export async function makeApp(options: { repo?: Repo } = {}) {
  const repo = options.repo ?? createMemoryRepo();
  const platform = testPlatform();
  await seedMasterData(repo, platform);
  for (const role of ROLES) {
    await repo.insert(
      'user',
      newUserRecord(platform, {
        username: role,
        fullName: `${ROLE_LABELS[role]} Tester`,
        role,
        passwordHash: await platform.hashPassword(PASSWORD),
        mustChangePassword: false,
      }),
    );
  }
  const errors: unknown[] = [];
  const api = createApi({ repo, platform, log: (error) => errors.push(error) });

  const client = (token: string | null): Client => {
    const call = (method: string, path: string, body?: unknown, query: Record<string, string> = {}) =>
      api.handle({ method, path, query, body, token, ip: '10.0.0.7', userAgent: 'vitest' });
    return {
      token,
      get: (path, query) => call('GET', path, undefined, query),
      post: (path, body) => call('POST', path, body),
      put: (path, body) => call('PUT', path, body),
      del: (path) => call('DELETE', path),
    };
  };

  const sessions = new Map<string, Client>();
  /** A signed-in client for the user of the given level (or any username). */
  async function as(username: Role | string, password = PASSWORD): Promise<Client> {
    const cached = sessions.get(username);
    if (cached) return cached;
    const response = await client(null).post('/auth/login', { username, password });
    if (response.status !== 200 || !response.session || response.session === 'clear') {
      throw new Error(`Sign-in failed for ${username}: ${JSON.stringify(response.body)}`);
    }
    const signedIn = client(response.session.token);
    sessions.set(username, signedIn);
    return signedIn;
  }

  return { repo, platform, api, as, anonymous: client(null), client, errors, forget: (name: string) => sessions.delete(name) };
}

export type TestApp = Awaited<ReturnType<typeof makeApp>>;

/** The message of an error response. */
export const messageOf = (response: ApiResponse): string =>
  (response.body as { error?: { message?: string } })?.error?.message ?? '';

export const codeOf = (response: ApiResponse): string =>
  (response.body as { error?: { code?: string } })?.error?.code ?? '';

// ---------------------------------------------------------------- sample entries

/** Readings for IPE 200 at the hot saw, all inside EN 10034 limits. */
export const IPE200_HOT = {
  'Section depth': '200.4',
  'Flange width — DS': '100.2',
  'Flange width — OS': '100.1',
  'Web thickness': '5.7',
  'Flange thickness — DS top': '8.6',
  'Flange thickness — DS bottom': '8.5',
  'Flange thickness — OS top': '8.4',
  'Flange thickness — OS bottom': '8.5',
  'Out of square': '0.6',
  'Web off-centre': '1.1',
  'Mass per metre': '22.6',
};

export const IPE200_FINAL = {
  'Cut length': '12010',
  'Straightness qxx': '6',
  'Straightness qyy': '4',
  'Out of square': '0.5',
  'Web off-centre': '1.0',
};

export const planBody = (planNo = 'RP-2026-101') => ({
  planNo,
  date: '2026-12-10',
  shift: 'A',
  preparedBy: 'Production Tester',
  remarks: '',
  lines: [
    { section: 'IPE 200', grade: 'S275JR', heat: 'H24871', blooms: 40 },
    { section: 'UPN 200', grade: 'S355JR', heat: '', blooms: 25 },
  ],
});

export const hotBody = (overrides: Record<string, unknown> = {}, values: Record<string, string> = IPE200_HOT) => ({
  stage: 'hot',
  planNo: 'RP-2026-101',
  planLine: 1,
  date: '2026-12-10',
  shift: 'A',
  inspectionTime: '10:15',
  location: 'Hot saw',
  heat: 'H24871',
  limitSetId: 'en-default',
  reportNo: 'PR-0101',
  bloom: 'BL-0007',
  sample: 'HS-S-01',
  basis: 'Cooled sample',
  instruments: 'VC-014',
  feedback: 'Profile within limits; no adjustment requested.',
  recipient: 'Shift foreman',
  feedbackTime: '10:25',
  pieces: [{ surface: 'Acceptable', decision: 'Prime', values }],
  ...overrides,
});

export const finalPiece = (n: number, overrides: Record<string, unknown> = {}) => ({
  id: `P-${String(n).padStart(3, '0')}`,
  bar: 'BAR-0007-A',
  surface: 'Acceptable',
  decision: 'Prime',
  values: IPE200_FINAL,
  ...overrides,
});

export const finalBody = (overrides: Record<string, unknown> = {}) => ({
  stage: 'final',
  planNo: 'RP-2026-101',
  planLine: 1,
  date: '2026-12-10',
  shift: 'A',
  inspectionTime: '14:40',
  location: 'Cold saw',
  heat: 'H24871',
  limitSetId: 'en-default',
  entryMode: 'detail',
  bundle: 'BDL-551',
  bloom: 'BL-0007',
  sampling: 'Random sampling',
  ordered: '12000',
  lengthMode: 'symmetric',
  total: 2,
  pieces: [finalPiece(1), finalPiece(2)],
  ...overrides,
});
