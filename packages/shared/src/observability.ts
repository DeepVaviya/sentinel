export type ObservedSpan = {
  id: string;
  parent: string;
  service: string;
  name: string;
  start: number;
  ms: number;
  failed: boolean;
  attributes: Record<string, string>;
};
export type ObservedTrace = {
  id: string;
  service: string;
  name: string;
  start: number;
  ms: number;
  errors: number;
  spans: ObservedSpan[];
};
export type Dependency = {
  from: string;
  to: string;
  calls: number;
  mean: number;
  errors: number;
  last: number;
};
export type Finding = {
  service: string;
  observation: string;
  value: string;
  baseline: string;
  action: string;
  trace?: string;
  severity: string;
};
export type Budget = {
  indicator: string;
  goal: number;
  total: number;
  good: number;
  bad: number;
  allowed: number;
  consumed: number;
  remaining: number;
  burn: number;
  compliance: number;
};
export type LogEntry = {
  ts: string;
  service: string;
  environment: string;
  level: string;
  message: string;
  traceId?: string;
  spanId?: string;
  correlationId?: string;
  errorClass?: string;
};
export type ObservabilityData = {
  services?: string[];
  operations?: string[];
  traces?: ObservedTrace[];
  edges?: Dependency[];
  findings?: Finding[];
  logs?: LogEntry[];
  metrics?: Record<string, number | null>;
  budgets?: (Budget | { indicator: string; goal: number; total: null })[];
  health?: { name: string; status: string; detail: string }[];
  next?: boolean;
  warning?: string;
  snapshot?: {
    traces: { id: string; name: string; ms: number; errors: number; database: string[] }[];
    logs: LogEntry[];
    version: string;
    environment: string;
    at: string;
  };
};
