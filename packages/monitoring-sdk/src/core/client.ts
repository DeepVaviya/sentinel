import { hostname } from 'node:os';
import { configFromEnv, resolveConfig } from '../config/index.js';
import { SystemCollector } from '../collectors/system.js';
import { CacheAggregator, DbAggregator, HttpAggregator, QueueAggregator } from '../metrics/aggregators.js';
import { HttpTransport, TransportError, withRetry } from '../transport/http-transport.js';
import type {
  ConnectionState,
  ErrorEvent,
  HeartbeatPayload,
  LogLevel,
  QueueSnapshot,
  ResolvedConfig,
  SdkCounters,
  SdkStatus,
  SentinelConfig,
  ServiceIdentity,
  SpanEvent,
  TelemetryBatch,
  TelemetryContext,
  TelemetryEvent,
} from '../types/index.js';
import { newId, nowIso, sanitizeMessage } from '../utils/index.js';
import { SDK_NAME, SDK_VERSION } from '../version.js';
import { getContext } from './context.js';

const LEVELS: Record<LogLevel, number> = { debug: 10, info: 20, warn: 30, error: 40 };

export interface ClientDeps {
  fetchImpl?: typeof fetch;
  /** Injectable sleep for retry tests. */
  sleep?: (ms: number) => Promise<void>;
  retryBaseMs?: number;
}

/**
 * One SDK client per process. Everything here is asynchronous and bounded: recording is an O(1)
 * in-memory update, network I/O happens on timers, failures never throw into the application.
 */
export class SentinelClient {
  readonly config: ResolvedConfig;
  readonly service: ServiceIdentity;
  readonly http: HttpAggregator;
  readonly db: DbAggregator;
  readonly cache: CacheAggregator;
  readonly queues: QueueAggregator;

  private readonly transport: HttpTransport | null;
  private system: SystemCollector | null = null;
  private queue: TelemetryEvent[] = [];
  // The unacknowledged prefix stays inside queue, including during backoff.
  private pending: { id: string; count: number; since: number } | null = null;
  private timers: NodeJS.Timeout[] = [];
  private inFlight: Promise<void> | null = null;
  private stopped = false;
  private stopping = false;
  private started = false;
  private state: ConnectionState;
  private registered = false;
  private lastSuccessAt: string | null = null;
  private lastError: string | null = null;
  private activeRequests = 0;
  private counters = { sentEvents: 0, sentBatches: 0, droppedEvents: 0, failedBatches: 0, retries: 0 };
  private readonly deps: ClientDeps;
  private overflow = 0;
  private lastDelivery: string | null = null;
  private retrying = false;
  private lastCause?: string;
  private lastDrop: string | null = null;
  private drops = new Map<number, number>();
  private probe?: SdkCounters['probe'];
  recordDbProbe(ok: boolean, ms: number) {
    if (this.enabled) this.probe = { at: nowIso(), ok, ms: Math.round(ms * 100) / 100 };
  }
  private drop(n: number, cause: string) {
    if (!n) return;
    this.counters.droppedEvents += n;
    this.lastCause = cause;
    this.lastDrop = nowIso();
    const sec = Math.floor(Date.now() / 1000);
    this.drops.set(sec, (this.drops.get(sec) ?? 0) + n);
    if (this.drops.size > 60) this.drops.delete(this.drops.keys().next().value!);
  }
  private diagnostics() {
    let recentDrops = 0;
    for (const [sec, n] of this.drops) if (sec > Math.floor(Date.now() / 1000) - 60) recentDrops += n;
    return {
      capacity: this.config.maxQueueSize,
      overflow: this.overflow,
      retrying: this.retrying || !!this.pending,
      lastDelivery: this.lastDelivery,
      lastDrop: this.lastDrop,
      lastCause: this.lastCause,
      recentDrops,
    };
  }

