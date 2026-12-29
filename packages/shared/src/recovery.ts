import type { LiveRule } from './telemetry.js';
import type { Role } from './constants.js';

export const faults = [
  'db-latency',
  'db-offline',
  'redis-offline',
  'cache-miss',
  'cpu',
  'slow-api',
  'http-errors',
  'worker',
  'backlog',
  'unavailable',
] as const;
export type Fault = (typeof faults)[number];
export type RecoveryState =
  | 'RECOMMENDED'
  | 'PENDING_APPROVAL'
  | 'APPROVED'
  | 'REJECTED'
  | 'DRY_RUN'
  | 'QUEUED'
  | 'EXECUTING'
  | 'VERIFYING'
  | 'SUCCEEDED'
  | 'FAILED'
  | 'ROLLING_BACK'
  | 'ROLLED_BACK'
  | 'ROLLBACK_FAILED'
  | 'CANCELLED'
  | 'EXPIRED'
  | 'MANUAL_INTERVENTION_REQUIRED';
export type LabConfig = { fault: Fault | null; version: number; jobs: number[]; completed: number[] };
export interface Observation {
  at: number;
  sdkAgeMs?: number;
  successPct: number;
  errorPct: number;
  p50: number;
  p95: number;
  p99: number;
  dbMs: number | null;
  mongo: boolean;
  redis: boolean;
  hitPct: number | null;
  missPct: number | null;
  cpuPct: number;
  rssMb: number;
  queue: number;
  failed: number;
  retries: number;
  ready: boolean;
  slo: boolean;
  simulatedCpu: boolean;
}
export type RecoveryAction = {
  fault: Fault;
  id: string;
  version: number;
  rule: LiveRule;
  target: string;
  title: string;
  mode: 'Controlled fault removal' | 'Isolated recovery' | 'Simulation';
  risk: 'low' | 'high';
  permission: 'developer' | 'admin';
  check: string;
  before: string;
  after: string;
  rollback: string;
  timeoutMs: number;
  cooldownMs: number;
  maxRetries: number;
  required: number;
  preconditions: string;
  idempotency: string;
};
export interface RecoveryEvent {
  at: number;
  state: RecoveryState;
  actor: string;
  role: Role | 'system';
  message: string;
  sample?: Observation;
  config?: LabConfig;
}
export interface RecoveryRun {
  id: string;
  organization: string;
  project: string;
  incident: string;
  sourceId?: string;
  service: string;
  action: RecoveryAction;
  parameters: { fault: Fault };
  state: RecoveryState;
  created: number;
  detected: number;
  expires: number;
  finished?: number;
  events: RecoveryEvent[];
  baseline: Observation;
  preview?: Observation;
  latest?: Observation;
  healthy: number;
  attempts: number;
  approvedBy?: string;
  requestedBy: string;
  config: LabConfig;
  snapshot?: LabConfig;
  deadline?: number;
  binding?: string;
  approval?: string;
  sourceEvidence?: string;
  executedBy?: string;
  rollbackAt?: number;
  manualOutcome?: 'restored' | 'retired';
  sourceSummary?: string;
  due: number;
}
export interface RecoveryPlan {
  incident: string;
  title: string;
  service: string;
  environment: string;
  cause: string;
  evidence: string;
  confidence: string;
  impact: string;
  manual: string;
  alternatives: string[];
  options: { action: RecoveryAction; attempts: number; successes: number; durationMs: number | null }[];
}
export interface RecoverySummary {
  n: number;
  successes: number;
  rollbacks: number;
  failed: number;
  repeated: number;
  manual: { restored: number; retired: number };
  timings: { label: string; ms: number | null; n: number }[];
  groups: { label: string; n: number; successes: number; rollbacks: number }[];
}
export interface RecoveryCenter {
  controls: { at: number; operation: string; role: Role | 'system' }[];
  revision: number;
  enabled: boolean;
  stopped: boolean;
  blocked: boolean;
  actions: RecoveryAction[];
  plans: RecoveryPlan[];
  runs: RecoveryRun[];
  stats: RecoverySummary;
  cooldownUntil: number;
}
export const terminal: RecoveryState[] = [
  'REJECTED',
  'SUCCEEDED',
  'FAILED',
  'ROLLED_BACK',
  'CANCELLED',
  'EXPIRED',
  'MANUAL_INTERVENTION_REQUIRED',
];
export const recoveryCommands = [
  'start',
  'dry-run',
  'request',
  'approve',
  'reject',
  'execute',
  'cancel',
  'stop',
  'resume',
  'acknowledge',
] as const;
export type RecoveryCommand = (typeof recoveryCommands)[number];
