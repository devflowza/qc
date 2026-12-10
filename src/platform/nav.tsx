'use client';

/**
 * Navigation (production binding: the Next.js router).
 * The demonstration build swaps this module for an in-memory router.
 */
import NextLink from 'next/link';
import { usePathname, useRouter, useSearchParams } from 'next/navigation';
import { useCallback, type ReactNode } from 'react';

export function Link(props: {
  href: string;
  children: ReactNode;
  className?: string;
  'aria-current'?: 'page' | undefined;
  onClick?: () => void;
  title?: string;
}) {
  return <NextLink prefetch={false} {...props} />;
}

/** The current path, e.g. "/register". */
export function usePath(): string {
  return usePathname() ?? '/';
}

export function useNavigate(): (href: string, options?: { replace?: boolean }) => void {
  const router = useRouter();
  return useCallback(
    (href, options) => (options?.replace ? router.replace(href) : router.push(href)),
    [router],
  );
}

/** One value from the query string. The calling screen must sit inside a Suspense boundary. */
export function useQueryValue(name: string): string {
  return useSearchParams()?.get(name) ?? '';
}

/** The address being shown, to return to it after signing in again. */
export const currentPath = (): string => window.location.pathname + window.location.search;
