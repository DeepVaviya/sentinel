import type { ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { LogoMark } from '@/components/brand/logo';
import { ErrorState } from '@/components/ui/feedback';
import { useSession } from '@/hooks/use-session';

export function FullScreenLoader({ label = 'Loading Sentinel' }: { label?: string }) {
  return (
    <div className="grid min-h-dvh place-items-center" role="status" aria-live="polite">
      <div className="flex flex-col items-center gap-4">
        <LogoMark className="size-10 animate-pulse-soft" />
        <span className="font-mono text-[11px] tracking-[0.2em] text-subtle uppercase">{label}</span>
      </div>
    </div>
  );
}

/** Guards private routes. The session lives in an HttpOnly cookie, so this asks the API who we are. */
export function RequireAuth({ children }: { children: ReactNode }) {
  const { data, isPending, error, refetch } = useSession();
  const location = useLocation();
  if (isPending) return <FullScreenLoader />;
  if (error) {
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <ErrorState error={error} onRetry={() => void refetch()} />
      </div>
    );
  }
  if (!data) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  return <>{children}</>;
}

export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { data, isPending } = useSession();
  if (isPending) return <FullScreenLoader />;
  if (data) return <Navigate to="/" replace />;
  return <>{children}</>;
}
