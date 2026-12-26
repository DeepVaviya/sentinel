import { randomUUID } from 'node:crypto';
import { gzipSync } from 'node:zlib';
import { io as ioClient } from 'socket.io-client';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SentinelClient, expressMiddleware, runWithContext } from '@sentinel-ai/sdk';
import express from 'express';
import type { AddressInfo } from 'node:net';
import { HISTOGRAM_BASE_MS, HISTOGRAM_BUCKETS, HISTOGRAM_GROWTH } from '@sentinel/shared';
import { IngestionKey, LiveIncident, MetricSample, MonitoredService } from '../models/index.js';
import { logger } from '../config/logger.js';
import { LiveMonitor, defaultThresholds } from '../services/live/monitor.js';
import {
  API,
  addMember,
  createProject,
  registerUser,
  startTestApp,
  type TestContext,
  type TestUser,
} from './helpers.js';

let now = Date.now();
const clock = () => now;
const advance = (ms: number) => {
  now += ms;
};

let ctx: TestContext;
let owner: TestUser;
let project: { id: string };
let apiKey: string;

const thresholds = { ...defaultThresholds(), rules: { ...defaultThresholds().rules, cooldownMs: 300_000 } };

beforeAll(async () => {
  ctx = await startTestApp({ live: { clock, thresholds } });
  owner = await registerUser(ctx.app);
  project = await createProject(owner, 'ShopSphere');
  const res = await owner.agent
    .post(`${API}/projects/${project.id}/ingestion-keys`)
    .set('X-CSRF-Token', owner.csrf)
    .send({ name: 'local dev' })
    .expect(201);
  apiKey = res.body.data.apiKey;
});

afterAll(async () => {
  await ctx?.close();
});

const iso = (t = now) => new Date(t).toISOString();

function identity(name: string, instanceId = randomUUID()) {
  return {
    name,
    version: '1.0.0',
    environment: 'test',
    instanceId,
    hostname: 'h',
    pid: 1,
    runtime: 'node v22',
    startedAt: iso(),
  };
}
const sdk = {
  name: '@sentinel-ai/sdk',
  version: '0.3.0',
  counters: { droppedEvents: 0, failedBatches: 0, retries: 0, buffered: 0 },
};

function hist(ms: number, count: number): Array<[number, number]> {
  const i = Math.min(
    HISTOGRAM_BUCKETS - 1,
    Math.ceil(Math.log(ms / HISTOGRAM_BASE_MS) / Math.log(HISTOGRAM_GROWTH) - 1e-9),
  );
  return [[i, count]];
}

function httpEvent(route: string, count: number, s5: number, ms = 20) {
  return {
    type: 'http',
    id: randomUUID(),
    ts: iso(),
    windowSec: 10,
    routes: [
      {
        method: 'GET',
        route,
        count,
        sumMs: ms * count,
        minMs: ms,
        maxMs: ms,
        p50: ms,
        p95: ms,
        p99: ms,
        hist: hist(ms, count),
        status2xx: count - s5,
        status3xx: 0,
        status4xx: 0,
        status5xx: s5,
        aborted: 0,
      },
    ],
  };
}

function batch(service: ReturnType<typeof identity>, events: unknown[], batchId = randomUUID()) {
  return { schemaVersion: 1, batchId, sentAt: iso(), sdk, service, events };
}

const post = (path: string, body: unknown, key = apiKey) =>
  request(ctx.app)
    .post(`${API}/telemetry${path}`)
    .set('Authorization', `Bearer ${key}`)
    .send(body as object);

const live = (path: string, query: Record<string, string> = {}, user = owner) =>
  user.agent.get(`${API}/monitoring/${path}`).query({ projectId: project.id, ...query });