  constructor(config: SentinelConfig | ResolvedConfig, deps: ClientDeps = {}) {
    this.config = resolveConfig(config);
    this.deps = deps;
    this.state = this.config.enabled ? 'connecting' : 'disabled';
    this.service = {
      name: this.config.serviceName,
      version: this.config.serviceVersion,
      environment: this.config.environment,
      instanceId: newId(),
      hostname: hostname().slice(0, 100),
      pid: process.pid,
      runtime: `node ${process.version}`,
      startedAt: nowIso(),
    };
    this.http = new HttpAggregator(this.config.maxRoutes);
    this.db = new DbAggregator(this.config.slowDbMs);
    this.cache = new CacheAggregator();
    this.queues = new QueueAggregator();
    this.transport = this.config.enabled
      ? new HttpTransport({
          endpoint: this.config.endpoint,
          apiKey: this.config.apiKey,
          projectId: this.config.projectId,
          timeoutMs: this.config.requestTimeoutMs,
          compression: this.config.compression,
          userAgent: `${SDK_NAME}/${SDK_VERSION}`,
          fetchImpl: deps.fetchImpl,
        })
      : null;
  }

  get enabled() {
    return this.config.enabled && !this.stopped;
  }

  get version() {
    return SDK_VERSION;
  }

  /** Starts background collection, registration and heartbeats. Never blocks or throws. */
  start(): this {
    if (!this.config.enabled || this.started || this.stopped) return this;
    this.started = true;
    this.system = new SystemCollector();
    const every = (ms: number, fn: () => unknown) => {
      const t = setInterval(() => {
        try {
          void fn();
        } catch (err) {
          this.diag('timer task failed', err);
        }
      }, ms);
      t.unref();
      this.timers.push(t);
    };
    every(this.config.systemIntervalMs, () => this.collectSystem());
    every(this.config.flushIntervalMs, () => this.flush());
    every(this.config.heartbeatIntervalMs, () => this.heartbeat());
    void this.register();
    return this;
  }

  // ---- recording API (all O(1), never throw) ----------------------------------

  requestStarted() {
    this.activeRequests++;
  }

  requestFinished() {
    this.activeRequests = Math.max(0, this.activeRequests - 1);
  }

  get active() {
    return this.activeRequests;
  }

  recordHttp(method: string, route: string, status: number, durationMs: number, aborted = false) {
    if (!this.enabled) return;
    this.http.record(method.toUpperCase(), route, status, durationMs, aborted);
  }

  recordDb(collection: string, operation: string, durationMs: number, ok = true) {
    if (!this.enabled) return;
    this.db.record(collection, operation, durationMs, ok);
  }

  setDbConnection(state: 'connected' | 'connecting' | 'disconnected' | 'unknown', poolSize?: number) {
    this.db.connection = poolSize === undefined ? { state } : { state, poolSize };
  }

  recordCacheLookup(hit: boolean) {
    if (!this.enabled) return;
    this.cache.lookup(hit);
  }

  recordCacheCommand(durationMs: number, ok = true) {
    if (!this.enabled) return;
    this.cache.command(durationMs, ok);
  }

  recordCacheError() {
    if (!this.enabled) return;
    this.cache.error();
  }

  setCacheConnection(state: 'connected' | 'connecting' | 'disconnected' | 'unknown') {
    this.cache.connection = { state };
  }

  recordJob(
    queue: string,
    durationMs: number,
    outcome: 'completed' | 'failed',
    attemptsMade = 1,
    ctx?: TelemetryContext,
  ) {
    if (!this.enabled) return;
    this.queues.job(queue, durationMs, outcome, attemptsMade);
    if (ctx?.correlationId) {
      this.recordSpan({
        kind: 'job',
        name: queue,
        status: outcome === 'completed' ? 200 : 500,
        outcome: outcome === 'completed' ? 'ok' : 'error',
        durationMs,
        correlationId: ctx.correlationId,
        requestId: ctx.requestId,
        parentRequestId: ctx.parentRequestId,
      });
    }
  }

  recordQueueSnapshot(snapshot: QueueSnapshot) {
    if (!this.enabled) return;
    if (!this.queues.snapshot(snapshot)) this.drop(1, 'queue cardinality');
  }

