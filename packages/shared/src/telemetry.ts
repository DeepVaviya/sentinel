import { z } from 'zod';

/**
 * Phase 3 live monitoring: the telemetry wire format sent by @sentinel-ai/sdk (schema version 1),
 * the live-monitoring DTOs returned to the dashboard, and the constants both sides share.
 * Live data and simulation data never share a collection, endpoint or socket event.
 */

/* --------------------------------------------------------------- constants */

export const LIVE_ENVIRONMENTS = ['development', 'staging', 'production', 'test'] as const;
export type LiveEnvironment = (typeof LIVE_ENVIRONMENTS)[number];

export const LIVE_RANGES = ['5m', '15m', '1h', '6h', '24h'] as const;
export type LiveRange = (typeof LIVE_RANGES)[number];
export const LIVE_RANGE_MS: Record<LiveRange, number> = {
  '5m': 5 * 60_000,
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
};

export const SERVICE_STATUSES = ['HEALTHY', 'DEGRADED', 'OFFLINE', 'UNKNOWN'] as const;
export type ServiceStatus = (typeof SERVICE_STATUSES)[number];

export const LIVE_RULES = [
  'heartbeat_stopped',
  'cpu_sustained',
  'memory_sustained',
  'error_rate',
  'slow_api',
  'slow_db',
  'queue_backlog',
] as const;
export type LiveRule = (typeof LIVE_RULES)[number];

export const LIVE_RULE_LABELS: Record<LiveRule, string> = {
  heartbeat_stopped: 'Heartbeat stopped',
  cpu_sustained: 'Sustained high CPU',
  memory_sustained: 'Sustained high memory',
  error_rate: 'High error rate',
  slow_api: 'Slow API responses',
  slow_db: 'Slow database operations',
  queue_backlog: 'Growing queue backlog',
};

/**
 * Latency histogram buckets. MUST match packages/monitoring-sdk/src/metrics/histogram.ts:
 * bucket i covers (BOUNDS[i-1], BOUNDS[i]] ms with BOUNDS[i] = 0.25 * 1.25^i, 60 buckets.
 */
export const HISTOGRAM_BASE_MS = 0.25;
export const HISTOGRAM_GROWTH = 1.25;
export const HISTOGRAM_BUCKETS = 60;
export const HISTOGRAM_BOUNDS: readonly number[] = Array.from(
  { length: HISTOGRAM_BUCKETS },
  (_, i) => Math.round(HISTOGRAM_BASE_MS * HISTOGRAM_GROWTH ** i * 1000) / 1000,
);

/** Percentile (0-1) from bucket counts: the upper bound of the rank's bucket, clamped to the observed max. */
export function histogramPercentile(counts: ArrayLike<number>, p: number, maxMs = Infinity): number {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i] ?? 0;
  if (!total) return 0;
  const rank = Math.max(1, Math.ceil(p * total));
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i] ?? 0;
    if (seen >= rank) return Math.round(Math.min(HISTOGRAM_BOUNDS[i] ?? maxMs, maxMs) * 100) / 100;
  }
  return Math.round(Math.min(HISTOGRAM_BOUNDS[HISTOGRAM_BUCKETS - 1]!, maxMs) * 100) / 100;
}

/* ------------------------------------------------------------- wire format */

const name = (max = 120) => z.string().min(1).max(max);
const count = z.number().int().min(0).max(1e9);
const ms = z.number().min(0).max(86_400_000);
const iso = z.iso.datetime({ offset: true });
const shortId = z.string().regex(/^[A-Za-z0-9._:-]{1,100}$/);

const histogram = z
  .array(
    z.tuple([
      z
        .number()
        .int()
        .min(0)
        .max(HISTOGRAM_BUCKETS - 1),
      count,
    ]),
  )
  .max(HISTOGRAM_BUCKETS);

const latency = {
  count,
  sumMs: z.number().min(0).max(1e13),
  minMs: ms,
  maxMs: ms,
  p50: ms,
  p95: ms,
  p99: ms,
  hist: histogram,
};

const base = { id: z.uuid(), ts: iso };

export const serviceIdentitySchema = z.object({
  name: z.string().regex(/^[a-z0-9][a-z0-9._-]{0,63}$/i),
  version: z.string().max(40),
  environment: z.enum(LIVE_ENVIRONMENTS),
  instanceId: z.uuid(),
  hostname: z.string().max(100),
  pid: z.number().int().min(0),
  runtime: z.string().max(60),
  startedAt: iso,
});

