import {
  names as modelClassNames,
  actions as modelActions,
  features as modelFeatures,
} from '@sentinel/ml/telemetry';

/* ------------------------------------------------------------------ roles */

export const ROLES = ['owner', 'admin', 'developer', 'viewer'] as const;
export type Role = (typeof ROLES)[number];

const ROLE_RANK: Record<Role, number> = { viewer: 0, developer: 1, admin: 2, owner: 3 };

export const PERMISSIONS = {
  'project:read': 'viewer',
  'project:create': 'admin',
  'project:update': 'admin',
  'project:delete': 'owner',
  'incident:read': 'viewer',
  'incident:acknowledge': 'developer',
  'simulation:control': 'developer',
  'recovery:approve': 'developer',
  'integration:read': 'developer',
  'integration:manage': 'admin',
} as const satisfies Record<string, Role>;
export type Permission = keyof typeof PERMISSIONS;

export function hasRole(role: Role, minimum: Role): boolean {
  return ROLE_RANK[role] >= ROLE_RANK[minimum];
}

export function can(role: Role | null | undefined, permission: Permission): boolean {
  return !!role && hasRole(role, PERMISSIONS[permission]);
}

/* ------------------------------------------------------- incident lifecycle */

/** Persisted status of an incident document. */
export const INCIDENT_STATUSES = [
  'open',
  'investigating',
  'recovery_approved',
  'verifying',
  'resolved',
] as const;
export type IncidentStatus = (typeof INCIDENT_STATUSES)[number];
export const ACTIVE_INCIDENT_STATUSES: readonly IncidentStatus[] = [
  'open',
  'investigating',
  'recovery_approved',
  'verifying',
];

/** Phase of a project's monitoring pipeline, shown in the lifecycle stepper. */
export const MONITOR_PHASES = [
  'monitoring',
  'anomaly_detected',
  'incident_open',
  'investigating',
  'recovery_approved',
  'verifying',
  'resolved',
] as const;
export type MonitorPhase = (typeof MONITOR_PHASES)[number];

export const PHASE_LABELS: Record<MonitorPhase, string> = {
  monitoring: 'Monitoring',
  anomaly_detected: 'Anomaly detected',
  incident_open: 'Incident open',
  investigating: 'Investigating',
  recovery_approved: 'Recovery approved',
  verifying: 'Verifying',
  resolved: 'Resolved',
};

export const STATUS_LABELS: Record<IncidentStatus, string> = {
  open: 'Open',
  investigating: 'Investigating',
  recovery_approved: 'Recovery approved',
  verifying: 'Verifying',
  resolved: 'Resolved',
};

export const SEVERITIES = ['critical', 'high', 'medium', 'low'] as const;
export type Severity = (typeof SEVERITIES)[number];

/** Consecutive matching abnormal predictions needed to open an incident. */
export const DETECTION_STREAK = 3;
/** Consecutive healthy predictions needed to resolve an incident after recovery. */
export const VERIFICATION_STREAK = 3;

/* -------------------------------------------------------- model / scenarios */

export const MODEL_CLASSES = modelClassNames as readonly string[];
export const MODEL_FEATURES = modelFeatures as readonly string[];
/** v0.1 playbook text, indexed by class. */
export const PLAYBOOK_ACTIONS = modelActions as readonly string[];

export type ScenarioId = 0 | 1 | 2 | 3;
export const SCENARIO_IDS: readonly ScenarioId[] = [0, 1, 2, 3];
export const isScenarioId = (n: unknown): n is ScenarioId => n === 0 || n === 1 || n === 2 || n === 3;

export interface ScenarioDefinition {
  id: ScenarioId;
  key: 'healthy' | 'database_slowdown' | 'worker_saturation' | 'cache_misses';
  label: string;
  icon: 'heart-pulse' | 'database' | 'cpu' | 'layers';
  service: string;
  description: string;
  symptoms: string[];
  /** Playbook action from the v0.1 classifier module. */
  recommendedAction: string;
  investigation: string[];
}