  /** Error events carry a class, a sanitized message and request identifiers. Never bodies or stacks. */
  captureError(
    err: unknown,
    extra: TelemetryContext & Partial<Pick<ErrorEvent, 'status' | 'method' | 'route' | 'errorClass'>> = {},
  ) {
    if (!this.enabled) return;
    const e = err instanceof Error ? err : new Error(typeof err === 'string' ? err : 'Non-error thrown');
    const ctx = extra.traceId ? extra : getContext();
    this.enqueue({
      type: 'error',
      id: newId(),
      ts: nowIso(),
      errorClass: (extra.errorClass ?? (e as { code?: unknown }).code?.toString() ?? e.name).slice(0, 80),
      name: e.name.slice(0, 80),
      message: sanitizeMessage(e.message),
      status: extra.status,
      method: extra.method,
      route: extra.route,
      requestId: ctx?.requestId,
      traceId: ctx?.traceId,
      spanId: ctx?.spanId,
      correlationId: ctx?.correlationId,
    });
  }

  /** Structured log forwarding. Only messages at or above config.logLevel are sent; fields are primitive and sanitized. */
  log(level: LogLevel, message: string, fields?: Record<string, unknown>) {
    if (!this.enabled || LEVELS[level] < LEVELS[this.config.logLevel]) return;
    const ctx = getContext();
    let clean: Record<string, string | number | boolean | null> | undefined;
    if (fields) {
      clean = {};
      for (const [k, v] of Object.entries(fields).slice(0, 20)) {
        if (/pass|secret|token|key|auth|cookie|card|upi|email/i.test(k)) continue;
        if (typeof v === 'number' || typeof v === 'boolean' || v === null) clean[k.slice(0, 40)] = v;
        else if (typeof v === 'string') clean[k.slice(0, 40)] = sanitizeMessage(v, 120);
      }
    }
    this.enqueue({
      type: 'log',
      id: newId(),
      ts: nowIso(),
      level,
      message: sanitizeMessage(message),
      fields: clean,
      requestId: ctx?.requestId,
      traceId: ctx?.traceId,
      spanId: ctx?.spanId,
      correlationId: ctx?.correlationId,
    });
  }

  recordSpan(span: Omit<SpanEvent, 'type' | 'id' | 'ts'> & { ts?: string }) {
    if (!this.enabled) return;
    if (this.config.spanSampleRate < 1 && Math.random() >= this.config.spanSampleRate) return;
    this.enqueue({
      type: 'span',
      id: newId(),
      ts: span.ts ?? nowIso(),
      kind: span.kind,
      name: span.name,
      method: span.method,
      status: span.status,
      outcome: span.outcome,
      correlationId: span.correlationId,
      requestId: span.requestId,
      parentRequestId: span.parentRequestId,
      durationMs: Math.round(span.durationMs * 100) / 100,
    });
  }

  // ---- status -----------------------------------------------------------------

  status(): SdkStatus {
    return {
      state: this.state,
      enabled: this.config.enabled,
      registered: this.registered,
      lastSuccessAt: this.lastSuccessAt,
      lastError: this.lastError,
      buffered: this.queue.length,
      ...this.counters,
      ...this.diagnostics(),
    };
  }

  // ---- internals ----------------------------------------------------------------

  private sdkCounters(): SdkCounters {
    return {
      ...this.diagnostics(),
      probe: this.probe,
      droppedEvents: this.counters.droppedEvents,
      failedBatches: this.counters.failedBatches,
      retries: this.counters.retries,
      buffered: this.queue.length,
    };
  }

  private enqueue(ev: TelemetryEvent) {
    if (this.queue.length >= this.config.maxQueueSize) {
      this.overflow++;
      this.drop(1, 'queue full');
      return;
    }
    this.queue.push(ev);
  }

  private collectSystem() {
    if (!this.system || !this.enabled) return;
    this.enqueue(this.system.sample(this.activeRequests));
  }

  /** Moves the current aggregation windows into the send queue. */
  private drainAggregates() {
    for (const ev of [
      this.http.drain(),
      this.db.drain(this.db.connection.state !== 'unknown'),
      this.cache.drain(this.cache.connection.state !== 'unknown'),
      this.queues.drain(),
    ])
      if (ev) this.enqueue(ev);
  }

