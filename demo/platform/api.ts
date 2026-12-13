/**
 * Demonstration binding of the API client: the same API (src/core/api.ts)
 * runs inside the browser tab on in-memory storage filled with sample data.
 * Nothing is sent anywhere, and everything is lost when the page is reloaded.
 *
 * The build (demo/build.ts) uses this module wherever the screens import
 * "@/platform/api".
 */
import { createApi, type Api, type Me } from '@/core/api';
import { withDefaults } from '@/core/defaults';
import { DEMO_PASSWORD, DEMO_USERS, seedDemo } from '@/core/demo-seed';
import { createMemoryRepo } from '@/core/memory-repo';
import { ApiFailure, type ApiClient, type CallOptions, type GeneratedFile, type Query, type SaveOutcome } from '@/platform/api-types';
import { browserPlatform } from './platform';

type Listener = () => void;

/** Set by the build (DEMO_ORG): the organisation name to show instead of the configured one. Empty keeps it. */
declare const __DEMO_ORG__: string;
export const DEMO_ORG: string = typeof __DEMO_ORG__ === 'string' ? __DEMO_ORG__ : '';

// ---------------------------------------------------------------- the in-browser server

let server: { api: Api; ready: Promise<unknown> };
let token: string | null = null;

function start(): void {
  const repo = createMemoryRepo();
  server = {
    api: createApi({ repo, platform: browserPlatform, log: (error) => console.error(error) }),
    ready: seedDemo(repo, browserPlatform).then(async () => {
      if (DEMO_ORG) await repo.saveSettings({ ...withDefaults(await repo.loadSettings()), orgName: DEMO_ORG });
    }),
  };
  token = null;
}
start();

// ---------------------------------------------------------------- what the demonstration bar shows

export type DemoState = { username: string | null; fullName: string; epoch: number };

let state: DemoState = { username: null, fullName: '', epoch: 0 };
const watchers = new Set<Listener>();

const setState = (change: Partial<DemoState>): void => {
  state = { ...state, ...change };
  watchers.forEach((watcher) => watcher());
};

export const demoState = (): DemoState => state;
export function watchDemo(watcher: Listener): () => void {
  watchers.add(watcher);
  return () => watchers.delete(watcher);
}

export { DEMO_PASSWORD, DEMO_USERS };

// ---------------------------------------------------------------- the client the screens use

const signedOut = new Set<Listener>();

/** Called when the session is gone (idle sign-out, password reset by the administrator). */
export function onSignedOut(listener: Listener): () => void {
  signedOut.add(listener);
  return () => signedOut.delete(listener);
}

const strings = (query?: Query): Record<string, string> => {
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') out[key] = String(value);
  }
  return out;
};

/** What crosses the wire in the installed system is JSON: copy, so that screens and storage never share objects. */
const viaJson = <T>(value: T): T => (value === undefined ? value : (JSON.parse(JSON.stringify(value)) as T));

async function send(method: string, path: string, options: CallOptions = {}) {
  await server.ready;
  const response = await server.api.handle({
    method,
    path,
    query: strings(options.query),
    body: viaJson(options.body),
    token,
    ip: '',
    userAgent: 'Demonstration',
    background: options.background,
  });
  if (response.session === 'clear') {
    token = null;
    setState({ username: null, fullName: '' });
  } else if (response.session) {
    token = response.session.token;
  }
  if (response.status >= 400) {
    const error = (response.body as { error?: { code?: string; message?: string; field?: string } } | undefined)?.error ?? {};
    if (response.status === 401 && path !== '/auth/login') {
      token = null;
      setState({ username: null, fullName: '' });
      signedOut.forEach((listener) => listener());
    }
    throw new ApiFailure(response.status, error.code ?? 'error', error.message ?? 'This action could not be completed.', error.field);
  }
  return response;
}

async function call<T>(method: string, path: string, options: CallOptions = {}): Promise<T> {
  const response = await send(method, path, options);
  const body = viaJson(response.body) as T;
  if (path === '/auth/login' || path === '/auth/me') {
    const me = body as unknown as Me;
    if (me?.user && me.user.username !== state.username) setState({ username: me.user.username, fullName: me.user.fullName });
  }
  return body;
}

export const api: ApiClient = {
  get: (path, query, options) => call('GET', path, { ...options, query }),
  post: (path, body, options) => call('POST', path, { ...options, body: body ?? {} }),
  put: (path, body, options) => call('PUT', path, { ...options, body: body ?? {} }),
  del: (path, options) => call('DELETE', path, options),
  async file(path, query) {
    const response = await send('GET', path, { query });
    if (!response.file) throw new ApiFailure(500, 'error', 'The file could not be prepared.');
    return { ...response.file };
  },
};

/** The page that shows the demonstration cannot print, and saves a file only where its host offers to. */
export const capabilities = { download: false, print: false, demo: true };

/**
 * Saving a file. A page shown as a Claude artifact may not download by itself:
 * it asks its host, which confirms with the viewer. The host's answer to "can
 * you save files?" is asked for once, when the page opens, because it can take
 * a while; until it has said yes, and anywhere else, the CSV is shown on screen.
 */
type Downloads = { save(request: { filename: string; data: string }): Promise<{ status: string }> };
let downloads: Downloads | null = null;
const host = (globalThis as { claude?: { use?: (name: string) => Promise<unknown> } }).claude;
if (typeof host?.use === 'function') {
  host.use('downloads').then(
    (namespace) => {
      downloads = (namespace as Downloads | null) ?? null;
    },
    () => undefined,
  );
}

export async function saveFile(file: GeneratedFile): Promise<SaveOutcome> {
  if (!downloads) return 'unavailable';
  try {
    await downloads.save({ filename: file.filename, data: file.content });
    return 'saved';
  } catch (error) {
    return (error as { code?: string } | null)?.code === 'declined' ? 'declined' : 'unavailable';
  }
}

// ---------------------------------------------------------------- demonstration controls

/** Signs in as one of the sample accounts, replacing whoever is signed in. */
export async function signInAs(username: string): Promise<void> {
  if (token) await call('POST', '/auth/logout', { body: {} }).catch(() => undefined);
  await call<Me>('POST', '/auth/login', { body: { username, password: DEMO_PASSWORD } });
  setState({ epoch: state.epoch + 1 });
}

/** Throws everything away and starts again from the sample data. */
export function resetDemo(): void {
  start();
  setState({ username: null, fullName: '', epoch: state.epoch + 1 });
}
