import { createHash } from 'node:crypto';
import { Types, type AnyBulkWriteOperation } from 'mongoose';
import {
  HISTOGRAM_BUCKETS,
  type HeartbeatInput,
  type TelemetryBatchInput,
  type TelemetryEventInput,
  type TelemetryRegisterInput,
} from '@sentinel/shared';
import type { Logger } from '../../config/logger.js';
import {
  ERROR_RETENTION_MS,
  MetricRollup,
  MonitoredService,
  RAW_RETENTION_MS,
  ROLLUP_1M_RETENTION_MS,
  RequestSpan,
  TelemetryBatch,
  TelemetryError,
} from '../../models/index.js';
import { HttpError } from '../../utils/http-error.js';
import type { Realtime } from '../realtime.js';
import type { IngestionPrincipal } from './keys.service.js';
import { RES_MS, floorTo, type Resolution } from './rollup.js';

/** Events older than this or further in the future than MAX_SKEW are rejected (counted, not stored). */
const MAX_AGE_MS = 60 * 60_000;
const MAX_SKEW_MS = 5 * 60_000;
const STALE_INSTANCE_MS = 60 * 60_000;
const NOTICE_THROTTLE_MS = 2000;

type Service = TelemetryRegisterInput['service'];
type Sdk = TelemetryRegisterInput['sdk'];

interface Delta {
  c: number;
  sum: number;
  min?: number;
  max?: number;
  h?: Array<[number, number]>;
  v?: Record<string, number>;
  g?: Record<string, number | null>;
  m?: Record<string, number>;
}

/** Collects rollup increments in memory and writes them as one unordered bulkWrite. */
class RollupWriter {
  private ops = new Map<
    string,
    {
      filter: Record<string, unknown>;
      inc: Record<string, number>;
      min: Record<string, number>;
      max: Record<string, number>;
      set: Record<string, unknown>;
      expireAt: Date;
    }
  >();

  constructor(
    private readonly organization: Types.ObjectId,
    private readonly project: Types.ObjectId,
    private readonly environment: string,
    private readonly service: string,
  ) {}

  add(kind: string, key: string, tsMs: number, d: Delta) {
    for (const res of ['10s', '1m'] as Resolution[]) {
      const bucket = floorTo(tsMs, RES_MS[res]);
      const id = `${kind}|${key}|${res}|${bucket}`;
      let op = this.ops.get(id);
      if (!op) {
        op = {
          filter: {
            project: this.project,
            environment: this.environment,
            service: this.service,
            kind,
            key,
            res,
            bucket: new Date(bucket),
          },
          inc: {},
          min: {},
          max: {},
          set: {},
          expireAt: new Date(bucket + (res === '10s' ? RAW_RETENTION_MS : ROLLUP_1M_RETENTION_MS)),
        };
        this.ops.set(id, op);
      }
      const inc = (k: string, n: number) => {
        if (n) op!.inc[k] = (op!.inc[k] ?? 0) + n;
      };
      op.max['m.sampleAt'] = Math.max(op.max['m.sampleAt'] ?? 0, tsMs);
      inc('c', d.c);
      inc('sum', d.sum);
      if (d.c > 0 && d.min !== undefined) op.min.min = Math.min(op.min.min ?? Infinity, d.min);
      if (d.c > 0 && d.max !== undefined) op.max.max = Math.max(op.max.max ?? 0, d.max);
      for (const [i, n] of d.h ?? []) if (i >= 0 && i < HISTOGRAM_BUCKETS) inc(`h.b${i}`, n);
      for (const [k, n] of Object.entries(d.v ?? {})) inc(`v.${k}`, n);
      for (const [k, n] of Object.entries(d.m ?? {}))
        op.max[`m.${k}`] = Math.max(op.max[`m.${k}`] ?? -Infinity, n);
      for (const [k, n] of Object.entries(d.g ?? {})) op.set[`g.${k}`] = n;
    }
  }

