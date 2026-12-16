import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import {
  Activity,
  ArrowRight,
  Cpu,
  Database,
  FlaskConical,
  FolderKanban,
  HeartPulse,
  Plus,
  Siren,
  TriangleAlert,
} from 'lucide-react';
import type { DashboardOverviewDTO } from '@sentinel/shared';
import { EChart } from '@/components/charts/echart';
import { barOption, chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge, SimulatedBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { LinkButton } from '@/components/ui/link-button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { PageHeader } from '@/components/ui/page-header';
import { LiveEventFeed } from '@/features/metrics/live-event-feed';
import { MetricCard } from '@/features/metrics/metric-card';
import { ModelCard } from '@/features/metrics/model-card';
import { RecentIncidents } from '@/features/metrics/recent-incidents';
import { ServiceHealthList } from '@/features/metrics/service-health';
import { ProjectFormDialog } from '@/features/projects/project-form-dialog';
import { useActiveProject } from '@/hooks/use-projects';
import { useProjectStream } from '@/hooks/use-project-stream';
import { useCan } from '@/hooks/use-session';
import { endpoints, queryKeys } from '@/services/endpoints';
import { useUiStore } from '@/stores/ui-store';
import { formatNumber, formatPercent } from '@/utils/format';

type Key = 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct' | 'errorRatePct';
const series = (d: DashboardOverviewDTO, k: Key) =>
  d.series.map((p) => [Date.parse(p.t), p[k]] as [number, number]);

function ChartCard({
  title,
  description,
  children,
  className,
}: {
  title: string;
  description: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <Card className={className}>
      <CardHeader title={title} description={description} />
      <CardContent className="pb-3">{children}</CardContent>
    </Card>
  );
}

export default function OverviewPage() {
  const selected = useUiStore((s) => s.selectedProjectId);
  const range = useUiStore((s) => s.timeRange);
  const { data: projects, project: activeProject, isPending: projectsPending } = useActiveProject();
  const canCreate = useCan('project:create');
  const [creating, setCreating] = useState(false);
  const stream = useProjectStream(activeProject?.id);

  const overview = useQuery({
    queryKey: queryKeys.overview(selected, range),
    queryFn: () => endpoints.overview(selected, range),
    refetchInterval: 10_000,
    placeholderData: (prev) => prev,
    enabled: !!projects?.length,
  });
  const d = overview.data;
  const charts = useMemo(() => {
    if (!d) return null;
    return {
      response: timeSeriesOption({
        series: [
          { name: 'Response time', color: chartColors.accent, data: series(d, 'responseMs'), area: true },
        ],
        unit: 'ms',
        threshold: { value: 250, label: 'degraded 250 ms' },
      }),
      cpu: timeSeriesOption({
        series: [{ name: 'Worker CPU', color: chartColors.critical, data: series(d, 'cpuPct'), area: true }],
        unit: '%',
        yMax: 100,
      }),
      db: timeSeriesOption({
        series: [{ name: 'Database time', color: chartColors.accent2, data: series(d, 'dbMs'), area: true }],
        unit: 'ms',
      }),
      cache: timeSeriesOption({
        series: [
          { name: 'Cache misses', color: chartColors.warning, data: series(d, 'cacheMissPct'), area: true },
        ],
        unit: '%',
        yMax: 100,
      }),
      incidents: barOption({
        data: d.incidentHistory.map((b) => [Date.parse(b.t), b.count]),
        color: chartColors.critical,
        unit: 'incidents',
      }),
    };
  }, [d]);

  if (projectsPending) return <OverviewSkeleton />;
  if (!projects?.length) {
    return (
      <>
        <PageHeader title="Overview" description="The central console for your monitored projects." />
        <Card>
          <EmptyState
            icon={<FolderKanban />}
            title="Create your first project"
            description="A project represents one application. Once it exists you can start the simulator and watch the model classify live telemetry."
            action={
              canCreate ? (
                <Button variant="primary" onClick={() => setCreating(true)}>
                  <Plus className="size-4" /> New project
                </Button>
              ) : (
                <p className="text-[12.5px] text-subtle">Ask an admin to create a project.</p>
              )
            }
          />
        </Card>
        <ProjectFormDialog open={creating} onOpenChange={setCreating} />
      </>
    );
  }

  const spark = (k: Key) => d?.series.slice(-24).map((p) => p[k]) ?? [];
  const s = d?.summary;
  const healthTone =
    s?.health === 'critical'
      ? 'critical'
      : s?.health === 'degraded'
        ? 'warning'
        : s?.health === 'healthy'
          ? 'accent'
          : 'neutral';
  const scope = selected ? projects.find((p) => p.id === selected)?.name : 'All projects';

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <SimulatedBadge />
            <Badge>{scope}</Badge>
          </>
        }
        title="Overview"
        description="Application health, latency and incidents across the selected scope. All values are aggregated from stored simulator samples."
        actions={
          <LinkButton to="/simulation" variant="secondary">
            <FlaskConical className="size-4" /> Simulation Lab
          </LinkButton>
        }
      />

      {overview.error && !d ? (
        <Card>
          <ErrorState error={overview.error} onRetry={() => void overview.refetch()} />
        </Card>
      ) : (
        <div className="space-y-4">
          <section
            aria-label="Key metrics"
            className="grid grid-cols-1 gap-4 min-[420px]:grid-cols-2 lg:grid-cols-3 2xl:grid-cols-6"
          >
            <MetricCard
              label="Application health"
              icon={<HeartPulse />}
              loading={!d}
              value={s?.healthLabel ?? '—'}
              tone={healthTone}
              footnote="Rule thresholds + active incidents"
            />
            <MetricCard
              label="Avg API latency"
              icon={<Activity />}
              loading={!d}
              value={formatNumber(s?.avgResponseMs)}
              unit="ms"
              spark={spark('responseMs')}
              footnote={`${formatNumber(s?.samples)} samples`}
            />
            <MetricCard
              label="CPU utilization"
              icon={<Cpu />}
              loading={!d}
              value={formatNumber(s?.avgCpuPct, 1)}
              unit="%"
              spark={spark('cpuPct')}
              sparkColor={chartColors.critical}
              footnote="Order worker average"
            />
            <MetricCard
              label="Error rate"
              icon={<TriangleAlert />}
              loading={!d}
              value={formatPercent(s?.avgErrorRatePct, 2)}
              tone={(s?.avgErrorRatePct ?? 0) > 2 ? 'warning' : 'neutral'}
              spark={spark('errorRatePct')}
              sparkColor={chartColors.warning}
              footnote="Derived from timeouts"
            />
            <MetricCard
              label="Active incidents"
              icon={<Siren />}
              loading={!d}
              value={s?.activeIncidents ?? 0}
              tone={(s?.activeIncidents ?? 0) > 0 ? 'critical' : 'neutral'}
              footnote="Open until verified"
            />
            <MetricCard
              label="Database latency"
              icon={<Database />}
              loading={!d}
              value={formatNumber(s?.avgDbMs)}
              unit="ms"
              spark={spark('dbMs')}
              sparkColor={chartColors.accent2}
              footnote="Orders database average"
            />
          </section>

          {d && !d.summary.samples && (
            <Card className="flex flex-col items-start gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
              <p className="text-[13px] text-muted">
                No telemetry in this range. Start the simulator to generate samples, or pick a longer time
                range.
              </p>
              <LinkButton to="/simulation" size="sm" variant="secondary">
                Open Simulation Lab <ArrowRight className="size-3.5" />
              </LinkButton>
            </Card>
          )}

          <section aria-label="Charts" className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <ChartCard
              className="xl:col-span-2"
              title="API response time"
              description="Checkout latency, bucketed average"
            >
              {charts ? (
                <EChart
                  option={charts.response}
                  className="h-64"
                  ariaLabel="API response time over the selected range"
                />
              ) : (
                <Skeleton className="h-64" />
              )}
            </ChartCard>
            <ChartCard title="Incident history" description="Incidents detected per interval">
              {charts ? (
                <EChart
                  option={charts.incidents}
                  className="h-64"
                  ariaLabel="Incidents detected per interval"
                />
              ) : (
                <Skeleton className="h-64" />
              )}
            </ChartCard>
            <ChartCard title="CPU utilization" description="Order worker CPU">
              {charts ? (
                <EChart option={charts.cpu} className="h-48" ariaLabel="CPU utilization" />
              ) : (
                <Skeleton className="h-48" />
              )}
            </ChartCard>
            <ChartCard title="Database response time" description="Orders database query time">
              {charts ? (
                <EChart option={charts.db} className="h-48" ariaLabel="Database response time" />
              ) : (
                <Skeleton className="h-48" />
              )}
            </ChartCard>
            <ChartCard title="Cache miss percentage" description="Session cache miss rate">
              {charts ? (
                <EChart option={charts.cache} className="h-48" ariaLabel="Cache miss percentage" />
              ) : (
                <Skeleton className="h-48" />
              )}
            </ChartCard>
          </section>

          <section className="grid grid-cols-1 gap-4 xl:grid-cols-3">
            <Card className="xl:col-span-2">
              <CardHeader
                title="Recent incidents"
                description="Latest detections in this scope"
                action={
                  <Link to="/incidents" className="text-[12.5px] font-medium text-accent hover:underline">
                    View all
                  </Link>
                }
              />
              <CardContent>
                {d ? (
                  <RecentIncidents incidents={d.recentIncidents} showProject={!selected} />
                ) : (
                  <Skeleton className="h-40" />
                )}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Service health" description="Latest 10 samples vs. rule thresholds" />
              <CardContent>
                {d ? <ServiceHealthList services={d.services} /> : <Skeleton className="h-40" />}
              </CardContent>
            </Card>
            <Card className="xl:col-span-2">
              <CardHeader
                title="Live event timeline"
                description={
                  activeProject ? `Real-time events for ${activeProject.name}` : 'Real-time events'
                }
                action={
                  stream.simulation?.running ? <Badge tone="accent">Streaming</Badge> : <Badge>Idle</Badge>
                }
              />
              <CardContent>
                <LiveEventFeed
                  events={stream.events}
                  emptyHint="Events appear here while this page is open: incidents, recoveries and simulator changes."
                />
              </CardContent>
            </Card>
            <div className="space-y-4">
              {d ? (
                <ModelCard model={d.model} prediction={d.latestPrediction} />
              ) : (
                <Skeleton className="h-80 rounded-[14px]" />
              )}
              <Card className="relative overflow-hidden p-5">
                <div
                  className="pointer-events-none absolute -top-16 -right-10 size-40 rounded-full bg-accent/10 blur-3xl"
                  aria-hidden
                />
                <FlaskConical className="size-5 text-accent" aria-hidden />
                <h3 className="mt-3 text-[14px] font-semibold">Simulation Laboratory</h3>
                <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                  Inject a database slowdown, worker saturation or cache misses and follow the incident from
                  detection to verified recovery.
                </p>
                <LinkButton to="/simulation" variant="primary" size="sm" className="mt-4">
                  Open lab <ArrowRight className="size-3.5" />
                </LinkButton>
              </Card>
            </div>
          </section>
        </div>
      )}
    </>
  );
}

function OverviewSkeleton() {
  return (
    <div className="space-y-6">
      <Skeleton className="h-8 w-48" />
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-3 2xl:grid-cols-6">
        {Array.from({ length: 6 }, (_, i) => (
          <Skeleton key={i} className="h-[118px] rounded-[14px]" />
        ))}
      </div>
      <Skeleton className="h-80 rounded-[14px]" />
    </div>
  );
}
