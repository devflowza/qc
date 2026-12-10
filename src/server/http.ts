/**
 * HTTP adapter: turns a web Request into a call on the framework-independent
 * API (src/core/api.ts) and its answer back into a Response.
 *
 * What is enforced here, before the API sees a request:
 *   - every /api call must carry the header the application's own pages send
 *     (x-qc-request). A form or script on another website cannot add it without
 *     a cross-origin permission this server never grants, which stops
 *     cross-site request forgery;
 *   - a request that changes data must also come from this origin;
 *   - request bodies are limited in size and must be JSON.
 */
import type { Api, ApiResponse } from '@/core/api';

/** Plain HTTP on the plant network (no TLS): the cookie cannot be marked Secure. */
export const insecureCookies = (): boolean => process.env.QC_INSECURE_COOKIES === '1';

/**
 * The session cookie. Over HTTPS it carries the __Host- prefix, which browsers
 * accept only as Secure, for this exact host and for the whole site.
 */
export const sessionCookieName = (): string => (insecureCookies() ? 'qc_session' : '__Host-qc_session');

const MAX_BODY_BYTES = 1_000_000;
const UNSAFE = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

const json = (status: number, body: unknown, headers: Record<string, string> = {}): Response =>
  new Response(JSON.stringify(body), {
    status,
    headers: { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store', ...headers },
  });

const refuse = (status: number, code: string, message: string): Response => json(status, { error: { code, message } });

export function readCookie(header: string | null, name: string): string | null {
  for (const part of (header ?? '').split(';')) {
    const at = part.indexOf('=');
    if (at > 0 && part.slice(0, at).trim() === name) {
      const value = part.slice(at + 1).trim();
      return value ? decodeURIComponent(value) : null;
    }
  }
  return null;
}

function cookieHeader(value: string, clear = false): string {
  const parts = [`${sessionCookieName()}=${encodeURIComponent(value)}`, 'Path=/', 'HttpOnly', 'SameSite=Lax'];
  if (!insecureCookies()) parts.push('Secure');
  // No Expires: the cookie goes when the browser closes. The server ends the
  // session by itself after the idle timeout and the maximum session length.
  if (clear) parts.push('Max-Age=0');
  return parts.join('; ');
}

/**
 * The caller's network address. Only a reverse proxy we run can be believed:
 * QC_TRUST_PROXY is the number of proxies in front of the application, and the
 * address is read that many places from the end of X-Forwarded-For. Without
 * it the address is unknown and left empty.
 */
export function clientIp(headers: Headers): string {
  const hops = Number(process.env.QC_TRUST_PROXY);
  if (!Number.isInteger(hops) || hops < 1) return '';
  const chain = (headers.get('x-forwarded-for') ?? '')
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean);
  return (chain[chain.length - hops] ?? '').slice(0, 64);
}

/** True when a data-changing request was sent by a page of this application. */
function sameOrigin(request: Request): boolean {
  const site = request.headers.get('sec-fetch-site');
  if (site) return site === 'same-origin';
  const origin = request.headers.get('origin');
  if (!origin) return true; // Not a browser, or a browser too old to say: the request header check still applies.
  let host: string;
  try {
    host = new URL(origin).host.toLowerCase();
  } catch {
    return false;
  }
  const allowed = new Set<string>();
  const add = (value: string | null | undefined) => {
    if (value) allowed.add(value.trim().toLowerCase());
  };
  add(request.headers.get('host'));
  if (Number(process.env.QC_TRUST_PROXY) >= 1) add(request.headers.get('x-forwarded-host')?.split(',')[0]);
  for (const entry of (process.env.QC_PUBLIC_ORIGIN ?? '').split(',')) {
    try {
      if (entry.trim()) add(new URL(entry.trim()).host);
    } catch {
      // A malformed entry allows nothing.
    }
  }
  return allowed.has(host);
}

async function readBody(request: Request): Promise<{ body: unknown } | Response> {
  if (!UNSAFE.has(request.method)) return { body: undefined };
  const declared = Number(request.headers.get('content-length') ?? '0');
  if (declared > MAX_BODY_BYTES) return refuse(413, 'too_large', 'The request is too large.');
  if (!request.body) return { body: {} };
  const reader = request.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  for (;;) {
    const { done, value } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_BODY_BYTES) {
      await reader.cancel().catch(() => undefined);
      return refuse(413, 'too_large', 'The request is too large.');
    }
    chunks.push(value);
  }
  if (size === 0) return { body: {} };
  const type = request.headers.get('content-type') ?? '';
  if (!type.toLowerCase().includes('application/json')) {
    return refuse(415, 'unsupported', 'Send the request as JSON.');
  }
  try {
    return { body: JSON.parse(Buffer.concat(chunks).toString('utf8')) };
  } catch {
    return refuse(400, 'invalid', 'The request could not be read.');
  }
}

function toResponse(result: ApiResponse): Response {
  const headers: Record<string, string> = {};
  if (result.session === 'clear') headers['set-cookie'] = cookieHeader('', true);
  else if (result.session) headers['set-cookie'] = cookieHeader(result.session.token);
  if (result.file) {
    const filename = result.file.filename.replace(/[^\w.\- ]+/g, '_');
    return new Response(result.file.content, {
      status: result.status,
      headers: {
        'content-type': result.file.contentType,
        'content-disposition': `attachment; filename="${filename}"`,
        'cache-control': 'no-store',
        ...headers,
      },
    });
  }
  return json(result.status, result.body ?? { ok: true }, headers);
}

export async function handleWeb(api: Api, request: Request): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/^\/api(?=\/|$)/, '') || '/';
  const method = request.method.toUpperCase();
  const health = method === 'GET' && path === '/health';

  if (!health && request.headers.get('x-qc-request') !== '1') {
    return refuse(403, 'forbidden', 'This request was not sent by the application.');
  }
  if (UNSAFE.has(method) && !sameOrigin(request)) {
    return refuse(403, 'forbidden', 'This request was not sent by the application.');
  }

  const read = await readBody(request);
  if (read instanceof Response) return read;

  const result = await api.handle({
    method,
    path,
    query: Object.fromEntries(url.searchParams),
    body: read.body,
    token: readCookie(request.headers.get('cookie'), sessionCookieName()),
    ip: clientIp(request.headers),
    userAgent: request.headers.get('user-agent') ?? '',
    background: request.headers.get('x-qc-background') === '1',
  });
  return toResponse(result);
}
