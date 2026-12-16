import { useMemo, useState } from 'react';
import { Link } from 'react-router';
import { useMutation } from '@tanstack/react-query';
import { motion } from 'motion/react';
import { CircleAlert, Eye, Info, Play, ShieldCheck, Square, Zap } from 'lucide-react';
import { toast } from 'sonner';
import {
  DETECTION_STREAK,
  MODEL_CLASSES,
  SCENARIOS,
  VERIFICATION_STREAK,
  scenarioById,
  type IncidentDTO,
  type ScenarioDefinition,
  type ScenarioId,
  type SimulationStateDTO,
} from '@sentinel/shared';
import { EChart } from '@/components/charts/echart';
import { chartColors, classColors, timeSeriesOption } from '@/components/charts/theme';
import { Badge, SimulatedBadge, StatusDot } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { Dialog } from '@/components/ui/dialog';
import { Skeleton } from '@/components/ui/feedback';
import { Field, Textarea } from '@/components/ui/input';
import { PageHeader } from '@/components/ui/page-header';
import { SeverityBadge, StatusBadge } from '@/features/incidents/incident-badges';
import { LifecycleStepper } from '@/features/incidents/lifecycle-stepper';
import { LiveEventFeed } from '@/features/metrics/live-event-feed';
import { PredictionBars } from '@/features/metrics/prediction-bars';
import { NoProjectState } from '@/features/simulation/no-project';
import { ScenarioIcon } from '@/features/simulation/scenario-icon';
import { useActiveProject } from '@/hooks/use-projects';
import { useProjectStream } from '@/hooks/use-project-stream';
import { useCan } from '@/hooks/use-session';
import { errorMessage } from '@/services/api';
import { endpoints } from '@/services/endpoints';
import { useConnectionStore } from '@/stores/connection-store';
import { cn } from '@/utils/cn';
import { formatDuration, formatNumber, formatTime } from '@/utils/format';

function StreakMeter({
  label,
  value,
  total,
  tone,
}: {
  label: string;
  value: number;
  total: number;
  tone: 'critical' | 'accent';
}) {
  return (
    <div>
      <div className="mb-1.5 flex items-center justify-between text-[12px]">
        <span className="text-muted">{label}</span>
        <span className="font-mono text-[11.5px] tabular">
          {value}/{total}
        </span>
      </div>
      <div className="grid grid-cols-3 gap-1" aria-hidden>
        {Array.from({ length: total }, (_, i) => (
          <span
            key={i}
            className={cn(
              'h-1.5 rounded-full transition-colors duration-300',
              i < value ? (tone === 'critical' ? 'bg-critical' : 'bg-accent') : 'bg-border',
            )}
          />
        ))}
      </div>
    </div>
  );
}

