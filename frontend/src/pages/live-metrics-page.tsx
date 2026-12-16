import { useMemo } from 'react';
import { CircleAlert, FlaskConical, Pause } from 'lucide-react';
import { MODEL_CLASSES, PHASE_LABELS, type MetricSampleDTO } from '@sentinel/shared';
import { EChart } from '@/components/charts/echart';
import { chartColors, classColors, probabilityOption, timeSeriesOption } from '@/components/charts/theme';
import { Badge, SimulatedBadge, StatusDot } from '@/components/ui/badge';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/feedback';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { PredictionBars } from '@/features/metrics/prediction-bars';
import { NoProjectState } from '@/features/simulation/no-project';
import { useActiveProject } from '@/hooks/use-projects';
import { useProjectStream } from '@/hooks/use-project-stream';
import { useConnectionStore } from '@/stores/connection-store';
import { formatNumber, formatTime } from '@/utils/format';
import { cn } from '@/utils/cn';

type K = 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct' | 'errorRatePct';
const pts = (samples: MetricSampleDTO[], k: K) =>
  samples.map((s) => [Date.parse(s.ts), s[k]] as [number, number]);

function LiveValue({
  label,
  value,
  unit,
  color,
}: {
  label: string;
  value: string;
  unit: string;
  color: string;
}) {
  return (
    <div className="min-w-0 rounded-xl border border-border bg-card px-4 py-3">
      <div className="flex items-center gap-2 text-[11.5px] text-muted">
        <span className="size-1.5 rounded-full" style={{ backgroundColor: color }} aria-hidden />
        {label}
      </div>
      <div className="mt-1 flex items-baseline gap-1">
        <span className="text-[22px] font-semibold tracking-tight tabular">{value}</span>
        <span className="font-mono text-[11px] text-muted">{unit}</span>
      </div>
    </div>
  );
}

