import { binding } from '../observability/evidence.js';
import { AnalysisJobs } from './analysis-jobs.js';
import { assess, uncertain, type CatalogSamples } from './assessment.js';
import { loadCatalogModel, type Classifier } from './catalog-model.js';
import { initialAnalysis } from './diagnosis.js';
import type { Types } from 'mongoose';
import {
  LIVE_RULE_LABELS,
  type LiveRule,
  type LiveThresholdsDTO,
  type ServiceStatus,
} from '@sentinel/shared';
import { env } from '../../config/env.js';
import type { Logger } from '../../config/logger.js';
import { LiveIncident, MetricRollup, MonitoredService } from '../../models/index.js';
import type { Realtime } from '../realtime.js';
import { toLiveIncidentDTO } from './query.service.js';
import { Agg, round, type RollupLike } from './rollup.js';

/**
 * Rule-based live monitoring (Phase 3). Computes HEALTHY / DEGRADED / OFFLINE / UNKNOWN per service from
 * heartbeats and recent rollups, and opens / auto-resolves LIVE incidents with sustained windows,
 * minimum sample counts, hysteresis and cooldowns. Detection is RULE_BASED: the synthetic ML model is
 * not used on real telemetry. Nothing here performs any recovery action.
 */

export type LiveThresholds = LiveThresholdsDTO;

export function defaultThresholds(): LiveThresholds {
  return {
    offlineAfterMs: env.live.offlineAfterMs,
    evalIntervalMs: env.live.evalIntervalMs,
    windowMs: env.live.windowMs,
    degraded: { ...env.live.degraded },
    rules: { ...env.live.rules },
  };
}

interface WindowStats extends CatalogSamples {
  cacheErrors?: number;
  httpAt?: number;
  systemAt?: number;
  queueAt?: Map<string, number>;
  requests: number;
  errors5xx: number;
  p95Ms: number;
  dbOps: number;
  dbAt?: number;
  dbErrors?: number;
  dbP95Ms: number;
  cpuAvg: number | null;
  rssMbAvg: number | null;
  systemSamples: number;
  /** waiting counts in bucket order, per queue */
  queues: Map<string, number[]>;
}

interface Observation {
  rule: LiveRule;
  subject: string | null;
  value: number;
  samples: number;
  threshold: number;
  unit: string;
  /** breach | healthy | neutral (not enough data, or inside the hysteresis band) */
  verdict: 'breach' | 'healthy' | 'neutral';
  severity: 'warning' | 'critical';
  /** consecutive evaluations needed to open / resolve */
  open: number;
  resolve: number;
}

type ServiceLean = {
  version?: string;
  _id: Types.ObjectId;
  organization: Types.ObjectId;
  project: Types.ObjectId;
  environment: string;
  name: string;
  status?: string | null;
  statusReason?: string | null;
  assessment?: unknown;
  lastHeartbeatAt?: Date | null;
  lastTelemetryAt?: Date | null;
  db?: { state?: string | null; at?: Date | null } | null;
  cache?: { state?: string | null; at?: Date | null } | null;
  probe?: { at?: Date | null; ok?: boolean | null; ms?: number | null } | null;
};

