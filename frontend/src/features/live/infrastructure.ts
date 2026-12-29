import type { Dependency, LiveIncidentDTO, ObservabilityData } from '@sentinel/shared';

export type Alert = Pick<
  LiveIncidentDTO,
  'projectId' | 'service' | 'id' | 'title' | 'severity' | 'environment' | 'status' | 'source'
>;
export const colors = { critical: '#ff777b', warning: '#ffbc57', healthy: '#56e6c2', unknown: '#9badc4' };
export type MapNode = {
  name: string;
  label: string;
  status: string;
  detail: string;
  alerts: Alert[];
  tone: keyof typeof colors;
  x: number;
  z: number;
};
export type Topology = { nodes: MapNode[]; edges: Dependency[] };
const order = [
  'shopsphere-auth-service',
  'shopsphere-product-service',
  'Redis',
  'shopsphere-gateway',
  'shopsphere-order-service',
  'MongoDB',
  'shopsphere-cart-service',
  'shopsphere-payment-service',
  'shopsphere-workers',
];
export function isTraceService(name: string) {
  return order.includes(name) && name.startsWith('shopsphere-');
}
export function label(name: string) {
  return isTraceService(name) ? name.slice('shopsphere-'.length).replace(/-service$/, '') : name;
}
function severity(status: string, alerts: Alert[]): MapNode['tone'] {
  if (status === 'OFFLINE' || alerts.some((a) => a.severity === 'critical')) return 'critical';
  if (status === 'DEGRADED' || alerts.length) return 'warning';
  return status === 'HEALTHY' ? 'healthy' : 'unknown';
}
// Layout uses stable names, never traffic counts. A new sample cannot rearrange unchanged nodes.
export function topology(data: ObservabilityData, incidents: Alert[], projectId: string): Topology {
  const open = incidents.filter(
    (i) => i.projectId === projectId && i.status === 'open' && i.source === 'LIVE',
  );
  const edges = (data.edges ?? []).filter((e) => e.from !== e.to && e.calls > 0);
  const rank = (name: string) => (order.includes(name) ? order.indexOf(name) : order.length);
  const names = [
    ...new Set([
      ...(data.services ?? []),
      ...(data.health ?? []).map((h) => h.name),
      ...edges.flatMap((e) => [e.from, e.to]),
      ...open.map((a) => a.service),
    ]),
  ].sort((a, b) => rank(a) - rank(b) || a.localeCompare(b));
  const width = Math.ceil(Math.sqrt(names.length));
  const nodes = names.map((name, i) => {
    const reports = data.health?.filter((h) => h.name === name) ?? [];
    const report = ['OFFLINE', 'DEGRADED', 'UNKNOWN', 'HEALTHY']
      .map((status) => reports.find((h) => h.status === status))
      .find(Boolean);
    const status = report?.status ?? 'UNKNOWN';
    const alerts = open
      .filter((a) => a.service === name)
      .sort((a, b) => Number(b.severity === 'critical') - Number(a.severity === 'critical'));
    const row = Math.floor(i / width);
    const columns = Math.min(width, names.length - row * width);
    return {
      name,
      label: label(name),
      status,
      detail: report?.detail ?? 'No service health report.',
      alerts,
      tone: severity(status, alerts),
      x: ((i % width) - (columns - 1) / 2) * 3.6,
      z: (row - (Math.ceil(names.length / width) - 1) / 2) * 3.4,
    };
  });
  return { nodes, edges };
}

export function connections(edges: Dependency[], name: string) {
  return edges
    .filter((e) => e.from === name || e.to === name)
    .sort((a, b) => b.errors - a.errors || b.calls - a.calls);
}
export function tracePath(name: string, range: string) {
  const params = new URLSearchParams({ window: range });
  if (isTraceService(name)) params.set('service', name);
  return '/live/observability/traces?' + params.toString();
}
export const canRenderScene = (graph: Topology) => graph.nodes.length <= 16 && graph.edges.length <= 48;
