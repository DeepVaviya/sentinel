import { Evidence } from './trace-panels';
import { CauseRanking } from '@/features/live/analysis';
import './observability.css';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { ShieldCheck } from 'lucide-react';
import { EChart } from '@/components/charts/echart';
import { chartColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState } from '@/components/ui/feedback';
import { Select } from '@/components/ui/input';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, LiveGuard, StaleBanner } from '@/features/live/common';
import { useLiveFilters, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDateTime, formatDuration } from '@/utils/format';

export default function LiveIncidentsPage() {
  const { project, projectsPending } = useLiveFilters();
  useLiveStream(project?.id);
  const [status, setStatus] = useState<'open' | 'resolved' | ''>('');
  const q = useQuery({
    queryKey: ['live', project?.id, 'incidents', status],
    queryFn: () => liveEndpoints.incidents(project!.id, status || undefined),
    enabled: !!project,
    refetchInterval: (query) =>
      query.state.data?.some((i) => i.analysis?.state === 'pending') ? 10000 : false,
  });
  const thresholds = useQuery({
    queryKey: ['live', 'thresholds'],
    queryFn: liveEndpoints.thresholds,
    staleTime: 300_000,
  });
  const t = thresholds.data;

  return (
    <div>
      <PageHeader
        eyebrow={
          <>
            <LiveBadge />
            <Badge mono>Detection: rule-based</Badge>
          </>
        }
        title="Live incidents"
        description="Live rules open and resolve incidents from measured telemetry. Ranked causes and catalog estimates guide investigation. Sentinel takes no automatic recovery action."
        actions={
          <Select
            aria-label="Status"
            className="w-36"
            value={status}
            onChange={(e) => setStatus(e.target.value as typeof status)}
          >
            <option value="">All</option>
            <option value="open">Open</option>
            <option value="resolved">Resolved</option>
          </Select>
        }
      />
      <StaleBanner />
      {t && (
        <Card className="mb-4">
          <CardContent className="pt-4 text-[12px] leading-relaxed text-muted">
            Rules: heartbeat older than {t.offlineAfterMs / 1000} s · CPU ≥ {t.rules.cpuPct}% · RSS ≥{' '}
            {t.rules.rssMb} MB · 5xx rate ≥ {t.rules.errorRatePct}% · API p95 ≥ {t.rules.p95Ms} ms (≥{' '}
            {t.rules.minRequests} requests) · DB p95 ≥ {t.rules.dbP95Ms} ms (≥ {t.rules.minDbOps} ops) · queue
            waiting ≥ {t.rules.queueBacklog} and growing. Window {t.windowMs / 1000} s, evaluated every{' '}
            {t.evalIntervalMs / 1000} s; opens after {t.rules.breachesToOpen} consecutive breaches; resolves
            after {t.rules.healthyToResolve} evaluations below {Math.round(t.rules.resolveRatio * 100)}% of
            the threshold; {formatDuration(t.rules.cooldownMs)} cooldown.
          </CardContent>
        </Card>
      )}
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={q}>
        {q.data && q.data.length === 0 && (
          <Card>
            <EmptyState
              icon={<ShieldCheck />}
              title="No live incidents"
              description="No rule has been breached for long enough in this project."
            />
          </Card>
        )}
        <div className="space-y-3">
          {q.data?.map((i) => (
            <Card key={i.id}>
              <CardHeader
                title={i.title}
                description={`${i.service} · ${i.environment} · opened ${formatDateTime(i.openedAt)}${i.resolvedAt ? ` · resolved ${formatDateTime(i.resolvedAt)}` : ''}`}
                action={
                  <div className="flex flex-wrap gap-1.5">
                    <Badge
                      tone={
                        i.status === 'open' ? (i.severity === 'critical' ? 'critical' : 'warning') : 'accent'
                      }
                      mono
                    >
                      {i.status}
                    </Badge>
                    <Badge tone="info" mono>
                      Source: {i.source}
                    </Badge>
                    <Badge mono>Detection method: {i.detectionMethod.replace('_', '-')}</Badge>
                  </div>
                }
              />
              <CardContent className="grid gap-4 lg:grid-cols-[1fr_320px]">
                <div>
                  <p className="mb-1 text-[12px] text-muted">
                    {i.status === 'open' && i.recovery && (
                      <span className="mb-2 block font-medium text-ink">
                        {i.recovery.state} · {i.recovery.healthy}/{i.recovery.required} healthy evaluations ·{' '}
                        {i.recovery.reason}
                      </span>
                    )}
                    {i.ruleLabel}: last {i.lastValue} {i.unit}, peak {i.peakValue} {i.unit}, threshold{' '}
                    {i.threshold} {i.unit}
                  </p>
                  {i.analysis && <CauseRanking analysis={i.analysis} />}
                  <LinkButton to={`/live/copilot?incident=${i.id}`} size="sm" variant="outline" className="my-2">Ask Copilot</LinkButton>
                  {i.status==='open'&&<LinkButton to={'/live/recovery?incident='+i.id} size="sm" variant="outline" className="ml-2">Recovery plan</LinkButton>}
                  <Evidence projectId={project?.id} id={i.id} service={i.service} opened={i.openedAt} />
                  <EChart
                    className="h-36"
                    ariaLabel="Incident evidence chart"
                    option={timeSeriesOption({
                      series: [
                        {
                          name: i.ruleLabel,
                          color: i.status === 'open' ? chartColors.critical : chartColors.accent,
                          data: i.evidence.map((e) => [Date.parse(e.ts), e.value]),
                        },
                      ],
                      unit: i.unit,
                      threshold: { value: i.threshold, label: `${i.threshold} ${i.unit}` },
                    })}
                  />
                </div>
                <ol className="space-y-2 border-l border-border pl-3 text-[12px]">
                  {i.timeline.map((e, idx) => (
                    <li key={idx}>
                      <span className="font-mono text-[10.5px] text-subtle uppercase">{e.type}</span> ·{' '}
                      <span className="text-subtle">{formatDateTime(e.ts)}</span>
                      <p className="text-muted">{e.message}</p>
                    </li>
                  ))}
                </ol>
              </CardContent>
            </Card>
          ))}
        </div>
      </LiveGuard>
    </div>
  );
}
