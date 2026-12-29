#!/usr/bin/env node
/**
 * Measures the Sentinel SDK's overhead on a local Express service: monitoring disabled vs enabled under
 * the same workload (alternating rounds), then resilience runs with the collector down, failing (503),
 * slow (timeouts) and with a tiny buffer. Everything runs on 127.0.0.1 with a local stub collector;
 * nothing is sent anywhere else. Usage: npm run benchmark:sdk [-- --seconds 10 --concurrency 32 --rounds 3]
 */
import { fork as processFork } from 'node:child_process';
import { Worker } from 'node:worker_threads';
const threaded = process.argv.includes('--workers');
// Keep process isolation as the default. Threads share process CPU and RSS.
function fork(path, args, options) {
  if (!threaded) return processFork(path, args, options);
  const child = new Worker(path, { env: options.env });
  child.send = (m) => child.postMessage(m);
  child.kill = () => child.terminate();
  return child;
}
import http from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const here = dirname(fileURLToPath(import.meta.url));
const arg = (n, d) => {
  const i = process.argv.indexOf(`--${n}`);
  return i > -1 ? Number(process.argv[i + 1]) : d;
};
const SECONDS = arg('seconds', 10);
const CONCURRENCY = arg('concurrency', 32);
const ROUNDS = arg('rounds', 3);
const RATE = arg('rate', 300);
const steadyOnly = process.argv.includes('--steady-only');
for (const [key, value] of Object.entries({ SECONDS, CONCURRENCY, ROUNDS, RATE })) {
  if (!Number.isSafeInteger(value) || value < 1) throw Error(key + ' must be a positive integer');
}
const WARMUP_MS = 2000;

/* ------------------------------------------------------------ stub collector (own process) */
function startCollector(behaviour) {
  return new Promise((resolve, reject) => {
    const child = fork(join(here, 'stub-collector.mjs'), [], {
      env: { ...process.env, BENCH_COLLECTOR_MODE: behaviour },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    const ask = (msg, key) =>
      new Promise((r) => {
        const on = (m) => {
          if (m[key] !== undefined) {
            child.off('message', on);
            r(m[key]);
          }
        };
        child.on('message', on);
        child.send(msg);
      });
    child.once('message', (m) =>
      resolve({
        url: `http://127.0.0.1:${m.port}`,
        getStats: () => ask('stats', 'stats'),
        close: () =>
          new Promise((r) => {
            child.once('exit', r);
            child.send('stop');
            setTimeout(() => child.kill(), 5000).unref();
          }),
      }),
    );
    child.once('error', reject);
  });
}

/* ------------------------------------------------------------ target process */
function startTarget(env) {
  return new Promise((resolve, reject) => {
    const child = fork(join(here, 'bench-server.mjs'), [], {
      env: { ...process.env, ...env },
      stdio: ['ignore', 'ignore', 'inherit', 'ipc'],
    });
    child.once('message', (m) => resolve({ child, base: `http://127.0.0.1:${m.port}` }));
    child.once('error', reject);
  });
}
/** Stops the target after a graceful SDK shutdown; resolves with the SDK status after its final flush. */
const stopTarget = (t) =>
  new Promise((r) => {
    let final = null;
    t.child.on('message', (m) => {
      if (m.final) final = m.final;
    });
    t.child.once('exit', () => r(final));
    t.child.send('stop');
    setTimeout(() => t.child.kill(), 8000).unref();
  });

/* ------------------------------------------------------------ load generator */
function request(agent, base, path, method = 'GET') {
  return new Promise((resolve) => {
    const t0 = process.hrtime.bigint();
    const req = http.request(`${base}${path}`, { agent, method }, (res) => {
      res.resume();
      res.on('end', () =>
        resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: res.statusCode }),
      );
    });
    req.on('error', () => resolve({ ms: Number(process.hrtime.bigint() - t0) / 1e6, status: 0 }));
    req.end();
  });
}
/** Open-loop load at a fixed request rate (what a real service sees), independent of response times. */
async function fixedRate(base, ms, rate, record) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: 256 });
  const lat = [];
  let errors = 0;
  const pending = [];
  const start = performance.now();
  let n = 0;
  while (performance.now() - start < ms) {
    const due = start + (n * 1000) / rate;
    const wait = due - performance.now();
    if (wait > 1) await new Promise((r) => setTimeout(r, wait));
    const i = n++;
    pending.push(
      request(agent, base, i % 20 === 0 ? '/api/fail' : `/api/products/${i % 500}`).then((r) => {
        if (!record) return;
        lat.push(r.ms);
        if (r.status === 0) errors++;
      }),
    );
  }
  await Promise.all(pending);
  agent.destroy();
  lat.sort((a, b) => a - b);
  const q = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] ?? 0;
  return {
    requests: lat.length,
    rps: lat.length / (ms / 1000),
    mean: lat.reduce((a, b) => a + b, 0) / (lat.length || 1),
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    transportErrors: errors,
  };
}

