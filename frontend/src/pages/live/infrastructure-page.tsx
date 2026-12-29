import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import type { ObservabilityData } from '@sentinel/shared';
import { RefreshCw } from 'lucide-react';
import { Link } from 'react-router';
import { PageHeader } from '@/components/ui/page-header';
import { Button } from '@/components/ui/button';
import { Select } from '@/components/ui/input';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { LiveBadge } from '@/features/live/common';
import { InfrastructureMap } from '@/features/live/infrastructure-map';
import { topology } from '@/features/live/infrastructure';
import { useActiveProject } from '@/hooks/use-projects';
import { useLiveStream } from '@/hooks/use-live';
import { api } from '@/services/api';
import { liveEndpoints } from '@/services/endpoints';

export default function InfrastructurePage() {
  const { project, error, isPending, refetch } = useActiveProject();
  if (isPending) return <Skeleton className="h-80" />;
  if (error) return <ErrorState error={error} onRetry={() => void refetch()} />;
  if (!project)
    return (
      <EmptyState
        title="No active project"
        description="Select the ShopSphere project to explore sampled dependencies."
      />
    );
  return <ProjectMap key={project.id} projectId={project.id} name={project.name} />;
}

function ProjectMap({ projectId, name }: { projectId: string; name: string }) {
  const [range, setRange] = useState('15m');
  useLiveStream(projectId);
  const graph = useQuery({
    queryKey: ['obs', projectId, 'dependencies', { projectId, window: range, page: 0 }],
    queryFn: ({ signal }) =>
      api<ObservabilityData>('/observability/dependencies', {
        query: { projectId, window: range, page: 0 },
        signal,
      }),
    refetchInterval: 15000,
    retry: false,
  });
  const alerts = useQuery({
    queryKey: ['live', projectId, 'incidents', 'open'],
    queryFn: () => liveEndpoints.incidents(projectId, 'open'),
    refetchInterval: 15000,
    retry: false,
  });
  const refresh = () => {
    void graph.refetch();
    void alerts.refetch();
  };
  const model = topology(graph.data ?? {}, alerts.isError ? [] : (alerts.data ?? []), projectId);
  return (
    <div>
      <PageHeader
        eyebrow={
          <>
            <LiveBadge />
            <span className="text-xs text-muted">{name} · All environments</span>
          </>
        }
        title="Infrastructure Map"
        description="Follow sampled calls and inspect current service health and open incidents."
        actions={
          <>
            <Select
              aria-label="Trace window"
              className="w-36"
              value={range}
              onChange={(e) => setRange(e.target.value)}
            >
              {['5m', '15m', '1h', '6h', '24h'].map((value) => (
                <option key={value} value={value}>
                  Last {value}
                </option>
              ))}
            </Select>
            <Button onClick={refresh} disabled={graph.isFetching || alerts.isFetching}>
              <RefreshCw className="size-4" />
              Refresh
            </Button>
          </>
        }
      />
      {graph.isPending ? (
        <Skeleton className="h-96" />
      ) : graph.isError ? (
        <ErrorState error={graph.error} onRetry={refresh} />
      ) : (
        <>
          {alerts.isError && (
            <p role="alert" className="mb-3 text-warning">
              Incident data unavailable. Service health and calls can still be inspected.
            </p>
          )}
          {graph.data.warning && (
            <p role="status" className="mb-3 text-warning">
              {graph.data.warning}{' '}
              <Link className="underline" to="/live/observability/status">
                Check observability health
              </Link>
            </p>
          )}
          {model.nodes.length ? (
            <InfrastructureMap
              graph={model}
              range={range}
              incidents={alerts.isError ? 'unavailable' : alerts.isPending ? 'loading' : 'ready'}
              updatedAt={graph.dataUpdatedAt}
            />
          ) : (
            <EmptyState
              title="No infrastructure observed"
              description="Try a wider trace window or check the ShopSphere connection."
              action={
                <Link className="text-accent" to="/live/observability/status">
                  Observability health
                </Link>
              }
            />
          )}
        </>
      )}
    </div>
  );
}
