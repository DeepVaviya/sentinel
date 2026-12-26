import express from 'express';
import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { SentinelClient } from '../src/core/client.js';
import { getContext, injectHeaders, jobMetadata, runWithContext } from '../src/core/context.js';
import { expressErrorHandler, expressMiddleware } from '../src/middleware/express.js';
import { instrumentWorker } from '../src/integrations/bullmq.js';
import { instrumentIoredis } from '../src/integrations/redis.js';
import { Sentinel } from '../src/index.js';
import { KEY, baseConfig, makeClient, stubFetch } from './helpers.js';

const clients: SentinelClient[] = [];
const track = (c: SentinelClient) => (clients.push(c), c);
afterEach(async () => {
  await Promise.all(clients.splice(0).map((c) => c.shutdown()));
  await Sentinel.shutdown();
});

describe('client batching and transport', () => {
  it('sends aggregated metrics, errors and logs in one authenticated batch', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = track(makeClient({}, { fetchImpl }));
    c.recordHttp('get', '/a', 200, 12);
    c.recordDb('orders', 'find', 3);
    c.recordCacheLookup(true);
    c.recordCacheLookup(false);
    c.captureError(new Error('boom for a@b.com'));
    c.log('error', 'failed', { orderTotal: 5, password: 'x', note: 'token=abc' });
    c.log('debug', 'ignored below level');
    await c.flush();
    expect(calls).toHaveLength(1);
    const { url, headers, body } = calls[0]!;
    expect(url).toBe('http://127.0.0.1:9/api/v1/telemetry/batch');
    expect(headers.authorization).toBe(`Bearer ${KEY}`);
    expect(body.schemaVersion).toBe(1);
    expect(body.service.name).toBe('test-service');
    const types = body.events.map((e: { type: string }) => e.type).sort();
    expect(types).toEqual(['cache', 'db', 'error', 'http', 'log']);
    const err = body.events.find((e: { type: string }) => e.type === 'error');
    expect(err.message).not.toContain('a@b.com');
    const log = body.events.find((e: { type: string }) => e.type === 'log');
    expect(log.fields).toEqual({ orderTotal: 5, note: 'token=[redacted]' });
    const cache = body.events.find((e: { type: string }) => e.type === 'cache');
    expect([cache.hits, cache.misses]).toEqual([1, 1]);
    expect(c.status()).toMatchObject({ state: 'connected', sentBatches: 1, sentEvents: 5 });
  });

  it('splits by maxBatchSize', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = track(makeClient({ maxBatchSize: 2 }, { fetchImpl }));
    for (let i = 0; i < 5; i++) c.captureError(new Error(`e${i}`));
    await c.flush();
    expect(calls.map((x) => x.body.events.length)).toEqual([2, 2, 1]);
  });

  it('retries with the same batchId, then succeeds', async () => {
    const { fetchImpl, calls } = stubFetch(['network', 503, 200]);
    const c = track(makeClient({ maxRetries: 3 }, { fetchImpl }));
    c.captureError(new Error('x'));
    await c.flush();
    expect(calls).toHaveLength(3);
    expect(new Set(calls.map((x) => x.body.batchId)).size).toBe(1);
    expect(c.status()).toMatchObject({ retries: 2, sentBatches: 1, droppedEvents: 0 });
  });

  it('retains the unacknowledged prefix after maxRetries, then delivers it once before newer events', async () => {
    const { fetchImpl, calls } = stubFetch(['network', 'network', 503, 200, 200]);
    const c = track(makeClient({ maxRetries: 2 }, { fetchImpl }));
    c.captureError(new Error('x'));
    await c.flush();
    expect(calls).toHaveLength(3);
    expect(c.status()).toMatchObject({
      state: 'offline',
      failedBatches: 1,
      droppedEvents: 0,
      buffered: 1,
      retrying: true,
    });
    c.log('warn', 'new event');
    await Promise.all([c.flush(), c.flush()]);
    expect(calls).toHaveLength(5);
    expect(calls[3]!.body.batchId).toBe(calls[0]!.body.batchId);
    expect(calls[3]!.body.events).toEqual(calls[0]!.body.events);
    expect(calls[4]!.body.batchId).not.toBe(calls[0]!.body.batchId);
    expect(c.status()).toMatchObject({
      state: 'connected',
      sentEvents: 2,
      buffered: 0,
      retrying: false,
      retries: 3,
      droppedEvents: 0,
    });
  });

  it('stops sending on 401 (unauthorized) without retrying', async () => {
    const { fetchImpl, calls } = stubFetch([401]);
    const c = track(makeClient({ maxRetries: 5 }, { fetchImpl }));
    c.captureError(new Error('x'));
    await c.flush();
    c.captureError(new Error('y'));
    await c.flush();
    expect(calls).toHaveLength(1);
    expect(c.status().state).toBe('unauthorized');
  });

  it('bounds the buffer and counts dropped events', async () => {
    const c = track(makeClient({ maxQueueSize: 10 }));
    for (let i = 0; i < 25; i++) c.captureError(new Error('x'));
    expect(c.status()).toMatchObject({ buffered: 10, droppedEvents: 15 });
  });

  it('gzips large bodies', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = track(makeClient({}, { fetchImpl }));
    for (let i = 0; i < 100; i++) c.recordHttp('GET', `/route/${i}/x`, 200, i);
    await c.flush();
    expect(calls[0]!.headers['content-encoding']).toBe('gzip');
    expect(calls[0]!.body.events[0].routes).toHaveLength(100);
  });

  it('flushes buffered telemetry on shutdown and becomes a no-op', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = makeClient({}, { fetchImpl }).start();
    c.captureError(new Error('x'));
    await c.shutdown();
    const batch = calls.find((x) => x.url.endsWith('/batch'))!;
    expect(batch.body.events.some((e: { type: string }) => e.type === 'error')).toBe(true);
    expect(batch.body.events.some((e: { type: string }) => e.type === 'system')).toBe(true);
    const before = calls.length;
    c.captureError(new Error('after'));
    await c.flush();
    expect(calls.length).toBe(before);
  });

  it('shutdown does not hang when Sentinel is unreachable', async () => {
    const hanging = (() => new Promise(() => {})) as unknown as typeof fetch;
    const c = new SentinelClient(baseConfig({ requestTimeoutMs: 200 }), { fetchImpl: hanging }).start();
    c.captureError(new Error('x'));
    void c.flush();
    const t = Date.now();
    await c.shutdown();
    expect(Date.now() - t).toBeLessThan(1500);
  });

  it('does nothing when disabled', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = new SentinelClient({ enabled: false, serviceName: 'svc' } as never, { fetchImpl }).start();
    c.recordHttp('GET', '/', 200, 1);
    c.captureError(new Error('x'));
    await c.flush();
    await c.heartbeat();
    expect(calls).toHaveLength(0);
    expect(c.status()).toMatchObject({ state: 'disabled', enabled: false, buffered: 0 });
  });

  it('registers and sends heartbeats with service identity', async () => {
    const { fetchImpl, calls } = stubFetch();
    const c = track(makeClient({}, { fetchImpl }).start());
    await c.heartbeat();
    await new Promise((r) => setTimeout(r, 20));
    const paths = calls.map((x) => new URL(x.url).pathname);
    expect(paths).toContain('/api/v1/telemetry/register');
    expect(paths).toContain('/api/v1/telemetry/heartbeat');
    const hb = calls.find((x) => x.url.endsWith('/heartbeat'))!.body;
    expect(hb.service).toMatchObject({ name: 'test-service', environment: 'test', pid: process.pid });
    expect(hb.service.instanceId).toMatch(/[0-9a-f-]{36}/);
    expect(c.status().registered).toBe(true);
  });

  it('samples spans by spanSampleRate', () => {
    const c = track(makeClient({ spanSampleRate: 0 }));
    c.recordSpan({ kind: 'http', name: '/', status: 200, outcome: 'ok', durationMs: 1, correlationId: 'c1' });
    expect(c.status().buffered).toBe(0);
  });
});

