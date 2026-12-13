/**
 * Every /api request. Routing, access control and validation live in
 * src/core/api.ts; src/server/http.ts handles cookies and request checks.
 */
import { getApp } from '@/server/app';
import { handleWeb } from '@/server/http';

async function handle(request: Request): Promise<Response> {
  const app = getApp();
  try {
    await app.ready;
  } catch {
    return Response.json(
      { error: { code: 'unavailable', message: 'The server is starting or its database is not available. Try again shortly.' } },
      { status: 503, headers: { 'cache-control': 'no-store' } },
    );
  }
  return handleWeb(app.api, request);
}

export { handle as GET, handle as POST, handle as PUT, handle as DELETE };
