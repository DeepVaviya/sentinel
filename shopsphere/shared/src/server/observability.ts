import { AsyncLocalStorage } from 'node:async_hooks';
import { createRequire } from 'node:module';
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join } from 'node:path';

type Labels = Record<string, string | number>;
type Instrument = 'count' | 'duration' | 'gauge';
interface Active {
  header: string;
  finish: (failed: boolean, name?: string, attrs?: Labels) => void;
}
export interface Runtime {
  start: (name: string, kind: number, labels: Labels, parent?: string, elapsed?: number) => Active;
  record: (kind: Instrument, name: string, value: number, labels: Labels) => void;
  close: () => Promise<void>;
}
const storage = new AsyncLocalStorage<string>();
export function validParent(v?: string) {
  return v && /^00-(?!0{32}-)[0-9a-f]{32}-(?!0{16}-)[0-9a-f]{16}-[0-9a-f]{2}$/.test(v) ? v : undefined;
}
export function traceFields(header = storage.getStore()) {
  const h = validParent(header);
  return h ? { traceId: h.slice(3, 35), spanId: h.slice(36, 52) } : {};
}
export function jobTrace() {
  const traceparent = validParent(storage.getStore());
  return traceparent ? { traceparent } : {};
}
const allowed =
  /^(http_requests_total|http_request_duration_ms|db_operation_duration_ms|db_operation_errors_total|db_slow_total|cache_requests_total|redis_command_duration_ms|redis_failures_total|job_duration_ms|job_retries_total|jobs_total|queue_depth|orders_total|checkouts_total|payments_total|inventory_reservations_total|active_requests|db_pool_used|db_pool_size)$/;
export class Observer {
  private active = 0;
  constructor(private runtime?: Runtime) {}
  get enabled() {
    return !!this.runtime;
  }
  init(
    service: string,
    version: string,
    environment: string,
    enabled: boolean,
    project = '',
    load: () => Runtime | undefined = () => {
      let root = process.cwd();
      while (!existsSync(join(root, 'infrastructure/observability/node/runtime.cjs'))) {
        if (root === dirname(root)) throw Error('Runtime unavailable');
        root = dirname(root);
      }
      if (!existsSync(join(root, 'infrastructure/observability/.env.project'))) return undefined;
      if (
        !/^[a-f0-9]{24}$/.test(project) ||
        readFileSync(join(root, 'infrastructure/observability/.env.project'), 'utf8').trim() !== project
      )
        throw Error('Project mismatch');
      const factory = createRequire(import.meta.url)(
        join(root, 'infrastructure/observability/node/runtime.cjs'),
      );
      const n = Number(process.env.SHOP_OTEL_SAMPLE_RATE ?? 1);
      return factory(
        service,
        version,
        environment,
        Number.isFinite(n) ? Math.max(0, Math.min(1, n)) : 1,
        Math.max(5000, Math.min(60000, Number(process.env.SHOP_OTEL_INTERVAL_MS) || 10000)),
      ) as Runtime;
    },
  ) {
    if (!enabled || this.runtime) return;
    try {
      this.runtime = load();
    } catch {
      console.warn('OpenTelemetry unavailable. Run npm run obs:install. ShopSphere continues without OTLP.');
    }
  }
  span(name: string, kind: number, attrs: Labels = {}, parent = storage.getStore(), elapsed?: number) {
    if (!this.runtime || (kind === 2 && !parent)) return;
    try {
      const raw = this.runtime.start(name, kind, attrs, validParent(parent), elapsed);
      let ended = false;
      return {
        header: raw.header,
        run: <T>(fn: () => T) => storage.run(raw.header, fn),
        finish: (failed = false, operation?: string, extra?: Labels) => {
          if (ended) return;
          ended = true;
          try {
            raw.finish(failed, operation, extra);
          } catch {
            /* fail open */
          }
        },
      };
    } catch {
      return;
    }
  }
  async job<T>(
    queue: string,
    header: string | undefined,
    correlation: string,
    attempt: number,
    fn: () => Promise<T>,
  ) {
    const span = this.span(
      'consume ' + queue,
      4,
      { 'messaging.destination.name': queue, 'sentinel.correlation_id': correlation, 'job.attempt': attempt },
      header ?? '',
    );
    if (!span) return fn();
    try {
      const result = await span.run(fn);
      span.finish();
      return result;
    } catch (err) {
      span.finish(true);
      throw err;
    }
  }
  requests(delta: number) {
    this.active += delta;
    this.metric('gauge', 'active_requests', {}, this.active);
  }
  metric(kind: Instrument, name: string, labels: Labels, value: number) {
    if (!this.runtime || !allowed.test(name) || !Number.isFinite(value)) return;
    try {
      const safe: Labels = {};
      for (const [k, v] of Object.entries(labels))
        if (
          /^(route|method|op|queue|state|collection|outcome|result|status)$/.test(k) &&
          /^[\w:/.*-]{1,100}$/.test(String(v))
        )
          safe[k] =
            k === 'route' && /(?:^|\/)(?:\d+|[a-f\d]{24}|[a-f\d-]{36})(?:$|\/)/i.test(String(v))
              ? 'unmatched'
              : String(v);
      this.runtime.record(
        kind,
        'shop_' + name.replace(/_total$/, '').replace(/_ms$/, '_seconds'),
        kind === 'duration' ? value / 1000 : value,
        safe,
      );
    } catch {
      /* independent of business operations */
    }
  }
  async close() {
    const r = this.runtime;
    this.runtime = undefined;
    try {
      await r?.close();
    } catch {
      /* exporter offline */
    }
  }
}
export const observer = new Observer();
