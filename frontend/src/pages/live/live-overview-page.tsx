import { useMemo } from 'react';
import { Link } from 'react-router';
import { Activity, ShieldAlert } from 'lucide-react';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Kpi, LiveBadge, LiveGuard, ServiceStatusBadge, StaleBanner } from '@/features/live/common';
import { mb, ms, toPoints } from '@/features/live/format';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatNumber, formatPercent, formatRelative } from '@/utils/format';

export default function LiveOverviewPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const overview = useLiveQuery(['overview'], filters, liveEndpoints.overview);
  const services = useLiveQuery(['services'], filters, liveEndpoints.services);
  const o = overview.data;

  const charts = useMemo(() => {
    if (!o) return null;
    return {
      rps: timeSeriesOption({
        series: [{ name: 'Requests/s', color: chartColors.accent, data: toPoints(o.series.rps), area: true }],
        unit: 'req/s',
      }),
      p95: timeSeriesOption({
        series: [{ name: 'p95 latency', color: chartColors.accent2, data: toPoints(o.series.p95Ms) }],
        unit: 'ms',
      }),
      errors: timeSeriesOption({
        series: [
          {
            name: '5xx rate',
            color: chartColors.critical,
            data: toPoints(o.series.errorRatePct),
            area: true,
          },
        ],
        unit: '%',
      }),
      cpu: timeSeriesOption({
        series: [
          {
            name: 'Process CPU (avg per instance)',
            color: chartColors.warning,
            data: toPoints(o.series.cpuPct),
          },
        ],
        unit: '%',
      }),
    };
  }, [o]);

  const empty = !!o && o.services.total === 0;
  const s = o?.services.byStatus;

  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Live overview"
        description={`Real telemetry from ${project?.name ?? 'your project'}'s instrumented services. Gaps in charts mean no data was received, never zero.`}
      />
      <StaleBanner lastTelemetryAt={o?.lastTelemetryAt} />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={overview} empty={empty}>
        {o && charts && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-6">
              <Kpi
                label="Services"
                value={`${s!.HEALTHY}/${o.services.total}`}
                hint={`${s!.DEGRADED} degraded · ${s!.OFFLINE} offline · ${s!.UNKNOWN} unknown`}
                tone={s!.OFFLINE ? 'critical' : s!.DEGRADED ? 'warning' : 'accent'}
              />
              <Kpi label="Instances online" value={o.services.instances} />
              <Kpi
                label="Throughput"
                value={formatNumber(o.traffic.rps, 2)}
                unit="req/s"
                hint={`${formatNumber(o.traffic.requests)} requests`}
              />
              <Kpi
                label="Latency avg / p95"
                value={`${ms(o.traffic.avgMs)} / ${ms(o.traffic.p95Ms)}`}
                hint={`p99 ${ms(o.traffic.p99Ms)}`}
              />
              <Kpi
                label="5xx error rate"
                value={formatPercent(o.traffic.errorRatePct)}
                tone={o.traffic.errorRatePct >= 5 ? 'critical' : 'neutral'}
                hint={`${o.traffic.errors5xx} 5xx · ${o.traffic.errors4xx} 4xx`}
              />
              <Kpi
                label="Process CPU avg"
                value={formatPercent(o.system.cpuAvgPct)}
                hint={`max ${formatPercent(o.system.cpuMaxPct)} (100% = one core)`}
              />
              <Kpi
                label="Memory (RSS, all)"
                value={mb(o.system.rssTotalBytes)}
                hint={`heap used ${mb(o.system.heapUsedTotalBytes)}`}
              />
              <Kpi
                label="DB time avg / p95"
                value={`${ms(o.db.avgMs)} / ${ms(o.db.p95Ms)}`}
                hint={`${formatNumber(o.db.operations)} ops · ${o.db.slow} slow`}
              />
              <Kpi
                label="Cache hit ratio"
                value={formatPercent(o.cache.hitRatioPct)}
                hint={`${o.cache.hits} hits · ${o.cache.misses} misses`}
              />
              <Kpi
                label="Queue depth"
                value={o.queues.waiting}
                hint={`${o.queues.active} active · ${o.queues.failed} failed`}
              />
              <Kpi label="Last telemetry" value={formatRelative(o.lastTelemetryAt)} />
              <Kpi
                label="SDK delivery"
                value={o.sdk.droppedEvents ? `${o.sdk.droppedEvents} session drops` : 'OK'}
                tone={o.sdk.droppedEvents ? 'warning' : 'accent'}
                hint={`${o.sdk.failedBatches} failed batches · ${o.sdk.retries} retries`}
              />
            </div>

            <div className="grid gap-4 lg:grid-cols-2">
              {(
                [
                  ['Throughput', charts.rps, 'Requests per second across services'],
                  ['p95 latency', charts.p95, 'Merged from per-route histograms'],
                  ['5xx error rate', charts.errors, 'Share of responses with status ≥ 500'],
                  ['Process CPU', charts.cpu, 'Average per instance, sampled every 5 s'],
                ] as const
              ).map(([title, option, desc]) => (
                <Card key={title}>
                  <CardHeader title={title} description={desc} />
                  <CardContent>
                    <EChart option={option} className="h-52" ariaLabel={`${title} chart`} />
                  </CardContent>
                </Card>
              ))}
            </div>

            <div className="grid gap-4 lg:grid-cols-3">
              <Card className="lg:col-span-2">
                <CardHeader
                  title="Service status"
                  icon={<Activity />}
                  action={
                    <Link to="/live/services" className="text-[12.5px] text-accent-2 hover:underline">
                      All services
                    </Link>
                  }
                />
                <ul className="divide-y divide-border/60">
                  {(services.data ?? []).map((svc) => (
                    <li key={svc.id} className="flex items-center gap-3 px-5 py-2.5 text-[13px]">
                      <span className="min-w-0 flex-1 truncate font-medium">{svc.name}</span>
                      <span className="hidden text-[11.5px] text-subtle sm:inline">{svc.environment}</span>
                      <span className="w-24 text-right text-[12px] text-muted tabular">
                        {formatNumber(svc.window.rps, 2)} req/s
                      </span>
                      <span className="w-20 text-right text-[12px] text-muted tabular">
                        {ms(svc.window.p95Ms)}
                      </span>
                      <ServiceStatusBadge status={svc.status} reason={svc.statusReason} />
                    </li>
                  ))}
                </ul>
              </Card>
              <Card>
                <CardHeader title="Live incidents" icon={<ShieldAlert />} />
                <CardContent>
                  <p className="text-[28px] font-semibold tabular">{o.openIncidents}</p>
                  <p className="mt-1 text-[12.5px] text-muted">open rule-based incidents</p>
                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <Badge tone="info" mono>
                      Source: LIVE
                    </Badge>
                    <Badge mono>Rule-based</Badge>
                  </div>
                  <Link
                    to="/live/incidents"
                    className="mt-4 inline-block text-[12.5px] text-accent-2 hover:underline"
                  >
                    View live incidents
                  </Link>
                </CardContent>
              </Card>
            </div>
          </div>
        )}
      </LiveGuard>
    </div>
  );
}
