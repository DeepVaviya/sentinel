import { Types } from 'mongoose';
import {
  LIVE_RULE_LABELS,
  SERVICE_STATUSES,
  type EndpointStatsDTO,
  type LiveCacheDTO,
  type LiveDatabaseDTO,
  type LiveEndpointsDTO,
  type LiveEnvironment,
  type LiveErrorDTO,
  type LiveErrorsDTO,
  type LiveIncidentDTO,
  type LiveMetricsDTO,
  type LiveOverviewDTO,
  type LiveQuery,
  type LiveQueuesDTO,
  type LiveRule,
  type MonitoredServiceDTO,
  type RecentJourneyDTO,
  type RequestJourneyDTO,
  type ServiceStatus,
} from '@sentinel/shared';
import { env } from '../../config/env.js';
import {
  LiveIncident,
  MetricRollup,
  MonitoredService,
  Project,
  RequestSpan,
  TelemetryError,
  type LiveIncidentDoc,
} from '../../models/index.js';
import { notFound } from '../../utils/http-error.js';
import { Agg, rangeWindow, round, stepSeries, type RollupLike } from './rollup.js';

type RollupDoc = RollupLike & { service: string; environment: string; kind: string; key: string };
type ServiceLean = Awaited<ReturnType<typeof loadServices>>[number];

const MB = 1024 * 1024;

async function loadServices(projectId: Types.ObjectId, environment?: LiveEnvironment, service?: string) {
  const filter: Record<string, unknown> = { project: projectId };
  if (environment) filter.environment = environment;
  if (service) filter.name = service;
  return MonitoredService.find(filter as never)
    .sort({ name: 1 })
    .lean();
}

const iso = (d: Date | null | undefined) => (d ? new Date(d).toISOString() : null);
const pct = (num: number, den: number) => (den > 0 ? round((num / den) * 100) : 0);

export function toLiveIncidentDTO(
  doc: LiveIncidentDoc | (Record<string, unknown> & { _id: Types.ObjectId }),
): LiveIncidentDTO {
  const d = doc as unknown as {
    _id: Types.ObjectId;
    project: Types.ObjectId;
    rule: LiveRule;
    service: string;
    environment: LiveEnvironment;
    subject: string | null;
    title: string;
    severity: 'warning' | 'critical';
    status: 'open' | 'resolved';
    openedAt: Date;
    resolvedAt: Date | null;
    threshold: number;
    unit: string;
    peakValue: number;
    lastValue: number;
    analysis?: LiveIncidentDTO['analysis'];
    recovery?: {
      healthy?: number | null;
      required?: number | null;
      state?: string | null;
      reason?: string | null;
    } | null;
    evidence: Array<{ ts: Date; value: number; samples: number }>;
    timeline: Array<{ ts: Date; type: 'opened' | 'updated' | 'resolved'; message: string }>;
  };
  return {
    id: d._id.toString(),
    projectId: d.project.toString(),
    source: 'LIVE',
    detectionMethod: 'RULE_BASED',
    analysis: d.analysis,
    rule: d.rule,
    ruleLabel: LIVE_RULE_LABELS[d.rule],
    service: d.service,
    environment: d.environment,
    subject: d.subject ?? null,
    title: d.title,
    severity: d.severity,
    status: d.status,
    openedAt: d.openedAt.toISOString(),
    resolvedAt: iso(d.resolvedAt),
    threshold: d.threshold,
    unit: d.unit,
    peakValue: d.peakValue,
    lastValue: d.lastValue,
    recovery: d.recovery?.state
      ? {
          state: d.recovery.state,
          reason: d.recovery.reason ?? '',
          healthy: d.recovery.healthy ?? 0,
          required: d.recovery.required ?? 0,
        }
      : undefined,
    evidence: (d.evidence ?? []).map((e) => ({
      ts: new Date(e.ts).toISOString(),
      value: e.value,
      samples: e.samples,
    })),
    timeline: (d.timeline ?? []).map((t) => ({
      ts: new Date(t.ts).toISOString(),
      type: t.type,
      message: t.message,
    })),
  };
}