function ScenarioCard({
  scenario,
  sim,
  activeIncident,
  canControl,
  pending,
  onStart,
}: {
  scenario: ScenarioDefinition;
  sim: SimulationStateDTO | null;
  activeIncident: boolean;
  canControl: boolean;
  pending: boolean;
  onStart: (id: ScenarioId) => void;
}) {
  const running = !!sim?.running;
  const active = running && sim?.scenario === scenario.id;
  const healthy = scenario.id === 0;
  let disabledReason: string | null = null;
  if (!canControl) disabledReason = 'Your role cannot control simulations';
  else if (active) disabledReason = 'Currently active';
  else if (healthy && running) disabledReason = 'Approve recovery to return to healthy conditions';
  else if (!healthy && !running) disabledReason = 'Start monitoring first';
  else if (!healthy && sim?.scenario !== 0) disabledReason = 'Another fault is active';
  else if (!healthy && activeIncident) disabledReason = 'Resolve the active incident first';

  return (
    <Card
      className={cn(
        'relative flex flex-col overflow-hidden p-5 transition-[border-color,box-shadow] duration-300',
        active &&
          (healthy
            ? 'border-accent/50 shadow-[0_0_0_1px_rgb(86_230_194/0.25)]'
            : 'border-critical/50 shadow-[0_0_0_1px_rgb(255_101_101/0.25)]'),
      )}
    >
      {active && (
        <motion.span
          layoutId="scenario-active"
          className={cn('absolute inset-x-0 top-0 h-0.5', healthy ? 'bg-accent' : 'bg-critical')}
          aria-hidden
        />
      )}
      <div className="flex items-start justify-between gap-3">
        <span
          className="grid size-10 place-items-center rounded-xl border"
          style={{
            color: classColors[scenario.id],
            borderColor: `${classColors[scenario.id]}55`,
            backgroundColor: `${classColors[scenario.id]}14`,
          }}
        >
          <ScenarioIcon icon={scenario.icon} className="size-5" />
        </span>
        {active ? (
          <Badge tone={healthy ? 'accent' : 'critical'}>
            <StatusDot tone={healthy ? 'accent' : 'critical'} pulse /> {healthy ? 'Running' : 'Injected'}
          </Badge>
        ) : (
          <Badge mono>{scenario.service}</Badge>
        )}
      </div>
      <h3 className="mt-4 text-[14.5px] font-semibold">{scenario.label}</h3>
      <p className="mt-1 text-[12.5px] leading-relaxed text-muted">{scenario.description}</p>
      <p className="mt-4 font-mono text-[10.5px] tracking-wider text-subtle uppercase">Expected symptoms</p>
      <ul className="mt-2 space-y-1.5 text-[12.5px] text-fg/85">
        {scenario.symptoms.map((s) => (
          <li key={s} className="flex gap-2">
            <span className="mt-[7px] size-1 shrink-0 rounded-full bg-subtle" aria-hidden />
            {s}
          </li>
        ))}
      </ul>
      <div className="mt-auto pt-5">
        <Button
          className="w-full"
          variant={healthy ? 'primary' : 'secondary'}
          disabled={!!disabledReason}
          loading={pending}
          title={disabledReason ?? undefined}
          onClick={() => onStart(scenario.id)}
        >
          {healthy ? <Play className="size-4" /> : <Zap className="size-4" />}
          {healthy ? 'Start monitoring' : 'Inject fault'}
        </Button>
        {disabledReason && !active && (
          <p className="mt-2 text-center text-[11.5px] text-subtle">{disabledReason}</p>
        )}
      </div>
    </Card>
  );
}