async function getJson(base, path, method = 'GET') {
  const res = await fetch(`${base}${path}`, { method });
  return res.json();
}

async function load(base, ms, record) {
  const agent = new http.Agent({ keepAlive: true, maxSockets: CONCURRENCY });
  const end = Date.now() + ms;
  const lat = [];
  let errors = 0;
  let i = 0;
  await Promise.all(
    Array.from({ length: CONCURRENCY }, async () => {
      while (Date.now() < end) {
        const n = i++;
        const r = await request(agent, base, n % 20 === 0 ? '/api/fail' : `/api/products/${n % 500}`);
        if (record) {
          lat.push(r.ms);
          if (r.status === 0) errors++;
        }
      }
    }),
  );
  agent.destroy();
  lat.sort((a, b) => a - b);
  const q = (p) => lat[Math.min(lat.length - 1, Math.floor(p * lat.length))] ?? 0;
  return {
    requests: lat.length,
    rps: lat.length / (ms / 1000),
    mean: lat.reduce((a, b) => a + b, 0) / (lat.length || 1),
    p50: q(0.5),
    p95: q(0.95),
    p99: q(0.99),
    transportErrors: errors,
  };
}

async function run(label, env, collectorBehaviour, rate = 0) {
  const collector = collectorBehaviour === 'down' ? null : await startCollector(collectorBehaviour);
  const target = await startTarget({ ...env, BENCH_COLLECTOR: collector?.url ?? 'http://127.0.0.1:9' });
  if (rate) await fixedRate(target.base, WARMUP_MS, rate, false);
  else await load(target.base, WARMUP_MS, false);
  await getJson(target.base, '/__reset', 'POST');
  const r = rate
    ? await fixedRate(target.base, SECONDS * 1000, rate, true)
    : await load(target.base, SECONDS * 1000, true);
  const stats = await getJson(target.base, '/__stats');
  const final = await stopTarget(target);
  await new Promise((res) => setTimeout(res, 300));
  const delivered = collector ? await collector.getStats() : null;
  await collector?.close();
  return {
    label,
    ...r,
    cpuPct: stats.cpuPct,
    rssMb: stats.rssMb,
    heapMb: stats.heapMb,
    sdk: stats.sdk,
    final,
    collector: delivered,
  };
}

const f = (n, d = 2) => (Number.isFinite(n) ? n.toFixed(d) : '—');
const mean = (xs) => xs.reduce((a, b) => a + b, 0) / xs.length;

console.log(
  `Sentinel SDK overhead benchmark (${threaded ? 'workers, shared CPU and RSS' : 'processes'}): ${ROUNDS} alternating rounds × ${SECONDS}s, Node ${process.version}, ${process.platform}`,
);
const agg = (xs) => ({
  mean: mean(xs.map((x) => x.mean)),
  p50: mean(xs.map((x) => x.p50)),
  p95: mean(xs.map((x) => x.p95)),
  p99: mean(xs.map((x) => x.p99)),
  rps: mean(xs.map((x) => x.rps)),
  cpu: mean(xs.map((x) => x.cpuPct)),
  rss: mean(xs.map((x) => x.rssMb)),
  heap: mean(xs.map((x) => x.heapMb)),
});
const pct = (a, b) => ((b - a) / a) * 100;

async function compare(title, extraEnv, rate, second = 'enabled') {
  const off = [];
  const on = [];
  for (let i = 0; i < ROUNDS; i++) {
    // Counterbalance order to avoid always measuring the SDK last.
    const pair = [
      [off, 'disabled'],
      [on, second],
    ];
    for (const [results, mode] of i % 2 ? pair.reverse() : pair) {
      results.push(await run(`${mode} #${i + 1}`, { BENCH_MODE: mode, ...extraEnv }, 'ok', rate));
    }
  }
  const A = agg(off);
  const B = agg(on);
  const errors = [...off, ...on].reduce((sum, r) => sum + r.transportErrors, 0);
  if (errors) throw Error('Invalid comparison: ' + errors + ' transport errors');
  console.log(`\n### ${title}\n`);
  console.log(`| Metric | Disabled | ${second === 'enabled' ? 'Enabled' : 'Disabled (2nd)'} | Difference |`);
  console.log('|---|---|---|---|');
  for (const [name, k, unit] of [
    ['Mean latency', 'mean', 'ms'],
    ['p50 latency', 'p50', 'ms'],
    ['p95 latency', 'p95', 'ms'],
    ['p99 latency', 'p99', 'ms'],
    ['Throughput', 'rps', 'req/s'],
    ['Process CPU', 'cpu', '% of one core'],
    ['RSS', 'rss', 'MB'],
    ['Heap used', 'heap', 'MB'],
  ]) {
    console.log(`| ${name} | ${f(A[k])} ${unit} | ${f(B[k])} ${unit} | ${f(pct(A[k], B[k]), 1)}% |`);
  }
  const range = (xs, k) => `${f(Math.min(...xs.map((x) => x[k])))}–${f(Math.max(...xs.map((x) => x[k])))}`;
  console.log(`| Mean latency, range over rounds | ${range(off, 'mean')} ms | ${range(on, 'mean')} ms | |`);
  console.log(`| Throughput, range over rounds | ${range(off, 'rps')} req/s | ${range(on, 'rps')} req/s | |`);
  if (second !== 'enabled') return { A, B };
  const fin = (r) => r.final ?? r.sdk;
  const sent = on.reduce((s, r) => s + fin(r).sentEvents, 0);
  const received = on.reduce((s, r) => s + (r.collector?.events ?? 0), 0);
  if (
    !sent ||
    sent !== received ||
    on.some((r) => !r.final || fin(r).failedBatches || fin(r).droppedEvents || fin(r).buffered)
  ) {
    throw Error('Invalid comparison: incomplete SDK delivery or missing shutdown data');
  }
  console.log(
    `\nDelivery (whole process life incl. warm-up and the shutdown flush): SDK accepted-by-collector ${sent} events in ${on.reduce((s, r) => s + fin(r).sentBatches, 0)} batches; collector counted ${received}; dropped ${on.reduce((s, r) => s + fin(r).droppedEvents, 0)}; failed batches ${on.reduce((s, r) => s + fin(r).failedBatches, 0)}; left in buffer ${on.reduce((s, r) => s + fin(r).buffered, 0)}.`,
  );
  return { A, B };
}

