import { createHash } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { Redis } from 'ioredis';
import { currentContext } from './context.js';
import type { Logger } from './logger.js';
import type { Metrics } from './metrics.js';

export function parseRedisUrl(url: string) {
  const u = new URL(url);
  const db = Number(u.pathname.replace('/', '') || 0);
  return {
    host: u.hostname,
    port: Number(u.port || 6379),
    db: Number.isFinite(db) ? db : 0,
    username: u.username ? decodeURIComponent(u.username) : undefined,
    password: u.password ? decodeURIComponent(u.password) : undefined,
    tls: u.protocol === 'rediss:' ? {} : undefined,
  };
}

/** A cache client that fails fast while Redis is down, so callers can fall back to the database. */
export function createRedisClient(url: string, logger: Logger, name: string): Redis {
  const client = new Redis(url, {
    connectionName: name,
    maxRetriesPerRequest: 1,
    commandTimeout: 1000,
    enableOfflineQueue: false,
    retryStrategy: (times) => Math.min(times * 500, 5000),
  });
  let lastWarn = 0;
  client.on('error', (err) => {
    if (Date.now() - lastWarn > 30_000) {
      lastWarn = Date.now();
      logger.warn(
        { err: err.message },
        'Redis unavailable; caching disabled until it reconnects. Run `npm run shop:db:up`.',
      );
    }
  });
  client.on('ready', () => logger.info(`Redis connected (${name})`));
  return client;
}

export function hashKey(value: unknown): string {
  return createHash('sha1').update(JSON.stringify(value)).digest('hex').slice(0, 20);
}

/**
 * Cache-aside helper. Every lookup is recorded as a hit, miss or error (metrics and request context).
 * Redis failures never fail a request: they count as misses and the loader runs.
 */
export class Cache {
  constructor(
    private readonly redis: Redis,
    private readonly opts: { prefix: string; metrics: Metrics; logger: Logger },
  ) {}

  key(ns: string, k: string) {
    return `${this.opts.prefix}:${ns}:${k}`;
  }

  private get available() {
    return this.redis.status === 'ready';
  }

  private track(ns: string, result: 'hit' | 'miss' | 'error' | 'skip', op: string, start: number) {
    const ms = performance.now() - start;
    this.opts.metrics.inc('cache_requests_total', { namespace: ns, result });
    this.opts.metrics.observe('cache_operation_duration_ms', { op }, ms);
    const sentinel = this.opts.metrics.sentinel;
    if (sentinel) {
      if (result === 'error') sentinel.recordCacheError();
      else sentinel.recordCacheLookup(result === 'hit');
    }
    const ctx = currentContext();
    if (ctx && (result === 'hit' || result === 'miss' || result === 'skip')) {
      if (result === 'hit') ctx.cache.hits++;
      else ctx.cache.misses++;
    }
  }

  async get<T>(ns: string, k: string): Promise<T | undefined> {
    const start = performance.now();
    if (!this.available) {
      this.track(ns, 'skip', 'get', start);
      return undefined;
    }
    try {
      const raw = await this.redis.get(this.key(ns, k));
      this.track(ns, raw === null ? 'miss' : 'hit', 'get', start);
      return raw === null ? undefined : (JSON.parse(raw) as T);
    } catch (err) {
      this.track(ns, 'error', 'get', start);
      this.opts.logger.debug({ err: (err as Error).message, ns }, 'Cache read failed');
      return undefined;
    }
  }

  async set(ns: string, k: string, value: unknown, ttlSec: number): Promise<void> {
    if (!this.available) return;
    const start = performance.now();
    try {
      await this.redis.set(this.key(ns, k), JSON.stringify(value), 'EX', ttlSec);
    } catch (err) {
      this.opts.logger.debug({ err: (err as Error).message, ns }, 'Cache write failed');
    } finally {
      this.opts.metrics.observe('cache_operation_duration_ms', { op: 'set' }, performance.now() - start);
    }
  }

  async del(ns: string, ...keys: string[]): Promise<void> {
    if (!keys.length || !this.available) return;
    try {
      await this.redis.del(...keys.map((k) => this.key(ns, k)));
      this.opts.metrics.inc('cache_invalidations_total', { namespace: ns }, keys.length);
    } catch (err) {
      this.opts.logger.warn({ err: (err as Error).message, ns }, 'Cache invalidation failed');
    }
  }

  /** Returns the cached value or loads, stores and returns it. `hit` tells the caller which happened. */
  async wrap<T>(
    ns: string,
    k: string,
    ttlSec: number,
    loader: () => Promise<T>,
  ): Promise<{ value: T; hit: boolean }> {
    const cached = await this.get<T>(ns, k);
    if (cached !== undefined) return { value: cached, hit: true };
    const value = await loader();
    await this.set(ns, k, value, ttlSec);
    return { value, hit: false };
  }

  /** Version counters let a whole family of keys (e.g. every product list) be invalidated with one INCR. */
  async version(name: string): Promise<number> {
    if (!this.available) return 0;
    try {
      return Number((await this.redis.get(this.key('version', name))) ?? 0);
    } catch {
      return 0;
    }
  }

  async bumpVersion(name: string): Promise<void> {
    if (!this.available) return;
    try {
      await this.redis.incr(this.key('version', name));
      this.opts.metrics.inc('cache_invalidations_total', { namespace: `version:${name}` });
    } catch (err) {
      this.opts.logger.warn({ err: (err as Error).message, name }, 'Cache version bump failed');
    }
  }
}
