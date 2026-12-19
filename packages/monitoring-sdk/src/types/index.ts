/**
 * Public types for the Sentinel SDK and the telemetry wire format (schema version 1).
 * The Sentinel ingestion API validates exactly this shape.
 */

export type ServiceEnvironment = 'development' | 'staging' | 'production' | 'test';
export type LogLevel = 'debug' | 'info' | 'warn' | 'error';

export interface SentinelConfig {
  /** Sentinel project id (24-char hex) this service reports to. */
  projectId: string;
  /** Project ingestion key (`snt_...`). Server-side only: never ship it to a browser. */
  apiKey: string;
  /** Sentinel API base, e.g. http://127.0.0.1:4000 (the SDK appends /api/v1/telemetry/...). */
  endpoint: string;
  /** Logical service name, e.g. "product-service". */
  serviceName: string;
  serviceVersion?: string;
  environment?: ServiceEnvironment;
  /** Turns the SDK into a no-op when false. Default true. */
  enabled?: boolean;
  /** Process metrics sampling interval. Default 5000 ms. */
  systemIntervalMs?: number;
  /** How often buffered telemetry is sent. Default 10000 ms. */
  flushIntervalMs?: number;
  /** Heartbeat interval. Default 15000 ms. */
  heartbeatIntervalMs?: number;
  /** Maximum events per batch request. Default 500. */
  maxBatchSize?: number;
  /** Maximum buffered events; beyond this new events are dropped and counted. Default 5000. */
  maxQueueSize?: number;
  /** Per-request timeout for telemetry calls. Default 5000 ms. */
  requestTimeoutMs?: number;
  /** Retries per batch before it is dropped. Default 5. */
  maxRetries?: number;
  /** Gzip request bodies larger than 8 KB. Default true. */
  compression?: boolean;
  /** Fraction (0-1) of requests recorded as request-journey spans. Default 1. Metrics always see every request. */
  spanSampleRate?: number;
  /** Database operations slower than this are counted as slow. Default 200 ms. */
  slowDbMs?: number;
  /** Paths excluded from business metrics (exact or prefix ending with *). Default health/readiness/metrics probes. */
  ignorePaths?: string[];
  /** Maximum distinct routes tracked per window; extra routes are folded into "[other]". Default 200. */
  maxRoutes?: number;
  /** Forward logs at or above this level when using sentinel.log(). Default 'warn'. */
  logLevel?: LogLevel;
  /** Optional diagnostic hook for SDK-internal problems (never throws into the app). */
  onDiagnostic?: (message: string, detail?: Record<string, unknown>) => void;
}

export type ResolvedConfig = Required<Omit<SentinelConfig, 'onDiagnostic' | 'serviceVersion'>> & {
  serviceVersion: string;
  onDiagnostic?: SentinelConfig['onDiagnostic'];
};

export type ConnectionState =
  'disabled' | 'connecting' | 'connected' | 'degraded' | 'offline' | 'unauthorized';

export interface SdkStatus extends SdkCounters {
  state: ConnectionState;
  enabled: boolean;
  registered: boolean;
  lastSuccessAt: string | null;
  lastError: string | null;
  buffered: number;
  sentEvents: number;
  sentBatches: number;
  droppedEvents: number;
  failedBatches: number;
  retries: number;
}

/** Correlation context for one unit of work (request or job). */
export interface TelemetryContext {
  traceId?: string;
  spanId?: string;
  correlationId?: string;
  requestId?: string;
  parentRequestId?: string;
}

// ---- Wire format -------------------------------------------------------------

export interface ServiceIdentity {
  name: string;
  version: string;
  environment: ServiceEnvironment;
  instanceId: string;
  hostname: string;
  pid: number;
  runtime: string;
  startedAt: string;
}

/** Latency histogram: sparse [bucketIndex, count] pairs over the fixed bucket bounds in metrics/histogram. */
export type HistogramData = Array<[number, number]>;