/** Read side of live monitoring. Every query is scoped to a project the caller's organization owns. */
export class LiveQueryService {
  constructor(private readonly clock: () => number = Date.now) {}

  private async project(organizationId: string, projectId: string) {
    if (!Types.ObjectId.isValid(projectId)) throw notFound('Project');
    const p = await Project.findOne({ _id: projectId, organization: organizationId })
      .select('_id name')
      .lean();
    if (!p) throw notFound('Project');
    return p._id;
  }

  private rollups(
    projectId: Types.ObjectId,
    q: LiveQuery,
    kinds: string[],
    from: number,
    res: string,
    extra: Record<string, unknown> = {},
  ) {
    const filter: Record<string, unknown> = {
      project: projectId,
      res,
      kind: { $in: kinds },
      bucket: { $gte: new Date(from) },
      ...(q.environment ? { environment: q.environment } : {}),
      ...(q.service ? { service: q.service } : {}),
      ...extra,
    };
    return MetricRollup.find(filter as never)
      .select('service environment kind key bucket c sum min max h v g m')
      .lean<RollupDoc[]>();
  }

  /** Stored status, with OFFLINE applied immediately when heartbeats are overdue (between evaluator runs). */
  effectiveStatus(s: ServiceLean, now: number): { status: ServiceStatus; reason: string } {
    const last = Math.max(s.lastHeartbeatAt?.getTime() ?? 0, s.lastTelemetryAt?.getTime() ?? 0);
    if (!last) return { status: 'UNKNOWN', reason: 'No heartbeat received yet' };
    if (now - last > env.live.offlineAfterMs) {
      return {
        status: 'OFFLINE',
        reason: `No heartbeat or telemetry for ${Math.round((now - last) / 1000)} s`,
      };
    }
    return { status: (s.status as ServiceStatus) ?? 'UNKNOWN', reason: s.statusReason ?? '' };
  }

  private serviceDTO(
    s: ServiceLean,
    now: number,
    http: Agg | undefined,
    rangeSec: number,
  ): MonitoredServiceDTO {
    const { status, reason } = this.effectiveStatus(s, now);
    const lat = http?.latency();
    return {
      id: s._id.toString(),
      name: s.name,
      environment: s.environment as LiveEnvironment,
      version: s.version ?? '',
      status,
      statusReason: reason,
      assessment:
        status !== 'OFFLINE' &&
        s.assessment &&
        now - Date.parse(s.assessment.at) <= env.live.offlineAfterMs &&
        Date.parse(s.assessment.at) <= now
          ? s.assessment
          : undefined,
      statusChangedAt: iso(s.statusChangedAt),
      firstSeenAt: new Date(s.firstSeenAt).toISOString(),
      lastHeartbeatAt: iso(s.lastHeartbeatAt),
      lastTelemetryAt: iso(s.lastTelemetryAt),
      sdk: {
        name: s.sdk?.name ?? '',
        version: s.sdk?.version ?? '',
        droppedEvents: s.sdk?.droppedEvents ?? 0,
        failedBatches: s.sdk?.failedBatches ?? 0,
        retries: s.sdk?.retries ?? 0,
        buffered: s.sdk?.buffered ?? 0,
        capacity: s.sdk?.capacity ?? null,
        overflow: s.sdk?.overflow ?? 0,
        retrying: !!s.sdk?.retrying,
        lastDelivery: iso(s.sdk?.lastDelivery),
        lastDrop: iso(s.sdk?.lastDrop),
        lastCause: s.sdk?.lastCause ?? null,
        recentDrops: s.sdk?.lastDrop && now - s.sdk.lastDrop.getTime() < 60000 ? (s.sdk.recentDrops ?? 0) : 0,
        historicalDrops: (s.instances ?? []).reduce(
          (sum, i) => sum + (i.instanceId !== s.sdk?.instanceId ? (i.drops ?? 0) : 0),
          0,
        ),
      },
      instances: (s.instances ?? []).map((i) => ({
        instanceId: i.instanceId,
        hostname: i.hostname ?? '',
        pid: i.pid ?? 0,
        runtime: i.runtime ?? '',
        version: i.version ?? '',
        startedAt: iso(i.startedAt) ?? '',
        lastSeenAt: iso(i.lastSeenAt) ?? '',
        online: !!i.lastSeenAt && now - new Date(i.lastSeenAt).getTime() <= env.live.offlineAfterMs,
        system: i.system?.at
          ? {
              at: new Date(i.system.at).toISOString(),
              cpuPercent: i.system.cpuPercent ?? 0,
              rssBytes: i.system.rssBytes ?? 0,
              heapUsedBytes: i.system.heapUsedBytes ?? 0,
              heapTotalBytes: i.system.heapTotalBytes ?? 0,
              externalBytes: i.system.externalBytes ?? 0,
              eventLoopP99Ms: i.system.eventLoopP99Ms ?? 0,
              uptimeSec: i.system.uptimeSec ?? 0,
              activeRequests: i.system.activeRequests ?? 0,
            }
          : null,
      })),
      db: s.db?.state ? { state: s.db.state, poolSize: s.db.poolSize ?? null } : null,
      cache: s.cache?.state ? { state: s.cache.state } : null,
      window: {
        requests: http?.c ?? 0,
        rps: http ? round(http.c / rangeSec, 3) : 0,
        avgMs: lat?.avgMs ?? 0,
        p95Ms: lat?.p95Ms ?? 0,
        errorRatePct: http ? pct(http.val('s5'), http.c) : 0,
      },
    };
  }

