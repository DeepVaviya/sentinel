import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { DEFAULT_MODEL_PATH, REPO_ROOT } from './paths.js';

if (process.env.NODE_ENV !== 'test' && process.env.SENTINEL_RENDER_PILOT !== 'true') {
  loadDotenv({ path: join(REPO_ROOT, '.env'), quiet: true });
}

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  HOST: z.string().min(1).default('127.0.0.1'),
  PORT: z.coerce.number().int().min(0).max(65535).default(4000),
  MONGODB_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'MONGODB_URI must start with mongodb:// or mongodb+srv://')
    .default('mongodb://127.0.0.1:27018/sentinel'),
  CLIENT_ORIGIN: z.string().default('http://localhost:5173,http://127.0.0.1:5173'),
  SESSION_SECRET: z.string().min(32, 'SESSION_SECRET must be at least 32 characters').optional(),
  SESSION_TTL_HOURS: z.coerce
    .number()
    .positive()
    .max(24 * 30)
    .default(168),
  COOKIE_SECURE: bool,
  TRUST_PROXY: bool,
  SENTINEL_COPILOT: bool,
  SENTINEL_COPILOT_MODEL: z.enum(['qwen2.5:1.5b', 'qwen:latest']).default('qwen2.5:1.5b'),
  BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(20),
  LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SIMULATION_TICK_MS: z.coerce.number().int().min(100).max(60_000).default(1000),
  METRIC_RETENTION_HOURS: z.coerce
    .number()
    .positive()
    .max(24 * 30)
    .default(24),
  MODEL_PATH: z.string().default(DEFAULT_MODEL_PATH),
  SERVE_FRONTEND: bool,
  SENTINEL_REGISTRATION_OPEN: bool,
  SENTINEL_SOCKET_REDIS_URL: z.url({ protocol: /^rediss?$/ }).optional(),
  SENTINEL_SOCKET_PREFIX: z
    .string()
    .regex(/^[\w:-]{1,80}$/)
    .default('sentinel:dev'),
  // Phase 3: live telemetry ingestion and rule-based live monitoring (documented in docs/live-monitoring.md)
  TELEMETRY_BODY_LIMIT_KB: z.coerce.number().int().min(16).max(10_240).default(1024),
  TELEMETRY_RATE_LIMIT_PER_MIN: z.coerce.number().int().positive().default(1200),
  LIVE_EVAL_INTERVAL_MS: z.coerce.number().int().min(1000).max(300_000).default(15_000),
  LIVE_OFFLINE_AFTER_MS: z.coerce.number().int().min(5000).max(3_600_000).default(45_000),
  LIVE_WINDOW_MS: z.coerce.number().int().min(10_000).max(900_000).default(60_000),
  LIVE_DEGRADED_ERROR_RATE_PCT: z.coerce.number().min(0).max(100).default(10),
  LIVE_DEGRADED_P95_MS: z.coerce.number().positive().default(2000),
  LIVE_DEGRADED_CPU_PCT: z.coerce.number().positive().default(90),
  LIVE_CPU_PCT: z.coerce.number().positive().default(85),
  LIVE_RSS_MB: z.coerce.number().positive().default(1024),
  LIVE_ERROR_RATE_PCT: z.coerce.number().min(0).max(100).default(5),
  LIVE_P95_MS: z.coerce.number().positive().default(1500),
  LIVE_DB_P95_MS: z.coerce.number().positive().default(500),
  LIVE_QUEUE_BACKLOG: z.coerce.number().int().positive().default(100),
  LIVE_MIN_REQUESTS: z.coerce.number().int().min(1).default(20),
  LIVE_MIN_DB_OPS: z.coerce.number().int().min(1).default(10),
  LIVE_BREACHES_TO_OPEN: z.coerce.number().int().min(1).max(20).default(3),
  LIVE_HEALTHY_TO_RESOLVE: z.coerce.number().int().min(1).max(20).default(4),
  LIVE_COOLDOWN_MS: z.coerce.number().int().min(0).default(300_000),
});

