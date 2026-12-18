import type { ReactNode } from 'react';
import { CircleAlert, PlugZap, Radio } from 'lucide-react';
import type { ServiceStatus } from '@sentinel/shared';
import { Badge, StatusDot } from '@/components/ui/badge';
import { Card } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';
import { NoProjectState } from '@/features/simulation/no-project';
import { useConnectionStore } from '@/stores/connection-store';
import { cn } from '@/utils/cn';
import { formatRelative } from '@/utils/format';
import { STATUS_TONE } from './format';

/** Mandatory label on every LIVE page: values come from real SDK telemetry, never from the simulator. */
export function LiveBadge({ className }: { className?: string }) {
  return (
    <Badge tone="info" mono className={className} title="Real telemetry sent by services instrumented with the Sentinel SDK">
      <Radio className="size-3" aria-hidden /> Live data
    </Badge>
  );
}

export function ServiceStatusBadge({ status, reason }: { status: ServiceStatus; reason?: string }) {
  return (
    <Badge tone={STATUS_TONE[status]} mono title={reason}>
      <StatusDot tone={STATUS_TONE[status]} pulse={status === 'HEALTHY'} />
      {status}
    </Badge>
  );
}

export function Kpi({
  label,
  value,
  unit,
  hint,
  tone = 'neutral',
  loading,
}: {
  label: string;
  value: ReactNode;
  unit?: string;
  hint?: ReactNode;
  tone?: 'neutral' | 'accent' | 'warning' | 'critical';
  loading?: boolean;
}) {
  const color = { neutral: 'text-fg', accent: 'text-accent', warning: 'text-warning', critical: 'text-critical' }[tone];
  return (
    <Card className="min-w-0 p-4">
      <div className="truncate text-[12px] font-medium text-muted">{label}</div>
      {loading ? (
        <Skeleton className="mt-2 h-7 w-20" />
      ) : (
        <div className="mt-1 flex items-baseline gap-1">
          <span className={cn('truncate text-[22px] font-semibold tracking-tight tabular', color)}>{value}</span>
          {unit && <span className="font-mono text-[11px] text-muted">{unit}</span>}
        </div>
      )}
      {hint && <div className="mt-1 truncate text-[11.5px] text-subtle">{hint}</div>}
    </Card>
  );
}

/** Shared guard for LIVE pages: no project, loading, API errors, socket state and the no-data state. */
export function LiveGuard({
  projectsPending,
  hasProject,
  query,
  empty,
  children,
}: {
  projectsPending: boolean;
  hasProject: boolean;
  query: { isPending: boolean; error: unknown; refetch: () => unknown; data?: unknown };
  empty?: boolean;
  children: ReactNode;
}) {
  if (projectsPending) return <PageSkeleton />;
  if (!hasProject) return <NoProjectState />;
  if (query.isPending && !query.data) return <PageSkeleton />;
  if (query.error && !query.data)
    return (
      <Card>
        <ErrorState error={query.error} onRetry={() => void query.refetch()} />
      </Card>
    );
  if (empty) return <NoTelemetry />;
  return <>{children}</>;
}

export function NoTelemetry() {
  return (
    <Card>
      <EmptyState
        icon={<PlugZap />}
        title="No live telemetry for this project yet"
        description="Nothing here is simulated: this view only shows data sent by services instrumented with the Sentinel SDK. Create an ingestion key and connect a service (for the local ShopSphere demo run npm run monitor:setup, then restart ShopSphere)."
        action={
          <LinkButton to="/live/integrations" variant="primary">
            Open SDK integrations
          </LinkButton>
        }
      />
    </Card>
  );
}

export function PageSkeleton() {
  return (
    <div className="space-y-4" aria-busy="true" aria-label="Loading">
      <div className="grid grid-cols-2 gap-3 lg:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-[86px] rounded-xl" />
        ))}
      </div>
      <Skeleton className="h-64 rounded-xl" />
    </div>
  );
}

/** Warns that values may be stale while the dashboard's realtime connection is down. */
export function StaleBanner({ lastTelemetryAt }: { lastTelemetryAt?: string | null }) {
  const status = useConnectionStore((s) => s.status);
  if (status === 'connected') return null;
  return (
    <div role="status" className="mb-4 flex items-center gap-2 rounded-xl border border-warning/30 bg-warning/8 px-4 py-2.5 text-[12.5px] text-warning">
      <CircleAlert className="size-4 shrink-0" aria-hidden />
      Realtime connection to Sentinel is {status}. Data refreshes every 15 s until it reconnects.
      {lastTelemetryAt && <span className="text-warning/80">Last telemetry {formatRelative(lastTelemetryAt)}.</span>}
    </div>
  );
}

export function Table({ head, children, className }: { head: ReactNode[]; children: ReactNode; className?: string }) {
  return (
    <div className={cn('overflow-x-auto', className)}>
      <table className="w-full min-w-[640px] text-left text-[12.5px]">
        <thead>
          <tr className="border-b border-border text-[11px] tracking-wide text-subtle uppercase">
            {head.map((h, i) => (
              <th key={i} scope="col" className={cn('px-3 py-2 font-medium', i > 0 && 'text-right', i === 0 && 'pl-5')}>
                {h}
              </th>
            ))}
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">{children}</tbody>
      </table>
    </div>
  );
}

export function Td({ children, first, className, title }: { children: ReactNode; first?: boolean; className?: string; title?: string }) {
  return (
    <td title={title} className={cn('px-3 py-2 tabular', first ? 'pl-5 text-left' : 'text-right', className)}>
      {children}
    </td>
  );
}