function IncidentPanel({
  incident,
  projectId,
  canApprove,
  canAck,
  running,
}: {
  incident: IncidentDTO;
  projectId: string;
  canApprove: boolean;
  canAck: boolean;
  running: boolean;
}) {
  const [confirm, setConfirm] = useState(false);
  const [note, setNote] = useState('');
  const ack = useMutation({
    mutationFn: () => endpoints.acknowledgeIncident(incident.id),
    onSuccess: () => toast.success(`${incident.key} acknowledged`),
    onError: (e) => toast.error(errorMessage(e)),
  });
  const recover = useMutation({
    mutationFn: () => endpoints.recover(projectId, note),
    onSuccess: () => {
      setConfirm(false);
      setNote('');
      toast.success('Simulated recovery approved', {
        description: `Waiting for ${VERIFICATION_STREAK} healthy predictions.`,
      });
    },
    onError: (e) => toast.error(errorMessage(e)),
  });
  const awaitingApproval = incident.status === 'open' || incident.status === 'investigating';
  const resolved = incident.status === 'resolved';

  return (
    <Card className={cn('overflow-hidden', !resolved && 'border-critical/35')}>
      <div
        className={cn(
          'flex flex-wrap items-center justify-between gap-3 border-b px-5 py-4',
          resolved ? 'border-border bg-accent/5' : 'border-critical/25 bg-critical/[0.06]',
        )}
      >
        <div className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <Link
              to={`/incidents/${incident.id}`}
              className="font-mono text-[12px] text-muted hover:text-accent"
            >
              {incident.key}
            </Link>
            <StatusBadge status={incident.status} />
            <SeverityBadge severity={incident.severity} />
          </div>
          <h3 className="mt-1.5 truncate text-[15px] font-semibold">{incident.title}</h3>
        </div>
        <span className="font-mono text-[12px] text-muted">
          open for {formatDuration(incident.durationMs)}
        </span>
      </div>
      <div className="grid gap-5 p-5 lg:grid-cols-2">
        <div>
          <p className="mb-3 text-[12px] font-medium text-muted">
            Model prediction at detection{' '}
            <span className="text-subtle">(average of {incident.evidence.length} evidence samples)</span>
          </p>
          <PredictionBars
            probabilities={incident.prediction.probabilities}
            highlight={incident.prediction.classIndex}
          />
          <p className="mt-3 text-[11.5px] text-subtle">
            Model {incident.modelVersion}. A probable cause, not a confirmed one.
          </p>
        </div>
        <div className="space-y-4">
          <div className="rounded-xl border border-border bg-bg-2 p-4">
            <p className="font-mono text-[10.5px] tracking-wider text-subtle uppercase">
              Recommended action (playbook)
            </p>
            <p className="mt-1.5 text-[14px] font-medium">{incident.recommendedAction}</p>
            <ol className="mt-3 list-decimal space-y-1 pl-4 text-[12.5px] text-muted">
              {incident.investigation.map((s) => (
                <li key={s}>{s}</li>
              ))}
            </ol>
          </div>
          {!resolved && (
            <div className="flex flex-wrap gap-2">
              {incident.status === 'open' && (
                <Button
                  variant="secondary"
                  disabled={!canAck}
                  loading={ack.isPending}
                  onClick={() => ack.mutate()}
                  title={canAck ? undefined : 'Your role cannot acknowledge incidents'}
                >
                  <Eye className="size-4" /> Acknowledge
                </Button>
              )}
              {awaitingApproval && (
                <Button
                  variant="primary"
                  disabled={!canApprove || !running}
                  onClick={() => setConfirm(true)}
                  title={
                    !canApprove
                      ? 'Your role cannot approve recovery'
                      : !running
                        ? 'Start the simulator to verify recovery'
                        : undefined
                  }
                >
                  <ShieldCheck className="size-4" /> Approve simulated recovery
                </Button>
              )}
              {!awaitingApproval && (
                <Badge tone="info">Recovery approved, verifying with live predictions</Badge>
              )}
            </div>
          )}
          <p className="flex gap-2 text-[11.5px] leading-relaxed text-subtle">
            <Info className="mt-px size-3.5 shrink-0" aria-hidden />
            Recovery only resets the Sentinel simulator to healthy conditions. No operating system setting,
            service or cloud resource is touched.
          </p>
        </div>
      </div>

      <Dialog
        open={confirm}
        onOpenChange={setConfirm}
        title="Approve simulated recovery?"
        description="Sentinel will reset this project's simulator to healthy conditions and close the incident only after three consecutive healthy predictions."
      >
        <div className="space-y-4">
          <div className="rounded-lg border border-border bg-bg-2 p-3">
            <p className="text-[11.5px] text-muted">Action</p>
            <p className="mt-0.5 text-[13.5px] font-medium">{incident.recommendedAction}</p>
            <p className="mt-2 text-[11.5px] text-subtle">Scope: simulator only</p>
          </div>
          <Field id="recovery-note" label="Note (optional)" hint="Recorded on the incident timeline.">
            <Textarea
              id="recovery-note"
              rows={2}
              maxLength={500}
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="e.g. Index added in staging, verified plan"
            />
          </Field>
          <div className="flex justify-end gap-2">
            <Button variant="ghost" onClick={() => setConfirm(false)}>
              Cancel
            </Button>
            <Button variant="primary" loading={recover.isPending} onClick={() => recover.mutate()}>
              <ShieldCheck className="size-4" /> Approve recovery
            </Button>
          </div>
        </div>
      </Dialog>
    </Card>
  );
}

