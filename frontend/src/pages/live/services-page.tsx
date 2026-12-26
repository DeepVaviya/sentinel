import { Fragment, useMemo, useState } from 'react';
import { ChevronDown, ChevronRight } from 'lucide-react';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Select } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { CatalogEstimate } from '@/features/live/analysis';
import { LiveBadge, LiveGuard, ServiceStatusBadge, StaleBanner, Table, Td } from '@/features/live/common';
import { mb, ms, toPoints } from '@/features/live/format';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDuration, formatNumber, formatPercent, formatRelative } from '@/utils/format';

export default function ServicesPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const services = useLiveQuery(['services'], filters, liveEndpoints.services);
  const [open, setOpen] = useState<string | null>(null);
  const [chartService, setChartService] = useState<string>('');
  const metricsFilters = filters ? { ...filters, service: chartService || null } : null;
  const metrics = useLiveQuery(['metrics', chartService], metricsFilters, liveEndpoints.metrics);

  const charts = useMemo(() => {
    const list = metrics.data?.services ?? [];
    const palette = [
      chartColors.accent,
      chartColors.accent2,
      chartColors.warning,
      chartColors.violet,
      chartColors.critical,
      chartColors.muted,
      '#5EC8F2',
    ];
    const build = (key: 'cpuPct' | 'rssMb' | 'heapUsedMb' | 'eventLoopP99Ms', unit: string) =>
      timeSeriesOption({
        series: list.map((s, i) => ({
          name: s.service,
          color: palette[i % palette.length]!,
          data: toPoints(s[key]),
        })),
        unit,
      });
    return {
      cpu: build('cpuPct', '%'),
      rss: build('rssMb', 'MB'),
      heap: build('heapUsedMb', 'MB'),
      loop: build('eventLoopP99Ms', 'ms'),
    };
  }, [metrics.data]);

  const data = services.data ?? [];
  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Services"
        description="Current health uses recent heartbeats, dependency checks and the live evaluation window. Request rates, latency and errors cover the selected historical range. Expand a service for its status reason and delivery history."
      />
      <StaleBanner />
      <LiveGuard
        projectsPending={projectsPending}
        hasProject={!!project}
        query={services}
        empty={!data.length}
      >
        <div className="space-y-4">
          <Card>
            <Table
              head={[
                'Service',
                'Status',
                'Instances',
                'Req/s · range',
                'p95 · range',
                '5xx · range',
                'Heartbeat',
                'Telemetry',
                'SDK',
              ]}
            >
              {data.map((s) => {
                const online = s.instances.filter((i) => i.online).length;
                const expanded = open === s.id;
                return (
                  <Fragment key={s.id}>
                    <tr
                      className="cursor-pointer hover:bg-elevated/40"
                      onClick={() => setOpen(expanded ? null : s.id)}
                    >
                      <Td first>
                        <span className="inline-flex items-center gap-1.5 font-medium">
                          {expanded ? (
                            <ChevronDown className="size-3.5" />
                          ) : (
                            <ChevronRight className="size-3.5" />
                          )}
                          {s.name}
                          <span className="font-mono text-[10.5px] text-subtle">{s.environment}</span>
                        </span>
                      </Td>
                      <Td title={s.statusReason}>
                        <ServiceStatusBadge status={s.status} reason={s.statusReason} />
                      </Td>
                      <Td>{`${online} active`}</Td>
                      <Td>{formatNumber(s.window.rps, 2)}</Td>
                      <Td>{ms(s.window.p95Ms)}</Td>
                      <Td>{formatPercent(s.window.errorRatePct)}</Td>
                      <Td>{formatRelative(s.lastHeartbeatAt)}</Td>
                      <Td>{formatRelative(s.lastTelemetryAt)}</Td>
                      <Td
                        title={`dropped ${s.sdk.droppedEvents}, failed batches ${s.sdk.failedBatches}, retries ${s.sdk.retries}, buffered ${s.sdk.buffered}`}
                      >
                        <span className="font-mono text-[11px]">{s.sdk.version || '—'}</span>
                        {s.sdk.droppedEvents > 0 && (
                          <Badge tone="warning" className="ml-1.5">
                            {s.sdk.droppedEvents} session drops
                          </Badge>
                        )}
                      </Td>
                    </tr>
                    {expanded && (
                      <tr>
                        <td colSpan={9} className="bg-bg-2/60 px-5 py-3">
                          <p className="mb-2 text-[12px] text-muted">{s.statusReason}</p>
                          {s.assessment && <CatalogEstimate value={s.assessment} />}
                          <div className="mb-2 flex flex-wrap gap-2 text-[11.5px] text-muted">
                            <span>
                              Database:{' '}
                              {s.db
                                ? `${s.db.state}${s.db.poolSize ? ` (pool ${s.db.poolSize})` : ''}`
                                : 'not reported'}
                            </span>
                            <span>·</span>
                            <span>Redis: {s.cache?.state ?? 'not reported'}</span>
                            <span>·</span>
                            <span>version {s.version || '—'}</span>
                          </div>
                          <p className="mb-3 text-xs text-muted">
                            SDK queue {s.sdk.buffered}/{s.sdk.capacity ?? '—'} ·{' '}
                            {s.sdk.retrying ? 'Retrying' : 'Last report'} · {s.sdk.retries} retries · Last
                            batch delivered{' '}
                            {s.sdk.lastDelivery ? formatRelative(s.sdk.lastDelivery) : 'unknown'}
                          </p>
                          <p className="mb-3 text-xs text-muted">
                            Dropped events · {s.sdk.recentDrops} in the last reported minute ·{' '}
                            {s.sdk.droppedEvents} this session ({s.sdk.overflow} queue full) ·{' '}
                            {s.sdk.historicalDrops} in retained prior sessions. Last cause{' '}
                            {s.sdk.lastCause ?? 'unreported'}
                            {s.sdk.lastDrop ? ' ' + formatRelative(s.sdk.lastDrop) : ''}. Events are discarded
                            when the buffer fills or delivery fails after retries. A cumulative count can stay
                            visible after recovery.
                          </p>
                          <ul className="grid gap-2 md:grid-cols-2">
                            {s.instances.map((i) => (
                              <li
                                key={i.instanceId}
                                className="rounded-lg border border-border bg-card px-3 py-2 text-[12px]"
                              >
                                <div className="flex items-center justify-between gap-2">
                                  <span className="truncate font-mono text-[11px]">
                                    {i.hostname} · pid {i.pid}
                                  </span>
                                  <Badge tone={i.online ? 'accent' : 'critical'}>
                                    {i.online ? 'active' : online ? 'historical' : 'offline'}
                                  </Badge>
                                </div>
                                <div className="mt-1 text-muted">
                                  {i.system
                                    ? `CPU ${formatPercent(i.system.cpuPercent)} · RSS ${mb(i.system.rssBytes)} · heap ${mb(i.system.heapUsedBytes)}/${mb(i.system.heapTotalBytes)} · loop p99 ${ms(i.system.eventLoopP99Ms)} · up ${formatDuration(i.system.uptimeSec * 1000)} · ${i.system.activeRequests} active`
                                    : 'No system sample yet'}
                                </div>
                                <div className="mt-0.5 text-subtle">
                                  {i.runtime} · seen {formatRelative(i.lastSeenAt)}
                                </div>
                              </li>
                            ))}
                          </ul>
                        </td>
                      </tr>
                    )}
                  </Fragment>
                );
              })}
            </Table>
          </Card>

          <Card>
            <CardHeader
              title="Process metrics"
              description="Process-level values from Node.js (process.cpuUsage, process.memoryUsage, event-loop delay). They describe each service process, not the host."
              action={
                <Select
                  aria-label="Service"
                  className="w-56"
                  value={chartService}
                  onChange={(e) => setChartService(e.target.value)}
                >
                  <option value="">All services</option>
                  {data.map((s) => (
                    <option key={s.id} value={s.name}>
                      {s.name}
                    </option>
                  ))}
                </Select>
              }
            />
            <CardContent className="grid gap-4 lg:grid-cols-2">
              {(
                [
                  ['CPU (% of one core)', charts.cpu],
                  ['Resident memory (RSS)', charts.rss],
                  ['Heap used', charts.heap],
                  ['Event-loop delay p99', charts.loop],
                ] as const
              ).map(([title, option]) => (
                <div key={title}>
                  <p className="mb-1 text-[12px] font-medium text-muted">{title}</p>
                  <EChart option={option} className="h-48" ariaLabel={`${title} chart`} />
                </div>
              ))}
            </CardContent>
          </Card>
        </div>
      </LiveGuard>
    </div>
  );
}
