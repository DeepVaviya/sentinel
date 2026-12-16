import { useNavigate, useParams } from 'react-router';
import { useMutation, useQuery } from '@tanstack/react-query';
import { ArrowLeft, Eye, FlaskConical, ShieldCheck } from 'lucide-react';
import { toast } from 'sonner';
import type { IncidentStatus, MetricSnapshot, MonitorPhase } from '@sentinel/shared';
import { classColors } from '@/components/charts/theme';
import { Badge, SimulatedBadge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { ErrorState, Skeleton } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { SeverityBadge, StatusBadge } from '@/features/incidents/incident-badges';
import { IncidentTimeline } from '@/features/incidents/incident-timeline';
import { LifecycleStepper } from '@/features/incidents/lifecycle-stepper';
import { PredictionBars } from '@/features/metrics/prediction-bars';
import { useCan } from '@/hooks/use-session';
import { errorMessage } from '@/services/api';
import { endpoints, queryKeys } from '@/services/endpoints';
import { useUiStore } from '@/stores/ui-store';
import { formatDateTime, formatDuration, formatNumber, formatTime } from '@/utils/format';
import { cn } from '@/utils/cn';

const PHASE: Record<IncidentStatus, MonitorPhase> = {
  open: 'incident_open',
  investigating: 'investigating',
  recovery_approved: 'recovery_approved',
  verifying: 'verifying',
  resolved: 'resolved',
};

const METRICS: Array<{
  key: keyof Omit<MetricSnapshot, 'samples'>;
  label: string;
  unit: string;
  digits?: number;
}> = [
  { key: 'responseMs', label: 'Response time', unit: 'ms' },
  { key: 'dbMs', label: 'Database time', unit: 'ms' },
  { key: 'cpuPct', label: 'Worker CPU', unit: '%' },
  { key: 'cacheMissPct', label: 'Cache misses', unit: '%' },
  { key: 'errorRatePct', label: 'Error rate', unit: '%', digits: 2 },
];

function SnapshotTable({
  before,
  at,
  after,
}: {
  before: MetricSnapshot | null;
  at: MetricSnapshot | null;
  after: MetricSnapshot | null;
}) {
  const cell = (s: MetricSnapshot | null, k: (typeof METRICS)[number]) =>
    s ? `${formatNumber(s[k.key], k.digits ?? 0)} ${k.unit}` : '—';
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[440px] text-[13px]">
        <thead className="font-mono text-[10.5px] tracking-wider text-subtle uppercase">
          <tr className="border-b border-border">
            <th scope="col" className="py-2 text-left font-medium">
              Metric
            </th>
            <th scope="col" className="py-2 text-right font-medium">
              Before
            </th>
            <th scope="col" className="py-2 text-right font-medium text-critical">
              At detection
            </th>
            <th scope="col" className="py-2 text-right font-medium text-accent">
              After recovery
            </th>
          </tr>
        </thead>
        <tbody className="divide-y divide-border/60">
          {METRICS.map((k) => {
            const rising = before && at && at[k.key] > before[k.key] * 1.5;
            return (
              <tr key={k.key}>
                <td className="py-2.5 text-muted">{k.label}</td>
                <td className="py-2.5 text-right font-mono tabular">{cell(before, k)}</td>
                <td className={cn('py-2.5 text-right font-mono tabular', rising && 'text-critical')}>
                  {cell(at, k)}
                </td>
                <td className="py-2.5 text-right font-mono tabular">{cell(after, k)}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
      <p className="mt-2 text-[11.5px] text-subtle">
        Averages of {before?.samples ?? 0} healthy samples before, {at?.samples ?? 0} evidence samples, and{' '}
        {after?.samples ?? 0} verification samples.
      </p>
    </div>
  );
}

export default function IncidentDetailPage() {
  const { incidentId = '' } = useParams();
  const canAck = useCan('incident:acknowledge');
  const navigate = useNavigate();
  const setSelected = useUiStore((s) => s.setSelectedProject);
  const q = useQuery({
    queryKey: queryKeys.incident(incidentId),
    queryFn: () => endpoints.incident(incidentId),
    refetchInterval: (query) => (query.state.data?.status === 'resolved' ? false : 5000),
  });
  const ack = useMutation({
    mutationFn: () => endpoints.acknowledgeIncident(incidentId),
    onSuccess: () => {
      toast.success('Incident acknowledged');
      void q.refetch();
    },
    onError: (e) => toast.error(errorMessage(e)),
  });

  if (q.isPending) return <Skeleton className="h-[480px] rounded-[14px]" />;
  if (q.error)
    return (
      <Card>
        <ErrorState error={q.error} onRetry={() => void q.refetch()} />
      </Card>
    );
  const i = q.data;

  const facts: Array<[string, React.ReactNode]> = [
    ['Incident ID', <span className="font-mono">{i.key}</span>],
    ['Project', i.projectName],
    ['Affected service', <span className="font-mono">{i.service}</span>],
    ['Category', i.categoryLabel],
    ['Detected', formatDateTime(i.detectedAt)],
    ['Acknowledged', formatDateTime(i.acknowledgedAt)],
    ['Recovery approved', formatDateTime(i.recoveryApprovedAt)],
    ['Resolved', formatDateTime(i.resolvedAt)],
    ['Duration', formatDuration(i.durationMs)],
    ['Model version', <span className="font-mono">{i.modelVersion}</span>],
  ];

  return (
    <>
      <LinkButton to="/incidents" variant="ghost" size="sm" className="-ml-2 mb-3">
        <ArrowLeft className="size-3.5" /> All incidents
      </LinkButton>
      <PageHeader
        eyebrow={
          <>
            <span className="font-mono text-[12px] text-muted">{i.key}</span>
            <StatusBadge status={i.status} />
            <SeverityBadge severity={i.severity} />
            <SimulatedBadge />
          </>
        }
        title={i.title}
        description={`Model prediction: ${i.prediction.label} (${(i.prediction.confidence * 100).toFixed(1)}% average probability). This is a probable cause inferred from telemetry, not a confirmed root cause.`}
        actions={
          <>
            {i.status === 'open' && (
              <Button
                variant="secondary"
                disabled={!canAck}
                loading={ack.isPending}
                onClick={() => ack.mutate()}
              >
                <Eye className="size-4" /> Acknowledge
              </Button>
            )}
            {(i.status === 'open' || i.status === 'investigating') && (
              <Button
                variant="primary"
                onClick={() => {
                  setSelected(i.projectId);
                  navigate('/simulation');
                }}
              >
                <FlaskConical className="size-4" /> Recover in lab
              </Button>
            )}
          </>
        }
      />

      <div className="space-y-4">
        <Card className="p-5">
          <LifecycleStepper phase={PHASE[i.status]} />
        </Card>

        <div className="grid gap-4 xl:grid-cols-3">
          <Card>
            <CardHeader title="Summary" />
            <CardContent>
              <dl className="divide-y divide-border/60 text-[13px]">
                {facts.map(([k, v]) => (
                  <div key={k} className="flex items-center justify-between gap-4 py-2 first:pt-0">
                    <dt className="text-muted">{k}</dt>
                    <dd className="truncate text-right">{v}</dd>
                  </div>
                ))}
              </dl>
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Prediction probabilities" description="Average over the evidence window" />
            <CardContent>
              <PredictionBars
                probabilities={i.prediction.probabilities}
                highlight={i.prediction.classIndex}
              />
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Recommended investigation" description="From the v0.1 playbook" />
            <CardContent>
              <p className="rounded-lg border border-border bg-bg-2 p-3 text-[13.5px] font-medium">
                {i.recommendedAction}
              </p>
              <ol className="mt-3 list-decimal space-y-1.5 pl-4 text-[12.5px] text-muted">
                {i.investigation.map((s) => (
                  <li key={s}>{s}</li>
                ))}
              </ol>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 xl:grid-cols-2">
          <Card>
            <CardHeader title="Before and after" description="Telemetry snapshots around the incident" />
            <CardContent>
              <SnapshotTable before={i.metricsBefore} at={i.metricsAtDetection} after={i.metricsAfter} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Telemetry evidence" description="Samples that triggered detection" />
            <CardContent>
              <div className="overflow-x-auto">
                <table className="w-full min-w-[480px] text-[12.5px]">
                  <thead className="font-mono text-[10.5px] tracking-wider text-subtle uppercase">
                    <tr className="border-b border-border">
                      <th scope="col" className="py-2 text-left font-medium">
                        Time
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        DB ms
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        CPU %
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Miss %
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Resp ms
                      </th>
                      <th scope="col" className="py-2 text-right font-medium">
                        Prediction
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-border/60 font-mono tabular">
                    {i.evidence.map((e) => (
                      <tr key={e.ts}>
                        <td className="py-2 text-muted">{formatTime(e.ts)}</td>
                        <td className="py-2 text-right">{e.dbMs}</td>
                        <td className="py-2 text-right">{e.cpuPct}</td>
                        <td className="py-2 text-right">{e.cacheMissPct}</td>
                        <td className="py-2 text-right">{e.responseMs}</td>
                        <td
                          className="py-2 text-right"
                          style={{ color: classColors[e.prediction?.classIndex ?? 0] }}
                        >
                          {e.prediction ? `${(e.prediction.confidence * 100).toFixed(0)}%` : '—'}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </CardContent>
          </Card>
        </div>

        <div className="grid gap-4 xl:grid-cols-3">
          <Card className="xl:col-span-2">
            <CardHeader title="Timeline" description="Chronological lifecycle history" />
            <CardContent>
              <IncidentTimeline events={i.timeline} />
            </CardContent>
          </Card>
          <Card>
            <CardHeader title="Recovery approvals" icon={<ShieldCheck />} />
            <CardContent>
              {i.recoveryApprovals.length ? (
                <ul className="space-y-3">
                  {i.recoveryApprovals.map((a) => (
                    <li
                      key={a.approvedAt}
                      className="rounded-lg border border-border bg-bg-2 p-3 text-[12.5px]"
                    >
                      <p className="font-medium">{a.action}</p>
                      <p className="mt-1 text-muted">
                        {a.approvedBy.name} · {formatDateTime(a.approvedAt)}
                      </p>
                      {a.note && <p className="mt-2 text-fg/85">“{a.note}”</p>}
                      <Badge tone="warning" mono className="mt-2">
                        Simulator only
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-[12.5px] text-subtle">No recovery approved yet.</p>
              )}
            </CardContent>
          </Card>
        </div>
      </div>
    </>
  );
}
