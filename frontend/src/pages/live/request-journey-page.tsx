import { useState, type FormEvent } from 'react';
import { useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { EmptyState, ErrorState, Skeleton } from '@/components/ui/feedback';
import { Input } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { LiveBadge, LiveGuard, StaleBanner, Table, Td } from '@/features/live/common';
import { ms } from '@/features/live/format';
import { useLiveFilters, useLiveQuery, useLiveStream } from '@/hooks/use-live';
import { liveEndpoints } from '@/services/endpoints';
import { formatDateTime, formatRelative } from '@/utils/format';

const SERVICE_COLORS = ['#56E6C2', '#779EFF', '#FFBC57', '#B39DFF', '#5EC8F2', '#FF8FA3', '#94A3B8'];

function Journey({ projectId, correlationId }: { projectId: string; correlationId: string }) {
  const q = useQuery({
    queryKey: ['live', projectId, 'journey', correlationId],
    queryFn: () => liveEndpoints.journey(projectId, correlationId),
    retry: false,
  });
  if (q.isPending) return <Skeleton className="h-48 rounded-xl" />;
  if (q.error) return <Card><ErrorState error={q.error} onRetry={() => void q.refetch()} /></Card>;
  const j = q.data;
  const start = j.startedAt ? Date.parse(j.startedAt) : 0;
  const total = Math.max(1, j.durationMs);
  const color = (svc: string) => SERVICE_COLORS[j.services.indexOf(svc) % SERVICE_COLORS.length];
  return (
    <Card>
      <CardHeader
        title={<span className="font-mono">{j.correlationId}</span>}
        description={`${j.spans.length} spans across ${j.services.length} service(s) · ${ms(j.durationMs)} end to end · started ${formatDateTime(j.startedAt)}`}
      />
      <CardContent className="space-y-1.5">
        <div className="mb-2 flex flex-wrap gap-2">
          {j.services.map((s) => (
            <span key={s} className="inline-flex items-center gap-1.5 text-[11.5px] text-muted">
              <span className="size-2 rounded-sm" style={{ background: color(s) }} aria-hidden /> {s}
            </span>
          ))}
        </div>
        {j.spans.map((s) => {
          const offset = ((Date.parse(s.ts) - start) / total) * 100;
          const width = Math.max(0.6, (s.durationMs / total) * 100);
          return (
            <div key={s.id} className="grid grid-cols-[minmax(0,240px)_1fr_80px] items-center gap-3 text-[12px]">
              <span className="truncate" title={`${s.service} ${s.method ?? ''} ${s.name}`}>
                <span className="font-mono text-[10.5px] text-subtle">{s.kind === 'job' ? 'JOB' : s.method}</span> {s.name}
              </span>
              <div className="relative h-4 rounded bg-bg-2">
                <div
                  className="absolute top-0.5 bottom-0.5 rounded-sm"
                  style={{ left: `${Math.min(99, offset)}%`, width: `${Math.min(100 - Math.min(99, offset), width)}%`, background: color(s.service), opacity: s.outcome === 'error' ? 1 : 0.8 }}
                  title={`${s.service}: ${ms(s.durationMs)}, status ${s.status}`}
                />
              </div>
              <span className="text-right tabular text-muted">
                {ms(s.durationMs)} {s.outcome === 'error' && <Badge tone="critical">{s.status}</Badge>}
              </span>
            </div>
          );
        })}
        {j.errors.length > 0 && (
          <div className="mt-4 border-t border-border pt-3">
            <p className="mb-1 text-[12px] font-medium text-critical">Errors in this journey</p>
            {j.errors.map((e) => (
              <p key={e.id} className="text-[12px] text-muted">
                {formatDateTime(e.ts)} · {e.service} · {e.errorClass ?? e.level}: {e.message}
              </p>
            ))}
          </div>
        )}
        <p className="pt-2 text-[11px] text-subtle">
          Basic journey records from the SDK (one span per request or job, linked by correlation id). Full distributed tracing is planned for Phase 4.
        </p>
      </CardContent>
    </Card>
  );
}

export default function RequestJourneyPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  useLiveStream(project?.id);
  const [params, setParams] = useSearchParams();
  const selected = params.get('id');
  const [input, setInput] = useState(selected ?? '');
  const recent = useLiveQuery(['requests'], filters, liveEndpoints.recentJourneys);

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const id = input.trim();
    if (id) setParams({ id });
  };

  return (
    <div>
      <PageHeader
        eyebrow={<LiveBadge />}
        title="Request journey"
        description="Follow one user action across the gateway, services and background jobs using its correlation id (X-Correlation-Id)."
      />
      <StaleBanner />
      <form onSubmit={submit} className="mb-4 flex max-w-xl gap-2">
        <Input aria-label="Correlation id" placeholder="Paste a correlation id" value={input} onChange={(e) => setInput(e.target.value)} className="font-mono" />
        <Button type="submit" variant="primary">
          <Search className="size-4" /> Find
        </Button>
      </form>
      <LiveGuard projectsPending={projectsPending} hasProject={!!project} query={recent}>
        <div className="space-y-4">
          {selected && project && <Journey projectId={project.id} correlationId={selected} />}
          <Card>
            <CardHeader title="Recent journeys" description="Latest correlation ids recorded in the selected range." />
            {(recent.data ?? []).length === 0 ? (
              <EmptyState title="No journeys recorded" description="Spans are recorded for sampled requests (SENTINEL_SPAN_SAMPLE_RATE) once a service is connected." />
            ) : (
              <Table head={['Correlation id', 'First request', 'Status', 'Spans', 'First span', 'When']}>
                {recent.data!.map((r) => (
                  <tr key={r.correlationId} className="cursor-pointer hover:bg-elevated/40" onClick={() => { setInput(r.correlationId); setParams({ id: r.correlationId }); }}>
                    <Td first className="font-mono text-[11.5px] text-accent-2">{r.correlationId}</Td>
                    <Td className="max-w-[280px] truncate text-left">
                      <span className="mr-1 font-mono text-[10.5px] text-subtle">{r.method ?? 'JOB'}</span>
                      {r.name}
                    </Td>
                    <Td>
                      <Badge tone={r.outcome === 'error' ? 'critical' : 'accent'}>{r.status}</Badge>
                    </Td>
                    <Td>{r.spans}</Td>
                    <Td>{ms(r.durationMs)}</Td>
                    <Td>{formatRelative(r.ts)}</Td>
                  </tr>
                ))}
              </Table>
            )}
          </Card>
        </div>
      </LiveGuard>
    </div>
  );
}
