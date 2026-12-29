import { useEffect, useState } from 'react';
import { useSearchParams } from 'react-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, FlaskConical, ShieldCheck, OctagonPause } from 'lucide-react';
import {
  terminal,
  type Fault,
  type RecoveryCenter,
  type RecoveryCommand,
  type RecoveryRun,
} from '@sentinel/shared';
import { Button } from '@/components/ui/button';
import { Badge } from '@/components/ui/badge';
import { Select } from '@/components/ui/input';
import { LinkButton } from '@/components/ui/link-button';
import { PageHeader } from '@/components/ui/page-header';
import { Card, CardContent, CardHeader } from '@/components/ui/card';
import { LiveGuard } from '@/features/live/common';
import { Metrics, Measurements, Plan, Stage, Timeline } from '@/features/live/recovery-panels';
import { useLiveFilters, useLiveStream } from '@/hooks/use-live';
import { useCan } from '@/hooks/use-session';
import { api, errorMessage } from '@/services/api';
import { socketManager } from '@/services/socket';
import { useConnectionStore } from '@/stores/connection-store';

export default function RecoveryPage() {
  const { project, projectsPending, filters } = useLiveFilters();
  const id = project?.id;
  const qc = useQueryClient(),
    connection = useConnectionStore((s) => s.status);
  useLiveStream(id);
  const q = useQuery({
    queryKey: ['recovery', id],
    queryFn: () => api<RecoveryCenter>('/recovery/' + id),
    enabled: !!id,
    refetchInterval: connection === 'connected' ? 30000 : 5000,
  });
  useEffect(() => {
    const refresh = () => void qc.invalidateQueries({ queryKey: ['recovery', id] });
    if (connection === 'connected') refresh();
    const off = socketManager.on('recovery:changed', (n) => {
      if (n.projectId === id) refresh();
    });
    const incident = socketManager.on('live:incident', (n) => {
      if (n.projectId === id) refresh();
    });
    return () => {
      off();
      incident();
    };
  }, [id, qc, connection]);
  return (
    <LiveGuard projectsPending={projectsPending} hasProject={!!id} query={q}>
      {id && q.data && (
        <Workspace key={id} project={id} data={q.data} environment={filters?.environment} stale={!!q.error} />
      )}
    </LiveGuard>
  );
}
function Workspace({
  project,
  data: d,
  environment,
  stale,
}: {
  project: string;
  data: RecoveryCenter;
  environment?: string | null;
  stale: boolean;
}) {
  const [params, set] = useSearchParams();
  const qc = useQueryClient(),
    admin = useCan('integration:manage'),
    operator = useCan('recovery:approve');
  const [note, setNote] = useState('');
  const [outcome, setOutcome] = useState('');
  const [fault, choose] = useState<Fault>('db-latency');
  const [filter, setFilter] = useState('All');
  const [elapsed, setElapsed] = useState(() => Date.now());
  useEffect(() => {
    const timer = setTimeout(() => setElapsed(Date.now()), Math.max(0, d.cooldownUntil - Date.now() + 50));
    return () => clearTimeout(timer);
  }, [d.cooldownUntil]);
  const cooling = elapsed < d.cooldownUntil;
  const head = d.runs[0],
    active = head && !terminal.includes(head.state) ? head : undefined;
  const selected = d.runs.find((r) => r.id === params.get('run')) ?? head;
  const plans = d.plans.filter((p) => !environment || p.environment === environment);
  const plan = plans.find((p) => p.incident === params.get('incident')) ?? plans[0];
  const mutation = useMutation({
    mutationFn: (body: object) => api('/recovery', { method: 'POST', body }),
    onSuccess: (_, body) => {
      setNote('');
      if ('command' in body && body.command === 'start') {
        setFilter('All');
        set('sourceId' in body && typeof body.sourceId === 'string' ? { incident: body.sourceId } : {});
      }
    },
    onSettled: () => qc.invalidateQueries({ queryKey: ['recovery', project] }),
  });
  function send(command: RecoveryCommand, extra?: { fault: Fault; sourceId?: string }) {
    mutation.mutate({
      project,
      command,
      outcome: command === 'acknowledge' ? outcome : undefined,
      revision: d.revision,
      run: command === 'start' ? undefined : head?.id,
      note: ['approve', 'reject', 'acknowledge'].includes(command) ? note || undefined : undefined,
      ...extra,
    });
  }
  const busy = mutation.isPending,
    locked = !d.enabled || d.stopped || d.blocked || busy || stale;
  const action = d.actions.find((a) => a.fault === fault)!;
  const rows = d.runs.filter(
    (r) =>
      filter === 'All' ||
      (filter === 'Failures' &&
        ['FAILED', 'ROLLED_BACK', 'MANUAL_INTERVENTION_REQUIRED'].includes(r.state)) ||
      (filter === 'Manual review' && r.state === 'MANUAL_INTERVENTION_REQUIRED') ||
      (filter === 'Pending' && r.state === 'PENDING_APPROVAL'),
  );
  const noteInput = (
    <input
      className="w-full rounded-lg border border-border bg-bg px-3 py-2 text-sm"
      aria-label="Review note"
      maxLength={120}
      placeholder="Review note · omit personal details and secrets"
      value={note}
      onChange={(e) => setNote(e.target.value)}
    />
  );
  return (
    <div className="space-y-4">
      <PageHeader
        title="Recovery Center"
        eyebrow={
          <>
            <Badge tone="info" mono>
              ShopSphere lab
            </Badge>
            <Badge tone={d.stopped ? 'critical' : d.enabled ? 'accent' : 'neutral'}>
              {d.stopped ? 'Emergency stop' : d.enabled ? 'Execution enabled' : 'Read only'}
            </Badge>
          </>
        }
        description="Review live evidence and rehearse a reversible change in an isolated fixture. Live rules remain in control of resolution."
        actions={
          admin && d.enabled ? (
            <Button
              variant={d.stopped ? 'outline' : 'danger'}
              disabled={busy || d.blocked || !!(d.stopped && active)}
              onClick={() => send(d.stopped ? 'resume' : 'stop')}
            >
              <OctagonPause size={16} />
              {d.stopped ? 'Resume lab' : 'Emergency stop'}
            </Button>
          ) : undefined
        }
      />
      {d.blocked && (
        <Card className="space-y-3 border-critical p-5">
          <h2 className="flex items-center gap-2 font-semibold text-critical">
            <AlertTriangle />
            Manual intervention required
          </h2>
          <p>
            Rollback could not be verified. Keep execution stopped. Compare the recorded revision with the lab
            snapshot and check local connectivity. Acknowledge only after manual inspection. Resuming is a
            separate decision.
          </p>
          {admin && (
            <>
              <Select
                aria-label="Manual outcome"
                value={outcome}
                onChange={(e) => setOutcome(e.target.value)}
              >
                <option value="">Select inspected outcome</option>
                <option value="restored">Manually restored</option>
                <option value="retired">Retired isolated fixture</option>
              </Select>
              {noteInput}
              <Button
                disabled={busy || !note.trim() || !outcome || !d.enabled}
                onClick={() => send('acknowledge')}
              >
                Record manual review
              </Button>
            </>
          )}
        </Card>
      )}
      {(mutation.error || stale) && (
        <p role="alert" className="rounded-lg bg-critical/10 p-3 text-critical">
          {stale ? 'Refresh failed. Changes are disabled until the next sync.' : errorMessage(mutation.error)}
        </p>
      )}
      <Metrics stats={d.stats} />
      {!!d.controls.length && (
        <details className="text-xs text-muted">
          <summary className="cursor-pointer">Recent policy changes</summary>
          {d.controls.map((c, k) => (
            <p className="mt-2" key={k}>
              {new Date(c.at).toLocaleString()} · {c.role} · {c.operation}
            </p>
          ))}
        </details>
      )}
      <div className="grid items-start gap-4 xl:grid-cols-[minmax(285px,0.82fr)_minmax(0,1.6fr)]">
        <div className="space-y-4">
          <Card>
            <CardHeader
              title="Live recommendations"
              action={<Badge>{plans.length} open</Badge>}
              icon={<ShieldCheck />}
            />
            <CardContent className="space-y-3 text-[13px] leading-relaxed text-muted">
              {!plan ? (
                <p>No open live incidents in this view. You can still inspect lab history.</p>
              ) : (
                <>
                  <Select
                    aria-label="Live incident"
                    value={plan.incident}
                    onChange={(e) => set({ incident: e.target.value })}
                  >
                    {plans.map((p) => (
                      <option key={p.incident} value={p.incident}>
                        {p.title} · {p.service}
                      </option>
                    ))}
                  </Select>
                  <p className="text-fg">{plan.cause}</p>
                  <p>{plan.evidence}</p>
                  <p>
                    {plan.confidence} {plan.impact}
                  </p>
                  <p>
                    <Badge>Manual review</Badge> {plan.manual}
                  </p>
                  {plan.alternatives.map((a) => (
                    <p key={a}>{a}</p>
                  ))}
                  {plan.options.map(({ action: a, attempts, successes, durationMs }, k) => (
                    <details key={a.id} open={k === 0} className="border-t border-border pt-3">
                      <summary className="mb-3 cursor-pointer text-fg">{a.title}</summary>
                      <Plan action={a} />
                      <p className="my-2">
                        {attempts
                          ? successes + '/' + attempts + ' recent lab successes'
                          : 'No comparable outcomes'}{' '}
                        · {durationMs ? Math.round(durationMs / 1000) + ' s mean' : 'Duration unknown'}
                      </p>
                      {operator && (
                        <Button
                          size="sm"
                          disabled={locked || !!active || cooling}
                          onClick={() => send('start', { fault: a.fault, sourceId: plan.incident })}
                        >
                          Rehearse in lab
                        </Button>
                      )}
                    </details>
                  ))}
                  <LinkButton to={'/live/copilot?incident=' + plan.incident} variant="outline" size="sm">
                    Inspect evidence
                  </LinkButton>
                </>
              )}
            </CardContent>
          </Card>
          <Card>
            <CardHeader
              title="Run history"
              description={
                (active ? '1 active' : 'No active runs') +
                ' · ' +
                (active?.state === 'PENDING_APPROVAL' ? 1 : 0) +
                ' pending approval'
              }
            />
            <CardContent>
              <Select aria-label="Filter runs" value={filter} onChange={(e) => setFilter(e.target.value)}>
                {['All', 'Pending', 'Failures', 'Manual review'].map((f) => (
                  <option key={f}>{f}</option>
                ))}
              </Select>
              {!rows.length && <p className="pt-4 text-sm text-muted">No runs in this view.</p>}
              {rows.map((r) => (
                <button
                  type="button"
                  key={r.id}
                  aria-pressed={selected === r}
                  onClick={() => set({ run: r.id })}
                  className="mt-2 block w-full rounded-lg border border-transparent p-3 text-left text-[13px] hover:bg-elevated aria-pressed:border-accent/30 aria-pressed:bg-accent/5"
                >
                  {r.action.title}
                  <span className="my-1 block text-xs text-muted">
                    {new Date(r.created).toLocaleString()}
                  </span>
                  <Stage state={r.state} />
                </button>
              ))}
            </CardContent>
          </Card>
        </div>
        <div className="min-w-0 space-y-4">
          {active && selected !== active && (
            <Button onClick={() => set({ run: active.id })}>Return to active recovery</Button>
          )}
          {!active && (
            <Card>
              <CardHeader
                title="Recovery laboratory"
                icon={<FlaskConical />}
                description="Start an independent experiment. No live incident is required."
              />
              <CardContent className="space-y-4">
                <Select
                  value={fault}
                  aria-label="Experiment"
                  onChange={(e) => choose(e.target.value as Fault)}
                >
                  {d.actions.map((a) => (
                    <option value={a.fault} key={a.id}>
                      {a.fault} · {a.title}
                    </option>
                  ))}
                </Select>
                <Plan action={action} />
                {!d.enabled ? (
                  <p className="rounded-lg bg-elevated p-3 text-xs text-muted">
                    Execution is off. An operator can enable this project in the local API process. Project ID{' '}
                    <code className="break-all">{project}</code>
                  </p>
                ) : (
                  operator && (
                    <Button
                      variant="primary"
                      disabled={locked || cooling}
                      onClick={() => send('start', { fault })}
                    >
                      Start isolated experiment
                    </Button>
                  )
                )}
                {cooling && (
                  <p className="text-xs text-muted">
                    Cooldown ends {new Date(d.cooldownUntil).toLocaleString()}
                  </p>
                )}
              </CardContent>
            </Card>
          )}
          {selected && (
            <>
              <Card>
                <CardHeader title={selected.action.title} description={selected.incident} />
                <CardContent className="space-y-3 break-words">
                  <Stage state={selected.state} />
                  {selected.sourceSummary && (
                    <p className="text-sm text-muted">
                      {selected.service} · {selected.sourceSummary}
                    </p>
                  )}
                  <Plan action={selected.action} />
                  {selected.preview && (
                    <p className="rounded-lg bg-elevated p-3 text-xs text-muted">
                      Dry-run complete · revision {selected.snapshot?.version} · p95 {selected.preview.p95} ms
                      · {selected.preview.errorPct}% errors · {selected.preview.queue} waiting · no changes
                      applied
                    </p>
                  )}
                  {selected === active && operator && (
                    <Controls
                      run={selected}
                      allowed={admin || selected.action.risk === 'low'}
                      disabled={locked}
                      send={send}
                      reason={!!note.trim()}
                    >
                      {noteInput}
                    </Controls>
                  )}
                </CardContent>
              </Card>
              <div className="grid items-start gap-4 2xl:grid-cols-2">
                <Timeline run={selected} />
                <Measurements run={selected} />
              </div>
            </>
          )}
        </div>
      </div>
    </div>
  );
}
function Controls({
  run: r,
  allowed,
  disabled,
  send,
  reason,
  children,
}: {
  run: RecoveryRun;
  allowed: boolean;
  disabled: boolean;
  send: (c: RecoveryCommand) => void;
  reason: boolean;
  children: React.ReactNode;
}) {
  const next = (
    {
      RECOMMENDED: 'dry-run',
      DRY_RUN: 'request',
      PENDING_APPROVAL: 'approve',
      APPROVED: 'execute',
    } as Partial<Record<RecoveryRun['state'], RecoveryCommand>>
  )[r.state];
  const privileged = next === 'approve' || next === 'execute';
  return (
    <div className="space-y-3">
      {next === 'approve' && allowed && children}
      {privileged && !allowed && (
        <p className="text-warning">An admin or owner must continue this high-risk action.</p>
      )}
      <div className="flex flex-wrap gap-2">
        {next && (!privileged || allowed) && (
          <Button variant="primary" disabled={disabled} onClick={() => send(next)}>
            {next === 'dry-run'
              ? 'Preview changes (dry-run)'
              : next === 'request'
                ? 'Request approval'
                : next === 'approve'
                  ? 'Approve snapshot'
                  : 'Execute in lab'}
          </Button>
        )}
        {next === 'approve' && allowed && (
          <Button variant="danger" disabled={disabled || !reason} onClick={() => send('reject')}>
            Reject with reason
          </Button>
        )}
        {r.state !== 'ROLLING_BACK' && (
          <Button variant="outline" disabled={disabled} onClick={() => send('cancel')}>
            {r.state === 'VERIFYING' ? 'Cancel and roll back' : 'Cancel'}
          </Button>
        )}
      </div>
    </div>
  );
}
