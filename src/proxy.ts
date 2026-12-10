/**
 * Sends a visitor without a session cookie straight to the sign-in page.
 *
 * This is only a shortcut for the browser. It is not the access control:
 * pages hold no data, and every /api request checks the session and the
 * user's level on the server (src/core/api.ts).
 */
import { NextResponse, type NextRequest } from 'next/server';

const COOKIES = ['__Host-qc_session', 'qc_session'];

export function proxy(request: NextRequest) {
  if (COOKIES.some((name) => request.cookies.has(name))) return NextResponse.next();
  const { pathname, search } = request.nextUrl;
  const login = new URL('/login', request.url);
  if (pathname !== '/') login.searchParams.set('next', pathname + search);
  return NextResponse.redirect(login);
}

export const config = {
  // Application pages only: not the API, the sign-in page, Next.js internals or files.
  matcher: ['/((?!api|login|_next|.*\\..*).*)'],
};
