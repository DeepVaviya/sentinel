import { useMemo, useState } from 'react';
import type { EndpointStatsDTO } from '@sentinel/shared';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, LiveGuard, StaleBanner, Table, Td } from '@/features/live/common';
import { ms, toPoints } from '@/features/live/format';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatNumber, formatPercent } from '@/utils/format';

function TopList({ title, items, value }: { title: string; items: EndpointStatsDTO[]; value: (e: EndpointStatsDTO) => string }) {
  return (
    <Card>
      <CardHeader title={title} />
      <ul className="divide-y divide-border/60 pb-2">
        {items.length === 0 && <li className="px-5 py-3 text-[12.5px] text-muted">Not enough requests yet.</li>}
        {items.map((e) => (
          <li key={`${e.service}${e.method}${e.route}`} className="flex items-center gap-3 px-5 py-2 text-[12.5px]">
            <span className="w-12 font-mono text-[10.5px] text-subtle">{e.method}</span>
            <span className="min-w-0 flex-1 truncate font-mono text-[12px]" title={`${e.service} ${e.route}`}>{e.route}</span>
            <span className="tabular text-muted">{value(e)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

export default function ApiPerformancePage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const q = useLiveQuery(['endpoints'], filters, liveEndpoints.endpoints);
  const [search, setSearch] = useState('');
  const d = q.data;

  const charts = useMemo(() => {
    if (!d) return null;
    return {
      rps: timeSeriesOption({ series: [{ name: 'Requests/s', color: chartColors.accent, data: toPoints(d.series.rps), area: true }], unit: 'req/s' }),
      latency: timeSeriesOption({
        series: [
          { name: 'p50', color: chartColors.accent, data: toPoints(d.series.p50Ms) },
          { name: 'p95', color: chartColors.accent2, data: toPoints(d.series.p95Ms) },
          { name: 'p99', color: chartColors.violet, data: toPoints(d.series.p99Ms), dashed: true },
        ],
        unit: 'ms',
      }),
      errors: timeSeriesOption({
        series: [
          { name: '5xx', color: chartColors.critical, data: toPoints(d.series.errors5xx) },
          { name: '4xx', color: chartColors.warning, data: toPoints(d.series.errors4xx) },
        ],
        unit: 'responses',
      }),
    };
  }, [d]);

  const rows = (d?.endpoints ?? []).filter((e) => !search || `${e.service} ${e.method} ${e.route}`.toLowerCase().includes(search.toLowerCase()));

  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="API performance"
        description="Per-route request rate, latency percentiles and error classes. Routes are normalized (ids become :id); health checks are excluded; request bodies, cookies and query values are never captured."
      />
      <StaleBanner />
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={q} empty={!!d && d.endpoints.length === 0}>
        {d && charts && (
          <div className="space-y-4">
            <div className="grid gap-4 lg:grid-cols-3">
              <Card>
                <CardHeader title="Throughput" />
                <CardContent>
                  <EChart option={charts.rps} className="h-44" ariaLabel="Throughput chart" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader title="Latency p50 / p95 / p99" />
                <CardContent>
                  <EChart option={charts.latency} className="h-44" ariaLabel="Latency percentiles chart" />
                </CardContent>
              </Card>
              <Card>
                <CardHeader title="4xx and 5xx responses" />
                <CardContent>
                  <EChart option={charts.errors} className="h-44" ariaLabel="Error responses chart" />
                </CardContent>
              </Card>
            </div>
            <div className="grid gap-4 lg:grid-cols-2">
              <TopList title="Slowest endpoints (p95, ≥ 5 requests)" items={d.slowest} value={(e) => ms(e.p95Ms)} />
              <TopList title="Most frequent endpoints" items={d.busiest} value={(e) => `${formatNumber(e.requests)} req`} />
            </div>
            <Card>
              <CardHeader
                title="All endpoints"
                action={<Input aria-label="Filter endpoints" placeholder="Filter…" value={search} onChange={(e) => setSearch(e.target.value)} className="w-56" />}
              />
              <Table head={['Endpoint', 'Service', 'Requests', 'Req/s', 'Avg', 'p50', 'p95', 'p99', '4xx', '5xx', 'Aborted', '5xx rate']}>
                {rows.map((e) => (
                  <tr key={`${e.service}${e.method}${e.route}`}>
                    <Td first>
                      <span className="mr-2 font-mono text-[10.5px] text-subtle">{e.method}</span>
                      <span className="font-mono text-[12px]">{e.route}</span>
                    </Td>
                    <Td className="text-muted">{e.service}</Td>
                    <Td>{formatNumber(e.requests)}</Td>
                    <Td>{formatNumber(e.rps, 2)}</Td>
                    <Td>{ms(e.avgMs)}</Td>
                    <Td>{ms(e.p50Ms)}</Td>
                    <Td>{ms(e.p95Ms)}</Td>
                    <Td>{ms(e.p99Ms)}</Td>
                    <Td>{e.status4xx}</Td>
                    <Td className={e.status5xx ? 'text-critical' : ''}>{e.status5xx}</Td>
                    <Td>{e.aborted}</Td>
                    <Td>{formatPercent(e.errorRatePct)}</Td>
                  </tr>
                ))}
              </Table>
              <p className="px-5 py-3 text-[11.5px] text-subtle">Percentiles come from fixed exponential histogram buckets and may read up to 25% above the exact value.</p>
            </Card>
          </div>
        )}
      </LiveGuard>
    </div>
  );
}
