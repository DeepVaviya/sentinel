import { Activity, ArrowRight, Check, CircleDashed, History, ShieldCheck, Undo2, X } from 'lucide-react';
import {
  terminal,
  type RecoveryAction,
  type RecoveryRun,
  type RecoveryState,
  type RecoverySummary,
} from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { downloadMarkdown, recoveryReport } from './recovery-report';
import { Button } from '@/components/ui/button';
import { LinkButton } from '@/components/ui/link-button';

const label = (s: RecoveryState) => s.replaceAll('_', ' ').toLowerCase();
const time = (ms: number | null) =>
  ms === null ? '—' : ms < 1000 ? ms + ' ms' : (ms / 1000).toFixed(1) + ' s';
const rate = (n: number, d: number) => (d ? ((n * 100) / d).toFixed(0) + '%' : '—');
const failed = (s: RecoveryState) =>
  ['FAILED', 'ROLLBACK_FAILED', 'MANUAL_INTERVENTION_REQUIRED'].includes(s);
export function Stage({ state }: { state: RecoveryState }) {
  return (
    <Badge
      tone={
        failed(state)
          ? 'critical'
          : state === 'SUCCEEDED'
            ? 'accent'
            : terminal.includes(state)
              ? 'neutral'
              : 'warning'
      }
    >
      {label(state)}
    </Badge>
  );
}
export function Metrics({ stats: s }: { stats: RecoverySummary }) {
  const mttr = s.timings.find((t) => t.label === 'Recovery');
  return (
    <Card>
      <div className="grid grid-cols-2 gap-y-4 py-4 lg:grid-cols-4">
        {[
          ['Success rate', rate(s.successes, s.n), s.successes + ' of ' + s.n + ' attempts'],
          ['Mean recovery', time(mttr?.ms ?? null), (mttr?.n ?? 0) + ' verified runs'],
          ['Rollback rate', rate(s.rollbacks, s.n), s.rollbacks + ' triggered'],
          ['Unsuccessful', s.n ? String(s.failed) : '—', s.repeated + ' repeat incidents'],
        ].map(([name, value, caption]) => (
          <div key={name} className="border-l border-border px-5 first:border-0">
            <p className="text-xs text-muted">{name}</p>
            <strong className="my-1 block font-mono text-xl tracking-tight">{value}</strong>
            <span className="text-xs text-muted">{caption}</span>
          </div>
        ))}
      </div>
      <details className="border-t border-border px-5 py-3 text-xs text-muted">
        <summary className="cursor-pointer">
          Lab analytics · {s.n < 5 ? 'Insufficient data for reliable comparisons' : 'Recent outcomes'} · last
          50 runs
        </summary>
        <div className="mt-3 grid gap-3 sm:grid-cols-2">
          <div>
            {s.timings.map((t) => (
              <p key={t.label} className="flex justify-between py-1">
                {t.label}
                <span className="font-mono text-fg">
                  {time(t.ms)} · n={t.n}
                </span>
              </p>
            ))}
          </div>
          <div>
            {s.groups.map((g) => (
              <p className="pb-2" key={g.label}>
                {g.label} · {g.successes}/{g.n} verified · {g.rollbacks} rollbacks
              </p>
            ))}
            {s.manual.restored + s.manual.retired
              ? 'Manual review (operator reported) · ' +
                s.manual.restored +
                ' restored, ' +
                s.manual.retired +
                ' retired.'
              : 'Manual outcomes unknown.'}{' '}
            Rates include completed automated lab executions only. Simulations excluded. A dry-run marks
            acknowledgement.
          </div>
        </div>
      </details>
    </Card>
  );
}
export function Plan({ action: a }: { action: RecoveryAction }) {
  return (
    <div className="space-y-3 text-[13px] leading-relaxed text-muted">
      <div className="flex flex-wrap gap-2">
        <Badge tone={a.risk === 'high' ? 'warning' : 'accent'}>
          {a.risk} risk · {a.permission}+
        </Badge>
        <Badge>{a.mode}</Badge>
      </div>
      <div className="flex flex-wrap items-center gap-3 rounded-lg border border-border bg-bg p-3 text-fg">
        <span>{a.before}</span>
        <ArrowRight size={16} className="text-muted" />
        <span className="text-accent">{a.after}</span>
      </div>
      <p className="font-mono text-xs">
        {a.target} · {a.id} v{a.version}
      </p>
      <p>
        {a.check} · {a.required} healthy evaluations within {a.timeoutMs / 1000} s. {a.rollback}
      </p>
      <p>{a.preconditions}. Only disposable fixture resources are affected.</p>
    </div>
  );
}
export function Measurements({ run: r }: { run: RecoveryRun }) {
  const b = r.baseline,
    a = r.latest;
  const values: [string, number | null | undefined, number | null | undefined][] = [
    ['p50 ms', b.p50, a?.p50],
    ['p95 ms', b.p95, a?.p95],
    ['p99 ms', b.p99, a?.p99],
    ['DB max ms', b.dbMs, a?.dbMs],
    ['HTTP OK %', b.successPct, a?.successPct],
    ['HTTP 5xx %', b.errorPct, a?.errorPct],
    ['Cache hit %', b.hitPct, a?.hitPct],
    ['Cache miss %', b.missPct, a?.missPct],
    ['Queue depth', b.queue, a?.queue],
    ['Failed jobs', b.failed, a?.failed],
    ['Job retries', b.retries, a?.retries],
    ['Process CPU %', b.cpuPct, a?.cpuPct],
    ['RSS MB', b.rssMb, a?.rssMb],
    ['SDK age ms', b.sdkAgeMs, a?.sdkAgeMs],
  ];
  return (
    <Card>
      <CardHeader
        icon={<Activity />}
        title="Probe comparison"
        description="Three internal catalog requests per reading. CPU and RSS cover the Sentinel process."
      />
      <CardContent>
        <div className="grid grid-cols-[1fr_70px_70px] text-right text-xs text-muted">
          <span />
          <span className="text-accent-2">Before</span>
          <span className="text-accent">After</span>
        </div>
        {values.map(([title, x, y]) => {
          const max = Math.max(x ?? 0, y ?? 0, 1);
          return (
            <div
              key={title}
              className="grid grid-cols-[1fr_70px_70px] items-center border-b border-border py-2 text-xs"
            >
              <div>
                {title}
                <div className="mt-1 space-y-1">
                  {[x, y].map((v, k) => (
                    <div
                      key={k}
                      className={'h-1 rounded ' + (k ? 'bg-accent' : 'bg-accent-2')}
                      style={{ width: ((v ?? 0) / max) * 100 + '%' }}
                    />
                  ))}
                </div>
              </div>
              <span className="text-right font-mono">{x ?? '—'}</span>
              <span className="text-right font-mono">{y ?? '—'}</span>
            </div>
          );
        })}
        {(['ready', 'mongo', 'redis', 'slo'] as const).map((k) => (
          <div key={k} className="grid grid-cols-[1fr_70px_70px] pt-2 text-xs">
            <span className="uppercase">{k}</span>
            <span className="text-right">{b[k] ? 'Pass' : 'Fail'}</span>
            <span className="text-right">{a ? (a[k] ? 'Pass' : 'Fail') : '—'}</span>
          </div>
        ))}
        <p className="mt-3 text-xs text-muted">
          After shows the last verification sample. Dashes indicate unavailable data. Each row has its own
          scale.
        </p>
      </CardContent>
    </Card>
  );
}
export function Timeline({ run: r }: { run: RecoveryRun }) {
  const report = recoveryReport(r);
  return (
    <Card>
      <CardHeader
        icon={<History />}
        title="Recovery timeline"
        description={
          r.healthy + '/' + r.action.required + ' healthy evaluations · ' + r.attempts + ' preflight retries'
        }
      />
      <CardContent>
        <ol aria-live="polite" className="ml-2 border-l border-border">
          {r.events.map((e, k) => {
            const active = k === r.events.length - 1 && !terminal.includes(e.state);
            const Icon =
              failed(e.state) || ['CANCELLED', 'REJECTED', 'EXPIRED'].includes(e.state)
                ? X
                : e.state.startsWith('ROLL')
                  ? Undo2
                  : active
                    ? CircleDashed
                    : e.state === 'APPROVED'
                      ? ShieldCheck
                      : Check;
            return (
              <li key={k} className="relative pb-5 pl-6 last:pb-0">
                <span
                  className={
                    'absolute top-0 -left-3 rounded-full bg-elevated p-1 ' +
                    (active
                      ? 'text-warning motion-safe:animate-pulse'
                      : failed(e.state)
                        ? 'text-critical'
                        : e.state.startsWith('ROLL')
                          ? 'text-warning'
                          : terminal.includes(e.state) && e.state !== 'SUCCEEDED'
                            ? 'text-muted'
                            : 'text-accent')
                  }
                >
                  <Icon size={15} />
                </span>
                <div className="flex flex-wrap justify-between gap-1">
                  <span className="text-[13px] font-medium capitalize">{label(e.state)}</span>
                  <time className="font-mono text-[11px] text-muted" title={new Date(e.at).toISOString()}>
                    {new Date(e.at).toLocaleTimeString()}
                  </time>
                </div>
                <p className="mt-1 text-xs leading-relaxed text-muted">{e.message}</p>
                <span className="text-[11px] text-subtle">
                  {e.role} · {e.actor.slice(0, 8)} · v{e.config?.version}
                </span>
                {e.sample && (
                  <p className="text-xs text-muted">
                    p95 {e.sample.p95} ms · {e.sample.errorPct}% errors ·{' '}
                    {e.sample.ready ? 'ready' : 'unavailable'}
                  </p>
                )}
              </li>
            );
          })}
        </ol>
        <div className="mt-5 flex flex-wrap gap-2">
          <Button size="sm" onClick={() => downloadMarkdown(r.incident, report)}>
            Download Markdown
          </Button>
          <Button size="sm" variant="outline" onClick={() => window.print()}>
            Print report
          </Button>
        </div>
        <div className="incident-print hidden">
          {report.split('\n\n').map((line, k) =>
            line.startsWith('#') ? (
              <h3 key={k} className="mt-4 font-semibold">
                {line.replace(/^#+ /, '')}
              </h3>
            ) : (
              <p key={k} className="mt-2 text-sm">
                {line}
              </p>
            ),
          )}
        </div>
        {r.sourceId && (
          <div className="mt-5 flex flex-wrap gap-2">
            <LinkButton size="sm" to={'/live/copilot?incident=' + r.sourceId}>
              Replay & report
            </LinkButton>
            <LinkButton size="sm" to="/live/incidents">
              Incidents
            </LinkButton>
            <LinkButton size="sm" to="/live/observability/logs">
              Logs
            </LinkButton>
            <LinkButton size="sm" to="/live/observability/traces">
              Traces
            </LinkButton>
          </div>
        )}
      </CardContent>
    </Card>
  );
}