describe('Sentinel facade', () => {
  it('init returns one client and exposes version and status', () => {
    const a = Sentinel.init(baseConfig({ enabled: false }));
    const b = Sentinel.init(baseConfig());
    expect(a).toBe(b);
    expect(Sentinel.version).toMatch(/^\d+\.\d+\.\d+$/);
    expect(Sentinel.status()?.state).toBe('disabled');
  });

  it('init throws on invalid explicit config', () => {
    expect(() =>
      Sentinel.init({ projectId: 'nope', apiKey: 'k', endpoint: 'x', serviceName: 's', enabled: true }),
    ).toThrow(/Invalid Sentinel SDK configuration/);
  });
});

describe('correlation', () => {
  it('propagates ids through async work, headers and job metadata', async () => {
    await runWithContext({ correlationId: 'corr-1', requestId: 'req-1' }, async () => {
      await new Promise((r) => setTimeout(r, 1));
      expect(getContext()?.correlationId).toBe('corr-1');
      expect(injectHeaders({})).toEqual({ 'x-correlation-id': 'corr-1', 'x-parent-request-id': 'req-1' });
      expect(jobMetadata()).toEqual({ correlationId: 'corr-1', parentRequestId: 'req-1' });
    });
    expect(getContext()).toBeUndefined();
  });
});