const sdkInfo = z.object({
  name: z.string().max(60),
  version: z.string().max(40),
  counters: z.object({
    droppedEvents: count,
    failedBatches: count,
    retries: count,
    buffered: count,
    capacity: count.optional(),
    overflow: count.optional(),
    retrying: z.boolean().optional(),
    lastDelivery: iso.nullish(),
    lastDrop: iso.nullish(),
    lastCause: z
      .enum([
        'queue full',
        'delivery failed',
        'key rejected',
        'shutdown',
        'rejected events',
        'queue cardinality',
      ])
      .optional(),
    recentDrops: count.optional(),
    probe: z.object({ at: iso, ok: z.boolean(), ms: z.number().nonnegative().finite() }).optional(),
  }),
});

const connState = z.enum(['connected', 'connecting', 'disconnected', 'unknown']);

export const systemEventSchema = z.object({
  ...base,
  type: z.literal('system'),
  cpuPercent: z.number().min(0).max(10_000),
  rssBytes: count.max(1e13),
  heapUsedBytes: count.max(1e13),
  heapTotalBytes: count.max(1e13),
  externalBytes: count.max(1e13),
  eventLoopDelayMs: z.object({ p50: ms, p99: ms, max: ms }),
  uptimeSec: count,
  activeRequests: count,
});

export const httpEventSchema = z.object({
  ...base,
  type: z.literal('http'),
  windowSec: z.number().min(0).max(3600),
  routes: z
    .array(
      z.object({
        ...latency,
        method: z.string().regex(/^[A-Z]{3,10}$/),
        route: name(200),
        status2xx: count,
        status3xx: count,
        status4xx: count,
        status5xx: count,
        aborted: count,
      }),
    )
    .max(1000),
});

export const dbEventSchema = z.object({
  ...base,
  type: z.literal('db'),
  windowSec: z.number().min(0).max(3600),
  system: name(40),
  connection: z.object({ state: connState, poolSize: count.optional() }),
  operations: z
    .array(z.object({ ...latency, collection: name(120), operation: name(60), errors: count, slow: count }))
    .max(1000),
});

export const cacheEventSchema = z.object({
  ...base,
  type: z.literal('cache'),
  windowSec: z.number().min(0).max(3600),
  system: name(40),
  hits: count,
  misses: count,
  errors: count,
  connection: z.object({ state: connState }),
  commands: z.object(latency),
});

export const queueEventSchema = z.object({
  ...base,
  type: z.literal('queue'),
  windowSec: z.number().min(0).max(3600),
  queues: z
    .array(
      z.object({
        name: name(80),
        waiting: count,
        active: count,
        delayed: count,
        failed: count,
        completed: count,
        oldestWaitingAgeMs: z.number().min(0).nullable(),
      }),
    )
    .max(100),
  jobs: z
    .array(z.object({ ...latency, queue: name(80), completed: count, failed: count, retried: count }))
    .max(100),
});

export const errorEventSchema = z.object({
  ...base,
  type: z.literal('error'),
  errorClass: name(80),
  name: name(80),
  message: z.string().max(500),
  status: z.number().int().min(100).max(599).optional(),
  method: z.string().max(10).optional(),
  route: z.string().max(200).optional(),
  requestId: shortId.optional(),
  traceId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional(),
  spanId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  correlationId: shortId.optional(),
});

export const logEventSchema = z.object({
  ...base,
  type: z.literal('log'),
  level: z.enum(['debug', 'info', 'warn', 'error']),
  message: z.string().max(500),
  fields: z
    .record(z.string().max(40), z.union([z.string().max(200), z.number(), z.boolean(), z.null()]))
    .optional(),
  requestId: shortId.optional(),
  traceId: z
    .string()
    .regex(/^[0-9a-f]{32}$/)
    .optional(),
  spanId: z
    .string()
    .regex(/^[0-9a-f]{16}$/)
    .optional(),
  correlationId: shortId.optional(),
});

export const spanEventSchema = z.object({
  ...base,
  type: z.literal('span'),
  kind: z.enum(['http', 'job']),
  name: name(200),
  method: z.string().max(10).optional(),
  status: z.number().int().min(0).max(999),
  outcome: z.enum(['ok', 'error']),
  durationMs: ms,
  correlationId: shortId,
  requestId: shortId.optional(),
  parentRequestId: shortId.optional(),
});