  private diag(message: string, err?: unknown) {
    try {
      this.config.onDiagnostic?.(message, err === undefined ? undefined : { error: sanitizeMessage(err) });
    } catch {
      /* diagnostics must never break the app */
    }
  }

  private onSuccess() {
    this.state = 'connected';
    this.lastSuccessAt = nowIso();
    this.lastError = null;
  }

  private onFailure(err: TransportError) {
    this.lastError = sanitizeMessage(err.message);
    if (err.status === 401 || err.status === 403) {
      if (this.state !== 'unauthorized')
        this.diag('Sentinel rejected the ingestion key; telemetry is paused', err);
      this.state = 'unauthorized';
      return;
    }
    // Recently successful -> degraded; otherwise offline.
    const recent =
      this.lastSuccessAt && Date.now() - Date.parse(this.lastSuccessAt) < this.config.heartbeatIntervalMs * 3;
    this.state = recent ? 'degraded' : 'offline';
  }

  private send<T>(path: string, body: unknown, retries: number): Promise<T> {
    if (!this.transport) return Promise.reject(new TransportError('disabled', null, true));
    const prepared = this.transport.prepare(body);
    return withRetry(async () => this.transport!.deliver<T>(path, await prepared), {
      maxRetries: retries,
      sleep: this.deps.sleep,
      baseMs: this.deps.retryBaseMs,
      isStopped: () => this.stopping || this.state === 'unauthorized',
      onRetry: () => {
        this.counters.retries++;
        if (path === '/batch') this.retrying = true;
      },
    });
  }

  private async register(attempt = 0): Promise<void> {
    if (!this.enabled || this.registered) return;
    try {
      await this.send(
        '/register',
        {
          schemaVersion: 1,
          sentAt: nowIso(),
          sdk: { name: SDK_NAME, version: SDK_VERSION, counters: this.sdkCounters() },
          service: this.service,
        },
        0,
      );
      this.registered = true;
      this.onSuccess();
    } catch (err) {
      this.onFailure(err as TransportError);
      if ((err as TransportError).permanent || this.stopped) return;
      // Heartbeats also register the service server-side, so this retry is best-effort.
      const t = setTimeout(() => void this.register(attempt + 1), Math.min(60_000, 2000 * 2 ** attempt));
      t.unref();
    }
  }

  async heartbeat(): Promise<void> {
    if (!this.enabled || this.state === 'unauthorized') return;
    const body: HeartbeatPayload = {
      schemaVersion: 1,
      sentAt: nowIso(),
      sdk: { name: SDK_NAME, version: SDK_VERSION, counters: this.sdkCounters() },
      service: this.service,
      activeRequests: this.activeRequests,
      uptimeSec: Math.round(process.uptime()),
    };
    try {
      await this.send('/heartbeat', body, 0);
      this.registered = true;
      this.onSuccess();
    } catch (err) {
      this.onFailure(err as TransportError);
    }
  }