  async flush() {
    if (!this.ops.size) return;
    const writes: AnyBulkWriteOperation[] = [...this.ops.values()].map((op) => {
      const update: Record<string, unknown> = {
        $setOnInsert: { organization: this.organization, expireAt: op.expireAt },
      };
      if (Object.keys(op.inc).length) update.$inc = op.inc;
      if (Object.keys(op.min).length) update.$min = op.min;
      if (Object.keys(op.max).length) update.$max = op.max;
      if (Object.keys(op.set).length) update.$set = op.set;
      return { updateOne: { filter: op.filter, update, upsert: true } };
    });
    await MetricRollup.bulkWrite(writes as never, { ordered: false });
  }
}

export function errorFingerprint(service: string, errorClass: string, route: string | null, message: string) {
  const normalized = message
    .replace(/\d+/g, '#')
    .replace(/[0-9a-f]{24}/gi, ':id')
    .slice(0, 120);
  return createHash('sha1')
    .update(`${service}|${errorClass}|${route ?? ''}|${normalized}`)
    .digest('hex')
    .slice(0, 16);
}

export interface IngestResult {
  accepted: number;
  rejected: number;
  duplicate: boolean;
}

/**
 * Turns validated SDK payloads into rollups, error/log records, journey spans and the service registry.
 * All writes are bulk operations; nothing here blocks on the dashboard.
 */
export class TelemetryIngestService {
  private lastNotice = new Map<string, number>();

  constructor(
    private readonly realtime: Realtime,
    private readonly logger: Logger,
    private readonly clock: () => number = Date.now,
  ) {}

  private checkSentAt(sentAt: string) {
    const t = Date.parse(sentAt);
    const now = this.clock();
    if (t < now - MAX_AGE_MS || t > now + MAX_SKEW_MS) {
      throw new HttpError(
        422,
        'TIMESTAMP_OUT_OF_RANGE',
        'sentAt is too far from the server clock; check the host time',
      );
    }
  }

  /** Upserts the service and its instance. Returns nothing; failures propagate to the caller. */
  private async touchService(
    p: IngestionPrincipal,
    svc: Service,
    sdk: Sdk,
    sentAt: string,
    kind: 'register' | 'heartbeat' | 'telemetry',
  ) {
    const now = new Date(this.clock());
    const filter = { project: new Types.ObjectId(p.projectId), environment: svc.environment, name: svc.name };
    const set: Record<string, unknown> = {
      version: svc.version,
      'sdk.name': sdk.name,
      'sdk.version': sdk.version,
    };
    if (kind === 'heartbeat' || kind === 'register') set.lastHeartbeatAt = now;
    if (kind === 'telemetry') set.lastTelemetryAt = now;
    const update = {
      $setOnInsert: {
        organization: new Types.ObjectId(p.organizationId),
        firstSeenAt: now,
        status: 'UNKNOWN',
        statusReason: 'Waiting for the status evaluator',
      },
      $set: set,
    };
    try {
      await MonitoredService.updateOne(filter, update, { upsert: true });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      await MonitoredService.updateOne(filter, update); // lost an upsert race: the document exists now
    }
    const { probe, ...counters } = sdk.counters;
    const reportedAt = new Date(sentAt);
    await MonitoredService.updateOne(
      {
        ...filter,
        $or: [{ 'sdk.reportedAt': { $exists: false } }, { 'sdk.reportedAt': { $lte: reportedAt } }],
      },
      {
        $set: {
          sdk: { name: sdk.name, version: sdk.version, ...counters, instanceId: svc.instanceId, reportedAt },
        },
      },
    );
    if (probe && Date.parse(probe.at) <= this.clock() + 1000) {
      const at = new Date(probe.at);
      await MonitoredService.updateOne(
        { ...filter, $or: [{ 'probe.at': { $exists: false } }, { 'probe.at': { $lt: at } }] },
        { $set: { probe: { ...probe, at } } },
      );
    }
    const instance = {
      drops: counters.droppedEvents,
      instanceId: svc.instanceId,
      hostname: svc.hostname,
      pid: svc.pid,
      runtime: svc.runtime,
      version: svc.version,
      startedAt: new Date(svc.startedAt),
      lastSeenAt: now,
    };
    const r = await MonitoredService.updateOne(
      { ...filter, 'instances.instanceId': svc.instanceId },
      {
        $max: { 'instances.$.drops': counters.droppedEvents },
        $set: { 'instances.$.lastSeenAt': now, 'instances.$.version': svc.version },
      },
    );
    if (r.matchedCount === 0) {
      await MonitoredService.updateOne(filter, {
        $pull: { instances: { lastSeenAt: { $lt: new Date(now.getTime() - STALE_INSTANCE_MS) } } },
      });
      await MonitoredService.updateOne(
        { ...filter, 'instances.instanceId': { $ne: svc.instanceId } },
        { $push: { instances: { $each: [{ ...instance, system: null }], $slice: -20 } } },
      );
    }
  }

