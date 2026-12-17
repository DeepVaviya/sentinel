import { randomBytes } from 'node:crypto';
import { join } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';
import { DEFAULT_MODEL_PATH, REPO_ROOT } from './paths.js';

if (process.env.NODE_ENV !== 'test') {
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
  bcryptRounds: raw.BCRYPT_ROUNDS,
  authRateLimitMax: raw.AUTH_RATE_LIMIT_MAX,
  logLevel: raw.LOG_LEVEL,
  simulationTickMs: raw.SIMULATION_TICK_MS,
  metricRetentionMs: raw.METRIC_RETENTION_HOURS * 3_600_000,
  modelPath: raw.MODEL_PATH,
  serveFrontend: raw.SERVE_FRONTEND ?? isProduction,
} as const;

export type Env = typeof env;
