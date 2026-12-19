import { performance } from 'node:perf_hooks';
import type { SentinelClient } from '../core/client.js';

const INSTRUMENTED = Symbol.for('sentinel.instrumented');

interface CommandLike {
  name?: string;
  promise?: Promise<unknown>;
}
interface RedisLike {
  sendCommand(command: CommandLike, ...rest: unknown[]): unknown;
  on(event: string, fn: (...args: unknown[]) => void): unknown;
  status?: string;
}

/**
 * Times every command sent by an ioredis client. Only the command duration and outcome are recorded:
 * never keys, arguments or values. Hit/miss accounting belongs to the cache layer: call
 * client.recordCacheLookup(hit) where the app decides whether a lookup was a hit.
 */
export function instrumentIoredis(
  client: SentinelClient | null,
  redis: RedisLike,
  observe?: (ms: number, ok: boolean) => void,
) {
  const tagged = redis as unknown as Record<symbol, unknown>;
  if (tagged[INSTRUMENTED]) return;
  tagged[INSTRUMENTED] = true;
  const original = redis.sendCommand.bind(redis);
  redis.sendCommand = function (command: CommandLike, ...rest: unknown[]) {
    const start = performance.now();
    const result = original(command, ...rest);
    const record = (ok: boolean) => {
      try {
        const ms = performance.now() - start;
        client?.recordCacheCommand(ms, ok);
        observe?.(ms, ok);
      } catch {
        /* monitoring only */
      }
    };
    const p = command?.promise;
    if (p && typeof p.then === 'function') {
      p.then(
        () => record(true),
        () => record(false),
      );
    }
    return result;
  };
  if (client) trackRedisConnection(client, redis);
}

/** Reports ioredis connection state changes without timing commands. */
export function trackRedisConnection(client: SentinelClient, redis: Pick<RedisLike, 'on' | 'status'>) {
  redis.on('ready', () => client.setCacheConnection('connected'));
  redis.on('reconnecting', () => client.setCacheConnection('connecting'));
  redis.on('end', () => client.setCacheConnection('disconnected'));
  redis.on('close', () => client.setCacheConnection('disconnected'));
  redis.on('error', () => client.cache.error());
  client.setCacheConnection(
    redis.status === 'ready' ? 'connected' : redis.status === 'end' ? 'disconnected' : 'connecting',
  );
}
