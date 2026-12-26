import { Schema, model, type HydratedDocumentFromSchema, type InferSchemaType } from 'mongoose';
import { LIVE_ENVIRONMENTS, LIVE_RULES, SERVICE_STATUSES } from '@sentinel/shared';

/**
 * Phase 3 live monitoring storage. Everything here comes from real SDK telemetry and is kept apart
 * from the simulation collections (MetricSample, Incident, ...).
 *
 * Retention (TTL on expireAt): raw spans, batch markers and 10 s rollups 24 h; 1 min rollups 7 d;
 * errors and logs 14 d. Registered services, ingestion keys and live incidents never expire.
 */

export const RAW_RETENTION_MS = 24 * 3_600_000;
export const ROLLUP_1M_RETENTION_MS = 7 * 24 * 3_600_000;
export const ERROR_RETENTION_MS = 14 * 24 * 3_600_000;

/* ------------------------------------------------------------ ingestion keys */

const ingestionKeySchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    name: { type: String, required: true, trim: true, maxlength: 60 },
    /** Public lookup part of the key (snt_<prefix>_<secret>). */
    prefix: { type: String, required: true },
    /** sha256 of the full key. The key itself is never stored. */
    hash: { type: String, required: true },
    last4: { type: String, required: true },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
    createdByName: { type: String, default: '' },
    lastUsedAt: { type: Date, default: null },
    revokedAt: { type: Date, default: null },
    revokedBy: { type: Schema.Types.ObjectId, ref: 'User', default: null },
  },
  { timestamps: true },
);
ingestionKeySchema.index({ prefix: 1 }, { unique: true });
ingestionKeySchema.index({ project: 1, createdAt: -1 });
export type IngestionKeyDoc = HydratedDocumentFromSchema<typeof ingestionKeySchema>;
export const IngestionKey = model('IngestionKey', ingestionKeySchema);

/* --------------------------------------------------------- monitored services */

const systemSnapshotSchema = new Schema(
  {
    at: Date,
    cpuPercent: Number,
    rssBytes: Number,
    heapUsedBytes: Number,
    heapTotalBytes: Number,
    externalBytes: Number,
    eventLoopP99Ms: Number,
    uptimeSec: Number,
    activeRequests: Number,
  },
  { _id: false },
);

const instanceSchema = new Schema(
  {
    instanceId: { type: String, required: true },
    hostname: String,
    pid: Number,
    runtime: String,
    version: String,
    startedAt: Date,
    lastSeenAt: Date,
    drops: Number,
    system: { type: systemSnapshotSchema, default: null },
  },
  { _id: false },
);

const monitoredServiceSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    project: { type: Schema.Types.ObjectId, ref: 'Project', required: true },
    environment: { type: String, enum: LIVE_ENVIRONMENTS, required: true },
    name: { type: String, required: true, maxlength: 64 },
    version: { type: String, default: '' },
    status: { type: String, enum: SERVICE_STATUSES, default: 'UNKNOWN' },
    statusReason: { type: String, default: 'Waiting for the first heartbeat' },
    assessment: Schema.Types.Mixed,
    statusChangedAt: { type: Date, default: null },
    firstSeenAt: { type: Date, required: true },
    lastHeartbeatAt: { type: Date, default: null },
    lastTelemetryAt: { type: Date, default: null },
    probe: { at: Date, ok: Boolean, ms: Number },
    sdk: {
      capacity: Number,
      overflow: Number,
      retrying: Boolean,
      lastDelivery: Date,
      lastDrop: Date,
      lastCause: String,
      recentDrops: Number,
      reportedAt: Date,
      instanceId: String,
      name: String,
      version: String,
      droppedEvents: { type: Number, default: 0 },
      failedBatches: { type: Number, default: 0 },
      retries: { type: Number, default: 0 },
      buffered: { type: Number, default: 0 },
    },
    instances: { type: [instanceSchema], default: [] },
    db: { state: String, poolSize: Number, at: Date },
    cache: { state: String, at: Date },
    queues: {
      type: [
        new Schema(
          {
            name: String,
            waiting: Number,
            active: Number,
            delayed: Number,
            failed: Number,
            completed: Number,
            oldestWaitingAgeMs: { type: Number, default: null },
            at: Date,
          },
          { _id: false },
        ),
      ],
      default: [],
    },
  },
  { timestamps: true },
);
monitoredServiceSchema.index({ project: 1, environment: 1, name: 1 }, { unique: true });
monitoredServiceSchema.index({ organization: 1 });
export type MonitoredServiceAttrs = InferSchemaType<typeof monitoredServiceSchema>;
export type MonitoredServiceDoc = HydratedDocumentFromSchema<typeof monitoredServiceSchema>;
export const MonitoredService = model('MonitoredService', monitoredServiceSchema);

