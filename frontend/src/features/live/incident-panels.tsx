import { useEffect, useState, useRef } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useReducedMotion } from 'motion/react';
import { ArrowRight, Download, Pause, Play, RefreshCw, ChevronLeft, ChevronRight, Bot } from 'lucide-react';
import {
  dashboardMetrics,
  LIVE_RANGES,
  type DashboardMetric,
  type LiveRange,
  type InvestigationDTO,
  type LiveIncidentDTO,
  type CopilotReply,
} from '@sentinel/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardHeader, CardContent } from '@/components/ui/card';
import { Select, Input } from '@/components/ui/input';
import { LinkButton } from '@/components/ui/link-button';
import { formatDateTime } from '@/utils/format';
import { liveEndpoints } from '@/services/endpoints';
import { exposure, report, type Context } from './investigation';
import { cn } from '@/utils/cn';

interface PanelProps {
  incident: LiveIncidentDTO;
  data: InvestigationDTO;
}
const label = (s: string) => s.replace(/^shopsphere-/, '').replace(/-service$/, '');
const compact = (d: string) => new Date(d).toLocaleTimeString(undefined, { hour12: false });

export function Findings({ data, incident }: PanelProps) {
  return (
    <Card>
      <CardHeader
        title="Why this lead?"
        description={incident.analysis?.causes[0]?.target ?? 'Rule evidence only'}
      />
      <CardContent className="space-y-3 text-xs leading-5 text-muted">
        {data.signals.map((s, n) => (
          <div key={n} className="break-words">
            <Badge
              tone={s.type === 'support' ? 'accent' : s.type === 'conflict' ? 'critical' : 'warning'}
              mono
            >
              {s.type}
            </Badge>
            <p className="mt-1">{s.text}</p>
          </div>
        ))}
        <p>Priorities order the checks. They do not measure certainty.</p>
      </CardContent>
    </Card>
  );
}

