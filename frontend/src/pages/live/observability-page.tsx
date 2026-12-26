import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ObservabilityData } from '@sentinel/shared';
import { PageHeader } from '@/components/ui/page-header';
import { useLiveFilters, useLiveStream } from '@/hooks/use-live';
import { api } from '@/services/api';
import { formatDateTime } from '@/utils/format';
import { DependencyGraph, Waterfall } from './trace-panels';
import { short, ms, linkTrace, sortedFindings } from './trace-format';
import './observability.css';
const titles: Record<string, string> = {
  traces: 'Trace Explorer',
  dependencies: 'Dependency Map',
  logs: 'Log Explorer',
  bottlenecks: 'Performance Analysis',
  reliability: 'Reliability',
  status: 'Observability Health',
};
const descriptions: Record<string, string> = {
  traces: 'Search the latest 40 sampled traces. Duration includes overlapping spans and asynchronous gaps.',
  dependencies: 'Drag to pan. Select a service to isolate its incoming and outgoing calls.',
  logs: 'Sanitized SDK events · live updates · 14-day retention',
  bottlenecks:
    'Rule-based signals from traces and metrics. Investigate these correlations before assigning a cause.',
  reliability:
    'Estimated counts from counter increases. Excludes probes, unmatched routes and 4xx responses. Checkout counts terminal attempt outcomes across the stack.',
  status: 'Local monitoring infrastructure and the latest ShopSphere connection reports.',
};
const stackMetrics = new Set(['checkout', 'confirmed', 'exportFailures', 'queueDrops', 'refused']);
const fmt = (v: number) => Number(v.toFixed(3)).toLocaleString();
export default function ObservabilityPage() {
  const { view = 'status' } = useParams();
  const [params] = useSearchParams();
  const { project } = useLiveFilters();
  return <Panel key={view + params.toString() + project?.id} view={view} projectId={project?.id} />;
}
function Panel({ view, projectId }: { view: string; projectId?: string }) {
  const [params] = useSearchParams();
  const [filter, set] = useState<Record<string, string>>(() =>
    Object.fromEntries(
      [...params].filter(([k]) => ['service', 'until', 'traceId', 'correlation', 'window'].includes(k)),
    ),
  );
  const [graphVersion, resetGraph] = useState(0);
  const [order, sort] = useState('severity');
  const [page, setPage] = useState(0),
    [paused, pause] = useState(false);
  const update = (k: string, v: string) => {
    setPage(0);
    set((f) => ({ ...f, [k]: v, ...(k === 'service' ? { operation: '' } : {}) }));
  };
  const logs = view === 'logs',
    traces = view === 'traces',
    health = view === 'status';
  useLiveStream(logs && !paused && !page ? projectId : undefined);
  const query = { ...Object.fromEntries(Object.entries(filter).filter(([, v]) => v)), projectId, page };
  const q = useQuery({
    queryKey: [logs ? 'live' : 'obs', projectId, view, query],
    enabled: !!projectId && !paused && !!titles[view],
    queryFn: () => api<ObservabilityData>('/observability/' + view, { query }),
    refetchInterval: paused || page || filter.until ? false : logs ? 5000 : 15000,
    retry: false,
  });
  const choices = useQuery({
    queryKey: ['obs', projectId, 'services', filter.service],
    enabled: !!projectId && !health,
    queryFn: () =>
      api<ObservabilityData>('/observability/services', {
        query: { projectId, service: filter.service || undefined },
      }),
    retry: false,
    refetchInterval: 60000,
  });
  const data = q.data;
  const select = (name: string, label: string, items: string[], def = '') => (
    <label>
      {label}
      <select value={filter[name] ?? def} onChange={(e) => update(name, e.target.value)}>
        {!def && <option value="">All</option>}
        {items.map((s) => (
          <option key={s} value={s}>
            {s}
          </option>
        ))}
      </select>
    </label>
  );
  const input = (name: string, label: string, def = '', type = 'text') => (
    <label>
      {label}
      <input name={name} defaultValue={filter[name] ?? def} type={type} step="any" maxLength={160} />
    </label>
  );
  const rows = data?.traces ?? [];
  return (
    <div className="obs">
      <PageHeader
        title={titles[view] ?? 'Unknown view'}
        description={descriptions[view]}
        actions={<button onClick={() => void q.refetch()}>Refresh</button>}
      />
      {!projectId && <p>Select the ShopSphere project to view telemetry.</p>}
      {!health && (
        <form
          className="obs-block"
          onSubmit={(e) => {
            e.preventDefault();
            setPage(0);
            set({
              ...filter,
              ...(Object.fromEntries(new FormData(e.currentTarget)) as Record<string, string>),
            });
          }}
        >
          {select('window', 'Window', ['5m', '15m', '1h', '6h', '24h'], '15m')}
          {select('service', 'Service', [
            ...new Set([
              ...(choices.data?.services ?? []),
              ...(filter.service ? [filter.service] : []),
              ...[
                'gateway',
                'auth-service',
                'product-service',
                'cart-service',
                'order-service',
                'payment-service',
                'workers',
              ].map((s) => 'shopsphere-' + s),
            ]),
          ])}
          {traces && (
            <>
              {select('sort', 'Order', ['recent', 'slow', 'failed'], 'recent')}
              {input('min', 'Min ms', '0', 'number')}
              <label>
                Operation
                <input
                  list="operations"
                  name="operation"
                  key={filter.service}
                  defaultValue={filter.operation}
                />
                <datalist id="operations">
                  {choices.data?.operations?.map((n) => (
                    <option key={n} value={n} />
                  ))}
                </datalist>
              </label>
            </>
          )}
          {(logs || traces) && (
            <>
              {input('traceId', 'Trace ID')}
              {input('correlation', 'Correlation ID')}
            </>
          )}
          {logs && (
            <>
              {select('level', 'Severity', ['info', 'warn', 'error', 'debug'])}
              {input('text', 'Message')}
              <button type="button" onClick={() => pause(!paused)}>
                {paused ? 'Resume' : 'Pause'}
              </button>
            </>
          )}
          {view === 'reliability' && (
            <>
              {input('goal', 'Success & availability %', '99.9', 'number')}
              {input('latencyGoal', 'Latency %', '95', 'number')}
              {select('threshold', 'Seconds', ['0.1', '0.25', '0.5', '1', '2.5', '5'], '0.5')}
              {input('checkoutGoal', 'Checkout %', '99', 'number')}
            </>
          )}
          {filter.until && (
            <p>
              Until{' '}
              {Number.isFinite(new Date(+filter.until).getTime())
                ? formatDateTime(new Date(+filter.until).toISOString())
                : 'Invalid timestamp'}
            </p>
          )}
          <button disabled={paused}>Apply</button>
          <Link
            to={'/live/observability/' + view}
            onClick={(e) => {
              if (!params.size) {
                resetGraph((v) => v + 1);
                sort('severity');
                set({});
                setPage(0);
                e.currentTarget.closest('form')?.reset();
              }
            }}
          >
            Reset
          </Link>
        </form>
      )}
      {q.isLoading && <p>Reading telemetry…</p>}
      {(q.error || data?.warning) && <p className="text-warning">{q.error?.message ?? data?.warning}</p>}
      {data && traces && (
        <>
          {' '}
          {rows.length ? (
            <div className="obs-block overflow-auto">
              <table>
                <thead>
                  <tr>
                    {[
                      'Trace ID',
                      'Root operation',
                      'Service',
                      'Started',
                      'Duration',
                      'Spans',
                      'Errors',
                      'Status',
                    ].map((h) => (
                      <th key={h}>{h}</th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {rows.map((t) => (
                    <tr key={t.id}>
                      <td>
                        <Link title={t.id} to={linkTrace(t.id)}>
                          {t.id.slice(0, 12)}…
                        </Link>
                      </td>
                      <td>{t.name}</td>
                      <td>{short(t.service)}</td>
                      <td>{formatDateTime(new Date(t.start).toISOString())}</td>
                      <td>{ms(t.ms)}</td>
                      <td>{t.spans.length}</td>
                      <td>{t.errors}</td>
                      <td className={t.errors ? 'text-critical' : 'text-accent'}>
                        {t.errors ? 'Failed' : 'OK'}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p>No matching traces. Check traffic, sampling and collector health.</p>
          )}
          {rows[0] && <Waterfall key={rows[0].id} trace={rows[0]} />}
        </>
      )}
      {data && view === 'dependencies' && (
        <DependencyGraph key={graphVersion} data={data} onShowAll={() => update('service', '')} />
      )}
      {data?.logs && (
        <section className="obs-block">
          {!data.logs.length && <p>No matching logs yet.</p>}
          {data.logs.map((l, i) => (
            <details key={l.ts + i}>
              <summary>
                <time>{formatDateTime(l.ts)}</time> ·{' '}
                <b className={l.level === 'error' ? 'text-critical' : 'text-accent'}>{l.level}</b> ·{' '}
                {short(l.service)} · {l.message}
              </summary>
              <pre>{JSON.stringify(l, null, 2)}</pre>
              <header>
                <button onClick={() => void navigator.clipboard.writeText(JSON.stringify(l))}>
                  Copy sanitized log
                </button>
                {l.traceId ? (
                  <Link to={linkTrace(l.traceId)}>View trace</Link>
                ) : (
                  l.correlationId && (
                    <Link
                      to={'/live/observability/traces?correlation=' + encodeURIComponent(l.correlationId)}
                    >
                      Search traces
                    </Link>
                  )
                )}
              </header>
            </details>
          ))}
        </section>
      )}
      {(page > 0 || data?.next) && (
        <header>
          <button disabled={!page} onClick={() => setPage(page - 1)}>
            Previous
          </button>
          Page {page + 1}
          <button disabled={!data?.next} onClick={() => setPage(page + 1)}>
            Next
          </button>
        </header>
      )}
      {data?.findings && (
        <section className="obs-block">
          <header>
            <strong>{filter.service || 'All services'}</strong>
            <label>
              Sort findings
              <select value={order} onChange={(e) => sort(e.target.value)}>
                <option value="severity">Severity</option>
                <option value="duration">Duration · slowest first</option>
                <option value="service">Service · A–Z</option>
              </select>
            </label>
            <p>Findings use the selected service. Trace links include cross-service context.</p>
          </header>
          {!data.findings.length && (
            <p>
              {data.metrics?.total == null || !data.metrics.total
                ? 'Insufficient request data for this window. Check sampling or select a longer range.'
                : 'No rule breached in the available samples. Check telemetry coverage below.'}
            </p>
          )}
          {sortedFindings(data.findings, order).map((f, i) => (
            <article key={i}>
              <b className="text-warning">
                {f.severity} · {f.service}
              </b>
              <h3>
                {f.observation} · {f.value}
              </h3>
              <p>
                Reference {f.baseline} · {f.action}
              </p>
              {f.trace && <Link to={linkTrace(f.trace)}>Inspect trace {f.trace.slice(0, 12)}</Link>}
            </article>
          ))}
        </section>
      )}
      <div className="grid gap-3 md:grid-cols-2">
        {data?.budgets?.map((b) => (
          <section key={b.indicator} className="obs-block">
            <b>
              {b.indicator} · goal {b.goal}%
            </b>
            {b.total === null ? (
              <p>Insufficient data</p>
            ) : (
              <>
                <h2 className={b.remaining < 0 ? 'text-critical' : 'text-accent'}>
                  {fmt(b.compliance)}% · {fmt(b.burn)}× burn
                </h2>
                <p>
                  {fmt(b.total)} eligible · {fmt(b.good)} good · {fmt(b.bad)} bad
                </p>
                <p>
                  Budget {fmt(b.allowed)} · consumed {fmt(b.consumed)} · remaining {fmt(b.remaining)}
                </p>
              </>
            )}
          </section>
        ))}
        {data?.health &&
          health &&
          data.health.map((h, i) => (
            <section className="obs-block" key={h.name + i}>
              <header>
                <strong>{h.name}</strong>
                <b
                  className={
                    h.status === 'HEALTHY'
                      ? 'text-accent'
                      : h.status === 'OFFLINE'
                        ? 'text-critical'
                        : 'text-warning'
                  }
                >
                  {h.status}
                </b>
              </header>
              {h.detail}
            </section>
          ))}
      </div>
      {data?.metrics && (
        <section className="obs-block">
          <header>
            <strong>Prometheus · {health ? '5m' : filter.window || '15m'}</strong>
            <span>— insufficient data</span>
          </header>
          <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
            {Object.entries(data.metrics)
              .filter(([k]) => view !== 'bottlenecks' || !filter.service || !stackMetrics.has(k))
              .map(([k, v]) => (
                <div key={k}>
                  {k.replace(/[A-Z]/g, (l) => ' ' + l.toLowerCase())}
                  {['p50', 'p95', 'p99', 'loop'].includes(k) ? ' (s)' : ''}
                  <h3>
                    {v == null
                      ? '—'
                      : k === 'lastSample'
                        ? formatDateTime(new Date(v * 1000).toISOString())
                        : fmt(v)}
                  </h3>
                </div>
              ))}
          </div>
        </section>
      )}
    </div>
  );
}