  /**
   * Sends buffered telemetry. One batch request is in flight at a time; a batch keeps its batchId across
   * retries so the server can de-duplicate. A transient outage defers the same prefix to a later
   * flush. No timer, unbounded backlog or disk writes are added to the request path.
   */
  flush(opts: { retries?: number } = {}): Promise<void> {
    if (!this.config.enabled || this.stopped) return Promise.resolve();
    if (this.inFlight) return this.inFlight;
    try {
      this.drainAggregates();
    } catch (err) {
      this.diag('Aggregation failed', err);
      return Promise.resolve();
    }
    if (!this.queue.length || this.state === 'unauthorized') {
      if (this.state === 'unauthorized' && this.queue.length) {
        this.pending = null;
        this.retrying = false;
        this.drop(this.queue.length, 'key rejected');
        this.queue = [];
      }
      return Promise.resolve();
    }
    const retries = opts.retries ?? this.config.maxRetries;
    this.inFlight = (async () => {
      try {
        // Send only what was buffered when this flush started; events recorded meanwhile wait for the
        // next interval (otherwise a busy service would send tiny batches back to back).
        let remaining = this.queue.length;
        while (remaining > 0 && this.queue.length && this.state !== 'unauthorized') {
          const deferred = this.pending;
          const prefix = deferred ?? {
            id: newId(),
            count: Math.min(this.config.maxBatchSize, remaining),
            since: Date.now(),
          };
          const events = this.queue.slice(0, prefix.count);
          remaining -= prefix.count;
          if (deferred) this.counters.retries++;
          const batch: TelemetryBatch = {
            schemaVersion: 1,
            batchId: prefix.id,
            sentAt: nowIso(),
            sdk: {
              name: SDK_NAME,
              version: SDK_VERSION,
              counters: {
                ...this.sdkCounters(),
                buffered: this.queue.length - prefix.count,
                retrying: false,
              },
            },
            service: this.service,
            events,
          };
          try {
            // Once immediate retries are exhausted, probe once per flush instead of
            // starting another long backoff chain. Keep newer events behind this batch.
            const result = await this.send<{ data?: { rejected?: number } }>(
              '/batch',
              batch,
              deferred ? 0 : retries,
            );
            if (this.stopped) break;
            this.queue.splice(0, prefix.count);
            this.pending = null;
            this.retrying = false;
            this.lastDelivery = nowIso();
            const rejected = Math.min(events.length, Math.max(0, Number(result?.data?.rejected) || 0));
            this.drop(rejected, 'rejected events');
            this.counters.sentBatches++;
            this.counters.sentEvents += events.length - rejected;
            this.registered = true;
            this.onSuccess();
          } catch (err) {
            if (this.stopped) break;
            if (!deferred) this.counters.failedBatches++;
            this.retrying = false;
            this.onFailure(err as TransportError);
            // A separate age limit prevents a bad head batch from blocking the queue forever.
            const expired = Date.now() - prefix.since >= 15 * 60_000;
            if (
              err instanceof TransportError &&
              !err.permanent &&
              !expired &&
              !this.stopping &&
              retries > 0
            ) {
              this.pending = prefix;
              if (!deferred) this.diag('Telemetry batch retained for recovery', err);
            } else {
              this.pending = null;
              this.queue.splice(0, prefix.count);
              this.drop(events.length, expired ? 'retry window expired' : 'delivery failed');
              this.diag('Telemetry batch dropped', err);
            }
            break; // the rest waits for the next interval
          }
        }
      } finally {
        this.inFlight = null;
      }
    })();
    return this.inFlight;
  }

  /** Stops timers and sends what is buffered once (no retries, bounded by requestTimeoutMs). */
  async shutdown(): Promise<void> {
    if (this.stopped || this.stopping) return;
    this.stopping = true;
    for (const t of this.timers) clearInterval(t);
    this.timers = [];
    if (this.config.enabled && this.started) {
      try {
        // A batch may be waiting in backoff: give it at most one request timeout, then move on.
        if (this.inFlight) {
          let timer: NodeJS.Timeout | undefined;
          await Promise.race([
            this.inFlight.catch(() => undefined),
            new Promise<void>((r) => {
              timer = setTimeout(r, this.config.requestTimeoutMs);
              timer.unref();
            }),
          ]);
          clearTimeout(timer);
        }
        this.collectSystem();
        if (this.inFlight) {
          this.drainAggregates();
        } else {
          await this.flush({ retries: 0 });
        }
      } catch (err) {
        this.diag('final flush failed', err);
      }
    }
    this.drop(this.queue.length, 'shutdown');
    this.queue = [];
    this.pending = null;
    this.retrying = false;
    this.stopped = true;
    this.system?.stop();
    this.system = null;
    if (this.config.enabled) this.state = 'offline';
  }
}

/** Builds a client from explicit options merged over SENTINEL_* environment variables. */
export function createClient(options: Partial<SentinelConfig> = {}, deps?: ClientDeps): SentinelClient {
  const merged: Partial<SentinelConfig> = { ...configFromEnv(), ...stripUndefined(options) };
  return new SentinelClient(merged as SentinelConfig, deps);
}

function stripUndefined<T extends object>(o: T): Partial<T> {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== undefined)) as Partial<T>;
}