export function Replay({ incident: i, data: d }: PanelProps) {
  const [index, setIndex] = useState(0),
    [playing, play] = useState(false);
  const reduced = useReducedMotion();
  const n = d.events.length,
    at = Math.min(n - 1, index),
    current = d.events[at]!;
  useEffect(() => {
    if (!playing || at >= n - 1) return;
    const timer = setTimeout(() => {
      setIndex(at + 1);
      if (at + 1 >= n - 1) play(false);
    }, 1400);
    return () => clearTimeout(timer);
  }, [at, playing, n]);
  function jump(next: number) {
    play(false);
    setIndex(next);
  }
  const past = d.events.slice(0, at + 1);
  const services = [...new Set(d.events.flatMap((e) => (e.caller ? [e.caller, e.service] : [e.service])))];
  const paths = past.filter((e) => e.kind === 'link');
  const opened = past.some((e) => e.kind === 'opened');
  const edges = i.analysis?.causes.flatMap((c) => c.evidence.filter((s) => s.includes('→'))) ?? [];
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Incident replay"
          description="One step per recorded event. The order reflects timestamps, not proven propagation."
          action={
            <Badge mono>
              {at + 1} / {n}
            </Badge>
          }
        />
        <CardContent>
          <div className="rounded-xl border border-border bg-bg p-4">
            <div className="flex flex-wrap gap-2">
              {services.map((s) => {
                const last = past.filter((e) => e.service === s).at(-1);
                return (
                  <div
                    key={s}
                    className={cn(
                      'min-w-28 grow rounded-lg border p-3 motion-safe:transition-colors',
                      s === current.service ? 'border-accent bg-accent/10' : 'border-border bg-elevated',
                      !last && 'opacity-60',
                    )}
                  >
                    <div className="mb-1 text-sm font-medium break-all">{label(s)}</div>
                    <span
                      className={cn(
                        'font-mono text-[11px] uppercase',
                        last?.kind === 'resolved' ? 'text-accent' : last ? 'text-warning' : 'text-muted',
                      )}
                    >
                      {last?.kind ?? 'No event yet'}
                    </span>
                  </div>
                );
              })}
            </div>
            {paths.length > 0 && (
              <div className="mt-4 space-y-2 border-t border-border pt-3">
                <p className="text-xs text-muted">Failed calls linked by request and correlation IDs</p>
                {paths.map((e) => (
                  <div key={e.text} className="flex flex-wrap items-center gap-2 text-xs">
                    <span className="rounded-lg border border-border px-3 py-2">{label(e.caller!)}</span>
                    <ArrowRight
                      aria-hidden
                      className={cn(
                        'size-5 text-warning',
                        playing && current === e && 'motion-safe:animate-pulse',
                      )}
                    />
                    <span className="rounded-lg bg-critical/10 px-3 py-2 text-critical">
                      {label(e.service)}
                    </span>
                    <span className="font-mono text-muted">{compact(e.ts)}</span>
                  </div>
                ))}
              </div>
            )}
            {opened && edges.length > 0 && (
              <div className="mt-4 border-t border-border pt-3 text-xs text-muted">
                <p className="mb-2">Sampled calls at opening</p>
                {edges.map((edge, k) => (
                  <div key={k} className="mb-2 flex flex-wrap items-center gap-2">
                    {edge.split('→').map((node, j) => (
                      <span key={j} className="inline-flex items-center gap-2 break-words">
                        {j > 0 && <ArrowRight className="size-4 shrink-0 text-accent" />}
                        {node}
                      </span>
                    ))}
                  </div>
                ))}
              </div>
            )}
            <p className="mt-5 font-mono text-xs text-accent">
              {formatDateTime(current.ts)} · {current.service}
            </p>
            <p className="mt-2 text-sm leading-6" aria-live={playing ? 'off' : 'polite'}>
              {current.text}
            </p>
          </div>
          <input
            aria-label="Replay position"
            className="mt-5 w-full accent-accent"
            type="range"
            value={at}
            min={0}
            max={n - 1}
            disabled={n < 2}
            onChange={(e) => jump(Number(e.target.value))}
          />
          <div className="mt-2 flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              disabled={n < 2}
              variant="primary"
              onClick={() => {
                if (at === n - 1) setIndex(0);
                play(!playing);
              }}
            >
              {playing ? <Pause className="size-4" /> : <Play className="size-4" />}
              {playing ? 'Pause' : at === n - 1 ? 'Replay' : 'Play'}
            </Button>
            <Button size="sm" disabled={!at} onClick={() => jump(at - 1)}>
              <ChevronLeft className="size-4" />
              Previous
            </Button>
            <Button size="sm" disabled={at === n - 1} onClick={() => jump(at + 1)}>
              Next
              <ChevronRight className="size-4" />
            </Button>
            <Button
              size="sm"
              variant="ghost"
              onClick={() => jump(d.events.findIndex((e) => e.kind === 'opened'))}
            >
              Jump to opening
            </Button>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          title="Recorded sequence"
          description="Includes the first observed HTTP failure per service in the investigation window."
        />
        <CardContent>
          <ol className="max-h-80 overflow-auto">
            {d.events.map((e, k) => (
              <li key={k}>
                <button
                  type="button"
                  aria-current={k === at ? 'step' : undefined}
                  onClick={() => jump(k)}
                  className={cn(
                    'flex w-full flex-wrap items-center gap-3 rounded-lg p-3 text-left text-xs',
                    k === at ? 'bg-accent/10 text-accent' : 'text-muted hover:bg-elevated',
                    !reduced && 'transition-colors',
                  )}
                >
                  <span className="font-mono">{compact(e.ts)}</span>
                  <span className="font-medium">{label(e.service)}</span>
                  <span className="min-w-44 flex-1 break-words">{e.text}</span>
                </button>
              </li>
            ))}
          </ol>
        </CardContent>
      </Card>
    </div>
  );
}

export function Impact({ data: d, incident: i }: PanelProps) {
  const [amount, setAmount] = useState('');
  const a = d.impact;
  const value = exposure(a.failed, amount);
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Business impact"
          description="Sampled ShopSphere activity in this environment. A shared time window does not prove causation."
        />
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              ['Checkout journeys', a.observed],
              ['With server or transport failures', a.failed],
              ['Failed payment attempts', a.payments],
            ].map(([k, v]) => (
              <div key={k} className="rounded-lg border border-border bg-elevated p-4">
                <p className="text-xs text-muted">{k}</p>
                <p className="mt-3 font-mono text-xl">{v ?? 'Unknown'}</p>
              </div>
            ))}
          </div>
          <p className="mt-3 text-xs leading-5 text-muted">
            Checkout and retry spans are grouped by correlation ID. Payment markers count simulated declines
            and timeouts separately from HTTP errors.{' '}
            {a.timeouts !== null
              ? a.timeouts + ' timeout(s) included.'
              : 'An absent marker does not establish success.'}
          </p>
          <div className="mt-5 rounded-xl border border-border p-4">
            <label htmlFor="basket" className="text-sm font-medium">
              Estimated basket value (₹)
            </label>
            <Input
              id="basket"
              inputMode="decimal"
              className="mt-2 max-w-60"
              placeholder="Enter an average"
              maxLength={11}
              value={amount}
              onChange={(e) => setAmount(e.target.value)}
            />
            <p className="mt-3 font-mono text-lg text-accent">
              {value === null
                ? 'Estimate unavailable'
                : value.toLocaleString('en-IN', { style: 'currency', currency: 'INR' })}
            </p>
            <p className="mt-2 text-xs leading-5 text-muted">
              Potential exposure equals sampled failed checkout journeys × your assumed basket value. This
              excludes payment markers to avoid double counting. Actual loss and later retries are unknown.
              This input stays in the browser.
            </p>
          </div>
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          title={label(i.service) + ' · supporting observations'}
          description="Minute aggregates include both boundary minutes. Log totals cover the investigation window."
        />
        <CardContent className="space-y-2 text-sm text-muted">
          <p>
            {d.metrics?.requests
              ? d.metrics.serverErrors + ' HTTP 5xx out of ' + d.metrics.requests + ' requests'
              : 'No retained HTTP measurements'}
          </p>
          <p>
            {d.metrics?.dbOps
              ? d.metrics.dbErrors + ' failed database operations out of ' + d.metrics.dbOps
              : 'No retained database measurements'}
          </p>
          <p>
            {d.logs
              ? d.logs.errors + ' error entries in ' + d.logs.entries + ' retained logs and errors'
              : 'No retained log entries'}
          </p>
        </CardContent>
      </Card>
    </div>
  );
}