function dependencyIssues(s: ServiceLean, t: LiveThresholds, now: number) {
  const reasons: string[] = [];
  for (const [label, dep] of [
    ['MongoDB', s.db],
    ['Redis', s.cache],
  ] as const) {
    if (
      dep?.at &&
      now - dep.at.getTime() <= t.offlineAfterMs &&
      ['disconnected', 'connecting'].includes(dep.state ?? '')
    )
      reasons.push(label + ' ' + dep.state);
  }
  if (s.probe?.at && now - s.probe.at.getTime() <= t.offlineAfterMs && s.probe.ok === false)
    reasons.push('MongoDB ping failed or timed out');
  return reasons;
}
export function computeStatus(
  s: ServiceLean,
  w: WindowStats | undefined,
  t: LiveThresholds,
  now: number,
): { status: ServiceStatus; reason: string } {
  const last = Math.max(s.lastHeartbeatAt?.getTime() ?? 0, s.lastTelemetryAt?.getTime() ?? 0);
  if (!last) return { status: 'UNKNOWN', reason: 'No heartbeat received yet' };
  const silentMs = now - last;
  if (silentMs > t.offlineAfterMs)
    return {
      status: 'OFFLINE',
      reason: `No heartbeat or telemetry for ${Math.round(silentMs / 1000)} s (limit ${t.offlineAfterMs / 1000} s)`,
    };
  const reasons = dependencyIssues(s, t, now);
  if (w) {
    const errPct = w.requests ? (w.errors5xx / w.requests) * 100 : 0;
    if (
      w.requests < t.degraded.minRequests &&
      w.errors5xx >= 3 &&
      errPct >= Math.max(50, t.degraded.errorRatePct)
    )
      reasons.push(w.errors5xx + ' of ' + w.requests + ' requests failed (5xx, low volume)');
    if (w.requests >= t.degraded.minRequests && errPct >= t.degraded.errorRatePct)
      reasons.push(`5xx rate ${round(errPct, 1)}% ≥ ${t.degraded.errorRatePct}%`);
    if (w.requests >= t.degraded.minRequests && w.p95Ms >= t.degraded.p95Ms)
      reasons.push(`p95 ${Math.round(w.p95Ms)} ms ≥ ${t.degraded.p95Ms} ms`);
    if (w.cpuAvg !== null && w.cpuAvg >= t.degraded.cpuPct)
      reasons.push(`CPU ${round(w.cpuAvg, 1)}% ≥ ${t.degraded.cpuPct}%`);
  }
  if (reasons.length) return { status: 'DEGRADED', reason: reasons.join('; ') };
  if (w?.dbOps && w.dbOps >= t.rules.minDbOps && w.dbP95Ms >= t.rules.dbP95Ms)
    return {
      status: 'DEGRADED',
      reason: 'Database p95 ' + Math.round(w.dbP95Ms) + ' ms over ' + w.dbOps + ' operations',
    };
  if (w?.errors5xx && w.requests < t.degraded.minRequests)
    return {
      status: 'UNKNOWN',
      reason:
        'Insufficient evidence: ' +
        w.errors5xx +
        ' failures in ' +
        w.requests +
        ' requests, minimum ' +
        t.degraded.minRequests,
    };
  if (s.probe?.at && now - s.probe.at.getTime() > t.offlineAfterMs)
    return { status: 'UNKNOWN', reason: 'MongoDB probe is stale' };
  return {
    status: 'HEALTHY',
    reason: w?.requests
      ? `Heartbeats on time; ${w.requests} requests in the last ${t.windowMs / 1000} s`
      : 'Heartbeats on time. No request samples',
  };
}

