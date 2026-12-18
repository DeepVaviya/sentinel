import { useMemo } from 'react';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { PageHeader } from '@/components/ui/page-header';
import { Kpi, LiveBadge, LiveGuard, StaleBanner, Table, Td } from '@/features/live/common';
import { ms, toPoints } from '@/features/live/format';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDuration, formatNumber, formatPercent, formatRelative } from '@/utils/format';

const QUEUE_COLORS = [chartColors.accent, chartColors.accent2, chartColors.warning, chartColors.violet];

export default function CacheQueuesPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const cache = useLiveQuery(['cache'], filters, liveEndpoints.cache);
  const queues = useLiveQuery(['queues'], filters, liveEndpoints.queues);
  const c = cache.data;
  const q = queues.data;
  const charts = useMemo(
    () => ({
      hit: timeSeriesOption({ series: [{ name: 'Hit ratio', color: chartColors.accent, data: toPoints(c?.series.hitRatioPct), area: true }], unit: '%', yMax: 100 }),
      cmd: timeSeriesOption({ series: [{ name: 'Redis command p95', color: chartColors.accent2, data: toPoints(c?.series.commandP95Ms) }], unit: 'ms' }),
      backlog: timeSeriesOption({
        series: (q?.series.backlog ?? []).map((b, i) => ({ name: b.queue, color: QUEUE_COLORS[i % QUEUE_COLORS.length]!, data: toPoints(b.points) })),
        unit: 'jobs',
      }),
    }),
    [c, q],
  );
  const empty = !!c && !!q && c.totals.hits + c.totals.misses + c.totals.commands === 0 && c.services.length === 0 && q.queues.length === 0;

  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Cache & queues"
        description="Redis cache lookups (hit or miss as decided by the app), command latency, and BullMQ queue depth and job outcomes. Keys, values and job payloads are never collected."
      />
      <StaleBanner />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={cache} empty={empty}>
        {c && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Kpi label="Hit ratio" value={formatPercent(c.totals.hitRatioPct)} />
              <Kpi label="Hits / misses" value={`${formatNumber(c.totals.hits)} / ${formatNumber(c.totals.misses)}`} />
              <Kpi label="Redis commands" value={formatNumber(c.totals.commands)} />
              <Kpi label="Command avg / p95" value={`${ms(c.totals.avgMs)} / ${ms(c.totals.p95Ms)}`} />
              <Kpi label="Cache errors" value={c.totals.errors} tone={c.totals.errors ? 'critical' : 'neutral'} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Cache hit ratio" />
                <CardContent>
                  <EChart option={charts.hit} className="h-44" ariaLabel="Cache hit ratio chart" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader title="Redis command latency" />
                <CardContent>
                  <EChart option={charts.cmd} className="h-44" ariaLabel="Redis command latency chart" />
                </CardContent>
              </Card>
            </div>
            <Card>
              <CardHeader title="Cache by service" />
              <Table head={['Service', 'Connection', 'Hits', 'Misses', 'Hit ratio']}>
                {c.services.map((s) => (
                  <tr key={s.service}>
                    <Td first>{s.service}</Td>
                    <Td>
                      <Badge tone={s.state === 'connected' ? 'accent' : s.state === 'unknown' ? 'neutral' : 'critical'}>{s.state}</Badge>
                    </Td>
                    <Td>{formatNumber(s.hits)}</Td>
                    <Td>{formatNumber(s.misses)}</Td>
                    <Td>{formatPercent(s.hitRatioPct)}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
            <Card>
              <CardHeader title="Queues" description="Depth is sampled by the workers process; job counts cover the selected range." />
              {q && q.queues.length > 0 ? (
                <Table head={['Queue', 'Waiting', 'Active', 'Delayed', 'Failed', 'Oldest waiting', 'Completed (range)', 'Failed (range)', 'Retried', 'Job p95', 'Sampled']}>
                  {q.queues.map((x) => (
                    <tr key={x.name}>
                      <Td first>
                        <span className="font-mono text-[12px]">{x.name}</span>
                      </Td>
                      <Td className={x.waiting >= 100 ? 'text-warning' : ''}>{x.waiting}</Td>
                      <Td>{x.active}</Td>
                      <Td>{x.delayed}</Td>
                      <Td className={x.failed ? 'text-critical' : ''}>{x.failed}</Td>
                      <Td>{x.oldestWaitingAgeMs == null ? '—' : formatDuration(x.oldestWaitingAgeMs)}</Td>
                      <Td>{x.jobs.completed}</Td>
                      <Td>{x.jobs.failed}</Td>
                      <Td>{x.jobs.retried}</Td>
                      <Td>{ms(x.jobs.p95Ms)}</Td>
                      <Td>{formatRelative(x.observedAt)}</Td>
                    </tr>
                  ))}
                </Table>
              ) : (
                <CardContent className="text-[12.5px] text-muted">No queue telemetry received in this range.</CardContent>
              )}
            </Card>
            <Card>
              <CardHeader title="Queue backlog (waiting jobs, peak per step)" />
              <CardContent>
                <EChart option={charts.backlog} className="h-48" ariaLabel="Queue backlog chart" />
              </CardContent>
            </Card>
          </div>
        )}
      </LiveGuard>
    </div>
  );
}