export function History({ incident: i, data: d }: PanelProps) {
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader
          title="Previous resolutions"
          description="Up to five earlier resolved incidents with the same service, rule, subject and environment."
        />
        <CardContent className="divide-y divide-border">
          {!d.prior.length && <p className="text-sm text-muted">No earlier matching resolution was found.</p>}
          {d.prior.map((p) => (
            <div key={p.id} className="space-y-2 py-4 text-sm">
              <p className="font-medium">
                {formatDateTime(p.openedAt)} ·{' '}
                {Math.round((Date.parse(p.resolvedAt) - Date.parse(p.openedAt)) / 1000)} s to recovery
              </p>
              <p className="text-muted">
                Peak {p.peak} {i.unit} ·{' '}
                {p.peak === i.peakValue
                  ? 'Same peak'
                  : Math.round(Math.abs(p.peak - i.peakValue) * 100) / 100 +
                    ' ' +
                    i.unit +
                    (p.peak > i.peakValue ? ' above' : ' below') +
                    ' the selected incident'}
              </p>
              <p>{p.recovery ?? 'No recovery detail retained.'}</p>
              {p.lead && <Badge mono>Prior lead · {p.lead}</Badge>}
              <div>
                <LinkButton size="sm" variant="outline" to={'/live/copilot?incident=' + p.id}>
                  Inspect incident
                </LinkButton>
              </div>
            </div>
          ))}
        </CardContent>
      </Card>
      <Card>
        <CardHeader
          title="Nearby incident openings"
          description="Same environment. These events may be independent."
        />
        <CardContent>
          {!d.related.length && <p className="text-sm text-muted">No other openings in this window.</p>}
          {d.related.map((r) => (
            <p key={r.id} className="mb-2 text-sm">
              {formatDateTime(r.openedAt)} · {r.service} · {r.rule}
            </p>
          ))}
        </CardContent>
      </Card>
    </div>
  );
}