export interface LatencySummary {
  count: number;
  sumMs: number;
  minMs: number;
  maxMs: number;
  p50: number;
  p95: number;
  p99: number;
  hist: HistogramData;
}

export interface SystemEvent {
  type: 'system';
  id: string;
  ts: string;
  /** Process CPU (user + system) as % of one core over the sampling interval; can exceed 100 on multi-core. */
  cpuPercent: number;
  rssBytes: number;
  heapUsedBytes: number;
  heapTotalBytes: number;
  externalBytes: number;
  eventLoopDelayMs: { p50: number; p99: number; max: number };
  uptimeSec: number;
  activeRequests: number;
}

export interface HttpRouteStats extends LatencySummary {
  method: string;
  route: string;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  aborted: number;
}

export interface HttpEvent {
  type: 'http';
  id: string;
  ts: string;
  windowSec: number;
  routes: HttpRouteStats[];
}

export interface DbOperationStats extends LatencySummary {
  collection: string;
  operation: string;
  errors: number;
  slow: number;
}

export interface DbEvent {
  type: 'db';
  id: string;
  ts: string;
  windowSec: number;
  system: string;
  connection: { state: 'connected' | 'connecting' | 'disconnected' | 'unknown'; poolSize?: number };
  operations: DbOperationStats[];
}

export interface CacheEvent {
  type: 'cache';
  id: string;
  ts: string;
  windowSec: number;
  system: string;
  hits: number;
  misses: number;
  errors: number;
  connection: { state: 'connected' | 'connecting' | 'disconnected' | 'unknown' };
  commands: LatencySummary;
}

export interface QueueSnapshot {
  name: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  oldestWaitingAgeMs: number | null;
}

export interface JobStats extends LatencySummary {
  queue: string;
  completed: number;
  failed: number;
  retried: number;
}

export interface QueueEvent {
  type: 'queue';
  id: string;
  ts: string;
  windowSec: number;
  queues: QueueSnapshot[];
  jobs: JobStats[];
}

export interface ErrorEvent {
  type: 'error';
  id: string;
  ts: string;
  errorClass: string;
  name: string;
  message: string;
  status?: number;
  method?: string;
  route?: string;
  requestId?: string;
  traceId?: string;
  spanId?: string;
  correlationId?: string;
}

export interface LogEvent {
  type: 'log';
  id: string;
  ts: string;
  level: LogLevel;
  message: string;
  fields?: Record<string, string | number | boolean | null>;
  requestId?: string;
  traceId?: string;
  spanId?: string;
  correlationId?: string;
}

export interface SpanEvent {
  type: 'span';
  id: string;
  ts: string;
  kind: 'http' | 'job';
  name: string;
  method?: string;
  status: number;
  outcome: 'ok' | 'error';
  durationMs: number;
  correlationId: string;
  requestId?: string;
  parentRequestId?: string;
}

export type TelemetryEvent =
  SystemEvent | HttpEvent | DbEvent | CacheEvent | QueueEvent | ErrorEvent | LogEvent | SpanEvent;

export interface SdkCounters {
  capacity?: number;
  overflow?: number;
  lastDelivery?: string | null;
  retrying?: boolean;
  lastDrop?: string | null;
  lastCause?: string;
  recentDrops?: number;
  probe?: { at: string; ok: boolean; ms: number };
  droppedEvents: number;
  failedBatches: number;
  retries: number;
  buffered: number;
}

export interface TelemetryBatch {
  schemaVersion: 1;
  batchId: string;
  sentAt: string;
  sdk: { name: string; version: string; counters: SdkCounters };
  service: ServiceIdentity;
  events: TelemetryEvent[];
}

export interface HeartbeatPayload {
  schemaVersion: 1;
  sentAt: string;
  sdk: { name: string; version: string; counters: SdkCounters };
  service: ServiceIdentity;
  activeRequests: number;
  uptimeSec: number;
}