  async environments(organizationId: string, projectId: string): Promise<LiveEnvironment[]> {
    const pid = await this.project(organizationId, projectId);
    return (await MonitoredService.distinct('environment', { project: pid })) as LiveEnvironment[];
  }

  async services(organizationId: string, q: LiveQuery): Promise<MonitoredServiceDTO[]> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const [services, http] = await Promise.all([
      loadServices(pid, q.environment, q.service),
      this.rollups(pid, q, ['http'], w.from, w.res, { key: '_total' }),
    ]);
    const byService = new Map<string, Agg>();
    for (const d of http) {
      const k = `${d.environment}|${d.service}`;
      if (!byService.has(k)) byService.set(k, new Agg());
      byService.get(k)!.add(d);
    }
    return services.map((s) =>
      this.serviceDTO(s, now, byService.get(`${s.environment}|${s.name}`), w.rangeMs / 1000),
    );
  }

  async overview(organizationId: string, q: LiveQuery): Promise<LiveOverviewDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const [services, docs, environments, openIncidents] = await Promise.all([
      loadServices(pid, q.environment, q.service),
      this.rollups(pid, q, ['http', 'db', 'cache', 'system'], w.from, w.res, { key: '_total' }),
      MonitoredService.distinct('environment', { project: pid }),
      LiveIncident.countDocuments({
        project: pid,
        status: 'open',
        ...(q.environment ? { environment: q.environment } : {}),
      }),
    ]);
    const http = docs.filter((d) => d.kind === 'http');
    const system = docs.filter((d) => d.kind === 'system');
    const httpAgg = new Agg();
    http.forEach((d) => httpAgg.add(d));
    const dbAgg = new Agg();
    docs.filter((d) => d.kind === 'db').forEach((d) => dbAgg.add(d));
    const cacheAgg = new Agg();
    docs.filter((d) => d.kind === 'cache').forEach((d) => cacheAgg.add(d));
    const sysAgg = new Agg();
    system.forEach((d) => sysAgg.add(d));

    const byStatus = Object.fromEntries(SERVICE_STATUSES.map((s) => [s, 0])) as Record<ServiceStatus, number>;
    let instances = 0;
    let lastTelemetry = 0;
    let rss: number | null = null;
    let heap: number | null = null;
    const sdk = { droppedEvents: 0, failedBatches: 0, retries: 0 };
    const queues = { waiting: 0, active: 0, failed: 0 };
    for (const s of services) {
      byStatus[this.effectiveStatus(s, now).status]++;
      for (const i of s.instances ?? []) {
        const online = i.lastSeenAt && now - new Date(i.lastSeenAt).getTime() <= env.live.offlineAfterMs;
        if (!online) continue;
        instances++;
        if (i.system?.rssBytes) rss = (rss ?? 0) + i.system.rssBytes;
        if (i.system?.heapUsedBytes) heap = (heap ?? 0) + i.system.heapUsedBytes;
      }
      lastTelemetry = Math.max(
        lastTelemetry,
        s.lastTelemetryAt?.getTime() ?? 0,
        s.lastHeartbeatAt?.getTime() ?? 0,
      );
      sdk.droppedEvents += s.sdk?.droppedEvents ?? 0;
      sdk.failedBatches += s.sdk?.failedBatches ?? 0;
      sdk.retries += s.sdk?.retries ?? 0;
      for (const qu of s.queues ?? []) {
        queues.waiting += qu.waiting ?? 0;
        queues.active += qu.active ?? 0;
        queues.failed += qu.failed ?? 0;
      }
    }
    const hits = cacheAgg.val('hits');
    const misses = cacheAgg.val('misses');
    const seconds = w.rangeMs / 1000;
    const lat = httpAgg.latency();
    const dbLat = dbAgg.latency();
    const n = sysAgg.val('n');
    return {
      source: 'LIVE',
      range: q.range,
      environment: q.environment ?? null,
      environments: environments as LiveEnvironment[],
      generatedAt: new Date(now).toISOString(),
      lastTelemetryAt: lastTelemetry ? new Date(lastTelemetry).toISOString() : null,
      services: { total: services.length, byStatus, instances },
      traffic: {
        requests: httpAgg.c,
        rps: round(httpAgg.c / seconds, 3),
        errors5xx: httpAgg.val('s5'),
        errors4xx: httpAgg.val('s4'),
        errorRatePct: pct(httpAgg.val('s5'), httpAgg.c),
        ...lat,
      },
      system: {
        cpuAvgPct: n ? round(sysAgg.val('cpu') / n) : null,
        cpuMaxPct: n ? round(sysAgg.m.cpu ?? 0) : null,
        rssTotalBytes: rss,
        heapUsedTotalBytes: heap,
      },
      db: {
        operations: dbAgg.c,
        avgMs: dbLat.avgMs,
        p95Ms: dbLat.p95Ms,
        errors: dbAgg.val('err'),
        slow: dbAgg.val('slow'),
      },
      cache: { hits, misses, hitRatioPct: hits + misses > 0 ? pct(hits, hits + misses) : null },
      queues,
      sdk,
      openIncidents,
      series: {
        stepSec: w.stepMs / 1000,
        rps: stepSeries(http, w.from, now, w.stepMs, (a, step) => a.c / (step / 1000), 0),
        p95Ms: stepSeries(http, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p95Ms : null)),
        errorRatePct: stepSeries(http, w.from, now, w.stepMs, (a) => (a.c ? pct(a.val('s5'), a.c) : null)),
        cpuPct: stepSeries(system, w.from, now, w.stepMs, (a) =>
          a.val('n') ? a.val('cpu') / a.val('n') : null,
        ),
        rssMb: stepSeries(system, w.from, now, w.stepMs, (a) =>
          a.val('n') ? a.val('rss') / a.val('n') / MB : null,
        ),
      },
    };
  }

  async metrics(organizationId: string, q: LiveQuery): Promise<LiveMetricsDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const docs = await this.rollups(pid, q, ['system'], w.from, w.res, { key: '_total' });
    const byService = new Map<string, RollupDoc[]>();
    for (const d of docs) {
      if (!byService.has(d.service)) byService.set(d.service, []);
      byService.get(d.service)!.push(d);
    }
    const avg =
      (field: string, div = 1) =>
      (a: Agg) =>
        a.val('n') ? a.val(field) / a.val('n') / div : null;
    return {
      source: 'LIVE',
      range: q.range,
      stepSec: w.stepMs / 1000,
      services: [...byService.entries()]
        .sort(([a], [b]) => a.localeCompare(b))
        .map(([service, list]) => ({
          service,
          cpuPct: stepSeries(list, w.from, now, w.stepMs, avg('cpu')),
          rssMb: stepSeries(list, w.from, now, w.stepMs, avg('rss', MB)),
          heapUsedMb: stepSeries(list, w.from, now, w.stepMs, avg('heap', MB)),
          eventLoopP99Ms: stepSeries(list, w.from, now, w.stepMs, avg('elp99')),
        })),
    };
  }

  async endpoints(organizationId: string, q: LiveQuery): Promise<LiveEndpointsDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const docs = await this.rollups(pid, q, ['http'], w.from, w.res);
    const totals = docs.filter((d) => d.key === '_total');
    const groups = new Map<string, { service: string; key: string; agg: Agg }>();
    for (const d of docs) {
      if (d.key === '_total') continue;
      const k = `${d.service}|${d.key}`;
      if (!groups.has(k)) groups.set(k, { service: d.service, key: d.key, agg: new Agg() });
      groups.get(k)!.agg.add(d);
    }
    const seconds = w.rangeMs / 1000;
    const endpoints: EndpointStatsDTO[] = [...groups.values()].map(({ service, key, agg }) => {
      const space = key.indexOf(' ');
      return {
        service,
        method: key.slice(0, space),
        route: key.slice(space + 1),
        requests: agg.c,
        rps: round(agg.c / seconds, 3),
        status2xx: agg.val('s2'),
        status3xx: agg.val('s3'),
        status4xx: agg.val('s4'),
        status5xx: agg.val('s5'),
        aborted: agg.val('ab'),
        errorRatePct: pct(agg.val('s5'), agg.c),
        ...(({ avgMs, p50Ms, p95Ms, p99Ms, maxMs }) => ({ avgMs, p50Ms, p95Ms, p99Ms, maxMs }))(
          agg.latency(),
        ),
      };
    });
    endpoints.sort((a, b) => b.requests - a.requests);
    return {
      source: 'LIVE',
      range: q.range,
      endpoints: endpoints.slice(0, 300),
      busiest: endpoints.slice(0, 5),
      slowest: [...endpoints]
        .filter((e) => e.requests >= 5)
        .sort((a, b) => b.p95Ms - a.p95Ms)
        .slice(0, 5),
      series: {
        stepSec: w.stepMs / 1000,
        rps: stepSeries(totals, w.from, now, w.stepMs, (a, step) => a.c / (step / 1000), 0),
        p50Ms: stepSeries(totals, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p50Ms : null)),
        p95Ms: stepSeries(totals, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p95Ms : null)),
        p99Ms: stepSeries(totals, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p99Ms : null)),
        errors4xx: stepSeries(totals, w.from, now, w.stepMs, (a) => a.val('s4'), 0),
        errors5xx: stepSeries(totals, w.from, now, w.stepMs, (a) => a.val('s5'), 0),
      },
    };
  }

  async database(organizationId: string, q: LiveQuery): Promise<LiveDatabaseDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const [docs, services] = await Promise.all([
      this.rollups(pid, q, ['db'], w.from, w.res),
      loadServices(pid, q.environment, q.service),
    ]);
    const totals = docs.filter((d) => d.key === '_total');
    const total = new Agg();
    totals.forEach((d) => total.add(d));
    const groups = new Map<string, { service: string; key: string; agg: Agg }>();
    for (const d of docs) {
      if (d.key === '_total') continue;
      const k = `${d.service}|${d.key}`;
      if (!groups.has(k)) groups.set(k, { service: d.service, key: d.key, agg: new Agg() });
      groups.get(k)!.agg.add(d);
    }
    const tl = total.latency();
    return {
      source: 'LIVE',
      range: q.range,
      totals: {
        operations: total.c,
        errors: total.val('err'),
        slow: total.val('slow'),
        avgMs: tl.avgMs,
        p95Ms: tl.p95Ms,
      },
      operations: [...groups.values()]
        .map(({ service, key, agg }) => {
          const dot = key.lastIndexOf('.');
          const l = agg.latency();
          return {
            service,
            collection: key.slice(0, dot),
            operation: key.slice(dot + 1),
            count: agg.c,
            errors: agg.val('err'),
            slow: agg.val('slow'),
            avgMs: l.avgMs,
            p95Ms: l.p95Ms,
            maxMs: l.maxMs,
          };
        })
        .sort((a, b) => b.p95Ms - a.p95Ms)
        .slice(0, 300),
      connections: services
        .filter((s) => s.db?.state)
        .map((s) => ({ service: s.name, state: s.db!.state!, poolSize: s.db!.poolSize ?? null })),
      series: {
        stepSec: w.stepMs / 1000,
        ops: stepSeries(totals, w.from, now, w.stepMs, (a, step) => a.c / (step / 1000), 0),
        avgMs: stepSeries(totals, w.from, now, w.stepMs, (a) => (a.c ? a.sum / a.c : null)),
        p95Ms: stepSeries(totals, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p95Ms : null)),
      },
    };
  }

  async cache(organizationId: string, q: LiveQuery): Promise<LiveCacheDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const [docs, services] = await Promise.all([
      this.rollups(pid, q, ['cache'], w.from, w.res),
      loadServices(pid, q.environment, q.service),
    ]);
    const total = new Agg();
    docs.forEach((d) => total.add(d));
    const per = new Map<string, Agg>();
    for (const d of docs) {
      if (!per.has(d.service)) per.set(d.service, new Agg());
      per.get(d.service)!.add(d);
    }
    const ratio = (a: Agg) => {
      const n = a.val('hits') + a.val('misses');
      return n ? pct(a.val('hits'), n) : null;
    };
    const tl = total.latency();
    const names = new Set([...per.keys(), ...services.filter((s) => s.cache?.state).map((s) => s.name)]);
    return {
      source: 'LIVE',
      range: q.range,
      totals: {
        hits: total.val('hits'),
        misses: total.val('misses'),
        hitRatioPct: ratio(total),
        errors: total.val('err'),
        commands: total.c,
        avgMs: tl.avgMs,
        p95Ms: tl.p95Ms,
      },
      services: [...names].sort().map((name) => {
        const a = per.get(name) ?? new Agg();
        return {
          service: name,
          hits: a.val('hits'),
          misses: a.val('misses'),
          hitRatioPct: ratio(a),
          state: services.find((s) => s.name === name)?.cache?.state ?? 'unknown',
        };
      }),
      series: {
        stepSec: w.stepMs / 1000,
        hitRatioPct: stepSeries(docs, w.from, now, w.stepMs, ratio),
        commandP95Ms: stepSeries(docs, w.from, now, w.stepMs, (a) => (a.c ? a.latency().p95Ms : null)),
      },
    };
  }

  async queues(organizationId: string, q: LiveQuery): Promise<LiveQueuesDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const [docs, services] = await Promise.all([
      this.rollups(pid, q, ['queue', 'job'], w.from, w.res),
      loadServices(pid, q.environment, q.service),
    ]);
    const jobs = new Map<string, Agg>();
    const gauges = new Map<string, RollupDoc[]>();
    for (const d of docs) {
      if (d.kind === 'job') {
        if (!jobs.has(d.key)) jobs.set(d.key, new Agg());
        jobs.get(d.key)!.add(d);
      } else {
        if (!gauges.has(d.key)) gauges.set(d.key, []);
        gauges.get(d.key)!.push(d);
      }
    }
    const snapshots = new Map<string, { service: string; q: NonNullable<ServiceLean['queues']>[number] }>();
    for (const s of services)
      for (const qu of s.queues ?? []) if (qu.name) snapshots.set(qu.name, { service: s.name, q: qu });
    const names = new Set([...snapshots.keys(), ...jobs.keys(), ...gauges.keys()]);
    return {
      source: 'LIVE',
      range: q.range,
      queues: [...names].sort().map((name) => {
        const snap = snapshots.get(name);
        const j = jobs.get(name) ?? new Agg();
        const l = j.latency();
        return {
          name,
          service: snap?.service ?? '',
          waiting: snap?.q.waiting ?? 0,
          active: snap?.q.active ?? 0,
          delayed: snap?.q.delayed ?? 0,
          failed: snap?.q.failed ?? 0,
          completed: snap?.q.completed ?? 0,
          oldestWaitingAgeMs: snap?.q.oldestWaitingAgeMs ?? null,
          observedAt: iso(snap?.q.at),
          jobs: {
            completed: j.val('ok'),
            failed: j.val('fail'),
            retried: j.val('retry'),
            avgMs: l.avgMs,
            p95Ms: l.p95Ms,
          },
        };
      }),
      series: {
        stepSec: w.stepMs / 1000,
        backlog: [...gauges.entries()]
          .sort(([a], [b]) => a.localeCompare(b))
          .map(([queue, list]) => ({
            queue,
            points: stepSeries(list, w.from, now, w.stepMs, (a) => a.m.waiting ?? null),
          })),
      },
    };
  }

  async errors(
    organizationId: string,
    q: LiveQuery & { kind?: 'error' | 'log'; limit?: number },
  ): Promise<LiveErrorsDTO> {
    const pid = await this.project(organizationId, q.projectId);
    const now = this.clock();
    const w = rangeWindow(q.range, now);
    const match: Record<string, unknown> = {
      project: pid,
      ts: { $gte: new Date(w.from) },
      ...(q.environment ? { environment: q.environment } : {}),
      ...(q.service ? { service: q.service } : {}),
      ...(q.kind ? { kind: q.kind } : {}),
    };
    const [items, total, groups] = await Promise.all([
      TelemetryError.find(match)
        .sort({ ts: -1 })
        .limit(Math.min(q.limit ?? 100, 200))
        .lean(),
      TelemetryError.countDocuments(match),
      TelemetryError.aggregate<{
        _id: string;
        service: string;
        errorClass: string;
        message: string;
        route: string | null;
        count: number;
        lastSeenAt: Date;
      }>([
        { $match: match },
        { $sort: { ts: -1 } },
        { $limit: 5000 },
        {
          $group: {
            _id: '$fingerprint',
            service: { $first: '$service' },
            errorClass: {
              $first: { $ifNull: ['$errorClass', { $concat: ['log:', { $ifNull: ['$level', 'info'] }] }] },
            },
            message: { $first: '$message' },
            route: { $first: '$route' },
            count: { $sum: 1 },
            lastSeenAt: { $max: '$ts' },
          },
        },
        { $sort: { count: -1 } },
        { $limit: 50 },
      ]),
    ]);
    return {
      source: 'LIVE',
      range: q.range,
      total,
      groups: groups.map((g) => ({
        fingerprint: g._id,
        service: g.service,
        errorClass: g.errorClass,
        message: g.message,
        route: g.route ?? null,
        count: g.count,
        lastSeenAt: g.lastSeenAt.toISOString(),
      })),
      items: items.map(toErrorDTO),
    };
  }

  async recentJourneys(organizationId: string, q: LiveQuery): Promise<RecentJourneyDTO[]> {
    const pid = await this.project(organizationId, q.projectId);
    const w = rangeWindow(q.range, this.clock());
    const rows = await RequestSpan.aggregate<{
      _id: string;
      first: { ts: Date; name: string; method: string | null; status: number; durationMs: number };
      spans: number;
      errors: number;
    }>([
      {
        $match: {
          project: pid,
          ts: { $gte: new Date(w.from) },
          ...(q.environment ? { environment: q.environment } : {}),
          ...(q.service ? { service: q.service } : {}),
        },
      },
      { $sort: { ts: -1 } },
      { $limit: 3000 },
      { $sort: { ts: 1 } },
      {
        $group: {
          _id: '$correlationId',
          first: {
            $first: {
              ts: '$ts',
              name: '$name',
              method: '$method',
              status: '$status',
              durationMs: '$durationMs',
            },
          },
          spans: { $sum: 1 },
          errors: { $sum: { $cond: [{ $eq: ['$outcome', 'error'] }, 1, 0] } },
        },
      },
      { $sort: { 'first.ts': -1 } },
      { $limit: 50 },
    ]);
    return rows.map((r) => ({
      correlationId: r._id,
      ts: r.first.ts.toISOString(),
      name: r.first.name,
      method: r.first.method,
      status: r.first.status,
      durationMs: r.first.durationMs,
      spans: r.spans,
      outcome: r.errors ? 'error' : 'ok',
    }));
  }

  async journey(
    organizationId: string,
    projectId: string,
    correlationId: string,
  ): Promise<RequestJourneyDTO> {
    const pid = await this.project(organizationId, projectId);
    const [spans, errors] = await Promise.all([
      RequestSpan.find({ project: pid, correlationId }).sort({ ts: 1 }).limit(300).lean(),
      TelemetryError.find({ project: pid, correlationId }).sort({ ts: 1 }).limit(100).lean(),
    ]);
    if (!spans.length && !errors.length) throw notFound('Request journey');
    const start = spans.length ? Math.min(...spans.map((s) => s.ts.getTime())) : null;
    const end = spans.length ? Math.max(...spans.map((s) => s.ts.getTime() + s.durationMs)) : null;
    return {
      source: 'LIVE',
      correlationId,
      startedAt: start ? new Date(start).toISOString() : null,
      durationMs: start !== null && end !== null ? round(end - start) : 0,
      services: [...new Set(spans.map((s) => s.service))],
      spans: spans.map((s) => ({
        id: s._id.toString(),
        ts: s.ts.toISOString(),
        service: s.service,
        kind: s.kind as 'http' | 'job',
        name: s.name,
        method: s.method ?? null,
        status: s.status,
        outcome: s.outcome as 'ok' | 'error',
        durationMs: s.durationMs,
        requestId: s.requestId ?? null,
        parentRequestId: s.parentRequestId ?? null,
      })),
      errors: errors.map(toErrorDTO),
    };
  }

  async incidents(
    organizationId: string,
    projectId: string,
    status?: 'open' | 'resolved',
  ): Promise<LiveIncidentDTO[]> {
    const pid = await this.project(organizationId, projectId);
    const docs = await LiveIncident.find({ project: pid, ...(status ? { status } : {}) })
      .sort({ openedAt: -1 })
      .limit(100)
      .lean();
    return docs.map((d) => toLiveIncidentDTO(d as never));
  }

  async incident(organizationId: string, projectId: string, id: string): Promise<LiveIncidentDTO> {
    const pid = await this.project(organizationId, projectId);
    if (!Types.ObjectId.isValid(id)) throw notFound('Live incident');
    const doc = await LiveIncident.findOne({ _id: id, project: pid }).lean();
    if (!doc) throw notFound('Live incident');
    return toLiveIncidentDTO(doc as never);
  }
}

function toErrorDTO(e: Record<string, unknown> & { _id: Types.ObjectId; ts: Date }): LiveErrorDTO {
  const s = (k: string) => (e[k] === undefined || e[k] === null ? null : String(e[k]));
  return {
    id: e._id.toString(),
    kind: e.kind as 'error' | 'log',
    ts: e.ts.toISOString(),
    service: String(e.service),
    instanceId: String(e.instanceId),
    errorClass: s('errorClass'),
    name: s('name'),
    level: s('level'),
    message: String(e.message ?? ''),
    status: typeof e.status === 'number' ? e.status : null,
    method: s('method'),
    route: s('route'),
    requestId: s('requestId'),
    correlationId: s('correlationId'),
    fields: (e.fields as LiveErrorDTO['fields']) ?? null,
  };
}
