import type { ResolvedConfig, SentinelConfig, ServiceEnvironment } from '../types/index.js';

export const DEFAULTS = {
  enabled: true,
  environment: 'development' as ServiceEnvironment,
  systemIntervalMs: 5000,
  flushIntervalMs: 10_000,
  heartbeatIntervalMs: 15_000,
  maxBatchSize: 500,
  maxQueueSize: 5000,
  requestTimeoutMs: 5000,
  maxRetries: 5,
  compression: true,
  spanSampleRate: 1,
  slowDbMs: 200,
  ignorePaths: ['/health', '/ready', '/metrics', '/api/v1/health', '/api/v1/ready', '/favicon.ico'],
  maxRoutes: 200,
  logLevel: 'warn' as const,
};

const ENVIRONMENTS: readonly ServiceEnvironment[] = ['development', 'staging', 'production', 'test'];

export class SentinelConfigError extends Error {
  constructor(public readonly issues: string[]) {
    super(`Invalid Sentinel SDK configuration: ${issues.join('; ')}`);
    this.name = 'SentinelConfigError';
  }
}

function int(name: string, v: unknown, min: number, max: number, issues: string[]): number | undefined {
  if (v === undefined) return undefined;
  const n = typeof v === 'string' ? Number(v) : v;
  if (typeof n !== 'number' || !Number.isInteger(n) || n < min || n > max) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return undefined;
  }
  return n;
}

/** Validates configuration and applies defaults. Throws SentinelConfigError listing every problem. */
export function resolveConfig(input: Partial<SentinelConfig>): ResolvedConfig {
  const issues: string[] = [];
  const enabled = input.enabled ?? DEFAULTS.enabled;

  const projectId = String(input.projectId ?? '').trim();
  const apiKey = String(input.apiKey ?? '').trim();
  const endpoint = String(input.endpoint ?? '').trim().replace(/\/+$/, '');
  const serviceName = String(input.serviceName ?? '').trim();

  if (enabled) {
    if (!/^[a-f0-9]{24}$/i.test(projectId)) issues.push('projectId must be a 24-character Sentinel project id');
    if (!/^snt_[A-Za-z0-9_-]{20,}$/.test(apiKey)) issues.push('apiKey must be a Sentinel ingestion key (snt_...)');
    try {
      const u = new URL(endpoint);
      if (u.protocol !== 'http:' && u.protocol !== 'https:') throw new Error('protocol');
    } catch {
      issues.push('endpoint must be an http(s) URL such as http://127.0.0.1:4000');
    }
  }
  if (!/^[a-z0-9][a-z0-9._-]{0,63}$/i.test(serviceName)) {
    issues.push('serviceName must be 1-64 characters of letters, digits, ".", "_" or "-"');
  }
  const environment = input.environment ?? DEFAULTS.environment;
  if (!ENVIRONMENTS.includes(environment)) issues.push(`environment must be one of ${ENVIRONMENTS.join(', ')}`);
  const rate = input.spanSampleRate ?? DEFAULTS.spanSampleRate;
  if (typeof rate !== 'number' || rate < 0 || rate > 1) issues.push('spanSampleRate must be between 0 and 1');

  const cfg: ResolvedConfig = {
    projectId,
    apiKey,
    endpoint,
    serviceName,
    serviceVersion: String(input.serviceVersion ?? '0.0.0').slice(0, 40),
    environment,
    enabled,
    systemIntervalMs: int('systemIntervalMs', input.systemIntervalMs, 250, 300_000, issues) ?? DEFAULTS.systemIntervalMs,
    flushIntervalMs: int('flushIntervalMs', input.flushIntervalMs, 100, 300_000, issues) ?? DEFAULTS.flushIntervalMs,
    heartbeatIntervalMs: int('heartbeatIntervalMs', input.heartbeatIntervalMs, 500, 300_000, issues) ?? DEFAULTS.heartbeatIntervalMs,
    maxBatchSize: int('maxBatchSize', input.maxBatchSize, 1, 1000, issues) ?? DEFAULTS.maxBatchSize,
    maxQueueSize: int('maxQueueSize', input.maxQueueSize, 10, 100_000, issues) ?? DEFAULTS.maxQueueSize,
    requestTimeoutMs: int('requestTimeoutMs', input.requestTimeoutMs, 100, 60_000, issues) ?? DEFAULTS.requestTimeoutMs,
    maxRetries: int('maxRetries', input.maxRetries, 0, 20, issues) ?? DEFAULTS.maxRetries,
    compression: input.compression ?? DEFAULTS.compression,
    spanSampleRate: rate,
    slowDbMs: int('slowDbMs', input.slowDbMs, 1, 600_000, issues) ?? DEFAULTS.slowDbMs,
    ignorePaths: input.ignorePaths ?? DEFAULTS.ignorePaths,
    maxRoutes: int('maxRoutes', input.maxRoutes, 1, 5000, issues) ?? DEFAULTS.maxRoutes,
    logLevel: input.logLevel ?? DEFAULTS.logLevel,
    onDiagnostic: input.onDiagnostic,
  };
  if (issues.length) throw new SentinelConfigError(issues);
  return cfg;
}

/**
 * Reads SENTINEL_* environment variables. Explicit options passed to init() win.
 * SENTINEL_ENABLED=false (or a missing key/project/endpoint) disables the SDK.
 */
export function configFromEnv(env: NodeJS.ProcessEnv = process.env): Partial<SentinelConfig> {
  const v = (k: string) => {
    const x = env[k];
    return x === undefined || x.trim() === '' ? undefined : x.trim();
  };
  const num = (k: string) => (v(k) === undefined ? undefined : Number(v(k)));
  const enabledRaw = v('SENTINEL_ENABLED');
  return {
    enabled: enabledRaw === undefined ? undefined : enabledRaw === 'true' || enabledRaw === '1',
    projectId: v('SENTINEL_PROJECT_ID'),
    apiKey: v('SENTINEL_API_KEY'),
    endpoint: v('SENTINEL_ENDPOINT'),
    environment: v('SENTINEL_ENVIRONMENT') as ServiceEnvironment | undefined,
    flushIntervalMs: num('SENTINEL_FLUSH_INTERVAL_MS'),
    systemIntervalMs: num('SENTINEL_SYSTEM_INTERVAL_MS'),
    heartbeatIntervalMs: num('SENTINEL_HEARTBEAT_INTERVAL_MS'),
    spanSampleRate: v('SENTINEL_SPAN_SAMPLE_RATE') === undefined ? undefined : Number(v('SENTINEL_SPAN_SAMPLE_RATE')),
  };
}