  private notify(p: IngestionPrincipal, svc: Service) {
    const key = `${p.projectId}|${svc.environment}|${svc.name}`;
    const now = this.clock();
    if (now - (this.lastNotice.get(key) ?? 0) < NOTICE_THROTTLE_MS) return;
    this.lastNotice.set(key, now);
    if (this.lastNotice.size > 5000) this.lastNotice.clear();
    this.realtime.toProject(p.projectId, 'live:telemetry', {
      projectId: p.projectId,
      environment: svc.environment,
      service: svc.name,
      at: new Date(now).toISOString(),
    });
  }

  async register(p: IngestionPrincipal, input: TelemetryRegisterInput) {
    this.checkSentAt(input.sentAt);
    await this.touchService(p, input.service, input.sdk, input.sentAt, 'register');
    this.notify(p, input.service);
    return { registered: true, service: input.service.name, environment: input.service.environment };
  }

  async heartbeat(p: IngestionPrincipal, input: HeartbeatInput) {
    this.checkSentAt(input.sentAt);
    await this.touchService(p, input.service, input.sdk, input.sentAt, 'heartbeat');
    this.notify(p, input.service);
    return { ok: true, serverTime: new Date(this.clock()).toISOString() };
  }

  async ingestBatch(p: IngestionPrincipal, batch: TelemetryBatchInput): Promise<IngestResult> {
    this.checkSentAt(batch.sentAt);
    const now = this.clock();
    const project = new Types.ObjectId(p.projectId);
    const organization = new Types.ObjectId(p.organizationId);
    const svc = batch.service;

    // De-duplication: a retried batch keeps its batchId. The marker is removed again if processing fails.
    const marker = { project, batchId: batch.batchId };
    try {
      await TelemetryBatch.create({
        ...marker,
        service: svc.name,
        events: batch.events.length,
        receivedAt: new Date(now),
        expireAt: new Date(now + RAW_RETENTION_MS),
      });
    } catch (err) {
      if ((err as { code?: number }).code === 11000) return { accepted: 0, rejected: 0, duplicate: true };
      throw err;
    }

    try {
      const valid: TelemetryEventInput[] = [];
      let rejected = 0;
      for (const ev of batch.events) {
        const t = Date.parse(ev.ts);
        if (t < now - MAX_AGE_MS || t > now + MAX_SKEW_MS) rejected++;
        else valid.push(ev);
      }
      await this.touchService(p, svc, batch.sdk, batch.sentAt, 'telemetry');
      await this.process(organization, project, svc, valid);
      this.notify(p, svc);
      return { accepted: valid.length, rejected, duplicate: false };
    } catch (err) {
      await TelemetryBatch.deleteOne(marker).catch(() => undefined);
      throw err;
    }
  }

