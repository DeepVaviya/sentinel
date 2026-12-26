import { z } from 'zod';
import type { ObservedTrace, ObservedSpan, Dependency, Finding } from '@sentinel/shared';
export const servicePattern = /^shopsphere-(gateway|workers|(product|payment|order|cart|auth)-service)$/;
const attr = z
  .array(
    z.object({
      key: z.string(),
      value: z.object({
        stringValue: z.string().optional(),
        intValue: z.union([z.number(), z.string()]).optional(),
      }),
    }),
  )
  .max(128)
  .default([]);
const stamp = z.union([z.string().regex(/^\d{1,20}$/), z.number().nonnegative()]);
const packet = z.object({
  resourceSpans: z.array(
    z.object({
      resource: z.object({ attributes: attr }),
      scopeSpans: z.array(
        z.object({
          spans: z
            .array(
              z.object({
                traceId: z.string(),
                spanId: z.string(),
                parentSpanId: z.string().optional(),
                name: z.string().max(256),
                startTimeUnixNano: stamp,
                endTimeUnixNano: stamp,
                attributes: attr,
                status: z.object({ code: z.union([z.number(), z.string()]).optional() }).optional(),
              }),
            )
            .max(5000),
        }),
      ),
    }),
  ),
});
function id(raw: string, n: number) {
  if (new RegExp('^[a-f0-9]{' + n + '}$', 'i').test(raw)) return raw.toLowerCase();
  const buf = Buffer.from(raw, 'base64');
  if (buf.length !== n / 2 || buf.toString('base64') !== raw) throw Error('Invalid trace identifier');
  return buf.toString('hex');
}
export function safeLabel(value: string) {
  return /^[\w .:/*-]{1,160}$/.test(value) &&
    !/(cookie|authorization|bearer |password|secret|token=|\d{12,})/i.test(value)
    ? value
    : '[redacted]';
}
const keys = new Set([
  'db.system.name',
  'db.operation.name',
  'db.collection.name',
  'http.route',
  'http.response.status_code',
  'peer.service',
  'sentinel.correlation_id',
  'messaging.destination.name',
  'job.attempt',
  'error.type',
  'service.version',
  'deployment.environment.name',
]);
export function parseTraces(text: string): ObservedTrace[] {
  const groups = new Map<string, Map<string, ObservedSpan>>();
  for (const line of text.split('\n').filter((x) => x.trim())) {
    const data = JSON.parse(line);
    for (const rs of packet.parse(data.result ?? data).resourceSpans) {
      const service = rs.resource.attributes.find((x) => x.key === 'service.name')?.value.stringValue;
      if (!service || !servicePattern.test(service)) continue;
      for (const scope of rs.scopeSpans)
        for (const s of scope.spans) {
          const trace = id(s.traceId, 32),
            span = id(s.spanId, 16);
          const start = Number(s.startTimeUnixNano) / 1e6,
            end = Number(s.endTimeUnixNano) / 1e6;
          if (end < start) throw Error('Invalid trace time');
          const attributes: Record<string, string> = {};
          for (const { key, value } of [...rs.resource.attributes, ...s.attributes])
            if (keys.has(key)) {
              const v = String(value.stringValue ?? value.intValue ?? '');
              attributes[key] =
                key === 'sentinel.correlation_id' && /^[\w.:-]{1,100}$/.test(v) ? v : safeLabel(v);
            }
          const rows = groups.get(trace) ?? new Map<string, ObservedSpan>();
          rows.set(span, {
            id: span,
            parent: s.parentSpanId ? id(s.parentSpanId, 16) : '',
            name: safeLabel(s.name),
            service,
            start,
            ms: end - start,
            failed: ['2', 'STATUS_CODE_ERROR', 'ERROR'].includes(String(s.status?.code)),
            attributes,
          });
          groups.set(trace, rows);
        }
    }
  }
  return Array.from(groups, ([id, rows]) => {
    const spans = [...rows.values()].sort((a, b) => a.start - b.start);
    const root = spans.find((s) => !rows.has(s.parent)) ?? spans[0]!;
    const start = spans[0]!.start;
    return {
      id,
      start,
      ms: Math.max(...spans.map((s) => s.start + s.ms)) - start,
      service: root.service,
      name: root.name,
      errors: spans.filter((s) => s.failed).length,
      spans,
    };
  });
}
export function dependencies(traces: ObservedTrace[]) {
  const edges = new Map<string, Dependency>();
  for (const t of traces) {
    const byId = new Map(t.spans.map((s) => [s.id, s]));
    for (const s of t.spans) {
      const db = s.attributes['db.system.name'];
      const from = db ? s.service : byId.get(s.parent)?.service;
      const to = db === 'mongodb' ? 'MongoDB' : db === 'redis' ? 'Redis' : s.service;
      if (!from || from === to) continue;
      const key = from + '>' + to;
      const e = edges.get(key) ?? { from, to, calls: 0, mean: 0, last: 0, errors: 0 };
      e.mean += (s.ms - e.mean) / ++e.calls;
      e.errors += Number(s.failed);
      e.last = Math.max(e.last, s.start);
      edges.set(key, e);
    }
  }
  return [...edges.values()];
}
export function analyze(traces: ObservedTrace[], service?: string) {
  const hints: Finding[] = [];
  for (const t of traces) {
    const groups = new Map<string, ObservedSpan[]>();
    for (const s of t.spans) {
      if (service && s.service !== service) continue;
      const db = s.attributes['db.system.name'] === 'mongodb',
        limit = db ? 100 : 500;
      const kind = db
        ? 'Database operation'
        : s.attributes['peer.service']
          ? 'Downstream call'
          : s.attributes['http.route']
            ? 'API endpoint'
            : null;
      if (kind && s.ms >= limit)
        hints.push({
          service: s.service,
          observation: kind + ' · ' + s.name,
          value: s.ms.toFixed(1) + ' ms',
          baseline: limit + ' ms',
          trace: t.id,
          severity: s.failed ? 'high' : 'warning',
          action: db ? 'Check query plan and indexes' : 'Compare overlapping child spans and queue time',
        });
      if (db || s.failed) {
        const k = s.service + ' ' + s.name;
        const list = groups.get(k) ?? [];
        list.push(s);
        groups.set(k, list);
      }
    }
    for (const list of groups.values()) {
      const s = list[0]!,
        errors = list.filter((x) => x.failed).length;
      if (errors >= 2 || list.length >= 5)
        hints.push({
          service: s.service,
          trace: t.id,
          severity: errors >= 2 ? 'high' : 'warning',
          observation: (errors >= 2 ? 'Repeated failures' : 'Possible N+1') + ' · ' + s.name,
          value: String(errors >= 2 ? errors : list.length),
          baseline: errors >= 2 ? '2 failures' : '5 matching operations per trace',
          action: errors >= 2 ? 'Inspect retry outcomes' : 'Check for lookups inside a loop',
        });
    }
  }
  return hints.sort((a, b) => parseFloat(b.value) - parseFloat(a.value)).slice(0, 30);
}
