import { existsSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import { config as loadDotenv } from 'dotenv';
import { z } from 'zod';

const bool = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();
const port = (d: number) => z.coerce.number().int().min(0).max(65535).default(d);
const ms = (d: number, max = 3_600_000) => z.coerce.number().int().min(0).max(max).default(d);
const url = z.string().url().optional();

const schema = z.object({
  NODE_ENV: z.enum(['development', 'test', 'production']).default('development'),
  SHOP_HOST: z.string().min(1).default('127.0.0.1'),

  GATEWAY_PORT: port(5000),
  AUTH_SERVICE_PORT: port(5001),
  PRODUCT_SERVICE_PORT: port(5002),
  CART_SERVICE_PORT: port(5003),
  ORDER_SERVICE_PORT: port(5004),
  PAYMENT_SERVICE_PORT: port(5005),
  WORKERS_PORT: port(5006),

  AUTH_SERVICE_URL: url,
  PRODUCT_SERVICE_URL: url,
  CART_SERVICE_URL: url,
  ORDER_SERVICE_URL: url,
  PAYMENT_SERVICE_URL: url,
  WORKERS_URL: url,

  SHOP_MONGO_URI: z
    .string()
    .regex(/^mongodb(\+srv)?:\/\//, 'SHOP_MONGO_URI must start with mongodb:// or mongodb+srv://')
    .default('mongodb://127.0.0.1:27019'),
  SHOP_DB_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_]{1,30}$/, 'SHOP_DB_PREFIX: lowercase letters, digits and _')
    .default('shopsphere'),
  SHOP_REDIS_URL: z
    .string()
    .regex(/^rediss?:\/\//, 'SHOP_REDIS_URL must start with redis:// or rediss://')
    .default('redis://127.0.0.1:6380'),
  SHOP_REDIS_PREFIX: z
    .string()
    .regex(/^[a-z][a-z0-9_]{0,30}$/)
    .default('shop'),

  SHOP_INTERNAL_TOKEN: z.string().min(32, 'SHOP_INTERNAL_TOKEN must be at least 32 characters').optional(),
  SHOP_CSRF_SECRET: z.string().min(32, 'SHOP_CSRF_SECRET must be at least 32 characters').optional(),
  SHOP_CLIENT_ORIGIN: z.string().default('http://localhost:5174,http://127.0.0.1:5174'),
  SHOP_COOKIE_SECURE: bool,
  SHOP_TRUST_PROXY: bool,
  SHOP_SESSION_TTL_HOURS: z.coerce.number().positive().max(720).default(168),
  SHOP_BCRYPT_ROUNDS: z.coerce.number().int().min(4).max(15).default(12),
  SHOP_AUTH_RATE_LIMIT_MAX: z.coerce.number().int().positive().default(30),

  SHOP_LOG_LEVEL: z.enum(['fatal', 'error', 'warn', 'info', 'debug', 'trace', 'silent']).default('info'),
  SHOP_LOG_PRETTY: bool,
  SHOP_SLOW_DB_MS: ms(200, 60_000),

  PAYMENT_SIM_LATENCY_MS: ms(400, 60_000),
  PAYMENT_SIM_TIMEOUT_MS: ms(4000, 120_000),
  PAYMENT_CLIENT_TIMEOUT_MS: ms(15_000, 300_000),
  RESERVATION_TTL_MINUTES: z.coerce.number().int().min(1).max(1440).default(15),
  FULFILMENT_SHIP_DELAY_MS: ms(120_000, 86_400_000),
  FULFILMENT_DELIVER_DELAY_MS: ms(300_000, 86_400_000),
  RECONCILE_INTERVAL_MS: ms(300_000, 86_400_000),
  QUEUE_DEPTH_SAMPLE_MS: ms(15_000),
  SHOP_SERVE_FRONTEND: bool,

  // Sentinel AI monitoring (Phase 3). Validated by the SDK; invalid or missing values disable monitoring.
  SENTINEL_ENABLED: bool,
  SENTINEL_ENDPOINT: z.string().optional(),
  SENTINEL_PROJECT_ID: z.string().optional(),
  SENTINEL_API_KEY: z.string().optional(),
  SENTINEL_ENVIRONMENT: z.string().optional(),
  SENTINEL_FLUSH_INTERVAL_MS: z.coerce.number().int().optional(),
  SENTINEL_SYSTEM_INTERVAL_MS: z.coerce.number().int().optional(),
  SENTINEL_HEARTBEAT_INTERVAL_MS: z.coerce.number().int().optional(),
  SENTINEL_SPAN_SAMPLE_RATE: z.coerce.number().optional(),
});

export type ShopEnv = z.infer<typeof schema>;

export interface ShopConfig {
  env: ShopEnv['NODE_ENV'];
  isProduction: boolean;
  isTest: boolean;
  host: string;
  ports: { gateway: number; auth: number; product: number; cart: number; order: number; payment: number; workers: number };
  urls: { auth: string; product: string; cart: string; order: string; payment: string; workers: string };
  mongo: { uri: string; dbPrefix: string };
  redis: { url: string; prefix: string };
  /** Shared secret that services require on every non-probe request. Null when not configured. */
  internalToken: string | null;
  csrfSecret: string | null;
  clientOrigins: string[];
  cookieSecure: boolean;
  trustProxy: boolean;
  sessionTtlHours: number;
  bcryptRounds: number;
  authRateLimitMax: number;
  log: { level: ShopEnv['SHOP_LOG_LEVEL']; pretty: boolean };
  slowDbMs: number;
  payment: { simLatencyMs: number; simTimeoutMs: number; clientTimeoutMs: number };
  reservationTtlMinutes: number;
  fulfilment: { shipDelayMs: number; deliverDelayMs: number };
  reconcileIntervalMs: number;
  queueDepthSampleMs: number;
  serveFrontend: boolean;
  /** Server-side only. The API key never reaches the storefront bundle or logs. */
  sentinel: {
    enabled: boolean;
    endpoint?: string;
    projectId?: string;
    apiKey?: string;
    environment?: string;
    flushIntervalMs?: number;
    systemIntervalMs?: number;
    heartbeatIntervalMs?: number;
    spanSampleRate?: number;
  };
}

/** Finds shopsphere/.env by walking up from the working directory (npm runs scripts in the package folder). */
export function findShopEnvFile(start = process.cwd()): string | undefined {
  let dir = resolve(start);
  for (let i = 0; i < 8; i++) {
    const candidate = basename(dir) === 'shopsphere' ? join(dir, '.env') : join(dir, 'shopsphere', '.env');
    if (existsSync(candidate)) return candidate;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
  return undefined;
}

export function parseShopConfig(source: Record<string, string | undefined>): ShopConfig {
  // Empty values (e.g. "SHOP_INTERNAL_TOKEN=" copied from .env.example) mean "not set".
  const input = Object.fromEntries(
    Object.entries(source).filter(([, v]) => v !== undefined && v.trim() !== ''),
  );
  const parsed = schema.safeParse(input);
  if (!parsed.success) {
    const issues = parsed.error.issues.map((i) => `  - ${i.path.join('.')}: ${i.message}`).join('\n');
    throw new Error(
      `Invalid ShopSphere configuration:\n${issues}\nSee shopsphere/.env.example for the expected variables.`,
    );
  }
  const e = parsed.data;
  const host = e.SHOP_HOST;
  const local = (p: number) => `http://127.0.0.1:${p}`;
  return {
    env: e.NODE_ENV,
    isProduction: e.NODE_ENV === 'production',
    isTest: e.NODE_ENV === 'test',
    host,
    ports: {
      gateway: e.GATEWAY_PORT,
      auth: e.AUTH_SERVICE_PORT,
      product: e.PRODUCT_SERVICE_PORT,
      cart: e.CART_SERVICE_PORT,
      order: e.ORDER_SERVICE_PORT,
      payment: e.PAYMENT_SERVICE_PORT,
      workers: e.WORKERS_PORT,
    },
    urls: {
      auth: e.AUTH_SERVICE_URL ?? local(e.AUTH_SERVICE_PORT),
      product: e.PRODUCT_SERVICE_URL ?? local(e.PRODUCT_SERVICE_PORT),
      cart: e.CART_SERVICE_URL ?? local(e.CART_SERVICE_PORT),
      order: e.ORDER_SERVICE_URL ?? local(e.ORDER_SERVICE_PORT),
      payment: e.PAYMENT_SERVICE_URL ?? local(e.PAYMENT_SERVICE_PORT),
      workers: e.WORKERS_URL ?? local(e.WORKERS_PORT),
    },
    mongo: { uri: e.SHOP_MONGO_URI, dbPrefix: e.SHOP_DB_PREFIX },
    redis: { url: e.SHOP_REDIS_URL, prefix: e.SHOP_REDIS_PREFIX },
    internalToken: e.SHOP_INTERNAL_TOKEN ?? null,
    csrfSecret: e.SHOP_CSRF_SECRET ?? null,
    clientOrigins: e.SHOP_CLIENT_ORIGIN.split(',')
      .map((s) => s.trim())
      .filter(Boolean),
    cookieSecure: e.SHOP_COOKIE_SECURE ?? e.NODE_ENV === 'production',
    trustProxy: e.SHOP_TRUST_PROXY ?? false,
    sessionTtlHours: e.SHOP_SESSION_TTL_HOURS,
    bcryptRounds: e.SHOP_BCRYPT_ROUNDS,
    authRateLimitMax: e.SHOP_AUTH_RATE_LIMIT_MAX,
    log: { level: e.SHOP_LOG_LEVEL, pretty: e.SHOP_LOG_PRETTY ?? false },
    slowDbMs: e.SHOP_SLOW_DB_MS,
    payment: {
      simLatencyMs: e.PAYMENT_SIM_LATENCY_MS,
      simTimeoutMs: e.PAYMENT_SIM_TIMEOUT_MS,
      clientTimeoutMs: e.PAYMENT_CLIENT_TIMEOUT_MS,
    },
    reservationTtlMinutes: e.RESERVATION_TTL_MINUTES,
    fulfilment: { shipDelayMs: e.FULFILMENT_SHIP_DELAY_MS, deliverDelayMs: e.FULFILMENT_DELIVER_DELAY_MS },
    reconcileIntervalMs: e.RECONCILE_INTERVAL_MS,
    queueDepthSampleMs: e.QUEUE_DEPTH_SAMPLE_MS,
    serveFrontend: e.SHOP_SERVE_FRONTEND ?? e.NODE_ENV === 'production',
    sentinel: {
      enabled: e.SENTINEL_ENABLED ?? false,
      endpoint: e.SENTINEL_ENDPOINT,
      projectId: e.SENTINEL_PROJECT_ID,
      apiKey: e.SENTINEL_API_KEY,
      environment: e.SENTINEL_ENVIRONMENT,
      flushIntervalMs: e.SENTINEL_FLUSH_INTERVAL_MS,
      systemIntervalMs: e.SENTINEL_SYSTEM_INTERVAL_MS,
      heartbeatIntervalMs: e.SENTINEL_HEARTBEAT_INTERVAL_MS,
      spanSampleRate: e.SENTINEL_SPAN_SAMPLE_RATE,
    },
  };
}

/** Loads shopsphere/.env (never overriding variables already set, e.g. by the dev launcher) and validates. */
export function loadShopConfig(): ShopConfig {
  if (process.env.NODE_ENV !== 'test') {
    const file = findShopEnvFile();
    if (file) loadDotenv({ path: file, quiet: true });
  }
  try {
    return parseShopConfig(process.env);
  } catch (err) {
    console.error((err as Error).message);
    process.exit(1);
  }
}

export function databaseName(config: ShopConfig, service: string): string {
  return `${config.mongo.dbPrefix}_${service}`;
}

/** Services refuse to start without the internal token: it is what keeps them gateway-only. */
export function requireInternalToken(config: ShopConfig): string {
  if (config.internalToken) return config.internalToken;
  console.error(
    'SHOP_INTERNAL_TOKEN is not set. Start everything with `npm run shop:dev` (it generates one per run) ' +
      'or set SHOP_INTERNAL_TOKEN in shopsphere/.env (at least 32 characters, same value for every service).',
  );
  process.exit(1);
}