export default function SimulationLabPage() {
  const { project, isPending, data: projects } = useActiveProject();
  const stream = useProjectStream(project?.id);
  const canControl = useCan('simulation:control');
  const canApprove = useCan('recovery:approve');
  const canAck = useCan('incident:acknowledge');
  const connection = useConnectionStore((s) => s.status);
  const [pendingScenario, setPendingScenario] = useState<ScenarioId | null>(null);

  const start = useMutation({
    mutationFn: (scenario: ScenarioId) => endpoints.startSimulation(project!.id, scenario),
    onMutate: (s) => setPendingScenario(s),
    onSuccess: (_d, s) =>
      toast.success(s === 0 ? 'Monitoring started' : `${scenarioById(s).label} injected`, {
        description:
          s === 0 ? undefined : `An incident opens after ${DETECTION_STREAK} matching predictions.`,
      }),
    onError: (e) => toast.error(errorMessage(e)),
    onSettled: () => setPendingScenario(null),
  });
  const stop = useMutation({
    mutationFn: () => endpoints.stopSimulation(project!.id),
    onSuccess: () => toast.message('Simulation stopped'),
    onError: (e) => toast.error(errorMessage(e)),
  });

  const { simulation: sim, incident, latest, samples } = stream;
  const chart = useMemo(
    () =>
      timeSeriesOption({
        series: [
          {
            name: 'Response ms',
            color: chartColors.accent,
            data: samples.slice(-120).map((s) => [Date.parse(s.ts), s.responseMs]),
            area: true,
          },
          {
            name: 'Database ms',
            color: chartColors.accent2,
            data: samples.slice(-120).map((s) => [Date.parse(s.ts), s.dbMs]),
          },
        ],
        unit: 'ms',
      }),
    [samples],
  );

  if (isPending) return <Skeleton className="h-96 rounded-[14px]" />;
  if (!projects?.length || !project) return <NoProjectState />;

  const running = !!sim?.running;
  const offline = connection !== 'connected';

  return (
    <>
      <PageHeader
        eyebrow={
          <>
            <SimulatedBadge />
            <Badge>{project.name}</Badge>
          </>
        }
        title="Simulation Laboratory"
        description="Inject a fault into the simulated checkout service, watch the model detect it from telemetry alone, then approve and verify a recovery."
        actions={
          running ? (
            <Button
              variant="danger"
              disabled={!canControl}
              loading={stop.isPending}
              onClick={() => stop.mutate()}
            >
              <Square className="size-3.5" /> Stop simulation
            </Button>
          ) : (
            <Button
              variant="primary"
              disabled={!canControl || offline}
              loading={pendingScenario === 0}
              onClick={() => start.mutate(0)}
            >
              <Play className="size-4" /> Start monitoring
            </Button>
          )
        }
      />

      {offline && (
        <Card
          className="mb-4 flex items-center gap-2.5 border-warning/30 p-3 text-[13px] text-warning"
          role="status"
        >
          <CircleAlert className="size-4" aria-hidden /> Real-time connection unavailable. Controls are
          disabled until the connection returns.
        </Card>
      )}
      {!canControl && (
        <Card className="mb-4 flex items-center gap-2.5 p-3 text-[13px] text-muted">
          <Info className="size-4" aria-hidden /> You have read-only access. A developer, admin or owner can
          run simulations.
        </Card>
      )}

      <Card className="mb-4 p-5">
        <div className="grid gap-5 lg:grid-cols-[1fr_280px] lg:items-center">
          <div>
            <div className="mb-4 flex flex-wrap items-center gap-2.5">
              <StatusDot
                tone={
                  running
                    ? sim?.phase === 'monitoring' || sim?.phase === 'resolved'
                      ? 'accent'
                      : 'critical'
                    : 'neutral'
                }
                pulse={running}
              />
              <span className="text-[13.5px] font-medium">
                {running ? 'Simulator running' : 'Simulator idle'}
              </span>
              {running && (
                <span className="text-[12px] text-subtle">
                  one sample every {(sim!.tickMs / 1000).toFixed(1)}s · injected:{' '}
                  {scenarioById(sim!.scenario).label}
                </span>
              )}
            </div>
            {sim ? <LifecycleStepper phase={sim.phase} /> : <Skeleton className="h-8" />}
          </div>
          <div className="space-y-3 rounded-xl border border-border bg-bg-2 p-4">
            <StreakMeter
              label={`Abnormal streak${sim?.abnormalClass ? ` · ${MODEL_CLASSES[sim.abnormalClass]}` : ''}`}
              value={sim?.abnormalStreak ?? 0}
              total={DETECTION_STREAK}
              tone="critical"
            />
            <StreakMeter
              label="Healthy streak during verification"
              value={sim?.healthyStreak ?? 0}
              total={VERIFICATION_STREAK}
              tone="accent"
            />
          </div>
        </div>
      </Card>

      <section aria-label="Scenarios" className="mb-4 grid gap-4 md:grid-cols-2 2xl:grid-cols-4">
        {SCENARIOS.map((s) => (
          <ScenarioCard
            key={s.id}
            scenario={s}
            sim={sim}
            activeIncident={!!incident && incident.status !== 'resolved'}
            canControl={canControl && !offline}
            pending={pendingScenario === s.id}
            onStart={(id) => start.mutate(id)}
          />
        ))}
      </section>

      {incident && (
        <motion.div initial={{ opacity: 0, y: 8 }} animate={{ opacity: 1, y: 0 }} className="mb-4">
          <IncidentPanel
            incident={incident}
            projectId={project.id}
            canApprove={canApprove}
            canAck={canAck}
            running={running}
          />
        </motion.div>
      )}

      <div className="grid gap-4 xl:grid-cols-3">
        <Card className="xl:col-span-2">
          <CardHeader
            title="Live telemetry"
            description={
              latest ? `Last sample ${formatTime(latest.ts)}` : 'Start monitoring to stream samples'
            }
          />
          <CardContent className="pb-3">
            <EChart option={chart} className="h-60" ariaLabel="Live response and database time" />
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {(
                [
                  ['Response', latest?.responseMs, 'ms'],
                  ['Database', latest?.dbMs, 'ms'],
                  ['CPU', latest?.cpuPct, '%'],
                  ['Cache miss', latest?.cacheMissPct, '%'],
                ] as const
              ).map(([label, v, unit]) => (
                <div key={label} className="rounded-lg border border-border bg-bg-2 px-3 py-2">
                  <p className="text-[11px] text-muted">{label}</p>
                  <p className="font-mono text-[14px] tabular">
                    {formatNumber(v)} <span className="text-[11px] text-subtle">{unit}</span>
                  </p>
                </div>
              ))}
            </div>
          </CardContent>
        </Card>
        <Card>
          <CardHeader
            title="Model vs. injected fault"
            description="The model never sees the injected scenario"
          />
          <CardContent>
            {latest?.prediction ? (
              <>
                <div className="mb-4 grid grid-cols-2 gap-2">
                  <div className="rounded-lg border border-border bg-bg-2 p-3">
                    <p className="text-[11px] text-muted">Injected (ground truth)</p>
                    <p
                      className="mt-0.5 text-[13px] font-medium"
                      style={{ color: classColors[latest.injectedScenario] }}
                    >
                      {scenarioById(latest.injectedScenario).label}
                    </p>
                  </div>
                  <div className="rounded-lg border border-border bg-bg-2 p-3">
                    <p className="text-[11px] text-muted">Model prediction</p>
                    <p
                      className="mt-0.5 text-[13px] font-medium"
                      style={{ color: classColors[latest.prediction.classIndex] }}
                    >
                      {latest.prediction.label}
                    </p>
                  </div>
                </div>
                <PredictionBars
                  probabilities={latest.prediction.probabilities}
                  highlight={latest.prediction.classIndex}
                />
              </>
            ) : (
              <p className="py-8 text-center text-[13px] text-subtle">
                Predictions appear once samples stream.
              </p>
            )}
          </CardContent>
        </Card>
        <Card className="xl:col-span-3">
          <CardHeader title="Incident timeline" description="Lifecycle events for this project, live" />
          <CardContent>
            <LiveEventFeed
              events={stream.events}
              max={20}
              emptyHint="Start monitoring and inject a fault. Detection, approval and verification events appear here."
            />
          </CardContent>
        </Card>
      </div>
    </>
  );
}
