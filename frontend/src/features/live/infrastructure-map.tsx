import { Component, lazy, Suspense, useState, type ReactNode } from 'react';
import { Link } from 'react-router';
import { ArrowRight, Box, List, Network, TriangleAlert, X } from 'lucide-react';
import {
  canRenderScene,
  colors,
  connections,
  isTraceService,
  label,
  tracePath,
  type Topology,
  type MapNode,
} from './infrastructure';
import './infrastructure.css';

const Scene = lazy(() => import('./infrastructure-scene'));
type Availability = 'ready' | 'loading' | 'unavailable';
type Props = { graph: Topology; range: string; incidents: Availability; updatedAt: number };
class SceneBoundary extends Component<{ children: ReactNode; onFailure: () => void }> {
  override state = { failed: false };
  static getDerivedStateFromError() {
    return { failed: true };
  }
  override componentDidCatch() {
    this.props.onFailure();
  }
  override render() {
    return this.state.failed ? null : this.props.children;
  }
}
function Panel({
  graph,
  selected,
  choose,
  range,
  incidents,
}: {
  graph: Topology;
  selected?: MapNode;
  choose: (s: string) => void;
  range: string;
  incidents: Availability;
}) {
  const alerts = (selected ? [selected] : graph.nodes).flatMap((n) => n.alerts);
  const routes = selected
    ? connections(graph.edges, selected.name)
    : [...graph.edges].sort((a, b) => b.calls - a.calls);
  return (
    <aside aria-label="Infrastructure details" className="infra-info">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-semibold" aria-live="polite">
          {selected?.label ?? 'Network overview'}
        </h2>
        {selected && (
          <button type="button" aria-label="Clear selection" onClick={() => choose('')}>
            <X size={16} />
          </button>
        )}
      </div>
      {selected && (
        <p className="mt-1 text-xs text-muted">
          <span className="mb-2 block font-mono text-[11px]">{selected.name}</span>
          <b className="text-fg">{selected.status}</b> · {selected.detail}
        </p>
      )}
      <h3>Open incidents {incidents === 'ready' && '(' + alerts.length + ')'}</h3>
      {incidents !== 'ready' ? (
        <p className="text-muted">Incident data {incidents}.</p>
      ) : alerts.length === 0 ? (
        <p className="text-muted">No open incidents reported.</p>
      ) : (
        alerts.map((a) => (
          <Link key={a.id} className="infra-alert" to={'/live/copilot?incident=' + encodeURIComponent(a.id)}>
            <span style={{ color: colors[a.severity] }}>
              <TriangleAlert size={13} /> {a.severity} · {a.environment}
            </span>
            {a.title}
            <small>{label(a.service)} · Investigate in Copilot ↗</small>
          </Link>
        ))
      )}
      <h3>{selected ? 'Connected calls' : 'Busiest routes'}</h3>
      {!routes.length && <p className="text-muted">No sampled connections in this window.</p>}
      {(selected ? routes : routes.slice(0, 5)).map((e) => {
        const next = e.to === selected?.name ? e.from : e.to;
        return (
          <button
            className="infra-route"
            key={JSON.stringify([e.from, e.to])}
            onClick={() => choose(next)}
            title={'Inspect ' + next}
          >
            <span>
              {label(e.from)} <ArrowRight size={13} /> {label(e.to)}
            </span>
            <small>
              {e.calls.toLocaleString()} {e.calls === 1 ? 'call' : 'calls'} · {e.mean.toFixed(1)} ms mean ·{' '}
              <span className={e.errors ? 'text-critical' : ''}>{e.errors} failed</span>
            </small>
          </button>
        );
      })}
      <Link className="mt-4 inline-block text-accent" to={tracePath(selected?.name ?? '', range)}>
        {selected && isTraceService(selected.name) ? 'View service traces' : 'View all traces'} ↗
      </Link>
    </aside>
  );
}