describe('ingestion keys', () => {
  it('shows the full key once and stores only a hash', async () => {
    expect(apiKey).toMatch(/^snt_[a-f0-9]{12}_[A-Za-z0-9_-]{32}$/);
    const list = await owner.agent.get(`${API}/projects/${project.id}/ingestion-keys`).expect(200);
    const text = JSON.stringify(list.body);
    expect(text).not.toContain(apiKey);
    expect(text).not.toContain('hash');
    expect(list.body.data[0].masked).toMatch(/^snt_[a-f0-9]{12}_•+.{4}$/);
    const doc = await IngestionKey.findOne({}).lean();
    // The 32-character base64url secret can itself contain underscores.
    expect(JSON.stringify(doc)).not.toContain(apiKey.slice(-32));
    expect(doc!.hash).toMatch(/^[a-f0-9]{64}$/);
  });

  it('enforces roles: viewer cannot list, developer cannot create', async () => {
    const viewer = await addMember(ctx.app, owner, 'viewer');
    await viewer.agent.get(`${API}/projects/${project.id}/ingestion-keys`).expect(403);
    const dev = await addMember(ctx.app, owner, 'developer');
    await dev.agent.get(`${API}/projects/${project.id}/ingestion-keys`).expect(200);
    await dev.agent
      .post(`${API}/projects/${project.id}/ingestion-keys`)
      .set('X-CSRF-Token', dev.csrf)
      .send({ name: 'x' })
      .expect(403);
  });

  it('revoke and rotate stop the old key immediately', async () => {
    const created = await owner.agent
      .post(`${API}/projects/${project.id}/ingestion-keys`)
      .set('X-CSRF-Token', owner.csrf)
      .send({ name: 'temp' })
      .expect(201);
    const key1 = created.body.data.apiKey as string;
    const hb = {
      schemaVersion: 1,
      sentAt: iso(),
      sdk,
      service: identity('rot-svc'),
      activeRequests: 0,
      uptimeSec: 1,
    };
    await post('/heartbeat', hb, key1).expect(200);
    const rotated = await owner.agent
      .post(`${API}/projects/${project.id}/ingestion-keys/${created.body.data.key.id}/rotate`)
      .set('X-CSRF-Token', owner.csrf)
      .expect(201);
    const key2 = rotated.body.data.apiKey as string;
    await post('/heartbeat', hb, key1).expect(401);
    await post('/heartbeat', hb, key2).expect(200);
    await owner.agent
      .post(`${API}/projects/${project.id}/ingestion-keys/${rotated.body.data.key.id}/revoke`)
      .set('X-CSRF-Token', owner.csrf)
      .expect(200);
    await post('/heartbeat', hb, key2).expect(401);
    await MonitoredService.deleteMany({ name: 'rot-svc' });
  });
});