/** Evaluates every rule for one service. Pure: used by the monitor and by tests. */
export function observe(
  s: ServiceLean,
  w: WindowStats | undefined,
  t: LiveThresholds,
  now: number,
): Observation[] {
  const r = t.rules;
  const last = Math.max(s.lastHeartbeatAt?.getTime() ?? 0, s.lastTelemetryAt?.getTime() ?? 0);
  const silentSec = last ? (now - last) / 1000 : 0;
  const offline = !!last && silentSec * 1000 > t.offlineAfterMs;
  const out: Observation[] = [
    {
      rule: 'heartbeat_stopped',
      subject: null,
      value: round(silentSec, 0),
      samples: 1,
      threshold: t.offlineAfterMs / 1000,
      unit: 's',
      verdict: !last ? 'neutral' : offline ? 'breach' : 'healthy',
      severity: 'critical',
      open: 1,
      resolve: 1,
    },
  ];
  if (offline || !w) return out; // no fresh data: other rules stay neutral
  const band = (value: number, threshold: number, enough: boolean): Observation['verdict'] =>
    !enough
      ? 'neutral'
      : value >= threshold
        ? 'breach'
        : value < threshold * r.resolveRatio
          ? 'healthy'
          : 'neutral';
  const sustained = { open: r.breachesToOpen, resolve: r.healthyToResolve };
  if (w.cpuAvg !== null) {
    out.push({
      rule: 'cpu_sustained',
      subject: null,
      value: round(w.cpuAvg, 1),
      samples: w.systemSamples,
      threshold: r.cpuPct,
      unit: '%',
      verdict: band(w.cpuAvg, r.cpuPct, w.systemSamples >= 3),
      severity: 'warning',
      ...sustained,
    });
  }
  if (w.rssMbAvg !== null) {
    out.push({
      rule: 'memory_sustained',
      subject: null,
      value: round(w.rssMbAvg, 0),
      samples: w.systemSamples,
      threshold: r.rssMb,
      unit: 'MB',
      verdict: band(w.rssMbAvg, r.rssMb, w.systemSamples >= 3),
      severity: 'warning',
      ...sustained,
    });
  }
  const errPct = w.requests ? (w.errors5xx / w.requests) * 100 : 0;
  out.push({
    rule: 'error_rate',
    subject: null,
    value: round(errPct, 1),
    samples: w.requests,
    threshold: r.errorRatePct,
    unit: '%',
    verdict: band(errPct, r.errorRatePct, w.requests >= r.minRequests),
    severity: errPct >= r.errorRatePct * 2 ? 'critical' : 'warning',
    ...sustained,
  });
  out.push({
    rule: 'slow_api',
    subject: null,
    value: round(w.p95Ms, 0),
    samples: w.requests,
    threshold: r.p95Ms,
    unit: 'ms',
    verdict: band(w.p95Ms, r.p95Ms, w.requests >= r.minRequests),
    severity: 'warning',
    ...sustained,
  });
  out.push({
    rule: 'slow_db',
    subject: null,
    value: round(w.dbP95Ms, 0),
    samples: w.dbOps,
    threshold: r.dbP95Ms,
    unit: 'ms',
    verdict: band(w.dbP95Ms, r.dbP95Ms, w.dbOps >= r.minDbOps),
    severity: 'warning',
    ...sustained,
  });
  for (const [queue, series] of w.queues) {
    const first = series[0] ?? 0;
    const lastV = series[series.length - 1] ?? 0;
    const enough = series.length >= 2;
    const growing = lastV > first;
    const verdict: Observation['verdict'] = !enough
      ? 'neutral'
      : lastV >= r.queueBacklog && growing
        ? 'breach'
        : lastV < r.queueBacklog * r.resolveRatio
          ? 'healthy'
          : 'neutral';
    out.push({
      rule: 'queue_backlog',
      subject: queue,
      value: lastV,
      samples: series.length,
      threshold: r.queueBacklog,
      unit: 'jobs',
      verdict,
      severity: 'warning',
      ...sustained,
    });
  }
  return out;
}

function titleOf(service: string, o: Observation) {
  const what = LIVE_RULE_LABELS[o.rule];
  const subject = o.subject ? ` (${o.subject})` : '';
  if (o.rule === 'heartbeat_stopped') return `${service}: ${what}, silent for ${o.value} s`;
  return `${service}${subject}: ${what}, ${o.value} ${o.unit} ≥ ${o.threshold} ${o.unit}`;
}

export interface LiveMonitorOptions {
  realtime: Realtime;
  logger: Logger;
  clock?: () => number;
  thresholds?: LiveThresholds;
  autoStart?: boolean;
}

export class LiveMonitor {
  private readonly jobs: AnalysisJobs;
  private model?: Classifier;
  private loading?: Promise<void>;
  private timer: NodeJS.Timeout | null = null;
  private running: Promise<void> | null = null;
  private counters = new Map<string, { breaches: number; healthy: number }>();
  private lastResolved = new Map<string, number>();
  readonly thresholds: LiveThresholds;
  private readonly clock: () => number;

  constructor(private readonly opts: LiveMonitorOptions) {
    this.jobs = new AnalysisJobs(opts.realtime, opts.logger);
    this.thresholds = opts.thresholds ?? defaultThresholds();
    this.clock = opts.clock ?? Date.now;
  }