async function serve(app: express.Express) {
  const server = app.listen(0, '127.0.0.1');
  await new Promise((r) => server.once('listening', r));
  const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
  return { base, close: () => new Promise((r) => server.close(r)) };
}

describe('express middleware', () => {
  it('records routes, statuses, durations, spans and 5xx errors without sensitive data', async () => {
    const c = track(makeClient());
    const app = express();
    app.use(expressMiddleware(c));
    app.get('/health', (_req, res) => void res.json({ ok: true }));
    app.get('/items/:id', (_req, res) => {
      setTimeout(() => res.json({ ok: getContext()?.correlationId }), 30);
    });
    app.get('/boom', () => {
      throw Object.assign(new Error('db password=hunter2 failed'), { status: 500 });
    });
    app.use(expressErrorHandler(c));
    app.use(
      ((_err, _req, res, _next) => void res.status(500).json({ error: 'x' })) as express.ErrorRequestHandler,
    );
    const { base, close } = await serve(app);
    try {
      const r = await fetch(`${base}/items/65f1a2b3c4d5e6f708192a3b?token=secret`, {
        headers: { 'x-correlation-id': 'corr-abc', cookie: 'sid=1', authorization: 'Bearer zzz' },
      });
      expect(await r.json()).toEqual({ ok: 'corr-abc' });
      await fetch(`${base}/items/2`);
      await fetch(`${base}/boom`);
      await fetch(`${base}/health`);
      await fetch(`${base}/nope/123`);
    } finally {
      await close();
    }
    const http = c.http.drain()!;
    const byRoute = Object.fromEntries(http.routes.map((r) => [r.route, r]));
    expect(Object.keys(byRoute).sort()).toEqual(['/boom', '/items/:id', '[unmatched]']);
    expect(byRoute['/items/:id']!.count).toBe(2);
    expect(byRoute['/items/:id']!.minMs).toBeGreaterThanOrEqual(25);
    expect(byRoute['/boom']!.status5xx).toBe(1);
    expect(byRoute['[unmatched]']!.status4xx).toBe(1);
    const status = c.status();
    expect(status.buffered).toBeGreaterThan(0);
    // inspect buffered events through a flush to a stub
    const { fetchImpl, calls } = stubFetch();
    const c2 = track(makeClient({}, { fetchImpl }));
    // re-run a request through c2 to capture the wire payload
    const app2 = express();
    app2.use(expressMiddleware(c2));
    app2.get('/boom', () => {
      throw Object.assign(new Error('db password=hunter2 failed'), { status: 500 });
    });
    app2.use(expressErrorHandler(c2));
    app2.use(((_err, _req, res, _next) => void res.status(500).end()) as express.ErrorRequestHandler);
    const s2 = await serve(app2);
    await fetch(`${s2.base}/boom?email=a@b.com`, { headers: { cookie: 'sid=1' } });
    await s2.close();
    await c2.flush();
    const wire = JSON.stringify(calls[0]!.body);
    for (const leaked of ['hunter2', 'a@b.com', 'sid=1', 'email=']) expect(wire).not.toContain(leaked);
    const events = calls[0]!.body.events as Array<{ type: string }>;
    expect(events.filter((e) => e.type === 'error')).toHaveLength(1); // no duplicate HTTP_500 event
    expect(events.some((e) => e.type === 'span')).toBe(true);
  });

  it('counts aborted requests', async () => {
    const c = track(makeClient());
    const app = express();
    app.use(expressMiddleware(c));
    app.get('/slow', (_req, res) => void setTimeout(() => res.end('late'), 300));
    const { base, close } = await serve(app);
    const ctl = new AbortController();
    const p = fetch(`${base}/slow`, { signal: ctl.signal }).catch(() => null);
    await new Promise((r) => setTimeout(r, 50));
    ctl.abort();
    await p;
    await new Promise((r) => setTimeout(r, 350));
    await close();
    const route = c.http.drain()!.routes[0]!;
    expect(route.aborted).toBe(1);
    expect(c.active).toBe(0);
  });
});