describe('telemetry ingestion', () => {
  it('rejects missing, malformed and unknown keys and project mismatches', async () => {
    const hb = {
      schemaVersion: 1,
      sentAt: iso(),
      sdk,
      service: identity('x'),
      activeRequests: 0,
      uptimeSec: 1,
    };
    await request(ctx.app).post(`${API}/telemetry/heartbeat`).send(hb).expect(401);
    await post('/heartbeat', hb, 'snt_nope').expect(401);
    await post('/heartbeat', hb, `snt_aaaaaaaaaaaa_${'a'.repeat(32)}`).expect(401);
    const r = await request(ctx.app)
      .post(`${API}/telemetry/heartbeat`)
      .set('Authorization', `Bearer ${apiKey}`)
      .set('X-Sentinel-Project', 'f'.repeat(24))
      .send(hb)
      .expect(403);
    expect(r.body.error.code).toBe('PROJECT_MISMATCH');
  });

  it('rejects a corrupt gzip body with 400, not 500', async () => {
    const r = await request(ctx.app)
      .post(`${API}/telemetry/batch`)
      .set('Authorization', `Bearer ${apiKey}`)
      .set('Content-Type', 'application/json')
      .set('Content-Encoding', 'gzip')
      .serialize((x: unknown) => x as string)
      .send(Buffer.from('not gzip at all'))
      .expect(400);
    expect(r.body.error.code).toBe('INVALID_ENCODING');
  });

  it('validates payloads and timestamps', async () => {
    const bad = await post('/batch', { schemaVersion: 1, batchId: 'x' }).expect(400);
    expect(bad.body.error.code).toBe('VALIDATION_ERROR');
    const old = await post('/batch', {
      ...batch(identity('svc-a'), []),
      sentAt: iso(now - 3 * 3600_000),
    }).expect(422);
    expect(old.body.error.code).toBe('TIMESTAMP_OUT_OF_RANGE');
    const mixed = await post(
      '/batch',
      batch(identity('svc-a'), [
        { ...httpEvent('/x', 1, 0), ts: iso(now - 2 * 3600_000) },
        httpEvent('/x', 1, 0),
      ]),
    ).expect(202);
    expect(mixed.body.data).toMatchObject({ accepted: 1, rejected: 1, duplicate: false });
  });

  it('accepts gzip bodies and de-duplicates retried batches', async () => {
    const svc = identity('dedupe-svc');
    const b = batch(svc, [httpEvent('/dup', 10, 0)]);
    const send = () =>
      request(ctx.app)
        .post(`${API}/telemetry/batch`)
        .set('Authorization', `Bearer ${apiKey}`)
        .set('Content-Type', 'application/json')
        .set('Content-Encoding', 'gzip')
        .serialize((x: unknown) => x as string) // send the gzip bytes as-is (superagent would JSON-encode a Buffer)
        .send(gzipSync(JSON.stringify(b)));
    expect((await send().expect(202)).body.data.duplicate).toBe(false);
    expect((await send().expect(200)).body.data.duplicate).toBe(true);
    const ep = await live('endpoints', { range: '5m', service: 'dedupe-svc' }).expect(200);
    expect(ep.body.data.endpoints[0]).toMatchObject({ route: '/dup', requests: 10 });
  });

  it('rejects oversized bodies', async () => {
    const big = { schemaVersion: 1, pad: 'x'.repeat(1100 * 1024) };
    const r = await post('/batch', big).expect(413);
    expect(r.body.error.code).toBe('PAYLOAD_TOO_LARGE');
  });
});

