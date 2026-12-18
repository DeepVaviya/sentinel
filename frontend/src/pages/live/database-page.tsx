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
import { formatNumber } from '@/utils/format';

export default function DatabasePage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const q = useLiveQuery(['database'], filters, liveEndpoints.database);
  const d = q.data;
  const charts = useMemo(
    () =>
      d && {
        ops: timeSeriesOption({ series: [{ name: 'Operations/s', color: chartColors.accent2, data: toPoints(d.series.ops), area: true }], unit: 'ops/s' }),
        latency: timeSeriesOption({
          series: [
            { name: 'avg', color: chartColors.accent, data: toPoints(d.series.avgMs) },
            { name: 'p95', color: chartColors.warning, data: toPoints(d.series.p95Ms) },
          ],
          unit: 'ms',
        }),
      },
    [d],
  );
  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Database performance"
        description="MongoDB operations by collection and type, timed in each service. Filters, documents and connection strings are never captured."
      />
      <StaleBanner />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={q} empty={!!d && d.totals.operations === 0 && d.connections.length === 0}>
        {d && charts && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
              <Kpi label="Operations" value={formatNumber(d.totals.operations)} />
              <Kpi label="Average" value={ms(d.totals.avgMs)} />
              <Kpi label="p95" value={ms(d.totals.p95Ms)} />
              <Kpi label="Slow operations" value={d.totals.slow} tone={d.totals.slow ? 'warning' : 'neutral'} />
              <Kpi label="Errors" value={d.totals.errors} tone={d.totals.errors ? 'critical' : 'neutral'} />
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <Card>
                <CardHeader title="Operations per second" />
                <CardContent>
                  <EChart option={charts.ops} className="h-48" ariaLabel="Database operations chart" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader title="Operation time" />
                <CardContent>
                  <EChart option={charts.latency} className="h-48" ariaLabel="Database latency chart" />
                </CardContent>
              </Card>
            </div>
            <Card>
              <CardHeader title="Connections" description="Reported by each service's database connection." />
              <CardContent className="flex flex-wrap gap-2">
                {d.connections.length === 0 && <span className="text-[12.5px] text-muted">No connection state reported.</span>}
                {d.connections.map((c) => (
                  <Badge key={c.service} tone={c.state === 'connected' ? 'accent' : c.state === 'connecting' ? 'warning' : 'critical'}>
                    {c.service}: {c.state}
                    {c.poolSize ? ` · pool ${c.poolSize}` : ''}
                  </Badge>
                ))}
              </CardContent>
            </Card>
            <Card>
              <CardHeader title="Operations" description="Sorted by p95." />
              <Table head={['Collection.operation', 'Service', 'Count', 'Avg', 'p95', 'Max', 'Slow', 'Errors']}>
                {d.operations.map((o) => (
                  <tr key={`${o.service}${o.collection}${o.operation}`}>
                    <Td first>
                      <span className="font-mono text-[12px]">
                        {o.collection}.<span className="text-accent-2">{o.operation}</span>
                      </span>
                    </Td>
                    <Td className="text-muted">{o.service}</Td>
                    <Td>{formatNumber(o.count)}</Td>
                    <Td>{ms(o.avgMs)}</Td>
                    <Td>{ms(o.p95Ms)}</Td>
                    <Td>{ms(o.maxMs)}</Td>
                    <Td className={o.slow ? 'text-warning' : ''}>{o.slow}</Td>
                    <Td className={o.errors ? 'text-critical' : ''}>{o.errors}</Td>
                  </tr>
                ))}
              </Table>
            </Card>
          </div>
        )}
      </LiveGuard>
    </div>
  );
}