export default function LiveMetricsPage() {
  const { project, isPending, data: projects } = useActiveProject();
  const stream = useProjectStream(project?.id);
  const connection = useConnectionStore((s) => s.status);
  const { samples, latest, simulation } = stream;

  const charts = useMemo(
    () => ({
      response: timeSeriesOption({
        series: [
          { name: 'Response time', color: chartColors.accent, data: pts(samples, 'responseMs'), area: true },
        ],
        unit: 'ms',
        threshold: { value: 250, label: '250 ms' },
      }),
      backend: timeSeriesOption({
        series: [
          { name: 'Database ms', color: chartColors.accent2, data: pts(samples, 'dbMs') },
          { name: 'Cache miss %', color: chartColors.warning, data: pts(samples, 'cacheMissPct') },
        ],
        unit: '',
      }),
      cpu: timeSeriesOption({
        series: [
          { name: 'Worker CPU', color: chartColors.critical, data: pts(samples, 'cpuPct'), area: true },
        ],
        unit: '%',
        yMax: 100,
      }),
      errors: timeSeriesOption({
        series: [
          { name: 'Error rate', color: chartColors.violet, data: pts(samples, 'errorRatePct'), area: true },
        ],
        unit: '%',
      }),
      probs: probabilityOption(
        samples
          .filter((s) => s.prediction)
          .map((s) => ({ t: Date.parse(s.ts), p: s.prediction!.probabilities })),
        MODEL_CLASSES,
      ),
    }),
    [samples],
  );

  if (isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (!projects?.length || !project) return <NoProjectState />;

  const stale = connection !== 'connected';
  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <SimulatedBadge />
            <Badge tone={simulation?.running ? 'accent' : 'neutral'}>
              <StatusDot tone={simulation?.running ? 'accent' : 'neutral'} pulse={simulation?.running} />
              {simulation?.running ? PHASE_LABELS[simulation.phase] : 'Simulator idle'}
            </Badge>
          </>
        }
        title="Live Metrics"
        description={`Streaming telemetry for ${project.name}. Up to the last 300 samples are kept in the browser.`}
        actions={
          <LinkButton to="/simulation" variant="secondary">
            <FlaskConical className="size-4" /> Simulation Lab
          </LinkButton>
        }
      />

      {stream.error && (
        <Card className="mb-4 flex items-center gap-2.5 border-critical/30 p-3 text-[13px] text-critical">
          <CircleAlert className="size-4" aria-hidden /> {stream.error}
        </Card>
      )}
      {stale && (
        <Card
          className="mb-4 flex items-center gap-2.5 border-warning/30 p-3 text-[13px] text-warning"
          role="status"
        >
          <CircleAlert className="size-4" aria-hidden /> Real-time connection lost. Charts resume and backfill
          automatically after reconnecting.
        </Card>
      )}
      {simulation && !simulation.running && (
        <Card className="mb-4 flex flex-col gap-3 p-4 sm:flex-row sm:items-center sm:justify-between">
          <p className="flex items-center gap-2.5 text-[13px] text-muted">
            <Pause className="size-4 text-subtle" aria-hidden /> The simulator for this project is idle, so no
            new samples arrive.
          </p>
          <LinkButton to="/simulation" size="sm" variant="primary">
            Start simulator
          </LinkButton>
        </Card>
      )}

      <div className="mb-4 grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-5">
        <LiveValue
          label="Response time"
          value={formatNumber(latest?.responseMs)}
          unit="ms"
          color={chartColors.accent}
        />
        <LiveValue
          label="Database time"
          value={formatNumber(latest?.dbMs)}
          unit="ms"
          color={chartColors.accent2}
        />
        <LiveValue
          label="Worker CPU"
          value={formatNumber(latest?.cpuPct)}
          unit="%"
          color={chartColors.critical}
        />
        <LiveValue
          label="Cache misses"
          value={formatNumber(latest?.cacheMissPct)}
          unit="%"
          color={chartColors.warning}
        />
        <LiveValue
          label="Error rate"
          value={formatNumber(latest?.errorRatePct, 2)}
          unit="%"
          color={chartColors.violet}
        />
      </div>

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Response time"
            description={latest ? `Last sample ${formatTime(latest.ts)}` : 'Waiting for samples'}
          />
          <CardContent className="pb-3">
            {stream.synced ? (
              <EChart option={charts.response} className="h-64" ariaLabel="Live response time" />
            ) : (
              <Skeleton className="h-64" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader title="Model prediction" description="Latest class probabilities" />
          <CardContent>
            {latest?.prediction ? (
              <>
                <div className="mb-4 flex items-center justify-between rounded-lg border border-border bg-bg-2 px-3 py-2.5">
                  <span
                    className="text-[13px] font-medium"
                    style={{ color: classColors[latest.prediction.classIndex] }}
                  >
                    {latest.prediction.label}
                  </span>
                  <span className="font-mono text-[11px] text-muted">{latest.prediction.modelVersion}</span>
                </div>
                <PredictionBars
                  probabilities={latest.prediction.probabilities}
                  highlight={latest.prediction.classIndex}
                />
                <p className="mt-4 text-[11.5px] leading-relaxed text-subtle">
                  A prediction is a hypothesis from telemetry features, not a confirmed root cause.
                </p>
              </>
            ) : (
              <p className="py-8 text-center text-[13px] text-subtle">No prediction yet.</p>
            )}
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Prediction probabilities" description="Stacked class probabilities per sample" />
          <CardContent className="pb-3">
            {stream.synced ? (
              <EChart option={charts.probs} className="h-52" ariaLabel="Prediction probabilities over time" />
            ) : (
              <Skeleton className="h-52" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader title="Worker CPU" description="Order worker utilization" />
          <CardContent className="pb-3">
            {stream.synced ? (
              <EChart option={charts.cpu} className="h-52" ariaLabel="Live CPU" />
            ) : (
              <Skeleton className="h-52" />
            )}
          </CardContent>
        </Card>
        <Card className="xl:col-span-2">
          <CardHeader title="Database and cache" description="Database ms and cache miss %" />
          <CardContent className="pb-3">
            {stream.synced ? (
              <EChart
                option={charts.backend}
                className="h-52"
                ariaLabel="Live database time and cache misses"
              />
            ) : (
              <Skeleton className="h-52" />
            )}
          </CardContent>
        </Card>
        <Card>
          <CardHeader title="Error rate" description="Derived from simulated timeouts" />
          <CardContent className="pb-3">
            {stream.synced ? (
              <EChart option={charts.errors} className={cn('h-52')} ariaLabel="Live error rate" />
            ) : (
              <Skeleton className="h-52" />
            )}
          </CardContent>
        </Card>
      </div>
    </>
  );
}
