/**
 * Browser client for the API (production binding: HTTP to /api).
 * The demonstration build swaps this module for one that calls the same API
 * in the browser tab; the screens do not know the difference.
 */
import { ApiFailure, type ApiClient, type CallOptions, type GeneratedFile, type SaveOutcome } from './api-types';

type Listener = () => void;
const listeners = new Set<Listener>();

/** Called when the server says the session is gone. */
export function onSignedOut(listener: Listener): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

const clean = (query?: Record<string, string | number | undefined | null>): string => {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(query ?? {})) {
    if (value !== undefined && value !== null && value !== '') params.set(key, String(value));
  }
  const text = params.toString();
  return text ? `?${text}` : '';
};

async function call<T>(method: string, path: string, options: CallOptions = {}): Promise<T> {
  let response: Response;
  try {
    response = await fetch(`/api${path}${clean(options.query)}`, {
      method,
      headers: {
        'x-qc-request': '1',
        ...(options.body !== undefined ? { 'content-type': 'application/json' } : {}),
        ...(options.background ? { 'x-qc-background': '1' } : {}),
      },
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      credentials: 'same-origin',
      cache: 'no-store',
    });
  } catch {
    throw new ApiFailure(0, 'offline', 'The server cannot be reached. Check the network connection and try again.');
  }
  const isJson = response.headers.get('content-type')?.includes('json');
  const data = isJson ? await response.json().catch(() => null) : null;
  if (!response.ok) {
    const error = data?.error ?? {};
    if (response.status === 401 && path !== '/auth/login') listeners.forEach((listener) => listener());
    throw new ApiFailure(
      response.status,
      error.code ?? 'error',
      error.message ?? 'The server could not complete this action.',
      error.field,
    );
  }
  return data as T;
}

export const api: ApiClient = {
  get: (path, query, options) => call('GET', path, { ...options, query }),
  post: (path, body, options) => call('POST', path, { ...options, body: body ?? {} }),
  put: (path, body, options) => call('PUT', path, { ...options, body: body ?? {} }),
  del: (path, options) => call('DELETE', path, options),
  async file(path, query) {
    const response = await fetch(`/api${path}${clean(query)}`, {
      headers: { 'x-qc-request': '1' },
      credentials: 'same-origin',
      cache: 'no-store',
    });
    if (!response.ok) {
      const data = await response.json().catch(() => null);
      throw new ApiFailure(response.status, data?.error?.code ?? 'error', data?.error?.message ?? 'The file could not be prepared.');
    }
    const name = /filename="([^"]+)"/.exec(response.headers.get('content-disposition') ?? '')?.[1] ?? 'export.csv';
    return { content: await response.text(), filename: name, contentType: response.headers.get('content-type') ?? 'text/plain' };
  },
};

/** Hands a generated file (a CSV export) to the browser as a download. */
export async function saveFile(file: GeneratedFile): Promise<SaveOutcome> {
  const url = URL.createObjectURL(new Blob([file.content], { type: file.contentType }));
  const link = document.createElement('a');
  link.href = url;
  link.download = file.filename;
  document.body.append(link);
  link.click();
  link.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
  return 'saved';
}

/** What the hosting page allows. The demonstration build turns these off. */
export const capabilities = { download: true, print: true, demo: false };
