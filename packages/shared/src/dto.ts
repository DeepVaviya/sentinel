import type {
  IncidentStatus,
  MonitorPhase,
  ProjectEnvironment,
  Role,
  ScenarioId,
  ServiceHealth,
  Severity,
} from './constants.js';

/* -------------------------------------------------------- API envelope */

export interface ApiSuccess<T> {
  data: T;
  meta?: Record<string, unknown>;
}

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  pageSize: number;
  total: number;
  totalPages: number;
}

/* ------------------------------------------------------------- identity */

export interface UserDTO {
  id: string;
  name: string;
  email: string;
  createdAt: string;
}

export interface MembershipDTO {
  organizationId: string;
  organizationName: string;
  organizationSlug: string;
  role: Role;
}

export interface SessionDTO {
  user: UserDTO;
  memberships: MembershipDTO[];
  activeOrganizationId: string | null;
  role: Role | null;
  expiresAt: string;
}

/* ------------------------------------------------------------- projects */

export interface ProjectDTO {
  id: string;
  organizationId: string;
  name: string;
  slug: string;
  description: string;
  environment: ProjectEnvironment;
  createdAt: string;
  updatedAt: string;
  activeIncidentCount?: number;
  simulation?: SimulationStateDTO;
}

/* ------------------------------------------------------------ telemetry */

export interface PredictionDTO {
  classIndex: number;
  label: string;
  confidence: number;
  probabilities: number[];
  modelVersion: string;
  predictedAt: string;
}

/** One simulated telemetry sample. Every sample is SIMULATED in this phase. */
export interface MetricSampleDTO {
  projectId: string;
  ts: string;
  source: 'simulator';
  responseMs: number;
  dbMs: number;
  cpuPct: number;
  cacheMissPct: number;
  errorRatePct: number;
  /** Scenario injected into the generator: ground truth for the lab, never a model input. */
  injectedScenario: ScenarioId;
  prediction: PredictionDTO | null;
}

export interface MetricSnapshot {
  responseMs: number;
  dbMs: number;
  cpuPct: number;
  cacheMissPct: number;
  errorRatePct: number;
  samples: number;
}

/* ------------------------------------------------------------ simulation */

export interface SimulationStateDTO {
  projectId: string;
  running: boolean;
  sessionId: string | null;
  scenario: ScenarioId;
  phase: MonitorPhase;
  startedAt: string | null;
  startedBy: string | null;
  abnormalStreak: number;
  abnormalClass: number | null;
  healthyStreak: number;
  activeIncidentId: string | null;
  tickMs: number;
  lastSampleAt: string | null;
}

/* ------------------------------------------------------------- incidents */

export interface IncidentEventDTO {
  id: string;
  incidentId: string;
  type:
    | 'detected'
    | 'opened'
    | 'acknowledged'
    | 'prediction_changed'
    | 'recovery_approved'
    | 'verification_started'
    | 'verification_sample'
    | 'verification_reset'
    | 'monitoring_paused'
    | 'monitoring_resumed'
    | 'resolved';
  fromStatus: IncidentStatus | null;
  toStatus: IncidentStatus | null;
  message: string;
  actor: { id: string; name: string } | null;
  data?: Record<string, unknown>;
  at: string;
}

export interface RecoveryApprovalDTO {
  action: string;
  approvedBy: { id: string; name: string };
  approvedAt: string;
  note: string;
}

export interface IncidentDTO {
  id: string;
  number: number;
  key: string;
  title: string;
  status: IncidentStatus;
  severity: Severity;
  category: number;
  categoryLabel: string;
  projectId: string;
  projectName: string;
  service: string;
  detectedAt: string;
  acknowledgedAt: string | null;
  recoveryApprovedAt: string | null;
  resolvedAt: string | null;
  durationMs: number;
  modelVersion: string;
  prediction: { classIndex: number; label: string; confidence: number; probabilities: number[] };
  evidence: MetricSampleDTO[];
  metricsBefore: MetricSnapshot | null;
  metricsAtDetection: MetricSnapshot | null;
  metricsAfter: MetricSnapshot | null;
  recommendedAction: string;
  investigation: string[];
  recoveryApprovals: RecoveryApprovalDTO[];
  createdAt: string;
  updatedAt: string;
}

export interface IncidentDetailDTO extends IncidentDTO {
  timeline: IncidentEventDTO[];
}

/* -------------------------------------------------------------- model */

export interface ModelInfoDTO {
  available: boolean;
  version: string | null;
  algorithm: string;
  classes: string[];
  features: string[];
  trainedAt: string | null;
  syntheticHoldout: { samples: number; correct: number } | null;
  loadedAt: string | null;
  error: string | null;
  note: string;
}

/* ------------------------------------------------------------ dashboard */

export interface SeriesPoint {
  t: string;
  responseMs: number;
  dbMs: number;
  cpuPct: number;
  cacheMissPct: number;
  errorRatePct: number;
  samples: number;
}

export interface DashboardOverviewDTO {
  range: string;
  projectId: string | null;
  dataSource: 'simulator';
  generatedAt: string;
  summary: {
    health: ServiceHealth;
    healthLabel: string;
    avgResponseMs: number | null;
    avgCpuPct: number | null;
    avgErrorRatePct: number | null;
    avgDbMs: number | null;
    avgCacheMissPct: number | null;
    activeIncidents: number;
    samples: number;
  };
  series: SeriesPoint[];
  bucketMs: number;
  incidentHistory: { t: string; count: number }[];
  incidentBucketMs: number;
  services: { key: string; label: string; value: number | null; unit: string; health: ServiceHealth }[];
  recentIncidents: IncidentDTO[];
  latestPrediction: PredictionDTO | null;
  simulation: SimulationStateDTO | null;
  model: ModelInfoDTO;
}
