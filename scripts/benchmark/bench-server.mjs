// Benchmark target: a small Express service with a ShopSphere-like request (async I/O hops, hashing,
// JSON). Started as a child process by sdk-overhead.mjs. MODE=disabled|enabled.
import { parentPort } from 'node:worker_threads';
if (parentPort) {
  process.send = (m) => parentPort.postMessage(m);
  parentPort.on('message', (m) => process.emit('message', m));
}
import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash, randomUUID } from 'node:crypto';
import express from 'express';
import { SentinelClient, expressErrorHandler, expressMiddleware } from '@sentinel-ai/sdk';

const mode = process.env.BENCH_MODE ?? 'disabled';
const port = Number(process.env.BENCH_PORT ?? 0);
const endpoint = process.env.BENCH_COLLECTOR ?? 'http://127.0.0.1:9';

const client = new SentinelClient({
  enabled: mode === 'enabled',
  projectId: 'a'.repeat(24),
  apiKey: `snt_benchmark000_${'b'.repeat(32)}`,
  endpoint,
  serviceName: 'bench-service',
  environment: 'test',
  flushIntervalMs: Number(process.env.BENCH_FLUSH_MS ?? 2000),
  systemIntervalMs: 1000,
  heartbeatIntervalMs: 5000,
  requestTimeoutMs: 1000,
  maxRetries: Number(process.env.BENCH_MAX_RETRIES ?? 3),
  maxQueueSize: Number(process.env.BENCH_MAX_QUEUE ?? 5000),
  spanSampleRate: Number(process.env.BENCH_SPAN_RATE ?? 1),
  ignorePaths: ['/health', '/__*'],
}).start();

// BENCH_APP_CONTEXT=1 (default): like ShopSphere, the app keeps its own per-request AsyncLocalStorage
// context in BOTH modes and the SDK reads ids from it. BENCH_APP_CONTEXT=0: the app has no context and
// the SDK creates one (standalone integration), so only the enabled run pays for AsyncLocalStorage.
const appContext = process.env.BENCH_APP_CONTEXT !== '0';
const store = new AsyncLocalStorage();
const app = express();
if (appContext) {
  app.use((req, res, next) => {
    const ctx = { correlationId: req.get('x-correlation-id') ?? randomUUID(), requestId: randomUUID() };
    res.locals.ctx = ctx;
    store.run(ctx, next);
  });
}
app.use(expressMiddleware(client, appContext ? { contextResolver: (_req, res) => res.locals.ctx } : {}));
const catalog = Array.from({ length: 40 }, (_, i) => ({
  id: i,
  name: `Product ${i}`,
  price: 100 + i,
  tags: ['a', 'b', 'c'],
}));

app.get('/api/products/:id', async (req, res) => {
  const t0 = performance.now();
  await new Promise((r) => setImmediate(r)); // "database" hop
  client.recordDb('products', 'findOne', performance.now() - t0);
  await new Promise((r) => setImmediate(r)); // "cache" hop
  client.recordCacheLookup(Number(req.params.id) % 3 !== 0);
  const digest = createHash('sha256').update(JSON.stringify(catalog)).digest('hex');
  res.json({ id: req.params.id, digest, items: catalog.slice(0, 10) });
});
app.get('/api/fail', () => {
  throw Object.assign(new Error('simulated failure'), { status: 500 });
});
app.use(expressErrorHandler(client));
app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ error: 'failed' }));

let cpuMark = process.cpuUsage();
let wallMark = performance.now();
app.post('/__reset', (_req, res) => {
  cpuMark = process.cpuUsage();
  wallMark = performance.now();
  res.json({ ok: true });
});
app.get('/__stats', async (_req, res) => {
  const cpu = process.cpuUsage(cpuMark);
  const wallMs = performance.now() - wallMark;
  await client.flush().catch(() => undefined);
  const mem = process.memoryUsage();
  res.json({
    cpuPct: ((cpu.user + cpu.system) / 1000 / wallMs) * 100,
    rssMb: mem.rss / 1048576,
    heapMb: mem.heapUsed / 1048576,
    sdk: client.status(),
  });
});

const server = app.listen(port, '127.0.0.1', () => process.send?.({ port: server.address().port }));
process.on('message', async (m) => {
  if (m === 'stop') {
    await client.shutdown();
    process.send?.({ final: client.status() });
    server.close(() => process.exit(0));
    server.closeAllConnections();
  }
});
