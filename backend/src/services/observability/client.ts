import { z } from 'zod';
import { parseTraces, servicePattern, safeLabel } from './traces.js';
import { queries } from './metrics.js';
const origins = { prometheus: 9090, jaeger: 16686, grafana: 3001, collector: 13133 };
const cache = new Map<string, { until: number; text: string }>();
const pending = new Map<string, Promise<string>>();
async function download(url: string, cacheable: boolean) {
  const result = await fetch(url, { redirect: 'error', signal: AbortSignal.timeout(3500) });
  if (!result.ok || !result.body) {
    await result.body?.cancel();
    throw Error('Unavailable');
  }
  const reader = result.body.getReader(),
    parts: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    if ((size += value.length) > 4000000) {
      await reader.cancel();
      throw Error('Response too large');
    }
    parts.push(value);
  }
  const text = Buffer.concat(parts).toString();
  if (cacheable && size < 128000) {
    if (cache.size >= 100) cache.delete(cache.keys().next().value!);
    cache.set(url, { until: Date.now() + 4000, text });
  }
  return text;
}
export function readLocal(target: keyof typeof origins, path: string, cacheable = true) {
  const url = 'http://127.0.0.1:' + origins[target] + path;
  const hit = cache.get(url);
  if (cacheable && hit && hit.until > Date.now()) return Promise.resolve(hit.text);
  if (pending.has(url)) return pending.get(url)!;
  if (pending.size >= 48) return Promise.reject(Error('Busy'));
  const task = download(url, cacheable).finally(() => pending.delete(url));
  pending.set(url, task);
  return task;
}
const vector = z.object({
  status: z.literal('success'),
  data: z.object({
    resultType: z.literal('vector'),
    result: z.array(z.object({ value: z.tuple([z.number(), z.string()]) })).max(1),
  }),
});
export async function metrics(window: string, service: string, threshold: number, until = Date.now()) {
  // All numerators, denominators and comparisons use the exact same evaluation instant.
  const time = String(until / 1000);
  const entries = Object.entries(queries(window, service, threshold));
  const values: Record<string, number | null> = {};
  let failed = 0;
  await Promise.all(
    entries.map(async ([key, query]) => {
      try {
        const v = vector.parse(
          JSON.parse(await readLocal('prometheus', '/api/v1/query?' + new URLSearchParams({ query, time }))),
        ).data.result[0]?.value[1];
        values[key] = Number.isFinite(Number(v)) ? Number(v) : null;
      } catch {
        values[key] = null;
        failed++;
      }
    }),
  );
  return {
    metrics: values,
    warning: failed ? 'Prometheus unavailable or incomplete (' + failed + ' queries).' : undefined,
  };
}
export async function registered() {
  const res = JSON.parse(await readLocal('jaeger', '/api/v3/services'));
  return z
    .array(z.string())
    .max(500)
    .parse(res.services ?? [])
    .filter((n) => servicePattern.test(n));
}
export async function operations(service: string) {
  const res = JSON.parse(await readLocal('jaeger', '/api/v3/operations?' + new URLSearchParams({ service })));
  return z
    .array(z.object({ name: z.string() }))
    .max(1000)
    .parse(res.operations ?? [])
    .map((o) => safeLabel(o.name));
}
export interface Search {
  service?: string;
  operation?: string;
  correlation?: string;
  since: number;
  until: number;
  traceId?: string;
}
export async function search(q: Search) {
  if (q.traceId)
    return parseTraces(await readLocal('jaeger', '/api/v3/traces/' + q.traceId)).filter(
      (t) => t.id === q.traceId,
    );
  const params = new URLSearchParams({
    'query.startTimeMin': new Date(q.since).toISOString(),
    'query.startTimeMax': new Date(q.until).toISOString(),
    'query.searchDepth': '40',
  });
  if (q.service) params.set('query.serviceName', q.service);
  if (q.operation) params.set('query.operationName', q.operation);
  if (q.correlation)
    params.set('query.attributes', JSON.stringify({ 'sentinel.correlation_id': q.correlation }));
  const load = () => readLocal('jaeger', '/api/v3/traces?' + params);
  let rows;
  try {
    rows = parseTraces(await load());
  } catch (err) {
    // Some storage backends require a service. Gateway search still returns complete request trees.
    if (q.service) throw err;
    params.set('query.serviceName', 'shopsphere-gateway');
    rows = parseTraces(await load());
  }
  return rows
    .filter((t) =>
      t.spans.some(
        (s) =>
          (!q.service || s.service === q.service) &&
          (!q.operation || s.name === q.operation) &&
          (!q.correlation || s.attributes['sentinel.correlation_id'] === q.correlation),
      ),
    )
    .slice(0, 40);
}