  start() {
    if (this.timer) return;
    this.jobs.start();
    if (process.env.SENTINEL_CATALOG_MODEL !== 'false') {
      this.loading = loadCatalogModel()
        .then((model) => {
          this.model = model;
          this.opts.logger.info({ engine: model.engine }, 'Catalog advisory model ready');
        })
        .catch(() => this.opts.logger.warn('Catalog model unavailable. Live rules remain active.'));
    }
    this.timer = setInterval(() => void this.evaluate(), this.thresholds.evalIntervalMs);
    this.timer.unref();
  }

  async stop() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    await this.running?.catch(() => undefined);
    await this.jobs.stop();
    await this.loading;
    await this.model?.close?.().catch(() => undefined);
    this.model = undefined;
  }

  /** One evaluation pass over every monitored service. Concurrent calls share the running pass. */
  evaluate(): Promise<void> {
    if (this.running) return this.running;
    this.running = this.run()
      .catch((err) => this.opts.logger.error({ err }, 'Live monitor evaluation failed'))
      .finally(() => {
        this.running = null;
      });
    return this.running;
  }

  private async windowStats(now: number) {
    const from = new Date(now - this.thresholds.windowMs);
    const docs = await MetricRollup.find({
      res: '10s',
      bucket: { $gte: from, $lte: new Date(now) },
      $or: [{ kind: { $in: ['http', 'db', 'system', 'cache'] }, key: '_total' }, { kind: 'queue' }],
    })
      .select('project environment service kind key bucket c sum min max h v g m')
      .sort({ bucket: 1 })
      .lean<
        Array<
          RollupLike & {
            project: Types.ObjectId;
            environment: string;
            service: string;
            kind: string;
            key: string;
          }
        >
      >();
    const groups = new Map<
      string,
      {
        http: Agg;
        db: Agg;
        sys: Agg;
        cache: Agg;
        cpuHistory: NonNullable<CatalogSamples['cpuHistory']>;
        queueAt: Map<string, number>;
        queues: Map<string, number[]>;
      }
    >();
    for (const d of docs) {
      const k = `${d.project.toString()}|${d.environment}|${d.service}`;
      let g = groups.get(k);
      if (!g)
        groups.set(
          k,
          (g = {
            http: new Agg(),
            db: new Agg(),
            sys: new Agg(),
            cache: new Agg(),
            cpuHistory: [],
            queueAt: new Map(),
            queues: new Map(),
          }),
        );
      if (d.kind === 'http') g.http.add(d);
      else if (d.kind === 'db') g.db.add(d);
      else if (d.kind === 'cache') g.cache.add(d);
      else if (d.kind === 'system') {
        g.sys.add(d);
        if (d.v?.n && d.m?.sampleAt) g.cpuHistory.push({ at: d.m.sampleAt, cpu: (d.v.cpu ?? 0) / d.v.n });
      } else if (d.kind === 'queue') {
        g.queueAt.set(d.key, d.m?.sampleAt ?? d.bucket.getTime());
        if (!g.queues.has(d.key)) g.queues.set(d.key, []);
        g.queues.get(d.key)!.push(Number(d.g?.waiting ?? 0));
      }
    }
    const out = new Map<string, WindowStats>();
    for (const [k, g] of groups) {
      const n = g.sys.val('n');
      out.set(k, {
        httpAt: g.http.m.sampleAt,
        systemAt: g.sys.m.sampleAt,
        queueAt: g.queueAt,
        requests: g.http.c,
        errors5xx: g.http.val('s5'),
        p95Ms: g.http.latency().p95Ms,
        dbOps: g.db.c,
        dbMean: g.db.c ? g.db.sum / g.db.c : undefined,
        cpuHistory: g.cpuHistory.slice(-3),
        hits: g.cache.val('hits'),
        misses: g.cache.val('misses'),
        cacheAt: g.cache.m.sampleAt,
        cacheErrors: g.cache.val('err'),
        dbErrors: g.db.val('err'),
        dbAt: g.db.m.sampleAt,
        dbP95Ms: g.db.latency().p95Ms,
        cpuAvg: n ? g.sys.val('cpu') / n : null,
        rssMbAvg: n ? g.sys.val('rss') / n / (1024 * 1024) : null,
        systemSamples: n,
        queues: g.queues,
      });
    }
    return out;
  }

  private async run() {
    const now = this.clock();
    const [services, stats, open, recent] = await Promise.all([
      MonitoredService.find()
        .select(
          'organization project environment name version status statusReason lastHeartbeatAt lastTelemetryAt db cache probe assessment',
        )
        .lean<ServiceLean[]>(),
      this.windowStats(now),
      LiveIncident.find({ status: 'open' }),
      LiveIncident.find({
        status: 'resolved',
        resolvedAt: { $gt: new Date(now - this.thresholds.rules.cooldownMs) },
      })
        .select('project dedupeKey resolvedAt')
        .lean(),
    ]);
    for (const i of recent) {
      const key = i.project.toString() + '|' + i.dedupeKey;
      this.lastResolved.set(key, Math.max(this.lastResolved.get(key) ?? 0, i.resolvedAt?.getTime() ?? 0));
    }
    const openByKey = new Map(open.map((i) => [`${i.project.toString()}|${i.dedupeKey}`, i]));
    const seen = new Set<string>();

    const boundProject = binding();
    for (const s of services) {
      const pid = s.project.toString();
      const w = stats.get(`${pid}|${s.environment}|${s.name}`);

      const { status, reason } = computeStatus(s, w, this.thresholds, now);
      const observations = observe(s, w, this.thresholds, now);
      const issues = dependencyIssues(s, this.thresholds, now);
      const catalog = s.name === 'shopsphere-product-service' && pid === boundProject;
      const breach = observations.find((o) => o.verdict === 'breach');
      const conflict =
        issues[0] ?? (breach ? LIVE_RULE_LABELS[breach.rule] : status !== 'HEALTHY' ? reason : undefined);
      const assessment = catalog
        ? status === 'OFFLINE'
          ? uncertain(now, 'Service offline.')
          : await assess(
              this.model,
              w,
              now,
              Math.min(this.thresholds.windowMs, this.thresholds.offlineAfterMs),
              conflict,
            )
        : undefined;
      if (status !== s.status || reason !== s.statusReason || assessment || s.assessment) {
        await MonitoredService.updateOne(
          { _id: s._id },
          {
            ...(!assessment && s.assessment ? { $unset: { assessment: 1 } } : {}),
            $set: {
              status,
              statusReason: reason,
              ...(assessment ? { assessment } : {}),
              ...(status !== s.status ? { statusChangedAt: new Date(now) } : {}),
            },
          },
        );
        if (status !== s.status) {
          this.opts.realtime.toProject(pid, 'live:service', {
            projectId: pid,
            environment: s.environment as never,
            service: s.name,
            status,
            reason,
          });
        }
      }

      if (status !== 'OFFLINE' && status !== 'UNKNOWN' && !w && s.probe?.at)
        observations.push({
          rule: 'slow_db',
          subject: null,
          unit: 'ms',
          threshold: this.thresholds.rules.dbP95Ms,
          value: 0,
          samples: 0,
          verdict: 'neutral',
          severity: 'warning',
          open: this.thresholds.rules.breachesToOpen,
          resolve: this.thresholds.rules.healthyToResolve,
        });
      for (const o of observations) {
        const dedupeKey = `${s.environment}:${s.name}:${o.rule}${o.subject ? `:${o.subject}` : ''}`;
        const ck = `${pid}|${dedupeKey}`;
        seen.add(ck);
        const c = this.counters.get(ck) ?? { breaches: 0, healthy: 0 };
        const incident = openByKey.get(ck);
        let sampleAt = incident?.recovery?.sampleAt;
        let reason =
          o.verdict === 'breach'
            ? 'Threshold exceeded'
            : o.verdict === 'healthy'
              ? 'Below recovery threshold'
              : 'Insufficient samples or within hysteresis band';
        if (incident) {
          c.healthy = incident.recovery?.healthy ?? 0;
          if (o.rule === 'slow_db') {
            const evidence = dbRecovery(
              s,
              w,
              this.thresholds,
              now,
              sampleAt?.getTime() ?? incident.openedAt.getTime(),
            );
            reason = evidence.reason;
            o.verdict = evidence.verdict;
            if (evidence.at) sampleAt = new Date(evidence.at);
            if (evidence.probeMs !== undefined) {
              o.samples = 1;
              o.value = evidence.probeMs;
            }
          } else if (o.rule !== 'heartbeat_stopped') {
            const at =
              o.rule === 'queue_backlog'
                ? w?.queueAt?.get(o.subject ?? '')
                : o.rule === 'cpu_sustained' || o.rule === 'memory_sustained'
                  ? w?.systemAt
                  : w?.httpAt;
            if (
              o.verdict === 'healthy' &&
              (!at || at > now || at <= (sampleAt?.getTime() ?? incident.openedAt.getTime()))
            ) {
              o.verdict = 'neutral';
              reason = 'Waiting for a new sample before counting another healthy evaluation';
            } else if (at && at <= now && at > (sampleAt?.getTime() ?? 0)) sampleAt = new Date(at);
            if (
              o.verdict === 'neutral' &&
              o.samples <
                (o.rule === 'slow_api' || o.rule === 'error_rate' ? this.thresholds.rules.minRequests : 1)
            )
              reason = 'Too few samples (' + o.samples + ') in the current window';
          }
        }
        if (o.verdict === 'breach') {
          c.breaches++;
          c.healthy = 0;
        } else if (o.verdict === 'healthy') {
          c.healthy++;
          c.breaches = 0;
        } else {
          c.breaches = 0; // "sustained" means consecutive breaching evaluations
        }
        this.counters.set(ck, c);
        if (incident) {
          const recovery = {
            healthy: c.healthy,
            required: o.resolve,
            state:
              o.verdict === 'breach'
                ? 'unhealthy'
                : o.verdict === 'neutral'
                  ? 'insufficient data'
                  : 'recovering',
            reason,
            sampleAt,
          };
          incident.set('recovery', recovery);
          if (c.healthy >= o.resolve) {
            incident.status = 'resolved';
            incident.set('recovery.state', 'resolved');
            incident.resolvedAt = new Date(now);
            incident.lastValue = o.value;
            incident.timeline.push({
              ts: new Date(now),
              type: 'resolved',
              message: `Recovered: ${o.value} ${o.unit} for ${c.healthy} consecutive evaluation(s)`,
            });
            await incident.save();
            this.lastResolved.set(ck, now);
            c.healthy = 0;
            this.opts.realtime.toProject(pid, 'live:incident', toLiveIncidentDTO(incident));
          } else if (o.verdict === 'neutral' || !o.samples) {
            await LiveIncident.updateOne({ _id: incident._id }, { $set: { recovery } });
          } else {
            const peak = Math.max(incident.peakValue, o.value);
            const evidence = [
              ...incident.evidence.slice(0, 1),
              ...incident.evidence.slice(1).slice(-28),
              { ts: new Date(now), value: o.value, samples: o.samples },
            ];
            await LiveIncident.updateOne(
              { _id: incident._id },
              {
                $set: { recovery, lastValue: o.value, peakValue: peak, evidence },
              },
            );
          }
          continue;
        }
        const cooling = now - (this.lastResolved.get(ck) ?? -Infinity) < this.thresholds.rules.cooldownMs;
        if (c.breaches >= o.open && !cooling) {
          try {
            const analysis = initialAnalysis(
              now,
              o,
              issues,
              w?.dbErrors ?? 0,
              w?.cacheErrors ?? 0,
              assessment,
            );
            if (pid !== boundProject) {
              analysis.state = 'limited';
              analysis.note = 'Trace source unbound. Showing local rule evidence.';
            }
            const created = await LiveIncident.create({
              organization: s.organization,
              project: s.project,
              environment: s.environment,
              service: s.name,
              rule: o.rule,
              subject: o.subject,
              dedupeKey,
              title: titleOf(s.name, o),
              severity: o.severity,
              status: 'open',
              source: 'LIVE',
              detectionMethod: 'RULE_BASED',
              analysis,
              analysisVersion: s.version ?? '',
              openedAt: new Date(now),
              threshold: o.threshold,
              unit: o.unit,
              recovery: {
                healthy: 0,
                required: o.resolve,
                state: 'unhealthy',
                reason: 'Threshold exceeded',
                sampleAt: new Date(now),
              },
              peakValue: o.value,
              lastValue: o.value,
              evidence: [{ ts: new Date(now), value: o.value, samples: o.samples }],
              timeline: [
                {
                  ts: new Date(now),
                  type: 'opened',
                  message: `Opened by rule ${o.rule}: ${o.value} ${o.unit} breached ${o.threshold} ${o.unit} for ${c.breaches} consecutive evaluation(s) (${o.samples} samples)`,
                },
              ],
            });
            if (analysis.state === 'pending') this.jobs.wake();
            this.opts.realtime.toProject(pid, 'live:incident', toLiveIncidentDTO(created));
            this.opts.logger.warn(
              { projectId: pid, service: s.name, rule: o.rule, value: o.value },
              'Live incident opened (rule-based)',
            );
          } catch (err) {
            if ((err as { code?: number }).code !== 11000) throw err; // already open (another process)
          }
        }
      }
    }
    // Forget counters for services/rules that no longer report, keeping memory bounded.
    for (const i of open)
      if (!seen.has(i.project.toString() + '|' + i.dedupeKey)) {
        await LiveIncident.updateOne(
          { _id: i._id },
          {
            $set: {
              'recovery.state': 'insufficient data',
              'recovery.reason': 'No fresh telemetry for this rule. Waiting for samples.',
              'recovery.required': this.thresholds.rules.healthyToResolve,
            },
          },
        );
      }
    for (const k of this.counters.keys()) if (!seen.has(k)) this.counters.delete(k);
    for (const [k, t] of this.lastResolved)
      if (now - t > this.thresholds.rules.cooldownMs) this.lastResolved.delete(k);
  }
}