/* ------------------------------------------------------------------ rollups */

/**
 * Pre-aggregated metrics per (service, kind, key) and time bucket at two resolutions.
 * kind: http (key "METHOD route" or "_total"), db ("collection.operation" or "_total"),
 * cache ("_total"), job (queue name), queue (queue name, gauges), system ("_total").
 * c/sum/min/max/h describe latency (h = histogram bucket counts "b<index>"); v holds counters; g last-value
 * gauges; m maxima.
 */
const metricRollupSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, required: true },
    project: { type: Schema.Types.ObjectId, required: true },
    environment: { type: String, required: true },
    service: { type: String, required: true },
    kind: { type: String, required: true, enum: ['http', 'db', 'cache', 'job', 'queue', 'system'] },
    key: { type: String, required: true },
    res: { type: String, required: true, enum: ['10s', '1m'] },
    bucket: { type: Date, required: true },
    expireAt: { type: Date, required: true },
    // No defaults: rollups are written only with $inc/$min/$max upserts (defaults would conflict).
    c: Number,
    sum: Number,
    min: Number,
    max: Number,
    h: Schema.Types.Mixed,
    v: Schema.Types.Mixed,
    /** gauges: last value in the bucket */
    g: Schema.Types.Mixed,
    /** maxima in the bucket */
    m: Schema.Types.Mixed,
  },
  { versionKey: false, minimize: false },
);
metricRollupSchema.index(
  { project: 1, environment: 1, service: 1, kind: 1, key: 1, res: 1, bucket: 1 },
  { unique: true, name: 'rollup_identity' },
);
metricRollupSchema.index({ project: 1, res: 1, kind: 1, bucket: -1 }, { name: 'rollup_range' });
metricRollupSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
export const MetricRollup = model('MetricRollup', metricRollupSchema);

/* ------------------------------------------------------------ errors & logs */

const telemetryErrorSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, required: true },
    project: { type: Schema.Types.ObjectId, required: true },
    environment: { type: String, required: true },
    service: { type: String, required: true },
    instanceId: { type: String, required: true },
    eventId: { type: String, required: true },
    kind: { type: String, enum: ['error', 'log'], required: true },
    ts: { type: Date, required: true },
    errorClass: { type: String, default: null },
    name: { type: String, default: null },
    level: { type: String, default: null },
    message: { type: String, default: '' },
    status: { type: Number, default: null },
    method: { type: String, default: null },
    route: { type: String, default: null },
    requestId: { type: String, default: null },
    traceId: String,
    spanId: String,
    correlationId: { type: String, default: null },
    fields: { type: Schema.Types.Mixed, default: null },
    fingerprint: { type: String, required: true },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);
telemetryErrorSchema.index({ project: 1, traceId: 1, ts: -1 }, { sparse: true });
telemetryErrorSchema.index({ project: 1, eventId: 1 }, { unique: true });
telemetryErrorSchema.index({ project: 1, environment: 1, ts: -1 });
telemetryErrorSchema.index(
  { project: 1, correlationId: 1 },
  { partialFilterExpression: { correlationId: { $type: 'string' } } },
);
telemetryErrorSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
export const TelemetryError = model('TelemetryError', telemetryErrorSchema);

