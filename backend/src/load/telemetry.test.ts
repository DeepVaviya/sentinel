import { randomUUID } from 'node:crypto';
import { createServer } from 'node:http';
import { once } from 'node:events';
import type { AddressInfo } from 'node:net';
import { setTimeout as wait } from 'node:timers/promises';
import { io as connect, type Socket } from 'socket.io-client';
import type { ClientToServerEvents, ServerToClientEvents } from '@sentinel/shared';
import { expect, it } from 'vitest';
import { API, createProject, registerUser, startTestApp } from '../tests/helpers.js';
import { TelemetryError, TelemetryBatch } from '../models/index.js';
import { logger } from '../config/logger.js';
import { createSocketServer } from '../sockets/index.js';
import { installRedisAdapter } from '../sockets/redis.js';
import { RealtimeHub } from '../services/realtime.js';

type Client = Socket<ServerToClientEvents, ClientToServerEvents>;
const size = 12,
  batches = 40,
  perBatch = 10,
  concurrency = 4,
  broadcasts = 50;
const redis = 'redis://127.0.0.1:6380';
function stats(latencies: number[]) {
  const sorted = [...latencies].sort((a, b) => a - b);
  return Object.fromEntries(
    [50, 95, 99].map((p) => ['p' + p + 'Ms', +sorted[Math.ceil((p * sorted.length) / 100) - 1]!.toFixed(2)]),
  );
}
function batch() {
  const ts = new Date().toISOString();
  return {
    schemaVersion: 1,
    batchId: randomUUID(),
    sentAt: ts,
    sdk: {
      name: '@sentinel-ai/sdk',
      version: '0.3.0',
      counters: { droppedEvents: 0, failedBatches: 0, retries: 0, buffered: 0 },
    },
    service: {
      name: 'load-test',
      version: '1.0.0',
      environment: 'test',
      instanceId: instance,
      hostname: 'local',
      pid: 1,
      runtime: 'node v22',
      startedAt: started,
    },
    events: Array.from({ length: perBatch }, () => ({
      id: randomUUID(),
      ts,
      type: 'log',
      level: 'info',
      message: 'Isolated ingestion test',
    })),
  };
}
const instance = randomUUID(),
  started = new Date().toISOString();