const steady = await compare(
  `A. Steady load: ${RATE} req/s fixed rate (app has its own request context, like ShopSphere)`,
  {},
  RATE,
);
if (steadyOnly) {
  const baseline = await compare('A/A fixed-rate control, both disabled', {}, RATE, 'disabled');
  const delta = pct(steady.A.mean, steady.B.mean);
  const noise = pct(baseline.A.mean, baseline.B.mean);
  console.log(`Mean latency change ${f(delta, 2)}%, A/A change ${f(noise, 2)}%, target <5%.`);
  console.log('Fixed-rate diagnostic only. No saturation or resilience results.');
  process.exit(0);
}
const saturation = await compare(
  `B. Saturation: closed loop, ${CONCURRENCY} concurrent clients (app context, like ShopSphere)`,
  {},
  0,
);
const control = await compare(
  `A/A control: closed loop, ${CONCURRENCY} clients, monitoring DISABLED in both columns (shows run-to-run noise)`,
  {},
  0,
  'disabled',
);
const standalone = await compare(
  `C. Saturation, standalone SDK context (app has no AsyncLocalStorage of its own)`,
  { BENCH_APP_CONTEXT: '0' },
  0,
);

console.log(`\n### D. Resilience (monitoring enabled, ${RATE} req/s)\n`);
const resilience = [
  await run('disabled: collector down', { BENCH_MODE: 'disabled' }, 'down', RATE),
  await run('baseline: collector up', { BENCH_MODE: 'enabled' }, 'ok', RATE),
  await run(
    'collector down (connection refused)',
    { BENCH_MODE: 'enabled', BENCH_MAX_RETRIES: '2' },
    'down',
    RATE,
  ),
  await run('collector failing (HTTP 503)', { BENCH_MODE: 'enabled', BENCH_MAX_RETRIES: '2' }, '503', RATE),
  await run(
    'collector slow (3 s > 1 s timeout)',
    { BENCH_MODE: 'enabled', BENCH_MAX_RETRIES: '1' },
    'slow',
    RATE,
  ),
  await run(
    'tiny buffer (maxQueueSize 10)',
    { BENCH_MODE: 'enabled', BENCH_MAX_QUEUE: '10', BENCH_FLUSH_MS: '5000' },
    'ok',
    RATE,
  ),
];
console.log(
  '| Scenario | Mean latency | p99 | Throughput | Errors seen by clients | SDK state | Buffered | Dropped | Failed batches | Retries | RSS |',
);
console.log('|---|---|---|---|---|---|---|---|---|---|---|');
for (const r of resilience) {
  console.log(
    `| ${r.label} | ${f(r.mean)} ms | ${f(r.p99)} ms | ${f(r.rps, 0)} req/s | ${r.transportErrors} | ${r.sdk.state} | ${r.sdk.buffered} | ${r.sdk.droppedEvents} | ${r.sdk.failedBatches} | ${r.sdk.retries} | ${f(r.rssMb, 0)} MB |`,
  );
}
console.log('\nSummary (mean latency overhead, target < 5%):');
for (const [name, r] of [
  ['A. steady load', steady],
  ['B. saturation', saturation],
  ['A/A control (noise, no SDK)', control],
  ['C. saturation, standalone context', standalone],
]) {
  const o = pct(r.A.mean, r.B.mean);
  console.log(`  ${name}: ${f(o, 1)}% ${o < 5 ? '(met)' : '(NOT met)'}`);
}
