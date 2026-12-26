import { Suspense, useEffect } from 'react';
import { Outlet, useLocation, useNavigate } from 'react-router';
import { useQueryClient } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { Dialog as D } from 'radix-ui';
import { toast } from 'sonner';
import { Skeleton } from '@/components/ui/feedback';
import { useSession } from '@/hooks/use-session';
import { onUnauthorized } from '@/services/api';
import { queryKeys } from '@/services/endpoints';
import { socketManager } from '@/services/socket';
import { useUiStore } from '@/stores/ui-store';
import { cn } from '@/utils/cn';
import { SidebarContent } from './sidebar';
import { Topbar } from './topbar';

export function PageSkeleton() {
  return (
    <div className="space-y-6" aria-busy="true" aria-label="Loading page">
      <Skeleton className="h-8 w-56" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-28 rounded-[14px]" />
        ))}
      </div>
      <Skeleton className="h-72 rounded-[14px]" />
    </div>
  );
}

/** Keeps one authenticated socket per tab and reacts to org-wide realtime events. */
function useRealtime(enabled: boolean) {
  const qc = useQueryClient();
  const navigate = useNavigate();

  useEffect(() => {
    if (!enabled) return undefined;
    socketManager.connect();
    socketManager.onSessionRevoked(() => {
      socketManager.disconnect();
      qc.setQueryData(queryKeys.session, null);
      toast.message('Your session ended. Sign in again to continue.');
      navigate('/login', { replace: true });
    });
    // After a reconnect, refetch REST data so the UI catches up with anything missed.
    socketManager.onReconnect(() => {
      void qc.invalidateQueries({
        predicate: (q) => q.queryKey[0] !== 'session' || q.state.status === 'error',
      });
    });
    onUnauthorized(() => qc.setQueryData(queryKeys.session, null));

    const refresh = () => {
      void qc.invalidateQueries({ queryKey: ['incidents'] });
      void qc.invalidateQueries({ queryKey: ['overview'] });
      void qc.invalidateQueries({ queryKey: queryKeys.projects });
    };
    const offs = [
      socketManager.on('incident:created', (i) => {
        refresh();
        toast.error(`${i.key} opened: ${i.title}`, {
          description: `${i.projectName} · predicted ${i.prediction.label}`,
          action: { label: 'View', onClick: () => navigate(`/incidents/${i.id}`) },
        });
      }),
      socketManager.on('incident:updated', (i) => {
        refresh();
        void qc.invalidateQueries({ queryKey: queryKeys.incident(i.id) });
        if (i.status === 'resolved')
          toast.success(`${i.key} resolved`, {
            description: 'Three consecutive healthy predictions confirmed recovery.',
          });
      }),
      socketManager.on(
        'incident:event',
        (e) => void qc.invalidateQueries({ queryKey: queryKeys.incident(e.incidentId) }),
      ),
    ];
    return () => {
      offs.forEach((off) => off());
      socketManager.disconnect();
    };
  }, [enabled, qc, navigate]);
}

export function AppLayout() {
  const { data: session } = useSession();
  const collapsed = useUiStore((s) => s.sidebarCollapsed);
  const mobileOpen = useUiStore((s) => s.mobileNavOpen);
  const setMobileOpen = useUiStore((s) => s.setMobileNav);
  const location = useLocation();
  useRealtime(!!session);

  useEffect(() => setMobileOpen(false), [location.pathname, setMobileOpen]);
  if (!session) return null;

  return (
    <div className="flex min-h-dvh">
      <a
        href="#main"
        className="sr-only focus:not-sr-only focus:fixed focus:top-2 focus:left-2 focus:z-50 focus:rounded-lg focus:bg-accent focus:px-3 focus:py-2 focus:text-bg"
      >
        Skip to content
      </a>
      <aside
        className={cn(
          'sticky top-0 hidden h-dvh shrink-0 border-r border-border/80 bg-bg-2/70 transition-[width] duration-200 lg:block',
          collapsed ? 'w-[68px]' : 'w-[252px]',
        )}
      >
        <SidebarContent session={session} collapsed={collapsed} />
      </aside>

      <D.Root open={mobileOpen} onOpenChange={setMobileOpen}>
        <D.Portal>
          <D.Overlay className="fixed inset-0 z-40 bg-black/60 lg:hidden" />
          <D.Content className="fixed inset-y-0 left-0 z-50 w-[280px] max-w-[85vw] border-r border-border bg-bg-2 shadow-[var(--shadow-pop)] focus:outline-none lg:hidden">
            <D.Title className="sr-only">Navigation</D.Title>
            <D.Description className="sr-only">Main navigation</D.Description>
            <SidebarContent session={session} collapsed={false} onNavigate={() => setMobileOpen(false)} />
          </D.Content>
        </D.Portal>
      </D.Root>

      <div className="flex min-w-0 flex-1 flex-col">
        <Topbar session={session} onOpenMobileNav={() => setMobileOpen(true)} />
        <main id="main" className="mx-auto w-full max-w-[1480px] flex-1 px-4 py-6 sm:px-6 lg:px-8 lg:py-8">
          <motion.div
            key={location.pathname}
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.22, ease: [0.2, 0.8, 0.2, 1] }}
          >
            <Suspense fallback={<PageSkeleton />}>
              <Outlet />
            </Suspense>
          </motion.div>
        </main>
      </div>
    </div>
  );
}
