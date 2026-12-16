import { Types } from 'mongoose';
import {
  SERVICES,
  TIME_RANGE_MS,
  serviceHealth,
  type DashboardOverviewDTO,
  type ServiceHealth,
  type SeriesPoint,
  type TimeRange,
} from '@sentinel/shared';
import { Incident, MetricSample, Project } from '../models/index.js';
import { notFound } from '../utils/http-error.js';
import type { InferenceService } from './inference.service.js';
import { recentIncidents } from './incident.service.js';
import { toSampleDTO } from './mappers.js';
import type { SimulationManager } from './simulation/manager.js';

const SERIES_POINTS = 60;
const INCIDENT_BUCKETS = 12;
const RECENT_FOR_HEALTH = 10;
const r1 = (n: number | null | undefined) => (n == null ? null : Math.round(n * 10) / 10);

const HEALTH_RANK: Record<ServiceHealth, number> = { unknown: -1, healthy: 0, degraded: 1, critical: 2 };
const HEALTH_LABEL: Record<ServiceHealth, string> = {
  healthy: 'Healthy',
  degraded: 'Degraded',
  critical: 'Critical',
  unknown: 'No data',
};

/** Aggregates stored (simulated) samples and incidents. Every value here comes from MongoDB. */
export class DashboardService {
  constructor(
    private readonly simulations: SimulationManager,
    private readonly inference: InferenceService,
  ) {}

  async overview(
    organizationId: string,
    projectId: string | undefined,
    range: TimeRange,
    now = new Date(),
  ): Promise<DashboardOverviewDTO> {
    const orgId = new Types.ObjectId(organizationId);
    if (projectId && !(await Project.exists({ _id: projectId, organization: orgId })))
      throw notFound('Project');
    const projectMatch = projectId ? { project: new Types.ObjectId(projectId) } : {};

    const rangeMs = TIME_RANGE_MS[range];
    const since = new Date(now.getTime() - rangeMs);
    const bucketMs = Math.max(1000, Math.floor(rangeMs / SERIES_POINTS));
    const incidentBucketMs = Math.floor(rangeMs / INCIDENT_BUCKETS);
    const match = { organization: orgId, ...projectMatch, ts: { $gte: since, $lte: now } };

    const [seriesRaw, summaryRaw, latest, incidentRaw, activeIncidents, recent] = await Promise.all([
      MetricSample.aggregate<{ _id: number } & Omit<SeriesPoint, 't'>>([
        { $match: match },
        {
          $group: {
            _id: { $subtract: [{ $toLong: '$ts' }, { $mod: [{ $toLong: '$ts' }, bucketMs] }] },
            responseMs: { $avg: '$responseMs' },
            dbMs: { $avg: '$dbMs' },
            cpuPct: { $avg: '$cpuPct' },
            cacheMissPct: { $avg: '$cacheMissPct' },
            errorRatePct: { $avg: '$errorRatePct' },
            samples: { $sum: 1 },
          },
        },
        { $sort: { _id: 1 } },
      ]),
      MetricSample.aggregate<{
        responseMs: number;
        dbMs: number;
        cpuPct: number;
        cacheMissPct: number;
        errorRatePct: number;
        samples: number;
      }>([
        { $match: match },
        {
          $group: {
            _id: null,
            responseMs: { $avg: '$responseMs' },
            dbMs: { $avg: '$dbMs' },
            cpuPct: { $avg: '$cpuPct' },
            cacheMissPct: { $avg: '$cacheMissPct' },
            errorRatePct: { $avg: '$errorRatePct' },
            samples: { $sum: 1 },
          },
        },
      ]),
      MetricSample.find({ organization: orgId, ...projectMatch })
        .sort({ ts: -1 })
        .limit(RECENT_FOR_HEALTH),
      Incident.aggregate<{ _id: number; count: number }>([
        { $match: { organization: orgId, ...projectMatch, detectedAt: { $gte: since, $lte: now } } },
        {
          $group: {
            _id: {
              $subtract: [
                { $toLong: '$detectedAt' },
                { $mod: [{ $toLong: '$detectedAt' }, incidentBucketMs] },
              ],
            },
            count: { $sum: 1 },
          },
        },
      ]),
      Incident.find({ organization: orgId, ...projectMatch, isActive: true }).select('severity'),
      recentIncidents(organizationId, projectId, 5),
    ]);

    const series: SeriesPoint[] = seriesRaw.map((p) => ({
      t: new Date(p._id).toISOString(),
      responseMs: r1(p.responseMs) ?? 0,
      dbMs: r1(p.dbMs) ?? 0,
      cpuPct: r1(p.cpuPct) ?? 0,
      cacheMissPct: r1(p.cacheMissPct) ?? 0,
      errorRatePct: Math.round(p.errorRatePct * 100) / 100,
      samples: p.samples,
    }));

    const firstBucket = since.getTime() - (since.getTime() % incidentBucketMs);
    const incidentCounts = new Map(incidentRaw.map((b) => [b._id, b.count]));
    const incidentHistory = Array.from({ length: INCIDENT_BUCKETS + 1 }, (_, i) => {
      const t = firstBucket + i * incidentBucketMs;
      return { t: new Date(t).toISOString(), count: incidentCounts.get(t) ?? 0 };
    });

    // Service health uses rule thresholds over the latest samples, independent of the model.
    const recentSamples = latest.map(toSampleDTO);
    const avgRecent = (k: 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct') =>
      recentSamples.length ? recentSamples.reduce((a, s) => a + s[k], 0) / recentSamples.length : null;
    const services = SERVICES.map((def) => {
      const value = r1(avgRecent(def.metric as 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct'));
      return { key: def.key, label: def.label, value, unit: def.unit, health: serviceHealth(value, def) };
    });

    let health: ServiceHealth = recentSamples.length ? 'healthy' : 'unknown';
    for (const s of services) if (HEALTH_RANK[s.health] > HEALTH_RANK[health]) health = s.health;
    if (activeIncidents.length) {
      const incidentHealth: ServiceHealth = activeIncidents.some((i) => i.severity === 'critical')
        ? 'critical'
        : 'degraded';
      if (HEALTH_RANK[incidentHealth] > HEALTH_RANK[health]) health = incidentHealth;
    }

    const summary = summaryRaw[0];
    return {
      range,
      projectId: projectId ?? null,
      dataSource: 'simulator',
      generatedAt: now.toISOString(),
      summary: {
        health,
        healthLabel: HEALTH_LABEL[health],
        avgResponseMs: r1(summary?.responseMs),
        avgCpuPct: r1(summary?.cpuPct),
        avgErrorRatePct: summary ? Math.round(summary.errorRatePct * 100) / 100 : null,
        avgDbMs: r1(summary?.dbMs),
        avgCacheMissPct: r1(summary?.cacheMissPct),
        activeIncidents: activeIncidents.length,
        samples: summary?.samples ?? 0,
      },
      series,
      bucketMs,
      incidentHistory,
      incidentBucketMs,
      services,
      recentIncidents: recent,
      latestPrediction: recentSamples[0]?.prediction ?? null,
      simulation: projectId ? await this.simulations.getState(organizationId, projectId) : null,
      model: this.inference.info(),
    };
  }
}