export const SCENARIOS: readonly ScenarioDefinition[] = [
  {
    id: 0,
    key: 'healthy',
    label: MODEL_CLASSES[0] ?? 'Healthy',
    icon: 'heart-pulse',
    service: 'checkout-api',
    description: 'Baseline traffic. Database, worker and cache behave normally.',
    symptoms: ['Checkout latency around 100–150 ms', 'Worker CPU near 28%', 'Cache miss rate near 10%'],
    recommendedAction: PLAYBOOK_ACTIONS[0] ?? '',
    investigation: ['Record the baseline so later anomalies can be compared against it.'],
  },
  {
    id: 1,
    key: 'database_slowdown',
    label: MODEL_CLASSES[1] ?? 'Database slowdown',
    icon: 'database',
    service: 'orders-db',
    description: 'Queries against the orders database slow down, as if an index were missing.',
    symptoms: [
      'Database time rises by 100–330 ms',
      'Checkout latency follows database time',
      'CPU and cache stay near baseline',
    ],
    recommendedAction: PLAYBOOK_ACTIONS[1] ?? '',
    investigation: [
      'Compare database time with checkout latency over the same window.',
      'List the slowest queries and check their execution plans.',
      'Test a candidate index in a disposable environment before applying it.',
    ],
  },
  {
    id: 2,
    key: 'worker_saturation',
    label: MODEL_CLASSES[2] ?? 'Worker saturation',
    icon: 'cpu',
    service: 'order-worker',
    description: 'Order workers run out of CPU headroom and requests queue behind them.',
    symptoms: [
      'Worker CPU climbs to 50–80%',
      'Latency grows sharply once CPU passes 40%',
      'Database and cache stay near baseline',
    ],
    recommendedAction: PLAYBOOK_ACTIONS[2] ?? '',
    investigation: [
      'Check worker queue depth and concurrency settings.',
      'Look for a recent deploy or traffic burst that increased work per request.',
      'Cap concurrency or add workers, then confirm latency falls.',
    ],
  },
  {
    id: 3,
    key: 'cache_misses',
    label: MODEL_CLASSES[3] ?? 'Cache misses',
    icon: 'layers',
    service: 'session-cache',
    description: 'Cached keys expire early, so more requests fall through to the database.',
    symptoms: [
      'Cache miss rate rises to 35–80%',
      'Database time rises as a side effect',
      'Worker CPU stays near baseline',
    ],
    recommendedAction: PLAYBOOK_ACTIONS[3] ?? '',
    investigation: [
      'Check key expiry (TTL) settings and recent eviction counts.',
      'Note that database time also rises: correlation alone does not establish the cause.',
      'Warm the cache, then confirm both miss rate and database time return to baseline.',
    ],
  },
];

export const scenarioById = (id: number): ScenarioDefinition => SCENARIOS[id] ?? SCENARIOS[0]!;

/* ------------------------------------------------------------- services */

export type ServiceHealth = 'healthy' | 'degraded' | 'critical' | 'unknown';

export interface ServiceDefinition {
  key: 'checkout-api' | 'orders-db' | 'order-worker' | 'session-cache';
  label: string;
  metric: 'responseMs' | 'dbMs' | 'cpuPct' | 'cacheMissPct';
  unit: string;
  /** Rule thresholds (not model output): >= degraded is degraded, >= critical is critical. */
  degraded: number;
  critical: number;
}

export const SERVICES: readonly ServiceDefinition[] = [
  {
    key: 'checkout-api',
    label: 'Checkout API',
    metric: 'responseMs',
    unit: 'ms',
    degraded: 250,
    critical: 500,
  },
  { key: 'orders-db', label: 'Orders database', metric: 'dbMs', unit: 'ms', degraded: 100, critical: 200 },
  { key: 'order-worker', label: 'Order worker', metric: 'cpuPct', unit: '%', degraded: 55, critical: 70 },
  {
    key: 'session-cache',
    label: 'Session cache',
    metric: 'cacheMissPct',
    unit: '%',
    degraded: 25,
    critical: 45,
  },
];

export function serviceHealth(value: number | null | undefined, def: ServiceDefinition): ServiceHealth {
  if (value == null || !Number.isFinite(value)) return 'unknown';
  if (value >= def.critical) return 'critical';
  if (value >= def.degraded) return 'degraded';
  return 'healthy';
}

/* ------------------------------------------------------------ time ranges */

export const TIME_RANGES = ['15m', '1h', '6h', '24h'] as const;
export type TimeRange = (typeof TIME_RANGES)[number];
export const TIME_RANGE_MS: Record<TimeRange, number> = {
  '15m': 15 * 60_000,
  '1h': 60 * 60_000,
  '6h': 6 * 60 * 60_000,
  '24h': 24 * 60 * 60_000,
};

export const PROJECT_ENVIRONMENTS = ['production', 'staging', 'development'] as const;
export type ProjectEnvironment = (typeof PROJECT_ENVIRONMENTS)[number];