/* ----------------------------------------------------- request journey spans */

const requestSpanSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, required: true },
    project: { type: Schema.Types.ObjectId, required: true },
    environment: { type: String, required: true },
    service: { type: String, required: true },
    eventId: { type: String, required: true },
    kind: { type: String, enum: ['http', 'job'], required: true },
    name: { type: String, required: true },
    method: { type: String, default: null },
    status: { type: Number, required: true },
    outcome: { type: String, enum: ['ok', 'error'], required: true },
    durationMs: { type: Number, required: true },
    ts: { type: Date, required: true },
    correlationId: { type: String, required: true },
    requestId: { type: String, default: null },
    parentRequestId: { type: String, default: null },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);
requestSpanSchema.index({ project: 1, eventId: 1 }, { unique: true });
requestSpanSchema.index({ project: 1, correlationId: 1, ts: 1 });
requestSpanSchema.index({ project: 1, environment: 1, ts: -1 });
requestSpanSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
export const RequestSpan = model('RequestSpan', requestSpanSchema);

/* ------------------------------------------------- batch de-duplication marker */

const telemetryBatchSchema = new Schema(
  {
    batchId: { type: String, required: true },
    project: { type: Schema.Types.ObjectId, required: true },
    service: { type: String, required: true },
    events: { type: Number, required: true },
    receivedAt: { type: Date, required: true },
    expireAt: { type: Date, required: true },
  },
  { versionKey: false },
);
telemetryBatchSchema.index({ project: 1, batchId: 1 }, { unique: true });
telemetryBatchSchema.index({ expireAt: 1 }, { expireAfterSeconds: 0 });
export const TelemetryBatch = model('TelemetryBatch', telemetryBatchSchema);

/* ------------------------------------------------------------ live incidents */

const liveIncidentSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, required: true },
    project: { type: Schema.Types.ObjectId, required: true },
    environment: { type: String, required: true },
    service: { type: String, required: true },
    rule: { type: String, enum: LIVE_RULES, required: true },
    /** Extra subject for rules that apply to a part of a service (queue name). */
    subject: { type: String, default: null },
    dedupeKey: { type: String, required: true },
    title: { type: String, required: true },
    severity: { type: String, enum: ['warning', 'critical'], required: true },
    status: { type: String, enum: ['open', 'resolved'], required: true, default: 'open' },
    source: { type: String, enum: ['LIVE'], default: 'LIVE' },
    detectionMethod: { type: String, enum: ['RULE_BASED'], default: 'RULE_BASED' },
    openedAt: { type: Date, required: true },
    resolvedAt: { type: Date, default: null },
    threshold: { type: Number, required: true },
    unit: { type: String, required: true },
    peakValue: { type: Number, required: true },
    lastValue: { type: Number, required: true },
    recovery: { healthy: Number, required: Number, state: String, reason: String, sampleAt: Date },
    contextSnapshot: Schema.Types.Mixed,
    analysis: Schema.Types.Mixed,
    analysisVersion: String,
    evidence: { type: [{ ts: Date, value: Number, samples: Number, _id: false }], default: [] },
    timeline: { type: [{ ts: Date, type: { type: String }, message: String, _id: false }], default: [] },
  },
  { timestamps: true },
);
liveIncidentSchema.index(
  { 'analysis.state': 1, openedAt: 1 },
  { partialFilterExpression: { 'analysis.state': 'pending' } },
);
liveIncidentSchema.index(
  { project: 1, dedupeKey: 1 },
  { unique: true, partialFilterExpression: { status: 'open' }, name: 'one_open_live_incident_per_rule' },
);
liveIncidentSchema.index({ project: 1, openedAt: -1 });
liveIncidentSchema.index({ status: 1 });
export type LiveIncidentDoc = HydratedDocumentFromSchema<typeof liveIncidentSchema>;
export const LiveIncident = model('LiveIncident', liveIncidentSchema);
