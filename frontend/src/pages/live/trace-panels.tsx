import { short, ms, linkTrace, validSelection, checkoutWindow } from './trace-format';
import { useState } from 'react';
import { Link } from 'react-router';
import { useQuery } from '@tanstack/react-query';
import type { ObservabilityData, ObservedTrace, ObservedSpan } from '@sentinel/shared';
import { api } from '@/services/api';
import { formatDateTime } from '@/utils/format';

const colors = [
  '#56e6c2',
  '#779eff',
  '#ffbc57',
  '#d8a6ff',
  '#58d1ff',
  '#fd9084',
  '#acf18d',
  '#a1aec4',
  '#ef9cce',
];
const services = ['gateway', 'auth', 'product', 'cart', 'order', 'payment', 'workers', 'MongoDB', 'Redis'];

const color = (service: string) => colors[services.indexOf(short(service))] ?? colors[0];

function ordered(rows: ObservedSpan[]) {
  const tree = new Map<string, ObservedSpan[]>(),
    seen = new Set<string>(),
    out: { row: ObservedSpan; depth: number }[] = [];
  for (const row of rows) {
    const kids = tree.get(row.parent) ?? [];
    kids.push(row);
    tree.set(row.parent, kids);
  }
  function visit(row: ObservedSpan, depth: number) {
    if (seen.has(row.id)) return;
    seen.add(row.id);
    out.push({ row, depth });
    if (depth < 80) for (const kid of tree.get(row.id) ?? []) visit(kid, depth + 1);
  }
  const ids = new Set(rows.map((r) => r.id));
  for (const r of rows) if (!ids.has(r.parent)) visit(r, 0);
  for (const r of rows) visit(r, 0);
  return out;
}
export function Waterfall({ trace }: { trace: ObservedTrace }) {
  const [zoom, set] = useState(1);
  const [focus, setFocus] = useState(false);
  const checkout = checkoutWindow(trace);
  const t = focus && checkout ? checkout : trace;
  const length = Math.max(0.001, t.ms);
  return (
    <section className="obs-block">
      <header>
        <strong>
          {t.name} · {ms(t.ms)}
        </strong>
        <Link to={'/live/observability/logs?traceId=' + t.id}>Related logs</Link>
        {checkout && (
          <button
            aria-pressed={focus}
            onClick={() => {
              setFocus(!focus);
              set(1);
            }}
          >
            {focus ? 'Show full trace' : 'Focus on Checkout'}
          </button>
        )}
        <label>
          Zoom <input type="range" min={1} max={10} value={zoom} onChange={(e) => set(+e.target.value)} />
        </label>
      </header>
      {focus && checkout && (
        <p>
          Checkout request only · {trace.spans.length - t.spans.length} spans outside the request hidden ·
          full trace {ms(trace.ms)}
        </p>
      )}
      <p className="break-all font-mono">
        {t.id} · {t.spans.length} spans · {t.errors} failed ·{' '}
        {t.spans.filter((s) => s.attributes['db.system.name']).length} data operations
      </p>
      <div key={t === trace ? 'full' : 'focus'} className="overflow-auto max-h-[65vh]">
        <div style={{ minWidth: 650, width: zoom * 100 + '%' }}>
          <div className="ml-[230px] flex justify-between py-3 text-subtle">
            {[0, 1, 2, 3, 4].map((i) => (
              <span key={i}>{ms((i * length) / 4)}</span>
            ))}
          </div>
          {ordered(t.spans).map(({ row: s, depth }) => (
            <details key={s.id}>
              <summary className="grid grid-cols-[230px_1fr] items-center py-2">
                <div style={{ paddingLeft: Math.min(7, depth) * 10 }} className="truncate" title={s.name}>
                  <b style={{ color: color(s.service) }}>{short(s.service)}</b> · {s.name}
                  <small className={s.failed ? 'text-critical' : 'text-muted'}>
                    {' '}
                    {s.failed ? 'Failed · ' : ''}
                    {ms(s.ms)} {s.ms >= 500 && ' · Slow'}
                  </small>
                </div>
                <div className="obs-scale">
                  <div
                    style={{
                      marginLeft: (100 * (s.start - t.start)) / length + '%',
                      width: (100 * s.ms) / length + '%',
                      background: s.failed ? '#ff6565' : color(s.service),
                    }}
                    className="h-3 min-w-0.5 rounded"
                  />
                </div>
              </summary>
              <pre>
                {JSON.stringify(
                  {
                    operation: s.name,
                    span: s.id,
                    parent: s.parent || 'root',
                    offset: ms(s.start - t.start),
                    ...s.attributes,
                  },
                  null,
                  2,
                )}
              </pre>
            </details>
          ))}
        </div>
      </div>
    </section>
  );
}
export function DependencyGraph({ data, onShowAll }: { data: ObservabilityData; onShowAll: () => void }) {
  const [selection, set] = useState(''),
    [scale, zoom] = useState(1),
    [pan, move] = useState<[number, number]>([0, 0]);
  const edges = data.edges ?? [];
  const nodes = [...new Set([...(data.services ?? []), ...edges.flatMap((e) => [e.from, e.to])])];
  const selected = validSelection(edges, selection);
  // Discard stale state permanently, even if the same node returns on a later poll.
  if (selected !== selection) set(selected);
  const [isolated, explain] = useState('');
  if (isolated && (!nodes.includes(isolated) || validSelection(edges, isolated))) explain('');
  const choose = (n: string) => {
    const valid = validSelection(edges, n);
    explain(valid ? '' : n);
    set(selected === n ? '' : valid);
  };
  const fit = () => {
    zoom(1);
    move([0, 0]);
    set('');
    explain('');
  };
  const point = (s: string) => {
    const i = nodes.indexOf(s),
      angle = (2 * Math.PI * i) / nodes.length - Math.PI / 2;
    return { x: 400 + 302 * Math.cos(angle), y: 262 + 216 * Math.sin(angle) };
  };
  const active = edges.filter((e) => !selected || e.from === selected || e.to === selected);
  const status = (n: string) => data.health?.find((h) => h.name === n);
  return (
    <section className="obs-block">
      <header>
        <strong>Observed calls · sampled traces</strong>
        <button
          className="text-accent"
          onClick={() => {
            fit();
            onShowAll();
          }}
        >
          Show All Connections
        </button>
        <Link to="/live/observability/infrastructure">Open 3D map</Link>
        <button onClick={() => zoom(Math.min(4, scale + 0.25))}>Zoom in</button>
        <button onClick={() => zoom(Math.max(0.5, scale - 0.25))}>Zoom out</button>
        <button onClick={fit}>Fit all</button>
      </header>
      {selected && (
        <p role="status" className="mb-3 text-accent">
          Selected {short(selected)} · {active.length} incoming or outgoing connections. Select again to
          clear.
        </p>
      )}
      {isolated && nodes.includes(isolated) && !validSelection(edges, isolated) && edges.length > 0 && (
        <p role="status">
          {short(isolated)} has no sampled connections in this window. Showing all observed calls.
        </p>
      )}
      {!edges.length && (
        <p role="status">
          {data.warning
            ? 'Connection data is unavailable. Check Jaeger and refresh.'
            : 'No calls were sampled for these filters. Try a longer window, show all services or generate fresh traffic.'}
        </p>
      )}
      {nodes.length > 0 && (
        <div className="grid xl:grid-cols-[1fr_290px]">
          <svg
            viewBox="0 0 800 524"
            className="w-full touch-none cursor-grab"
            onPointerDown={(e) => e.currentTarget.setPointerCapture(e.pointerId)}
            onPointerMove={(e) => {
              if (e.currentTarget.hasPointerCapture(e.pointerId)) {
                const k = 800 / e.currentTarget.clientWidth;
                move([pan[0] + e.movementX * k, pan[1] + e.movementY * k]);
              }
            }}
          >
            <defs>
              <marker id="callArrow" markerWidth="7" markerHeight="7" refX="6" refY="3" orient="auto">
                <path d="M0 0L6 3L0 6Z" fill="#9daec3" />
              </marker>
            </defs>
            <g
              transform={
                'translate(' +
                (pan[0] + 400) +
                ' ' +
                (pan[1] + 262) +
                ') scale(' +
                scale +
                ') translate(-400 -262)'
              }
            >
              {edges.map((e) => {
                const a = point(e.from),
                  b = point(e.to),
                  dx = b.x - a.x,
                  dy = b.y - a.y,
                  k = Math.min(70 / Math.abs(dx), 27 / Math.abs(dy));
                return (
                  <path
                    key={e.from + e.to}
                    d={
                      'M' +
                      a.x +
                      ' ' +
                      a.y +
                      ' Q' +
                      ((a.x + b.x) / 2 - dy * 0.08) +
                      ' ' +
                      ((a.y + b.y) / 2 + dx * 0.08) +
                      ' ' +
                      (b.x - k * dx) +
                      ' ' +
                      (b.y - k * dy)
                    }
                    markerEnd="url(#callArrow)"
                    stroke={e.errors ? '#ff6565' : '#56e6c2'}
                    opacity={active.includes(e) ? 0.95 : 0.24}
                    strokeWidth={selected && active.includes(e) ? 3 : 2}
                    fill="none"
                    className="obs-flow"
                  >
                    <title>
                      {e.from} → {e.to} · {e.calls} calls
                    </title>
                  </path>
                );
              })}
              {nodes.map((n) => {
                const pos = point(n);
                return (
                  <g
                    key={n}
                    transform={'translate(' + pos.x + ' ' + pos.y + ')'}
                    role="button"
                    tabIndex={0}
                    aria-label={n}
                    aria-pressed={selected === n}
                    style={{ cursor: 'pointer' }}
                    onPointerDown={(e) => e.stopPropagation()}
                    onClick={() => choose(n)}
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' || e.key === ' ') {
                        e.preventDefault();
                        choose(n);
                      }
                    }}
                  >
                    <rect
                      x="-68"
                      y="-25"
                      width="136"
                      height="50"
                      rx="12"
                      fill={selected === n ? '#31435a' : '#111b28'}
                      stroke={selected === n ? '#fff' : color(n)}
                      strokeWidth={selected === n ? 3 : 1}
                    />
                    <text textAnchor="middle" fill={color(n)} y="-2" fontSize="16">
                      {short(n)}
                    </text>
                    <text textAnchor="middle" y="15" fontSize="11" fill="#94a3b8">
                      {status(n)?.status ?? 'UNKNOWN'}
                    </text>
                  </g>
                );
              })}
            </g>
          </svg>
          <aside className="overflow-auto max-h-[480px]">
            <strong>{selected || 'All dependencies'}</strong>
            <p>{status(selected)?.detail}</p>
            {active.map((e) => (
              <div className="border-b border-border py-3" key={e.from + e.to}>
                <b>
                  {short(e.from)} → {short(e.to)}
                </b>
                <p>
                  {e.calls} calls · {ms(e.mean)} avg · {((100 * e.errors) / e.calls).toFixed(1)}% failed
                </p>
                {formatDateTime(new Date(e.last).toISOString())}
              </div>
            ))}
          </aside>
        </div>
      )}
    </section>
  );
}
export function Evidence({
  projectId,
  id,
  service,
  opened,
}: {
  projectId?: string;
  id: string;
  service: string;
  opened: string;
}) {
  const [enabled, set] = useState(false);
  const q = useQuery({
    queryKey: ['obs-evidence', projectId, id],
    enabled: enabled && !!projectId,
    queryFn: () => api<ObservabilityData>('/observability/incidents/' + id, { query: { projectId } }),
    retry: false,
  });
  const snapshot = q.data?.snapshot;
  const suffix = '?service=' + encodeURIComponent(service) + '&until=' + Date.parse(opened);
  return (
    <details className="obs" onToggle={(e) => set(e.currentTarget.open)}>
      <summary>Related evidence</summary>
      <header>
        <Link to="/live/services">Health</Link>
        {['traces', 'logs', 'dependencies'].map((x) => (
          <Link key={x} to={'/live/observability/' + x + suffix}>
            {x}
          </Link>
        ))}
      </header>
      {snapshot ? (
        <>
          <p>
            {snapshot.environment} · {snapshot.version} · {formatDateTime(snapshot.at)}
          </p>
          {snapshot.traces.map((t) => (
            <p key={t.id}>
              <Link to={linkTrace(t.id)}>
                {t.name} · {ms(t.ms)}
              </Link>{' '}
              · {t.errors} failed · {t.database.join(', ')}
            </p>
          ))}
          {snapshot.logs.map((l, i) => (
            <p key={i}>
              {l.level} · {l.message}
            </p>
          ))}
        </>
      ) : q.isLoading ? (
        'Loading…'
      ) : (
        'No archived trace or log sample.'
      )}
    </details>
  );
}
