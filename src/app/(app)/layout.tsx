import { Suspense } from 'react';
import { AppShell } from '@/ui/shell';

/** Every signed-in screen: the header, the navigation and the session around the page. */
export default function AppLayout({ children }: { children: React.ReactNode }) {
  return (
    <Suspense fallback={null}>
      <AppShell>
        <Suspense fallback={null}>{children}</Suspense>
      </AppShell>
    </Suspense>
  );
}