it('persists concurrent batches and delivers ordered room broadcasts across two servers', async () => {
  if (
    process.env.MONGODB_URI_TEST &&
    !/^mongodb:\/\/(127\.0\.0\.1|localhost):27018\/?$/.test(process.env.MONGODB_URI_TEST)
  )
    throw Error('Load test requires local test MongoDB on 27018');
  const ctx = await startTestApp();
  const http = createServer();
  const remote = new RealtimeHub();
  const io = createSocketServer(http, { ...ctx.services, realtime: remote }, logger);
  const clients: Client[] = [];
  try {
    const prefix = 'sentinel:load:' + randomUUID();
    const first = await installRedisAdapter(ctx.io, redis, prefix, logger);
    const second = await installRedisAdapter(io, redis, prefix, logger);
    expect(first.ready() && second.ready()).toBe(true);
    http.listen(0, '127.0.0.1');
    await once(http, 'listening');
    const other = 'http://127.0.0.1:' + (http.address() as AddressInfo).port;
    const user = await registerUser(ctx.app),
      outsider = await registerUser(ctx.app);
    const project = await createProject(user, 'Load test');
    const key = await user.agent
      .post(API + '/projects/' + project.id + '/ingestion-keys')
      .set('X-CSRF-Token', user.csrf)
      .send({ name: 'Disposable test' })
      .expect(201);
    async function open(base: string, cookie: string, allow: boolean) {
      const socket: Client = connect(base, {
        transports: ['websocket'],
        reconnection: false,
        forceNew: true,
        timeout: 5000,
        extraHeaders: { Cookie: cookie, Origin: 'http://localhost:5173' },
      });
      clients.push(socket);
      await new Promise<void>((resolve, reject) => {
        socket.once('connect', () => resolve());
        socket.once('connect_error', reject);
      });
      const ack = await socket.timeout(6000).emitWithAck('project:subscribe', { projectId: project.id });
      expect(ack.ok).toBe(allow);
      return socket;
    }
    const blocked = await open(other, outsider.cookie, false);
    let leaked = 0;
    blocked.onAny(() => {
      leaked++;
    });
    const subscribers = await Promise.all(
      Array.from({ length: size }, (_, i) => open(i % 2 ? other : ctx.baseUrl, user.cookie, true)),
    );
    const notices = subscribers.map(() => 0);
    subscribers.forEach((s, i) =>
      s.on('live:telemetry', (n) => {
        if (n.projectId === project.id && n.service === 'load-test') notices[i]!++;
      }),
    );
    const timings: number[] = [];
    const rows = Array.from({ length: batches }, batch);
    async function post(row: ReturnType<typeof batch>, duplicate = false) {
      const start = performance.now();
      const res = await fetch(ctx.baseUrl + API + '/telemetry/batch', {
        method: 'POST',
        redirect: 'error',
        signal: AbortSignal.timeout(8000),
        headers: { 'Content-Type': 'application/json', Authorization: 'Bearer ' + key.body.data.apiKey },
        body: JSON.stringify(row),
      });
      const result = await res.json();
      expect(res.status).toBe(duplicate ? 200 : 202);
      expect(result).toMatchObject({ data: { accepted: duplicate ? 0 : perBatch, rejected: 0, duplicate } });
      if (!duplicate) timings.push(performance.now() - start);
    }
    const begin = performance.now();
    for (let i = 0; i < batches; i += concurrency)
      await Promise.all(rows.slice(i, i + concurrency).map((row) => post(row)));
    const elapsed = performance.now() - begin;
    await post(rows[0]!, true);
    expect(await TelemetryBatch.countDocuments({ project: project.id })).toBe(batches);
    expect(await TelemetryError.countDocuments({ project: project.id })).toBe(batches * perBatch);
    await expect.poll(() => notices.every((n) => n > 0), { timeout: 4000 }).toBe(true);
    console.info('Ingestion', {
      batches,
      concurrency,
      events: batches * perBatch,
      eventsPerSecond: Math.round((1000 * batches * perBatch) / elapsed),
      ...stats(timings),
    });
    const delays: number[] = [],
      sent: number[] = [];
    const observed = subscribers.map(() => [] as number[]);
    subscribers.forEach((s, i) =>
      s.on('live:telemetry', (n) => {
        if (!n.service.startsWith('fanout-')) return;
        const index = Number(n.service.slice(7));
        observed[i]!.push(index);
        delays.push(performance.now() - sent[index]!);
      }),
    );
    for (let i = 0; i < broadcasts; i++) {
      sent.push(performance.now());
      remote.toProjectAndOrganization(project.id, user.organizationId, 'live:telemetry', {
        projectId: project.id,
        environment: 'test',
        service: 'fanout-' + i,
        at: new Date().toISOString(),
      });
      await wait(5);
    }
    await expect.poll(() => delays.length, { timeout: 5000 }).toBe(size * broadcasts);
    const sequence = Array.from({ length: broadcasts }, (_, i) => i);
    const revoked = new Set<number>();
    subscribers.forEach((s, i) => s.on('session:revoked', () => revoked.add(i)));
    await user.agent
      .post(API + '/auth/logout')
      .set('X-CSRF-Token', user.csrf)
      .expect(200);
    await expect.poll(() => subscribers.every((s) => !s.connected), { timeout: 5000 }).toBe(true);
    expect(revoked.size).toBe(size);
    for (const events of observed) expect(events).toEqual(sequence);
    expect(blocked.connected).toBe(true);
    expect(leaked).toBe(0);
    console.info('Fan-out', {
      clients: size,
      broadcasts,
      deliveries: delays.length,
      revoked: revoked.size,
      leaked,
      ...stats(delays),
    });
  } finally {
    clients.forEach((s) => s.disconnect());
    await io.close();
    await ctx.close();
  }
});
