import { describe, expect, it } from 'vitest';
import { canRenderScene, connections, topology, tracePath, type Alert } from './infrastructure';
const gateway = 'shopsphere-gateway',
  order = 'shopsphere-order-service';
const sample = { from: gateway, to: order, mean: 40, calls: 5, errors: 0, last: 100 };
const alert: Alert = {
  id: 'a',
  service: order,
  title: 'Order errors',
  status: 'open',
  severity: 'warning',
  environment: 'development',
  source: 'LIVE',
  projectId: 'p',
};
describe('infrastructure map', () => {
  it('uses directed sampled edges and leaves isolated nodes disconnected', () => {
    const g = topology(
      {
        services: ['isolated'],
        edges: [sample, { ...sample, to: gateway }, { ...sample, from: order, to: 'Redis', calls: 0 }],
      },
      [],
      'p',
    );
    expect(g.nodes.map((n) => n.name).sort()).toEqual([gateway, order, 'isolated'].sort());
    expect(g.edges).toEqual([sample]);
    expect(connections(g.edges, 'isolated')).toEqual([]);
    expect(g.nodes.every((n) => n.tone === 'unknown')).toBe(true);
  });
  it('keeps only open live alerts in the exact project and service, with critical first', () => {
    const g = topology(
      { health: [{ name: order, status: 'HEALTHY', detail: 'OK' }] },
      [
        alert,
        { ...alert, id: 'b', severity: 'critical' },
        { ...alert, id: 'c', projectId: 'other' },
        { ...alert, id: 'd', status: 'resolved' },
      ],
      'p',
    );
    expect(g.nodes).toHaveLength(1);
    expect(g.nodes[0]?.alerts.map((i) => i.id)).toEqual(['b', 'a']);
    expect(g.nodes[0]).toMatchObject({ status: 'HEALTHY', tone: 'critical' });
  });
  it('retains alert-only nodes, prioritizes offline reports and never fabricates calls during outages', () => {
    const g = topology(
      {
        warning: 'Unavailable',
        health: [
          { name: gateway, status: 'HEALTHY', detail: '' },
          { name: gateway, status: 'OFFLINE', detail: 'Late' },
        ],
      },
      [alert],
      'p',
    );
    expect(g.nodes.find((n) => n.name === gateway)).toMatchObject({ tone: 'critical', detail: 'Late' });
    expect(g.nodes.find((n) => n.name === order)).toMatchObject({ tone: 'warning', status: 'UNKNOWN' });
    expect(g.edges).toEqual([]);
    expect(topology({}, [], 'p')).toEqual({ nodes: [], edges: [] });
  });
  it('keeps positions stable on reordered input and sorts related failures first', () => {
    const edges = [
      sample,
      { ...sample, from: order, to: 'MongoDB', errors: 1 },
      { ...sample, from: 'other', to: 'Redis' },
    ];
    const g = topology({ edges }, [], 'p');
    expect(topology({ edges: [...edges].reverse() }, [], 'p').nodes).toEqual(g.nodes);
    expect(new Set(g.nodes.map((n) => [n.x, n.z].join(','))).size).toBe(g.nodes.length);
    expect(connections(edges, order)).toEqual([edges[1], edges[0]]);
  });
  it('limits GPU work and preserves the trace window without invalid service filters', () => {
    expect(
      canRenderScene(topology({ services: Array.from({ length: 17 }, (_, i) => String(i)) }, [], 'p')),
    ).toBe(false);
    expect(canRenderScene({ edges: Array(49).fill(sample), nodes: [] })).toBe(false);
    expect(tracePath(gateway, '6h')).toBe('/live/observability/traces?window=6h&service=shopsphere-gateway');
    expect(tracePath('MongoDB', '1h')).toBe('/live/observability/traces?window=1h');
  });
});