describe('real SDK -> Sentinel', () => {
  it('delivers metrics, errors, spans and heartbeats that the dashboard API reads back', async () => {
    // Serve this test app over HTTP so the SDK uses real fetch.
    const sentinel = ctx.httpServer.address() as AddressInfo;
    const client = new SentinelClient({
      projectId: project.id,
      apiKey,
      endpoint: `http://127.0.0.1:${sentinel.port}`,
      serviceName: 'product-service',
      environment: 'test',
      flushIntervalMs: 60_000,
      heartbeatIntervalMs: 60_000,
      systemIntervalMs: 60_000,
    });
    const shop = express();
    shop.use(expressMiddleware(client));
    shop.get('/api/products/:id', (_req, res) => {
      client.recordDb('products', 'findOne', 4);
      client.recordCacheLookup(false);
      res.json({ ok: true });
    });
    shop.get('/api/fail', () => {
      throw new Error('kaboom for someone@example.com');
    });
    shop.use(((_e, _q, res, _n) => void res.status(500).json({})) as express.ErrorRequestHandler);
    const server = shop.listen(0, '127.0.0.1');
    await new Promise((r) => server.once('listening', r));
    const base = `http://127.0.0.1:${(server.address() as AddressInfo).port}`;
    try {
      client.start();
      for (let i = 0; i < 5; i++)
        await fetch(`${base}/api/products/65f1a2b3c4d5e6f708192a3${i}`, {
          headers: { 'x-correlation-id': 'journey-123' },
        });
      await fetch(`${base}/api/fail`);
      client.recordQueueSnapshot({
        name: 'emails',
        waiting: 3,
        active: 1,
        delayed: 0,
        failed: 0,
        completed: 10,
        oldestWaitingAgeMs: 1200,
      });
      runWithContext({ correlationId: 'journey-123', requestId: 'job-req' }, () =>
        client.recordJob('emails', 40, 'completed', 1, {
          correlationId: 'journey-123',
          parentRequestId: 'r1',
        }),
      );
      await client.heartbeat();
      await client.flush();
      expect(client.status()).toMatchObject({ state: 'connected', droppedEvents: 0 });
    } finally {
      await client.shutdown();
      await new Promise((r) => server.close(r));
    }

    const services = await live('services', { range: '5m', environment: 'test' }).expect(200);
    const svc = services.body.data.find((s: { name: string }) => s.name === 'product-service');
    expect(svc.instances).toHaveLength(1);
    expect(svc.instances[0].system.rssBytes).toBeGreaterThan(0);
    expect(svc.window.requests).toBe(6);

    const ep = await live('endpoints', { range: '5m', service: 'product-service' }).expect(200);
    const routes = Object.fromEntries(ep.body.data.endpoints.map((e: { route: string }) => [e.route, e]));
    expect(routes['/api/products/:id'].requests).toBe(5);
    expect(routes['/api/fail'].status5xx).toBe(1);

    const overview = await live('overview', { range: '5m', service: 'product-service' }).expect(200);
    expect(overview.body.data).toMatchObject({
      source: 'LIVE',
      traffic: { requests: 6, errors5xx: 1 },
      db: { operations: 5 },
      cache: { misses: 5, hitRatioPct: 0 },
    });
    expect(overview.body.data.series.rps.length).toBeGreaterThan(5);

    const db = await live('database', { range: '5m', service: 'product-service' }).expect(200);
    expect(db.body.data.operations[0]).toMatchObject({
      collection: 'products',
      operation: 'findOne',
      count: 5,
    });

    const queues = await live('queues', { range: '5m' }).expect(200);
    expect(queues.body.data.queues.find((q: { name: string }) => q.name === 'emails')).toMatchObject({
      waiting: 3,
      jobs: { completed: 1 },
    });

    const errors = await live('errors', { range: '5m', service: 'product-service' }).expect(200);
    expect(errors.body.data.total).toBeGreaterThanOrEqual(1);
    expect(JSON.stringify(errors.body.data)).not.toContain('someone@example.com');

    const journey = await owner.agent
      .get(`${API}/monitoring/requests/journey-123`)
      .query({ projectId: project.id })
      .expect(200);
    expect(journey.body.data.spans.length).toBe(6); // 5 http + 1 job
    expect(journey.body.data.spans.some((s: { kind: string }) => s.kind === 'job')).toBe(true);

    // Live data never leaks into simulation storage.
    expect(await MetricSample.countDocuments({ project: project.id })).toBe(0);
  });
});

describe('isolation', () => {
  it('another organization cannot read this project', async () => {
    const stranger = await registerUser(ctx.app);
    await live('overview', {}, stranger).expect(404);
    await live('services', {}, stranger).expect(404);
    await stranger.agent
      .get(`${API}/monitoring/requests/journey-123`)
      .query({ projectId: project.id })
      .expect(404);
    await stranger.agent.get(`${API}/projects/${project.id}/ingestion-keys`).expect(404);
  });

  it('a key writes only to its own project', async () => {
    const other = await createProject(owner, 'Other');
    await post('/heartbeat', {
      schemaVersion: 1,
      sentAt: iso(),
      sdk,
      service: identity('iso-svc'),
      activeRequests: 0,
      uptimeSec: 1,
    }).expect(200);
    const res = await owner.agent
      .get(`${API}/monitoring/services`)
      .query({ projectId: other.id })
      .expect(200);
    expect(res.body.data).toHaveLength(0);
  });
});