describe('integrations', () => {
  it('times redis commands without keys and avoids double instrumentation', async () => {
    const c = track(makeClient());
    const handlers: Record<string, () => void> = {};
    const redis = {
      status: 'ready',
      sendCommand(cmd: { promise: Promise<unknown> }) {
        return cmd.promise;
      },
      on(ev: string, fn: () => void) {
        handlers[ev] = fn;
      },
    };
    instrumentIoredis(c, redis);
    instrumentIoredis(c, redis);
    await redis.sendCommand({ promise: Promise.resolve('v') });
    await redis.sendCommand({ promise: Promise.reject(new Error('x')) }).catch(() => null);
    await new Promise((r) => setTimeout(r, 1));
    const ev = c.cache.drain()!;
    expect(ev.commands.count).toBe(2);
    expect(ev.errors).toBe(1);
    expect(ev.connection.state).toBe('connected');
    handlers.end!();
    expect(c.cache.connection.state).toBe('disconnected');
  });

  it('records BullMQ job duration, failures, retries and journey spans', () => {
    const c = track(makeClient());
    const handlers: Record<string, (job: unknown) => void> = {};
    const worker = {
      name: 'emails',
      on: (ev: string, fn: (job: never) => void) => (handlers[ev] = fn as (job: unknown) => void),
    };
    instrumentWorker(c, worker);
    handlers.completed!({
      processedOn: 1000,
      finishedOn: 1040,
      attemptsMade: 1,
      data: { meta: { correlationId: 'corr-9' }, secret: 'payload' },
    });
    handlers.failed!({ processedOn: 1000, finishedOn: 1010, attemptsMade: 2, data: {} });
    const ev = c.queues.drain()!;
    expect(ev.jobs[0]).toMatchObject({ queue: 'emails', completed: 1, failed: 1, retried: 1, count: 2 });
    expect(c.status().buffered).toBe(1); // one span for the correlated job
  });
});

it('reports idle dependencies, bounded recent loss, retry causes and delivery metadata', async () => {
  const { fetchImpl, calls } = stubFetch();
  const c = track(makeClient({ maxQueueSize: 10 }, { fetchImpl }));
  c.setDbConnection('disconnected');
  c.setCacheConnection('connecting');
  c.recordDbProbe(false, 12);
  await c.flush();
  expect(calls[0]!.body.events).toMatchObject([{ type: 'db', operations: [] }, { type: 'cache' }]);
  expect(calls[0]!.body.sdk.counters.probe.ok).toBe(false);
  for (let i = 0; i < 30; i++) c.captureError(new Error('example'));
  expect(c.status()).toMatchObject({
    overflow: 20,
    capacity: 10,
    recentDrops: 20,
    lastCause: 'queue full',
    buffered: 10,
  });
  await c.heartbeat();
  expect(calls.at(-1)!.body.sdk.counters.lastDelivery).toBeTruthy();
});

