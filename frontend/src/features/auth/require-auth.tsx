import { useState, type ReactNode } from 'react';
import { Navigate, useLocation } from 'react-router';
import { LogoMark } from '@/components/brand/logo';
import { ErrorState } from '@/components/ui/feedback';
import { transientSessionError, useSession } from '@/hooks/use-session';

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
  const { data, isPending, error, refetch } = useSession(true);
  const location = useLocation();
  if (isPending) return <FullScreenLoader />;
  const recovering = transientSessionError(error);
  if (error && (!data || !recovering)) {
    return (
      <div className="grid min-h-dvh place-items-center p-6">
        <div>
          <ErrorState error={error} onRetry={() => void refetch()} />
          {recovering && (
            <p role="status" className="text-center text-sm text-muted">
              Reconnecting automatically…
            </p>
          )}
        </div>
      </div>
    );
  }
  if (!data) return <Navigate to="/login" replace state={{ from: location.pathname + location.search }} />;
  // Keep the same subtree mounted during background session checks, including unsaved filters.
  return (
    <>
      {recovering && (
        <div
          role="status"
          className="fixed inset-x-0 bottom-4 z-50 mx-auto w-fit rounded-xl border border-warning bg-card px-4 py-2 text-sm text-warning"
        >
          Backend unavailable. Showing last known data. Reconnecting…
        </div>
      )}
      {children}
    </>
  );
}

export function RedirectIfAuthenticated({ children }: { children: ReactNode }) {
  const { data, isPending } = useSession();
  if (isPending) return <FullScreenLoader />;
  return <AuthEntry signedIn={!!data}>{children}</AuthEntry>;
}

// Mount only after the initial session check. A signed-in visitor opening an
// auth URL goes home. A guest completing the form gets its intended destination.
function AuthEntry({ signedIn, children }: { signedIn: boolean; children: ReactNode }) {
  const [signedInAtEntry] = useState(signedIn);
  const location = useLocation();
  if (signedIn) {
    if (signedInAtEntry) return <Navigate to="/" replace />;
    if (/^\/register\/?$/i.test(location.pathname)) return <Navigate to="/projects" replace />;
    const from = (location.state as { from?: unknown } | null)?.from;
    const local =
      typeof from === 'string' &&
      /^\/(?![/\\])/.test(from) &&
      !/^\/(login|register)\/?([?#]|$)/i.test(from);
    return <Navigate to={local ? from : '/'} replace />;
  }
  return <>{children}</>;
}
