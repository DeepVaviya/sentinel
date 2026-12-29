import { setTimeout as delay } from 'node:timers/promises';
import mongoose from 'mongoose';
import { Redis } from 'ioredis';
import type { LabConfig, Observation } from '@sentinel/shared';
import { env } from '../../config/env.js';
import { serviceUnavailable } from '../../utils/http-error.js';

export function local() {
  const conn = mongoose.connection;
  return (
    !env.isProduction &&
    ['127.0.0.1', 'localhost', '::1'].includes(env.host) &&
    ['127.0.0.1', 'localhost', '::1'].includes(conn.host) &&
    conn.port === 27018 &&
    conn.readyState === 1
  );
}
export function labDb() {
  if (!local()) throw serviceUnavailable('Recovery requires local development MongoDB on 27018.');
  const conn = mongoose.connection;
  if (env.nodeEnv === 'test' && !/^sentinel_test_[a-f0-9]+$/.test(conn.name))
    throw serviceUnavailable('Test database required');
  return conn.getClient().db(env.nodeEnv === 'test' ? conn.name : 'shopsphere_recovery_lab_v1');
}
export function enabled(project: string) {
  return (
    local() &&
    process.env.SENTINEL_RECOVERY_ENABLED === 'true' &&
    project === process.env.SENTINEL_RECOVERY_PROJECT &&
    /^[a-f0-9]{24}$/.test(project)
  );
}
const fixture = 'catalog-item-001';
async function cache<T>(id: string, fn: (redis: Redis) => Promise<T>) {
  if (!/^[a-f0-9-]{36}$/.test(id)) throw serviceUnavailable('Invalid fixture identity');
  const client = new Redis({
    host: '127.0.0.1',
    port: 6380,
    db: 11,
    keyPrefix: 'sentinel:recovery:v1:' + id + ':',
    lazyConnect: true,
    connectTimeout: 800,
    commandTimeout: 1000,
    maxRetriesPerRequest: 0,
    retryStrategy: () => null,
    enableOfflineQueue: false,
  });
  client.on('error', () => undefined);
  try {
    await client.connect();
    return await fn(client);
  } finally {
    client.disconnect();
  }
}
// Creation is the only write outside the project document. A disposable cache
// entry is never shared between runs and cannot outlive its 20-minute TTL.
export async function prepare(id: string) {
  await labDb()
    .collection('catalog')
    .updateOne({ sku: fixture }, { $setOnInsert: { sku: fixture } }, { upsert: true, timeoutMS: 1500 });
  await cache(id, (r) => r.set('item', fixture, 'EX', 1200, 'NX'));
}

// A test job verifies one fixture SKU against an isolated cache. Only the
// IDs of successfully checked jobs are committed, together with the snapshot.
export async function runJobs(id: string, jobs: number[]) {
  if (!jobs.length) return;
  if (jobs.length > 3 || !jobs.every((j) => [1, 2, 3].includes(j)))
    throw serviceUnavailable('Unknown fixture job');
  await cache(id, async (redis) => {
    for (const job of jobs) {
      const item = await labDb()
        .collection('catalog')
        .findOne({ sku: fixture }, { projection: { sku: 1 }, timeoutMS: 800 });
      if (!item || item.sku !== (await redis.get('item')))
        throw serviceUnavailable('Catalog validation failed for job ' + job);
    }
  });
}
// Small, in-process ShopSphere catalog harness. No listener, URL input or business routes.
// A blocked dependency is a controlled gate. Genuine infrastructure errors throw.
export async function probe(id: string, c: LabConfig): Promise<Observation> {
  const fault = c.fault,
    mongo = fault !== 'db-offline',
    redis = fault !== 'redis-offline',
    simulatedCpu = fault === 'cpu';
  const ready = fault !== 'unavailable' && fault !== 'worker' && !simulatedCpu;
  const started = performance.now(),
    cpu = process.cpuUsage();
  const durations: number[] = [],
    reads: number[] = [];
  let hits = 0,
    errors = 0;
  await cache(id, async (client) => {
    for (let k = 0; k < 3; k++) {
      const t = performance.now();
      if (mongo) {
        if (fault === 'db-latency') await delay(120);
        const item = await labDb().collection('catalog').findOne({ sku: fixture }, { timeoutMS: 1000 });
        if (!item) throw serviceUnavailable('Catalog fixture unavailable');
        reads.push(performance.now() - t);
      }
      if (redis) {
        const entry = await client.get(fault === 'cache-miss' ? 'cold-item' : 'item');
        if (entry === fixture) hits++;
        else if (fault !== 'cache-miss') throw serviceUnavailable('Cache fixture unavailable');
      }
      if (fault === 'slow-api') await delay(150);
      const status = !ready || !mongo || !redis ? 503 : fault === 'http-errors' ? 500 : 200;
      const response = Response.json(status === 200 ? { sku: fixture } : { unavailable: true }, { status });
      if (!response.ok) errors++;
      durations.push(performance.now() - t);
    }
  });
  durations.sort((a, b) => a - b);
  const used = process.cpuUsage(cpu),
    elapsed = performance.now() - started;
  const p95 = Math.ceil(durations[2]!);
  return {
    at: Date.now(),
    successPct: 100 - (errors * 100) / 3,
    errorPct: (errors * 100) / 3,
    p50: Math.ceil(durations[1]!),
    p95,
    p99: p95,
    dbMs: reads.length ? Math.ceil(Math.max(...reads)) : null,
    mongo,
    redis,
    hitPct: redis ? (hits * 100) / 3 : null,
    missPct: redis ? 100 - (hits * 100) / 3 : null,
    cpuPct: Math.round((used.user + used.system) / Math.max(1, elapsed * 10)),
    rssMb: Math.round(process.memoryUsage().rss / 1048576),
    queue: c.jobs.length,
    failed: fault === 'worker' ? c.jobs.length : 0,
    retries: c.completed.length === 1 ? 1 : 0,
    ready,
    slo: ready && errors === 0 && p95 < 120,
    simulatedCpu,
  };
}