  private async process(
    organization: Types.ObjectId,
    project: Types.ObjectId,
    svc: Service,
    events: TelemetryEventInput[],
  ) {
    const rollups = new RollupWriter(organization, project, svc.environment, svc.name);
    const errors: Record<string, unknown>[] = [];
    const spans: Record<string, unknown>[] = [];
    const base = { organization, project, environment: svc.environment, service: svc.name };
    let latestSystem: Extract<TelemetryEventInput, { type: 'system' }> | null = null;
    let dbAt = 0,
      cacheAt = 0;
    let dbConn: { state: string; poolSize?: number } | null = null;
    let cacheConn: { state: string } | null = null;
    const queueSnaps = new Map<string, Record<string, unknown>>();

    for (const ev of events) {
      const ts = Date.parse(ev.ts);
      switch (ev.type) {
        case 'http':
          for (const r of ev.routes) {
            const d: Delta = {
              c: r.count,
              sum: r.sumMs,
              min: r.minMs,
              max: r.maxMs,
              h: r.hist,
              v: { s2: r.status2xx, s3: r.status3xx, s4: r.status4xx, s5: r.status5xx, ab: r.aborted },
            };
            rollups.add('http', `${r.method} ${r.route}`, ts, d);
            rollups.add('http', '_total', ts, d);
          }
          break;
        case 'db':
          if (ts >= dbAt) {
            dbConn = ev.connection;
            dbAt = ts;
          }
          for (const o of ev.operations) {
            const d: Delta = {
              c: o.count,
              sum: o.sumMs,
              min: o.minMs,
              max: o.maxMs,
              h: o.hist,
              v: { err: o.errors, slow: o.slow },
            };
            rollups.add('db', `${o.collection}.${o.operation}`, ts, d);
            rollups.add('db', '_total', ts, d);
          }
          break;
        case 'cache':
          if (ts >= cacheAt) {
            cacheConn = ev.connection;
            cacheAt = ts;
          }
          rollups.add('cache', '_total', ts, {
            c: ev.commands.count,
            sum: ev.commands.sumMs,
            min: ev.commands.minMs,
            max: ev.commands.maxMs,
            h: ev.commands.hist,
            v: { hits: ev.hits, misses: ev.misses, err: ev.errors },
          });
          break;
        case 'queue':
          for (const j of ev.jobs) {
            rollups.add('job', j.queue, ts, {
              c: j.count,
              sum: j.sumMs,
              min: j.minMs,
              max: j.maxMs,
              h: j.hist,
              v: { ok: j.completed, fail: j.failed, retry: j.retried },
            });
          }
          for (const q of ev.queues) {
            rollups.add('queue', q.name, ts, {
              c: 0,
              sum: 0,
              v: { n: 1 },
              g: {
                waiting: q.waiting,
                active: q.active,
                delayed: q.delayed,
                failed: q.failed,
                completed: q.completed,
                oldest: q.oldestWaitingAgeMs,
              },
              m: { waiting: q.waiting },
            });
            queueSnaps.set(q.name, { ...q, at: new Date(ts) });
          }
          break;
        case 'system':
          rollups.add('system', '_total', ts, {
            c: 0,
            sum: 0,
            v: {
              n: 1,
              cpu: ev.cpuPercent,
              rss: ev.rssBytes,
              heap: ev.heapUsedBytes,
              elp99: ev.eventLoopDelayMs.p99,
            },
            m: { cpu: ev.cpuPercent, rss: ev.rssBytes },
          });
          if (!latestSystem || ts >= Date.parse(latestSystem.ts)) latestSystem = ev;
          break;
        case 'error':
          errors.push({
            ...base,
            instanceId: svc.instanceId,
            eventId: ev.id,
            kind: 'error',
            ts: new Date(ts),
            errorClass: ev.errorClass,
            name: ev.name,
            message: ev.message,
            status: ev.status ?? null,
            method: ev.method ?? null,
            route: ev.route ?? null,
            requestId: ev.requestId ?? null,
            traceId: ev.traceId,
            spanId: ev.spanId,
            correlationId: ev.correlationId ?? null,
            fingerprint: errorFingerprint(svc.name, ev.errorClass, ev.route ?? null, ev.message),
            expireAt: new Date(ts + ERROR_RETENTION_MS),
          });
          break;
        case 'log':
          errors.push({
            ...base,
            instanceId: svc.instanceId,
            eventId: ev.id,
            kind: 'log',
            ts: new Date(ts),
            level: ev.level,
            message: ev.message,
            fields: ev.fields ?? null,
            requestId: ev.requestId ?? null,
            traceId: ev.traceId,
            spanId: ev.spanId,
            correlationId: ev.correlationId ?? null,
            fingerprint: errorFingerprint(svc.name, `log:${ev.level}`, null, ev.message),
            expireAt: new Date(ts + ERROR_RETENTION_MS),
          });
          break;
        case 'span':
          spans.push({
            ...base,
            eventId: ev.id,
            kind: ev.kind,
            name: ev.name,
            method: ev.method ?? null,
            status: ev.status,
            outcome: ev.outcome,
            durationMs: ev.durationMs,
            ts: new Date(ts),
            correlationId: ev.correlationId,
            requestId: ev.requestId ?? null,
            parentRequestId: ev.parentRequestId ?? null,
            expireAt: new Date(ts + RAW_RETENTION_MS),
          });
          break;
      }
    }

    const insertIgnoringDuplicates = async (
      model: typeof TelemetryError | typeof RequestSpan,
      docs: Record<string, unknown>[],
    ) => {
      if (!docs.length) return;
      try {
        await (model as typeof TelemetryError).insertMany(docs, { ordered: false, lean: true });
      } catch (err) {
        const e = err as { code?: number; writeErrors?: Array<{ code?: number; err?: { code?: number } }> };
        const allDup =
          e.code === 11000 ||
          (e.writeErrors?.length && e.writeErrors.every((w) => (w.code ?? w.err?.code) === 11000));
        if (!allDup) throw err;
      }
    };

    await Promise.all([
      rollups.flush(),
      insertIgnoringDuplicates(TelemetryError, errors),
      insertIgnoringDuplicates(RequestSpan, spans),
    ]);

    const filter = { project, environment: svc.environment, name: svc.name };
    const set: Record<string, unknown> = {};
    for (const [key, at, connection] of [
      ['db', dbAt, dbConn],
      ['cache', cacheAt, cacheConn],
    ] as const) {
      if (connection && at <= this.clock() + 1000)
        await MonitoredService.updateOne(
          {
            ...filter,
            $or: [{ [key + '.at']: { $exists: false } }, { [key + '.at']: { $lte: new Date(at) } }],
          },
          { $set: { [key]: { ...connection, at: new Date(at) } } },
        );
    }
    if (queueSnaps.size) set.queues = [...queueSnaps.values()];
    if (Object.keys(set).length) await MonitoredService.updateOne(filter, { $set: set });
    if (latestSystem) {
      const sys = latestSystem as Extract<TelemetryEventInput, { type: 'system' }>;
      await MonitoredService.updateOne(
        { ...filter, 'instances.instanceId': svc.instanceId },
        {
          $set: {
            'instances.$.system': {
              at: new Date(sys.ts),
              cpuPercent: sys.cpuPercent,
              rssBytes: sys.rssBytes,
              heapUsedBytes: sys.heapUsedBytes,
              heapTotalBytes: sys.heapTotalBytes,
              externalBytes: sys.externalBytes,
              eventLoopP99Ms: sys.eventLoopDelayMs.p99,
              uptimeSec: sys.uptimeSec,
              activeRequests: sys.activeRequests,
            },
          },
        },
      );
    }
    if (events.length)
      this.logger.debug({ service: svc.name, events: events.length }, 'telemetry batch stored');
  }
}