/** Opening requires volume. Recovery may use a new, independent ping, never a cached observation. */
export function dbRecovery(
  s: ServiceLean,
  w: WindowStats | undefined,
  t: LiveThresholds,
  now: number,
  previous: number,
): { verdict: Observation['verdict']; reason: string; at?: number; probeMs?: number } {
  const cutoff = now - Math.min(t.windowMs, t.offlineAfterMs);
  const limit = t.rules.dbP95Ms * t.rules.resolveRatio;
  const probe = s.probe;
  const pingAt = probe?.at?.getTime() ?? 0;
  const dbAt = w?.dbAt ?? 0;
  if (dependencyIssues(s, t, now).some((x) => x.startsWith('MongoDB')))
    return {
      verdict: 'breach',
      reason: 'MongoDB disconnected or ping failed',
      at: Math.max(previous, pingAt, dbAt),
    };
  if (w?.dbOps && (w.dbP95Ms >= limit || w.dbErrors))
    return {
      verdict: 'breach',
      reason: 'Window still contains errors or elevated DB p95',
      at: Math.max(previous, dbAt, pingAt),
    };
  if (pingAt > cutoff && pingAt <= now && probe?.ok && probe.ms != null && probe.ms >= limit)
    return {
      verdict: 'breach',
      reason: 'MongoDB ping exceeds recovery threshold',
      at: Math.max(previous, pingAt),
      probeMs: probe.ms,
    };
  if (dbAt > Math.max(previous, cutoff) && dbAt <= now && w?.dbOps)
    return {
      verdict: 'healthy',
      at: Math.max(dbAt, Math.min(now, pingAt)),
      reason: 'Fresh successful database operations below ' + limit + ' ms',
    };
  if (pingAt > Math.max(previous, cutoff) && pingAt <= now && probe?.ok && probe.ms != null)
    return {
      verdict: 'healthy',
      at: pingAt,
      probeMs: probe.ms,
      reason: 'Fresh MongoDB ping below ' + limit + ' ms',
    };
  return { verdict: 'neutral', reason: 'Waiting for a new database sample or successful ping' };
}
