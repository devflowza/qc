import { Suspense } from 'react';
import { LoginScreen } from '@/ui/screens/login';

export default function LoginPage() {
  return (
    <Suspense fallback={null}>
      <LoginScreen />
    </Suspense>
  );
}