it('keeps a stable id across an ambiguous acknowledgement, including redacted journey logs', async () => {
  const stored = new Map<string, string>();
  let attempts = 0;
  const fetchImpl: typeof fetch = async (_url, init) => {
    const payload = JSON.parse(String(init?.body));
    const duplicate = stored.has(payload.batchId);
    if (!duplicate) stored.set(payload.batchId, JSON.stringify(payload.events));
    if (++attempts <= 2) throw new Error('lost acknowledgement');
    return Response.json({ data: { duplicate, rejected: 0 } });
  };
  const c = track(makeClient({ maxRetries: 1 }, { fetchImpl }));
  c.log('error', 'lost response', { password: 'private-test-value' });
  await c.flush();
  await c.flush();
  expect(attempts).toBe(3);
  expect(stored.size).toBe(1);
  expect([...stored.values()].join()).not.toContain('private-test-value');
  expect(c.status()).toMatchObject({ sentEvents: 1, droppedEvents: 0, buffered: 0 });
});

it('counts retained events toward capacity and records actual losses on expiry', async () => {
  const { fetchImpl } = stubFetch([503]);
  const clock = vi.spyOn(Date, 'now').mockReturnValue(100000);
  try {
    const c = track(makeClient({ maxRetries: 1, maxQueueSize: 10, maxBatchSize: 10 }, { fetchImpl }));
    for (let i = 0; i < 10; i++) c.log('warn', 'buffered');
    await c.flush();
    c.log('warn', 'overflow');
    expect(c.status()).toMatchObject({ buffered: 10, droppedEvents: 1, overflow: 1 });
    clock.mockReturnValue(100000 + 15 * 60000);
    await c.flush();
    expect(c.status()).toMatchObject({
      buffered: 0,
      droppedEvents: 11,
      failedBatches: 1,
      retrying: false,
      lastCause: 'retry window expired',
    });
  } finally {
    clock.mockRestore();
  }
});

it('never defers permanent rejections or retries when explicitly disabled', async () => {
  for (const code of [422, 503]) {
    const { fetchImpl, calls } = stubFetch([code]);
    const c = track(makeClient({ maxRetries: code === 422 ? 3 : 0 }, { fetchImpl }));
    c.log('warn', 'message');
    await c.flush();
    await c.flush();
    expect(calls).toHaveLength(1);
    expect(c.status()).toMatchObject({ buffered: 0, droppedEvents: 1, retrying: false });
  }
});

it('drains a correlated outage journey automatically on the next scheduled flush', async () => {
  vi.useFakeTimers();
  const { fetchImpl, calls } = stubFetch([200, 503, 503, 200]);
  const c = track(makeClient({ maxRetries: 1, flushIntervalMs: 1000 }, { fetchImpl }).start());
  try {
    runWithContext({ correlationId: 'checkout-recovery', requestId: 'request-1' }, () => {
      c.log('warn', 'request completed');
      c.recordSpan({
        kind: 'http',
        name: '/orders/checkout',
        status: 200,
        outcome: 'ok',
        durationMs: 50,
        correlationId: 'checkout-recovery',
        requestId: 'request-1',
      });
    });
    await vi.advanceTimersByTimeAsync(1000);
    expect(c.status()).toMatchObject({ buffered: 2, droppedEvents: 0, retrying: true });
    await vi.advanceTimersByTimeAsync(2000);
    const batches = calls.filter((x) => x.url.endsWith('/batch'));
    expect(batches).toHaveLength(3);
    expect(new Set(batches.map((x) => x.body.batchId)).size).toBe(1);
    expect(batches.at(-1)!.body.events).toMatchObject([
      { type: 'log', correlationId: 'checkout-recovery' },
      { type: 'span', correlationId: 'checkout-recovery', requestId: 'request-1' },
    ]);
    expect(c.status()).toMatchObject({
      state: 'connected',
      buffered: 0,
      retrying: false,
      sentBatches: 1,
      sentEvents: 2,
      droppedEvents: 0,
    });
  } finally {
    vi.useRealTimers();
    await c.shutdown();
  }
});
