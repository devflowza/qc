/**
 * Demonstration binding of navigation: the screens of one page, switched in
 * memory. The build (demo/build.ts) uses this module wherever the screens
 * import "@/platform/nav".
 */
import { useCallback, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react';

let address = '/login';
const listeners = new Set<() => void>();

const subscribe = (listener: () => void): (() => void) => {
  listeners.add(listener);
  return () => listeners.delete(listener);
};

/** Shows another screen. */
export function go(href: string): void {
  if (href === address) return;
  address = href;
  listeners.forEach((listener) => listener());
  try {
    window.scrollTo(0, 0);
  } catch {
    // Not every host lets a page scroll itself.
  }
}

const pathOf = (href: string): string => href.split(/[?#]/)[0] || '/';
const queryOf = (href: string): URLSearchParams => new URLSearchParams(href.split('#')[0].split('?')[1] ?? '');

export function Link(props: {
  href: string;
  children: ReactNode;
  className?: string;
  'aria-current'?: 'page' | undefined;
  onClick?: () => void;
  title?: string;
}) {
  const { href, onClick, children, ...rest } = props;
  const follow = (event: MouseEvent) => {
    event.preventDefault();
    onClick?.();
    go(href);
  };
  return (
    <a {...rest} href="#" onClick={follow}>
      {children}
    </a>
  );
}

/** The current path, e.g. "/register". */
export function usePath(): string {
  return useSyncExternalStore(subscribe, () => pathOf(address));
}

export function useNavigate(): (href: string, options?: { replace?: boolean }) => void {
  return useCallback((href) => go(href), []);
}

/** One value from the query string. */
export function useQueryValue(name: string): string {
  return useSyncExternalStore(subscribe, () => queryOf(address).get(name) ?? '');
}

/** The address being shown, to return to it after signing in again. */
export const currentPath = (): string => address;
