import type {
  IncidentDTO,
  IncidentEventDTO,
  IncidentStatus,
  MetricSampleDTO,
  MetricSnapshot,
  ProjectDTO,
  ProjectEnvironment,
  ScenarioId,
  Severity,
} from '@sentinel/shared';
import type { IncidentDoc, IncidentEventDoc, MetricSampleDoc, ProjectDoc } from '../models/index.js';

const iso = (d: Date | null | undefined) => (d ? d.toISOString() : null);
const round = (n: number, digits = 2) => Math.round(n * 10 ** digits) / 10 ** digits;

type SampleLike = Pick<
  MetricSampleDoc,
  | 'project'
  | 'ts'
  | 'responseMs'
  | 'dbMs'
  | 'cpuPct'
  | 'cacheMissPct'
  | 'errorRatePct'
  | 'injectedScenario'
  | 'prediction'
>;

export function toSampleDTO(s: SampleLike): MetricSampleDTO {
  return {
    projectId: s.project.toString(),
    ts: s.ts.toISOString(),
    source: 'simulator',
    responseMs: s.responseMs,
    dbMs: s.dbMs,
    cpuPct: s.cpuPct,
    cacheMissPct: s.cacheMissPct,
    errorRatePct: s.errorRatePct,
    injectedScenario: s.injectedScenario as ScenarioId,
    prediction: s.prediction
      ? {
          classIndex: s.prediction.classIndex,
          label: s.prediction.label,
          confidence: s.prediction.confidence,
          probabilities: [...s.prediction.probabilities],
          modelVersion: s.prediction.modelVersion,
          predictedAt: s.prediction.predictedAt.toISOString(),
        }
      : null,
  };
}

export function snapshotOf(samples: readonly MetricSampleDTO[]): MetricSnapshot | null {
  if (!samples.length) return null;
  const avg = (k: 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct' | 'errorRatePct') =>
    round(samples.reduce((a, s) => a + s[k], 0) / samples.length, 1);
  return {
    responseMs: avg('responseMs'),
    dbMs: avg('dbMs'),
    cpuPct: avg('cpuPct'),
    cacheMissPct: avg('cacheMissPct'),
    errorRatePct: avg('errorRatePct'),
    samples: samples.length,
  };
}

export function toProjectDTO(p: ProjectDoc): ProjectDTO {
  return {
    id: p._id.toString(),
    organizationId: p.organization.toString(),
    name: p.name,
    slug: p.slug,
    description: p.description ?? '',
    environment: p.environment as ProjectEnvironment,
    createdAt: (p.createdAt as Date).toISOString(),
    updatedAt: (p.updatedAt as Date).toISOString(),
  };
}

function snap(s: unknown): MetricSnapshot | null {
  if (!s || typeof s !== 'object') return null;
  const o = s as Record<string, number>;
  if (o.samples == null) return null;
  return {
    responseMs: o.responseMs ?? 0,
    dbMs: o.dbMs ?? 0,
    cpuPct: o.cpuPct ?? 0,
    cacheMissPct: o.cacheMissPct ?? 0,
    errorRatePct: o.errorRatePct ?? 0,
    samples: o.samples ?? 0,
  };
}

export function toIncidentDTO(i: IncidentDoc, projectName: string, now = Date.now()): IncidentDTO {
  const end = i.resolvedAt?.getTime() ?? now;
  return {
    id: i._id.toString(),
    number: i.number,
    key: i.key,
    title: i.title,
    status: i.status as IncidentStatus,
    severity: i.severity as Severity,
    category: i.category,
    categoryLabel: i.categoryLabel,
    projectId: i.project.toString(),
    projectName,
    service: i.service,
    detectedAt: i.detectedAt.toISOString(),
    acknowledgedAt: iso(i.acknowledgedAt),
    recoveryApprovedAt: iso(i.recoveryApprovedAt),
    resolvedAt: iso(i.resolvedAt),
    durationMs: Math.max(0, end - i.detectedAt.getTime()),
    modelVersion: i.modelVersion,
    prediction: {
      classIndex: i.prediction?.classIndex ?? i.category,
      label: i.prediction?.label ?? i.categoryLabel,
      confidence: i.prediction?.confidence ?? 0,
      probabilities: [...(i.prediction?.probabilities ?? [])],
    },
    evidence: (i.evidence ?? []).map((e) => ({
      projectId: i.project.toString(),
      ts: e.ts.toISOString(),
      source: 'simulator' as const,
      responseMs: e.responseMs ?? 0,
      dbMs: e.dbMs ?? 0,
      cpuPct: e.cpuPct ?? 0,
      cacheMissPct: e.cacheMissPct ?? 0,
      errorRatePct: e.errorRatePct ?? 0,
      injectedScenario: (e.injectedScenario ?? 0) as ScenarioId,
      prediction:
        e.classIndex != null
          ? {
              classIndex: e.classIndex,
              label: e.label ?? '',
              confidence: e.confidence ?? 0,
              probabilities: [...(e.probabilities ?? [])],
              modelVersion: e.modelVersion ?? i.modelVersion,
              predictedAt: e.ts.toISOString(),
            }
          : null,
    })),
    metricsBefore: snap(i.metricsBefore),
    metricsAtDetection: snap(i.metricsAtDetection),
    metricsAfter: snap(i.metricsAfter),
    recommendedAction: i.recommendedAction,
    investigation: [...i.investigation],
    recoveryApprovals: i.recoveryApprovals.map((a) => ({
      action: a.action,
      approvedBy: { id: a.approvedBy.toString(), name: a.approvedByName },
      approvedAt: a.approvedAt.toISOString(),
      note: a.note ?? '',
    })),
    createdAt: (i.createdAt as Date).toISOString(),
    updatedAt: (i.updatedAt as Date).toISOString(),
  };
}

export function toIncidentEventDTO(e: IncidentEventDoc): IncidentEventDTO {
  return {
    id: e._id.toString(),
    incidentId: e.incident.toString(),
    type: e.type as IncidentEventDTO['type'],
    fromStatus: (e.fromStatus as IncidentStatus | null) ?? null,
    toStatus: (e.toStatus as IncidentStatus | null) ?? null,
    message: e.message,
    actor: e.actor ? { id: e.actor.toString(), name: e.actorName ?? 'Unknown user' } : null,
    data: (e.data as Record<string, unknown> | undefined) ?? undefined,
    at: e.at.toISOString(),
  };
}
