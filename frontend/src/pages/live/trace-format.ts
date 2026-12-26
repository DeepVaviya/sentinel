import type { Dependency, Finding, ObservedTrace } from '@sentinel/shared';

export const short = (s: string) => s.replace(/^shopsphere-/, '').replace(/-service$/, '');
export const ms = (v: number) => v.toFixed(v < 10 ? 2 : 1) + ' ms';
export const linkTrace = (id: string) => '/live/observability/traces?traceId=' + id;

export function validSelection(edges: Dependency[], selected: string) {
  return edges.some((e) => e.from === selected || e.to === selected) ? selected : '';
}

export function checkoutWindow(t: ObservedTrace) {
  // The gateway can name its own span /api/orders/*, so find the nested checkout first.
  let root = t.spans.find((s) => /\bcheckout\b/i.test(s.name + ' ' + (s.attributes['http.route'] ?? '')));
  if (!root) return null;
  const byId = new Map(t.spans.map((s) => [s.id, s]));
  const seen = new Set<string>();
  while (root.parent && !seen.has(root.id)) {
    seen.add(root.id);
    const parent = byId.get(root.parent);
    if (!parent || parent.service === 'shopsphere-workers') break;
    root = parent;
  }
  const start = root.start,
    end = start + root.ms;
  const spans = t.spans.filter((s) => s.start >= start && s.start < end && s.start + s.ms <= end);
  if (!spans.length || spans.length === t.spans.length) return null;
  return { ...t, start, ms: root.ms, spans, errors: spans.filter((s) => s.failed).length };
}

export function sortedFindings(rows: Finding[], order: string) {
  const duration = (f: Finding) => (f.value.endsWith(' ms') ? parseFloat(f.value) : -1);
  return [...rows].sort((a, b) => {
    if (order === 'service') return a.service.localeCompare(b.service);
    if (order === 'duration') return duration(b) - duration(a);
    return Number(b.severity === 'high') - Number(a.severity === 'high');
  });
}