describe('status and rule-based incidents', () => {
  it('detects a stopped heartbeat, then recovers and resolves the incident', async () => {
    const svc = identity('cart-service');
    const hb = () =>
      post('/heartbeat', {
        schemaVersion: 1,
        sentAt: iso(),
        sdk,
        service: svc,
        activeRequests: 0,
        uptimeSec: 5,
      }).expect(200);
    await hb();
    await ctx.services.live.evaluate();
    let s = await MonitoredService.findOne({ name: 'cart-service' }).lean();
    expect(s!.status).toBe('HEALTHY');

    const events: unknown[] = [];
    const socket = ioClient(ctx.baseUrl, {
      extraHeaders: { cookie: owner.cookie },
      transports: ['websocket'],
    });
    await new Promise<void>((resolve, reject) => {
      socket.on('connect_error', reject);
      socket.emit('project:subscribe', { projectId: project.id }, () => resolve());
    });
    socket.on('live:incident', (i) => events.push(i));

    advance(thresholds.offlineAfterMs + 5000);
    await ctx.services.live.evaluate();
    s = await MonitoredService.findOne({ name: 'cart-service' }).lean();
    expect(s!.status).toBe('OFFLINE');
    const opened = await LiveIncident.findOne({
      service: 'cart-service',
      rule: 'heartbeat_stopped',
      status: 'open',
    }).lean();
    expect(opened).toMatchObject({ source: 'LIVE', detectionMethod: 'RULE_BASED', severity: 'critical' });
    const api = await live('incidents', { status: 'open' }).expect(200);
    expect(api.body.data.some((i: { rule: string }) => i.rule === 'heartbeat_stopped')).toBe(true);

    await hb();
    await ctx.services.live.evaluate();
    s = await MonitoredService.findOne({ name: 'cart-service' }).lean();
    expect(s!.status).toBe('HEALTHY');
    const resolved = await LiveIncident.findById(opened!._id).lean();
    expect(resolved!.status).toBe('resolved');
    expect(resolved!.timeline.map((t) => t.type)).toEqual(['opened', 'resolved']);
    await new Promise((r) => setTimeout(r, 100));
    expect(events.length).toBeGreaterThanOrEqual(2);
    socket.disconnect();
  });

  it('error-rate incidents need sustained breaches, never duplicate, auto-resolve with hysteresis, then cool down', async () => {
    const svc = identity('order-service');
    const send = (count: number, s5: number) =>
      post('/batch', batch(svc, [httpEvent('/api/orders', count, s5)])).expect(202);
    const open = () =>
      LiveIncident.countDocuments({ service: 'order-service', rule: 'error_rate', status: 'open' });

    // Below the minimum sample count: no incident however bad the ratio.
    await send(5, 5);
    for (let i = 0; i < 4; i++) {
      advance(1000);
      await ctx.services.live.evaluate();
    }
    expect(await open()).toBe(0);

    advance(thresholds.windowMs + 1000);
    await send(40, 20);
    for (let i = 0; i < thresholds.rules.breachesToOpen - 1; i++) {
      advance(1000);
      await ctx.services.live.evaluate();
    }
    expect(await open()).toBe(0); // not sustained yet
    advance(1000);
    await ctx.services.live.evaluate();
    expect(await open()).toBe(1);
    const status = await MonitoredService.findOne({ name: 'order-service' }).lean();
    expect(status!.status).toBe('DEGRADED');
    advance(1000);
    await ctx.services.live.evaluate();
    expect(await open()).toBe(1); // no duplicate

    // Window slides past the bad traffic; healthy traffic resolves after N healthy evaluations.
    advance(thresholds.windowMs + 1000);
    await send(100, 0);
    for (let i = 0; i < 5; i++) {
      advance(1000);
      await ctx.services.live.evaluate();
    }
    expect(await open()).toBe(1);
    for (let i = 1; i < thresholds.rules.healthyToResolve; i++) {
      advance(1000);
      await send(100, 0);
      await ctx.services.live.evaluate();
    }
    expect(await open()).toBe(0);
    const inc = await LiveIncident.findOne({ service: 'order-service', rule: 'error_rate' }).lean();
    expect(inc!.status).toBe('resolved');
    expect(inc!.evidence.length).toBeGreaterThan(0);

    // Cooldown: breaching again right away does not reopen.
    advance(thresholds.windowMs + 1000);
    await send(40, 20);
    for (let i = 0; i < thresholds.rules.breachesToOpen + 1; i++) {
      advance(1000);
      await ctx.services.live.evaluate();
    }
    expect(await open()).toBe(0);
  });
});