export function InfrastructureMap({ graph, range, incidents, updatedAt }: Props) {
  const [selection, select] = useState('');
  const [list, setList] = useState(false);
  const [unavailable, fail] = useState(() => typeof WebGL2RenderingContext === 'undefined');
  const selected = graph.nodes.find((n) => n.name === selection);
  if (selection && !selected) select('');
  const dense = !canRenderScene(graph);
  const table = list || dense || unavailable;
  const choose = (name: string) => select(name === selection ? '' : name);
  const total = graph.nodes.reduce((sum, n) => sum + n.alerts.length, 0);
  return (
    <section className="infra" aria-label="Service topology">
      <header className="infra-tools">
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-muted">
          <span>
            <b>{graph.nodes.length}</b> nodes
          </span>
          <span>
            <b>{graph.edges.length}</b> routes
          </span>
          <span>
            <b>{graph.edges.reduce((sum, e) => sum + e.calls, 0).toLocaleString()}</b> sampled calls
          </span>
          <span>
            <b className={total ? 'text-warning' : ''}>{incidents === 'ready' ? total : '–'}</b> open
            incidents
          </span>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <select aria-label="Inspect node" value={selection} onChange={(e) => select(e.target.value)}>
            <option value="">All nodes</option>
            {graph.nodes.map((n) => (
              <option key={n.name} value={n.name}>
                {n.label}
              </option>
            ))}
          </select>
          <div className="flex gap-1">
            <button aria-pressed={!table} disabled={unavailable || dense} onClick={() => setList(false)}>
              <Box size={14} />
              3D
            </button>
            <button aria-pressed={table} onClick={() => setList(true)}>
              <List size={14} />
              List
            </button>
          </div>
        </div>
      </header>
      <div className="infra-layout">
        <div className="min-w-0">
          {unavailable && (
            <p className="p-3 text-warning" role="status">
              3D rendering unavailable. All nodes and call details are available in the list.
            </p>
          )}
          {dense && (
            <p className="p-3 text-muted">Large topology shown as a list to keep controls responsive.</p>
          )}
          {!graph.edges.length && (
            <p className="px-4 pt-3 text-muted">No sampled calls. Showing reported nodes only.</p>
          )}
          {table ? (
            <div className="infra-list">
              {graph.nodes.map((n) => (
                <button key={n.name} aria-pressed={n === selected} onClick={() => choose(n.name)}>
                  <strong>{n.name}</strong>
                  <span style={{ color: colors[n.tone] }}>
                    {n.status} {n.alerts.length > 0 && '· ' + n.alerts.length + ' open'}
                  </span>
                  <small>{connections(graph.edges, n.name).length} routes</small>
                </button>
              ))}
            </div>
          ) : (
            <SceneBoundary onFailure={() => fail(true)}>
              <Suspense
                fallback={
                  <p role="status" className="infra-loading">
                    Loading 3D view…
                  </p>
                }
              >
                <Scene
                  graph={graph}
                  selected={selected?.name ?? ''}
                  choose={choose}
                  onFailure={() => fail(true)}
                />
              </Suspense>
            </SceneBoundary>
          )}
          <div className="infra-key">
            {Object.entries(colors).map(([key, c]) => (
              <span key={key}>
                <i style={{ backgroundColor: c }} />
                {
                  {
                    healthy: 'Healthy',
                    critical: 'Critical / offline',
                    warning: 'Warning / degraded',
                    unknown: 'Unknown',
                  }[key]
                }
              </span>
            ))}
          </div>
        </div>
        <Panel graph={graph} selected={selected} choose={choose} range={range} incidents={incidents} />
      </div>
      <footer className="infra-tools text-muted">
        <span>Sampled from up to 40 traces · Map updated {new Date(updatedAt).toLocaleTimeString()}</span>
        <Link
          className="flex items-center gap-2 text-accent"
          to={'/live/observability/dependencies?window=' + range}
        >
          <Network size={14} />
          2D dependency map
        </Link>
      </footer>
    </section>
  );
}