export function Trends({
  incident: i,
  context: c,
  change,
}: {
  incident: LiveIncidentDTO;
  context: Context;
  change: (c: Context) => void;
}) {
  const q = useQuery({
    queryKey: ['copilot-dashboard', i.projectId, i.id, c.metric, c.range],
    queryFn: () => liveEndpoints.dashboard(i.projectId, i.id, c.metric, c.range),
    refetchInterval: 60000,
    staleTime: 30000,
    retry: false,
  });
  const d = q.data;
  const peak = Math.max(1, ...(d?.rows.map((r) => r.value) ?? []));
  return (
    <Card>
      <CardHeader
        title="Service comparison"
        description={'Current ' + i.environment + ' telemetry · completed minutes only'}
        action={
          <Button size="sm" disabled={q.isFetching} onClick={() => void q.refetch()}>
            <RefreshCw className="size-4" />
            Refresh
          </Button>
        }
      />
      <CardContent>
        <div className="mb-5 flex flex-wrap gap-2">
          <Select
            aria-label="Metric"
            className="max-w-52"
            value={c.metric}
            onChange={(e) => change({ ...c, metric: e.target.value as DashboardMetric })}
          >
            {Object.entries(dashboardMetrics).map(([key, value]) => (
              <option key={key} value={key}>
                {value}
              </option>
            ))}
          </Select>
          <Select
            aria-label="Comparison range"
            className="max-w-32"
            value={c.range}
            onChange={(e) => change({ ...c, range: e.target.value as LiveRange })}
          >
            {LIVE_RANGES.map((x) => (
              <option key={x}>{x}</option>
            ))}
          </Select>
        </div>
        {q.isPending && <p role="status">Comparing services…</p>}
        {q.error && (
          <p role="alert" className="text-warning">
            Could not refresh the comparison. Check the API connection.
          </p>
        )}
        {d && (
          <>
            <p className="mb-3 text-xs text-muted">
              {formatDateTime(d.from)} – {formatDateTime(d.until)} · minimum {d.minimum} observations
            </p>
            {!d.complete && <p className="text-warning">Partial window. Projections are disabled.</p>}
            {!d.rows.length && (
              <p className="text-sm text-muted">
                No usable measurements in this window. Try another metric or time range.
              </p>
            )}
            {d.rows.map((row) => (
              <div key={row.service} className="mb-4">
                <div className="mb-1.5 flex flex-wrap justify-between gap-2 text-xs">
                  <span>
                    {row.service} · {row.count} samples
                  </span>
                  <span className="font-mono">
                    {row.value} {d.unit}
                    {row.count < d.minimum ? ' · sparse' : ''}
                  </span>
                </div>
                <div className="h-2 overflow-hidden rounded-full bg-elevated">
                  <div
                    style={{ width: (100 * row.value) / peak + '%' }}
                    className={cn(
                      'h-full rounded-full',
                      row.count < d.minimum
                        ? 'bg-subtle'
                        : d.threshold !== null && row.value >= d.threshold
                          ? 'bg-warning'
                          : 'bg-accent',
                    )}
                  />
                </div>
              </div>
            ))}
            <div className="mt-6 border-t border-border pt-4">
              <h3 className="mb-2 text-sm font-medium">Early warning · next minute</h3>
              <p className="text-xs leading-5 text-muted">
                {d.threshold === null
                  ? 'This metric has no configured warning threshold.'
                  : 'Four consecutive, sufficiently sampled minutes must rise toward ' +
                    d.threshold +
                    ' ' +
                    d.unit +
                    '. The projection extends their average change by one minute. It cannot trigger an incident.'}
              </p>
              {d.threshold !== null && d.complete && !d.outlook.length && (
                <p className="mt-3 text-sm">No qualifying rise or insufficient recent samples.</p>
              )}
              {d.outlook.map((t) => (
                <div key={t.service} className="mt-3 rounded-lg bg-elevated p-3 text-sm">
                  <Badge tone={t.warning ? 'warning' : 'info'}>
                    {t.warning ? 'Possible threshold crossing' : 'Rising'}
                  </Badge>{' '}
                  {t.service}
                  <p className="mt-2 font-mono text-xs">
                    {t.values.join(' → ')} · projected {t.next} {d.unit}
                  </p>
                </div>
              ))}
            </div>
          </>
        )}
      </CardContent>
    </Card>
  );
}

export function Postmortem({ data, incident }: PanelProps) {
  const [summary, setSummary] = useState<CopilotReply>(),
    [busy, setBusy] = useState(false),
    [error, setError] = useState(false);
  const text = report(incident, data, summary);
  const current = useRef<AbortController | null>(null);
  useEffect(() => () => current.current?.abort(), []);
  async function generate() {
    const controller = new AbortController();
    current.current = controller;
    setBusy(true);
    setError(false);
    try {
      setSummary(
        await liveEndpoints.askCopilot(
          incident.projectId,
          incident.id,
          'What likely caused this incident?',
          controller.signal,
        ),
      );
    } catch {
      setError(true);
    } finally {
      setBusy(false);
    }
  }
  function download() {
    const url = URL.createObjectURL(new Blob([text], { type: 'text/plain;charset=utf-8' }));
    const a = document.createElement('a');
    a.href = url;
    a.download = 'incident-' + incident.id + '.txt';
    a.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  }
  return (
    <Card>
      <CardHeader
        title={incident.status === 'open' ? 'Interim report' : 'Postmortem draft'}
        description="Review the evidence before sharing. Download stays local."
      />
      <CardContent>
        <div className="mb-3 flex flex-wrap gap-2">
          <Button size="sm" variant="primary" onClick={download}>
            <Download className="size-4" />
            Download report
          </Button>
          <Button size="sm" loading={busy} onClick={() => void generate()}>
            <Bot className="size-4" />
            Add local interpretation
          </Button>
        </div>
        {(error || summary?.fallback) && (
          <p className="mb-3 text-sm text-warning">
            No validated model summary was added. The evidence report is available.
          </p>
        )}
        <div className="space-y-2 rounded-xl border border-border bg-bg p-4">
          {text.split('\n\n').map((p, k) =>
            p.startsWith('#') ? (
              <h3 key={k} className="pt-3 text-sm font-semibold text-fg">
                {p.replace(/^#+ /, '')}
              </h3>
            ) : (
              <p key={k} className="text-[13px] leading-relaxed break-words text-muted">
                {p}
              </p>
            ),
          )}
        </div>
      </CardContent>
    </Card>
  );
}