it('persists low-volume DB progress, ignores idle and replayed probes and survives monitor restart', async () => {
  const svc = identity('sparse-auth');
  const db = (ms: number, n: number) => ({
    type: 'db',
    id: randomUUID(),
    ts: iso(),
    windowSec: 10,
    system: 'mongodb',
    connection: { state: 'connected' },
    operations: [
      {
        collection: 'users',
        operation: 'findOne',
        count: n,
        sumMs: ms * n,
        minMs: ms,
        maxMs: ms,
        p50: ms,
        p95: ms,
        p99: ms,
        hist: hist(ms, n),
        errors: 0,
        slow: ms > 500 ? n : 0,
      },
    ],
  });
  const state = () => LiveIncident.findOne({ service: svc.name, rule: 'slow_db' }).lean();
  await post('/batch', batch(svc, [db(5018, 40)])).expect(202);
  for (let i = 0; i < thresholds.rules.breachesToOpen; i++) {
    advance(1000);
    await ctx.services.live.evaluate();
  }
  expect((await state())?.status).toBe('open');
  advance(thresholds.windowMs + 10000);
  const heartbeat = (at?: string) =>
    post('/heartbeat', {
      service: svc,
      schemaVersion: 1,
      sentAt: iso(),
      sdk: { ...sdk, counters: { ...sdk.counters, probe: at ? { at, ok: true, ms: 14 } : undefined } },
      activeRequests: 0,
      uptimeSec: 40,
    }).expect(200);
  await heartbeat();
  await ctx.services.live.evaluate();
  expect((await state())?.recovery?.healthy).toBe(0);
  await post('/batch', batch(svc, [db(14, 1)])).expect(202);
  await ctx.services.live.evaluate();
  expect((await state())?.recovery?.healthy).toBe(1);
  advance(15000);
  const at = iso();
  await heartbeat(at);
  await ctx.services.live.evaluate();
  const restarted = new LiveMonitor({ logger, clock, thresholds, realtime: ctx.services.realtime });
  for (let i = 0; i < 5; i++) {
    advance(1000);
    await heartbeat(at);
    await restarted.evaluate();
  }
  expect((await state())?.recovery?.healthy).toBe(2);
  expect((await state())?.status).toBe('open');
  for (let i = 0; i < 2; i++) {
    advance(15000);
    await heartbeat(iso());
    await restarted.evaluate();
  }
  expect(await state()).toMatchObject({ status: 'resolved', peakValue: 5018, lastValue: 14 });
});
it('counts active instances separately and retains prior session loss after repeated restarts', async () => {
  for (let i = 0; i < 3; i++) {
    advance(thresholds.offlineAfterMs + 1000);
    const service = identity('restarting-worker');
    const body = {
      schemaVersion: 1,
      sentAt: iso(),
      service,
      sdk: { ...sdk, counters: { ...sdk.counters, droppedEvents: i === 0 ? 3653 : 0, capacity: 5000 } },
    };
    await post('/register', body).expect(201);
    await post('/register', body).expect(201);
  }
  const data = (await live('services', { range: '5m', environment: 'test' }).expect(200)).body.data;
  const service = data.find((s: { name: string }) => s.name === 'restarting-worker');
  expect(service.instances).toHaveLength(3);
  expect(service.instances.filter((i: { online: boolean }) => i.online)).toHaveLength(1);
  expect(service.sdk).toMatchObject({ historicalDrops: 3653, droppedEvents: 0, capacity: 5000 });
});