export const telemetryEventSchema = z.discriminatedUnion('type', [
  systemEventSchema,
  httpEventSchema,
  dbEventSchema,
  cacheEventSchema,
  queueEventSchema,
  errorEventSchema,
  logEventSchema,
  spanEventSchema,
]);
export type TelemetryEventInput = z.infer<typeof telemetryEventSchema>;

export const MAX_EVENTS_PER_BATCH = 1000;

export const telemetryBatchSchema = z.object({
  schemaVersion: z.literal(1),
  batchId: z.uuid(),
  sentAt: iso,
  sdk: sdkInfo,
  service: serviceIdentitySchema,
  events: z.array(telemetryEventSchema).max(MAX_EVENTS_PER_BATCH),
});
export type TelemetryBatchInput = z.infer<typeof telemetryBatchSchema>;

export const telemetryRegisterSchema = z.object({
  schemaVersion: z.literal(1),
  sentAt: iso,
  sdk: sdkInfo,
  service: serviceIdentitySchema,
});
export type TelemetryRegisterInput = z.infer<typeof telemetryRegisterSchema>;

export const heartbeatSchema = telemetryRegisterSchema.extend({ activeRequests: count, uptimeSec: count });
export type HeartbeatInput = z.infer<typeof heartbeatSchema>;

/* -------------------------------------------------------- dashboard inputs */

export const liveQuerySchema = z.object({
  projectId: z.string().regex(/^[a-f\d]{24}$/i, 'projectId must be a project id'),
  environment: z.enum(LIVE_ENVIRONMENTS).optional(),
  range: z.enum(LIVE_RANGES).default('15m'),
  service: z.string().max(64).optional(),
});
export type LiveQuery = z.infer<typeof liveQuerySchema>;

export const ingestionKeyCreateSchema = z.object({ name: z.string().trim().min(2).max(60) });
export type IngestionKeyCreateInput = z.infer<typeof ingestionKeyCreateSchema>;

/* ------------------------------------------------------------------- DTOs */

export interface IngestionKeyDTO {
  id: string;
  projectId: string;
  name: string;
  /** e.g. snt_3fa9c1d2_••••••••k2Qx: never the full key. */
  masked: string;
  createdAt: string;
  createdByName: string;
  lastUsedAt: string | null;
  revokedAt: string | null;
}

/** Returned once on create/rotate. The full key is never retrievable again. */
export interface IngestionKeySecretDTO {
  key: IngestionKeyDTO;
  apiKey: string;
}

export interface LiveSeriesPoint {
  ts: string;
  value: number | null;
}

export interface ServiceInstanceDTO {
  instanceId: string;
  hostname: string;
  pid: number;
  runtime: string;
  version: string;
  startedAt: string;
  lastSeenAt: string;
  online: boolean;
  system: {
    at: string;
    cpuPercent: number;
    rssBytes: number;
    heapUsedBytes: number;
    heapTotalBytes: number;
    externalBytes: number;
    eventLoopP99Ms: number;
    uptimeSec: number;
    activeRequests: number;
  } | null;
}

export interface MonitoredServiceDTO {
  id: string;
  name: string;
  environment: LiveEnvironment;
  version: string;
  status: ServiceStatus;
  statusReason: string;
  assessment?: LiveAssessment;
  statusChangedAt: string | null;
  firstSeenAt: string;
  lastHeartbeatAt: string | null;
  lastTelemetryAt: string | null;
  sdk: {
    name: string;
    version: string;
    droppedEvents: number;
    failedBatches: number;
    retries: number;
    buffered: number;
    capacity: number | null;
    overflow: number;
    retrying: boolean;
    lastDelivery: string | null;
    lastDrop: string | null;
    lastCause: string | null;
    recentDrops: number;
    historicalDrops: number;
  };
  instances: ServiceInstanceDTO[];
  db: { state: string; poolSize: number | null } | null;
  cache: { state: string } | null;
  window: { requests: number; rps: number; avgMs: number; p95Ms: number; errorRatePct: number };
}

