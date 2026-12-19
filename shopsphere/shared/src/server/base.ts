import { observer } from './observability.js';
import type { Redis } from 'ioredis';
import { SERVICE_NAMES, SHOP_VERSION, type ServiceKey } from '../index.js';
import { timedCheck, type ReadinessCheck } from './app.js';
import { databaseName, type ShopConfig } from './config.js';
import { createLogger, type Logger } from './logger.js';
import { Metrics } from './metrics.js';
import { MongoHandle } from './mongo.js';
import { Cache, createRedisClient } from './redis.js';
import { ServiceClient } from './service-client.js';
import { instrumentIoredis, trackMongooseConnection } from '@sentinel-ai/sdk';
import { createMonitoring } from './monitoring.js';

export interface ServiceBase {
  name: string;
  version: string;
  config: ShopConfig;
  logger: Logger;
  metrics: Metrics;
  mongo: MongoHandle;
  redis: Redis;
  cache: Cache;
  internalToken: string;
  client: (target: Exclude<ServiceKey, 'gateway'>, timeoutMs?: number) => ServiceClient;
  readiness: (opts?: { redisRequired?: boolean }) => Promise<Record<string, ReadinessCheck>>;
  close: () => Promise<void>;
}

/** The pieces every ShopSphere service builds the same way: identity, logs, metrics, its own database, Redis. */
export function createServiceBase(
  config: ShopConfig,
  key: Exclude<ServiceKey, 'gateway'>,
  opts: { logger?: Logger; db: string },
): ServiceBase {
  const name = SERVICE_NAMES[key];
  const logger =
    opts.logger ??
    createLogger({
      service: name,
      version: SHOP_VERSION,
      level: config.log.level,
      pretty: config.log.pretty,
    });
  const metrics = new Metrics(name, SHOP_VERSION);
  if (!config.internalToken) throw new Error('SHOP_INTERNAL_TOKEN is required');
  const internalToken = config.internalToken;
  const mongo = new MongoHandle({
    uri: config.mongo.uri,
    dbName: databaseName(config, opts.db),
    logger,
    metrics,
    slowMs: config.slowDbMs,
  });
  const redis = createRedisClient(config.redis.url, logger, name);
  const cache = new Cache(redis, { prefix: `${config.redis.prefix}:${key}`, metrics, logger });
  // Phase 3: live monitoring through the Sentinel SDK. Database and cache timings are reported by
  // MongoHandle and Cache (already measured there), so Mongoose itself is not instrumented twice.
  const sentinel = createMonitoring(config, name, logger);
  if (sentinel || observer.enabled)
    instrumentIoredis(sentinel, redis, (ms: number, ok: boolean) => {
      observer.span('redis command', 2, { 'db.system.name': 'redis' }, undefined, ms)?.finish(!ok);
      observer.metric('duration', 'redis_command_duration_ms', {}, ms);
      if (!ok) observer.metric('count', 'redis_failures_total', {}, 1);
    });
  let probeTimer: NodeJS.Timeout | undefined;
  if (sentinel) {
    let probing = false;
    const probe = async () => {
      if (probing) return;
      probing = true;
      try {
        const db = await timedCheck(() => mongo.ping(), 1200);
        sentinel.recordDbProbe(db.ok, db.latencyMs ?? 1200);
      } catch {
        /* Monitoring is best effort. */
      } finally {
        probing = false;
      }
    };
    probeTimer = setInterval(() => void probe(), 10000);
    probeTimer.unref();
    metrics.sentinel = sentinel;

    trackMongooseConnection(sentinel, mongo.conn as never);
  }

  return {
    name,
    version: SHOP_VERSION,
    config,
    logger,
    metrics,
    mongo,
    redis,
    cache,
    internalToken,
    client: (target, timeoutMs) =>
      new ServiceClient({ target, baseUrl: config.urls[target], internalToken, metrics, logger, timeoutMs }),
    readiness: async ({ redisRequired = false } = {}) => {
      const [db, r] = await Promise.all([
        timedCheck(() => mongo.ping(), 1000),
        timedCheck(() => redis.ping(), 800),
      ]);
      // Services that only cache keep serving (from MongoDB) while Redis is down.
      const redisCheck =
        redisRequired || r.ok ? r : { ...r, ok: true, detail: `degraded, cache bypassed: ${r.detail}` };
      return { mongodb: db, redis: redisCheck };
    },
    close: async () => {
      clearInterval(probeTimer);
      await sentinel?.shutdown();
      await mongo.close();
      redis.disconnect();
      await observer.close();
      metrics.stop();
    },
  };
}