// Empty values (e.g. "SESSION_SECRET=" copied from .env.example) mean "not set".
const input = Object.fromEntries(
  Object.entries(process.env).filter(([, v]) => v !== undefined && v.trim() !== ''),
);
const parsed = schema.safeParse(input);
if (!parsed.success) {
  const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
  console.error(
    `Invalid environment configuration:\n${issues}\nSee .env.example for the expected variables.`,
  );
  process.exit(1);
}

const raw = parsed.data;
const isProduction = raw.NODE_ENV === 'production';

if (isProduction && !raw.SESSION_SECRET) {
  console.error(
    'SESSION_SECRET is required in production. Generate one with: npm run secret --workspace backend',
  );
  process.exit(1);
}

export const env = {
  nodeEnv: raw.NODE_ENV,
  isProduction,
  isTest: raw.NODE_ENV === 'test',
  host: raw.HOST,
  port: raw.PORT,
  mongodbUri: raw.MONGODB_URI,
  clientOrigins: raw.CLIENT_ORIGIN.split(',')
    .map((s) => s.trim().replace(/\/$/, ''))
    .filter(Boolean),
  /** Used to sign CSRF tokens. A random per-process secret is used in development if none is set. */
  sessionSecret: raw.SESSION_SECRET ?? randomBytes(48).toString('base64url'),
  sessionSecretIsEphemeral: !raw.SESSION_SECRET,
  sessionTtlMs: raw.SESSION_TTL_HOURS * 3_600_000,
  cookieSecure: raw.COOKIE_SECURE ?? isProduction,
  trustProxy: raw.TRUST_PROXY ?? false,
  copilotEnabled: raw.SENTINEL_COPILOT ?? true,
  copilotModel: raw.SENTINEL_COPILOT_MODEL,
  bcryptRounds: raw.BCRYPT_ROUNDS,
  authRateLimitMax: raw.AUTH_RATE_LIMIT_MAX,
  logLevel: raw.LOG_LEVEL,
  simulationTickMs: raw.SIMULATION_TICK_MS,
  metricRetentionMs: raw.METRIC_RETENTION_HOURS * 3_600_000,
  modelPath: raw.MODEL_PATH,
  serveFrontend: raw.SERVE_FRONTEND ?? isProduction,
  registrationOpen: raw.SENTINEL_REGISTRATION_OPEN ?? (process.env.SENTINEL_RENDER_PILOT !== 'true'),
  socketRedisUrl: raw.SENTINEL_SOCKET_REDIS_URL,
  socketPrefix: raw.SENTINEL_SOCKET_PREFIX,
  telemetry: {
    bodyLimitBytes: raw.TELEMETRY_BODY_LIMIT_KB * 1024,
    rateLimitPerMin: raw.TELEMETRY_RATE_LIMIT_PER_MIN,
  },
  live: {
    evalIntervalMs: raw.LIVE_EVAL_INTERVAL_MS,
    offlineAfterMs: raw.LIVE_OFFLINE_AFTER_MS,
    windowMs: raw.LIVE_WINDOW_MS,
    degraded: {
      errorRatePct: raw.LIVE_DEGRADED_ERROR_RATE_PCT,
      p95Ms: raw.LIVE_DEGRADED_P95_MS,
      cpuPct: raw.LIVE_DEGRADED_CPU_PCT,
      minRequests: raw.LIVE_MIN_REQUESTS,
    },
    rules: {
      cpuPct: raw.LIVE_CPU_PCT,
      rssMb: raw.LIVE_RSS_MB,
      errorRatePct: raw.LIVE_ERROR_RATE_PCT,
      p95Ms: raw.LIVE_P95_MS,
      dbP95Ms: raw.LIVE_DB_P95_MS,
      queueBacklog: raw.LIVE_QUEUE_BACKLOG,
      minRequests: raw.LIVE_MIN_REQUESTS,
      minDbOps: raw.LIVE_MIN_DB_OPS,
      breachesToOpen: raw.LIVE_BREACHES_TO_OPEN,
      healthyToResolve: raw.LIVE_HEALTHY_TO_RESOLVE,
      resolveRatio: 0.8,
      cooldownMs: raw.LIVE_COOLDOWN_MS,
    },
  },
} as const;

export type Env = typeof env;