export interface LiveLatency {
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface LiveOverviewDTO {
  source: 'LIVE';
  range: LiveRange;
  environment: LiveEnvironment | null;
  environments: LiveEnvironment[];
  generatedAt: string;
  lastTelemetryAt: string | null;
  services: { total: number; byStatus: Record<ServiceStatus, number>; instances: number };
  traffic: {
    requests: number;
    rps: number;
    errors5xx: number;
    errors4xx: number;
    errorRatePct: number;
  } & LiveLatency;
  system: {
    cpuAvgPct: number | null;
    cpuMaxPct: number | null;
    rssTotalBytes: number | null;
    heapUsedTotalBytes: number | null;
  };
  db: { operations: number; avgMs: number; p95Ms: number; errors: number; slow: number };
  cache: { hits: number; misses: number; hitRatioPct: number | null };
  queues: { waiting: number; active: number; failed: number };
  sdk: { droppedEvents: number; failedBatches: number; retries: number };
  openIncidents: number;
  series: {
    stepSec: number;
    rps: LiveSeriesPoint[];
    p95Ms: LiveSeriesPoint[];
    errorRatePct: LiveSeriesPoint[];
    cpuPct: LiveSeriesPoint[];
    rssMb: LiveSeriesPoint[];
  };
}

export interface EndpointStatsDTO {
  service: string;
  method: string;
  route: string;
  requests: number;
  rps: number;
  status2xx: number;
  status3xx: number;
  status4xx: number;
  status5xx: number;
  aborted: number;
  errorRatePct: number;
  avgMs: number;
  p50Ms: number;
  p95Ms: number;
  p99Ms: number;
  maxMs: number;
}

export interface LiveEndpointsDTO {
  source: 'LIVE';
  range: LiveRange;
  endpoints: EndpointStatsDTO[];
  slowest: EndpointStatsDTO[];
  busiest: EndpointStatsDTO[];
  series: {
    stepSec: number;
    rps: LiveSeriesPoint[];
    p50Ms: LiveSeriesPoint[];
    p95Ms: LiveSeriesPoint[];
    p99Ms: LiveSeriesPoint[];
    errors4xx: LiveSeriesPoint[];
    errors5xx: LiveSeriesPoint[];
  };
}

export interface LiveMetricsDTO {
  source: 'LIVE';
  range: LiveRange;
  stepSec: number;
  services: Array<{
    service: string;
    cpuPct: LiveSeriesPoint[];
    rssMb: LiveSeriesPoint[];
    heapUsedMb: LiveSeriesPoint[];
    eventLoopP99Ms: LiveSeriesPoint[];
  }>;
}

export interface DbOperationDTO {
  service: string;
  collection: string;
  operation: string;
  count: number;
  errors: number;
  slow: number;
  avgMs: number;
  p95Ms: number;
  maxMs: number;
}

export interface LiveDatabaseDTO {
  source: 'LIVE';
  range: LiveRange;
  totals: { operations: number; errors: number; slow: number; avgMs: number; p95Ms: number };
  operations: DbOperationDTO[];
  connections: Array<{ service: string; state: string; poolSize: number | null }>;
  series: { stepSec: number; ops: LiveSeriesPoint[]; avgMs: LiveSeriesPoint[]; p95Ms: LiveSeriesPoint[] };
}

export interface LiveCacheDTO {
  source: 'LIVE';
  range: LiveRange;
  totals: {
    hits: number;
    misses: number;
    hitRatioPct: number | null;
    errors: number;
    commands: number;
    avgMs: number;
    p95Ms: number;
  };
  services: Array<{
    service: string;
    hits: number;
    misses: number;
    hitRatioPct: number | null;
    state: string;
  }>;
  series: { stepSec: number; hitRatioPct: LiveSeriesPoint[]; commandP95Ms: LiveSeriesPoint[] };
}

export interface QueueStatsDTO {
  name: string;
  service: string;
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  oldestWaitingAgeMs: number | null;
  observedAt: string | null;
  jobs: { completed: number; failed: number; retried: number; avgMs: number; p95Ms: number };
}

export interface LiveQueuesDTO {
  source: 'LIVE';
  range: LiveRange;
  queues: QueueStatsDTO[];
  series: { stepSec: number; backlog: Array<{ queue: string; points: LiveSeriesPoint[] }> };
}

export interface LiveErrorDTO {
  id: string;
  kind: 'error' | 'log';
  ts: string;
  service: string;
  instanceId: string;
  errorClass: string | null;
  name: string | null;
  level: string | null;
  message: string;
  status: number | null;
  method: string | null;
  route: string | null;
  requestId: string | null;
  correlationId: string | null;
  fields: Record<string, string | number | boolean | null> | null;
}

export interface LiveErrorsDTO {
  source: 'LIVE';
  range: LiveRange;
  total: number;
  groups: Array<{
    fingerprint: string;
    service: string;
    errorClass: string;
    message: string;
    count: number;
    lastSeenAt: string;
    route: string | null;
  }>;
  items: LiveErrorDTO[];
}

export interface RequestSpanDTO {
  id: string;
  ts: string;
  service: string;
  kind: 'http' | 'job';
  name: string;
  method: string | null;
  status: number;
  outcome: 'ok' | 'error';
  durationMs: number;
  requestId: string | null;
  parentRequestId: string | null;
}

export interface RequestJourneyDTO {
  source: 'LIVE';
  correlationId: string;
  startedAt: string | null;
  durationMs: number;
  services: string[];
  spans: RequestSpanDTO[];
  errors: LiveErrorDTO[];
}

export interface RecentJourneyDTO {
  correlationId: string;
  ts: string;
  name: string;
  method: string | null;
  status: number;
  durationMs: number;
  spans: number;
  outcome: 'ok' | 'error';
}

export interface LiveAssessment {
  at: string;
  engine: 'onnxruntime' | 'portable' | 'rules';
  label: 'Healthy' | 'Database slowdown' | 'CPU pressure' | 'Cache misses' | 'Unknown';
  reason: string;
  confidence?: number;
  inputs?: [number, number, number];
}

export interface IncidentAnalysis {
  state: 'pending' | 'complete' | 'limited';
  at: string;
  assessment?: LiveAssessment;
  causes: Array<{ target: string; evidence: string[]; action: string; priority: number }>;
  traceCount: number;
  note: string;
}

export interface LiveIncidentDTO {
  analysis?: IncidentAnalysis;
  id: string;
  projectId: string;
  source: 'LIVE';
  detectionMethod: 'RULE_BASED';
  rule: LiveRule;
  ruleLabel: string;
  service: string;
  environment: LiveEnvironment;
  subject: string | null;
  title: string;
  severity: 'warning' | 'critical';
  status: 'open' | 'resolved';
  openedAt: string;
  resolvedAt: string | null;
  threshold: number;
  unit: string;
  peakValue: number;
  lastValue: number;
  recovery?: { healthy: number; required: number; state: string; reason: string };
  evidence: Array<{ ts: string; value: number; samples: number }>;
  timeline: Array<{ ts: string; type: 'opened' | 'updated' | 'resolved'; message: string }>;
}

export const copilotQuestionSchema = z.object({
  projectId: liveQuerySchema.shape.projectId,
  question: z.string().trim().min(3).max(500),
  evidenceOnly: z.boolean().optional(),
}).strict();

export interface CopilotSource {
  id: number;
  kind: 'incident' | 'timeline' | 'traces' | 'logs' | 'hypothesis' | 'runbook' | 'docs';
  title: string;
  text: string;
}

export interface CopilotReply {
  incidentId: string;
  asOf: string;
  sources: CopilotSource[];
  highlight: CopilotSource;
  suggestion: { text: string; citations: number[]; model: string } | null;
  fallback?: 'disabled' | 'busy' | 'timeout' | 'unavailable' | 'unsupported';
}

export interface LiveThresholdsDTO {
  offlineAfterMs: number;
  evalIntervalMs: number;
  windowMs: number;
  degraded: { errorRatePct: number; p95Ms: number; cpuPct: number; minRequests: number };
  rules: {
    cpuPct: number;
    rssMb: number;
    errorRatePct: number;
    p95Ms: number;
    dbP95Ms: number;
    queueBacklog: number;
    minRequests: number;
    minDbOps: number;
    breachesToOpen: number;
    healthyToResolve: number;
    resolveRatio: number;
    cooldownMs: number;
  };
}

export interface LiveTelemetryNotice {
  projectId: string;
  environment: LiveEnvironment;
  service: string;
  at: string;
}

export interface LiveServiceNotice {
  projectId: string;
  environment: LiveEnvironment;
  service: string;
  status: ServiceStatus;
  reason: string;
}

export interface IntegrationVerifyDTO {
  project: { id: string; name: string };
  key: { name: string; masked: string };
  serverTime: string;
  services: Array<{
    name: string;
    environment: LiveEnvironment;
    status: ServiceStatus;
    lastHeartbeatAt: string | null;
    lastTelemetryAt: string | null;
    instances: number;
  }>;
}
