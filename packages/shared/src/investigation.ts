import { z } from 'zod';
import { liveQuerySchema, type LiveRange } from './telemetry.js';

export const dashboardMetrics = {
  p95: 'HTTP p95',
  p99: 'HTTP p99',
  p50: 'HTTP p50',
  db: 'Database p95',
  errors: 'HTTP 5xx rate',
  requests: 'HTTP requests',
  cpu: 'CPU usage',
} as const;
export type DashboardMetric = keyof typeof dashboardMetrics;
export const dashboardQuery = liveQuerySchema
  .pick({ projectId: true, range: true })
  .extend({
    metric: z.enum(['p95', 'p99', 'p50', 'db', 'errors', 'requests', 'cpu']),
  })
  .strict();

export interface IncidentDashboard {
  metric: DashboardMetric;
  range: LiveRange;
  unit: string;
  from: string;
  until: string;
  threshold: number | null;
  minimum: number;
  complete: boolean;
  rows: Array<{ service: string; value: number; count: number }>;
  outlook: Array<{ service: string; values: number[]; next: number; warning: boolean }>;
}
export interface InvestigationDTO {
  lab?:string[];
  id: string;
  asOf: string;
  from: string;
  until: string;
  truncated: boolean;
  events: Array<{
    ts: string;
    service: string;
    kind: 'opened' | 'resolved' | 'reading' | 'failure' | 'related' | 'link' | 'lab';
    caller?: string;
    text: string;
  }>;
  related: Array<{ id: string; service: string; rule: string; openedAt: string; resolvedAt: string | null }>;
  prior: Array<{
    id: string;
    openedAt: string;
    resolvedAt: string;
    peak: number;
    recovery: string | null;
    lead: string | null;
  }>;
  impact: {
    observed: number | null;
    failed: number | null;
    payments: number | null;
    timeouts: number | null;
    scope: 'sampled' | 'limited' | 'unavailable';
  };
  signals: Array<{ type: 'support' | 'limit' | 'conflict'; text: string }>;
  metrics: { requests: number; serverErrors: number; dbOps: number; dbErrors: number } | null;
  logs: { entries: number; errors: number } | null;
}
