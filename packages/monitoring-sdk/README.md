# @sentinel-ai/sdk

The Sentinel AI monitoring SDK for Node.js services (version 0.3.0, private workspace package, **not published**).

It collects **real** process and request telemetry from your service and sends it, in batches, to a Sentinel
backend you run yourself. It never generates or simulates values.

| Area | What it records |
|---|---|
| Process metrics (every 5 s) | process CPU % (100 = one core), RSS, heap, external memory, event-loop delay p50/p99/max, uptime, active requests, Node version, start time |
| HTTP (Express middleware) | method, normalized route (`/api/products/:id`), status class, duration histogram (p50/p95/p99), 4xx/5xx, aborted requests, request and correlation ids |
| Errors | error class, sanitized message (ids, emails, tokens and numbers masked), status, route. **No stack traces, no bodies.** |
| MongoDB (Mongoose, opt-in) | find, findOne, insertOne, updateOne, deleteOne, aggregate, bulkWrite (and related ops): duration, slow ops, errors, connection state, pool size |
| Redis (ioredis, opt-in) | command duration, errors, connection state, cache hits/misses you report |
| BullMQ (opt-in) | waiting/active/completed/failed/delayed counts, oldest waiting job age, job duration, failures, retries |
| Logs (opt-in) | `warn` and above by default; fields are primitives with sensitive-looking keys dropped |
| Journey spans | one span per request/job carrying correlation ids, for the Request Journey page |

## Privacy rules (enforced in code)

- Never read: request or response bodies, cookies, `Authorization` headers, query-string values, passwords.
- Never sent: database documents, query filters/values, cache keys, job payloads, stack traces.
- Route labels come from the matched Express route, so ids in URLs are not recorded. Unmatched 404s are
  folded into `[unmatched]` so URL scans cannot create unlimited labels; more than `maxRoutes` routes fold into `[other]`.
- The API key is only read from server-side configuration. It is never logged (diagnostics omit it).
  **Never put `SENTINEL_API_KEY` in frontend code, `VITE_*` variables, browser bundles or Git.**

## Install (inside this monorepo)

The package is a workspace (`packages/monitoring-sdk`). Add `"@sentinel-ai/sdk": "0.3.0"` to a workspace's
dependencies and run `npm install` at the repository root. Build it with `npm run sdk:build` (ESM + CJS + types in `dist/`).

## Quick start

```ts
import express from 'express';
import { Sentinel } from '@sentinel-ai/sdk';

Sentinel.init({
  projectId: process.env.SENTINEL_PROJECT_ID,
  apiKey: process.env.SENTINEL_API_KEY,      // server-side only
  endpoint: process.env.SENTINEL_ENDPOINT,   // e.g. http://127.0.0.1:4000
  serviceName: 'orders-api',
  environment: 'development',
});

const app = express();
app.use(Sentinel.middleware());
// ...routes...
app.use(Sentinel.errorHandler()); // before your own error handler

process.once('SIGTERM', async () => { await Sentinel.shutdown(); process.exit(0); });
```

Options passed to `init()` win over `SENTINEL_*` environment variables. `init()` validates everything and throws
`SentinelConfigError` listing every problem. If you would rather not throw on bad config, check the values first,
or pass `enabled: false`: every recording method then becomes a no-op and nothing is sent.

See [examples/](examples/) for Express, Mongoose/Redis/BullMQ and outbound correlation.

## API

| Call | Purpose |
|---|---|
| `Sentinel.init(options)` | Create, validate and start the process-wide client (idempotent) |
| `Sentinel.middleware(opts?)` / `expressMiddleware(client, opts?)` | Request tracking. `routeResolver`, `errorClassResolver`, `contextResolver` let an app supply its own labels/ids |
| `Sentinel.errorHandler()` | Records 5xx error classes, then calls `next(err)` |
| `Sentinel.captureError(err)` / `Sentinel.log(level, msg, fields?)` | Manual error / log forwarding |
| `Sentinel.status()` | `{ state: connecting \| connected \| degraded \| offline \| unauthorized \| disabled, buffered, sentEvents, droppedEvents, failedBatches, retries, lastSuccessAt, lastError }` |
| `Sentinel.isEnabled()`, `Sentinel.version` | Enable state and SDK version |
| `Sentinel.flush()` / `Sentinel.shutdown()` | Send now / graceful stop with a final flush |
| `instrumentMongoose(client, mongoose)` | Opt-in DB instrumentation (call before models compile) |
| `instrumentIoredis(client, redis)`, `trackRedisConnection(...)` | Opt-in Redis instrumentation |
| `client.recordCacheLookup(hit)` | Cache hit/miss (your code decides what a hit is) |
| `monitorQueues(client, queues)`, `instrumentWorker(client, worker)` | Opt-in BullMQ |
| `runWithContext`, `getContext`, `setContextProvider`, `injectHeaders`, `jobMetadata` | Correlation ids across services and jobs (AsyncLocalStorage) |

Correlation headers: `x-correlation-id`, `x-request-id`, `x-parent-request-id`. Values must be 1–128 characters
of `[A-Za-z0-9._:-]`; anything else is ignored and a fresh id is generated.

## Configuration

| Option | Env var | Default |
|---|---|---|
| `enabled` | `SENTINEL_ENABLED` | `true` |
| `projectId` | `SENTINEL_PROJECT_ID` | required when enabled (24 hex chars) |
| `apiKey` | `SENTINEL_API_KEY` | required when enabled (`snt_...`) |
| `endpoint` | `SENTINEL_ENDPOINT` | required when enabled (http/https URL) |
| `serviceName` | — | required (1–64 chars) |
| `environment` | `SENTINEL_ENVIRONMENT` | `development` (`development`, `staging`, `production`, `test`) |
| `systemIntervalMs` | `SENTINEL_SYSTEM_INTERVAL_MS` | 5000 |
| `flushIntervalMs` | `SENTINEL_FLUSH_INTERVAL_MS` | 10000 |
| `heartbeatIntervalMs` | `SENTINEL_HEARTBEAT_INTERVAL_MS` | 15000 |
| `spanSampleRate` | `SENTINEL_SPAN_SAMPLE_RATE` | 1 (0–1) |
| `maxBatchSize` | — | 500 events (server limit 1000) |
| `maxQueueSize` | — | 5000 events; extra events are dropped and counted |
| `requestTimeoutMs` | — | 5000 |
| `maxRetries` | — | 5 (exponential backoff with jitter, cap 30 s) |
| `compression` | — | `true` (gzip, fastest level, for bodies over 8 KB) |
| `slowDbMs` | — | 200 |
| `ignorePaths` | — | `/health`, `/ready`, `/metrics`, `/api/v1/health`, `/api/v1/ready`, `/favicon.ico` (a trailing `*` matches a prefix) |
| `maxRoutes` | — | 200 |
| `logLevel` | — | `warn` |
| `onDiagnostic` | — | none: `(message, { error }) => void`, never includes the key |

## Delivery and failure behaviour

- Recording calls are synchronous O(1) updates of in-memory aggregates; nothing touches the network on the request path.
- Aggregates are drained into a bounded buffer and sent in batches every `flushIntervalMs`. Only one batch is in flight.
- Each batch has a stable `batchId`, so a retried batch is de-duplicated by the server.
- Network failures, timeouts and 5xx/429 use up to `maxRetries` immediate retries with backoff.
  After exhaustion, the SDK counts one failed batch and keeps its events inside the queue limit.
  Each later flush tries that same batch ID once before newer events. A failed attempt at or after
  15 minutes from the first send drops the batch. Zero retries disables deferral. Shutdown is best effort.
  Only actual discards increment `droppedEvents`. 400/404/413/422 are not retried. 401/403 switch the client to
  `unauthorized` and it stops sending (fix the key and restart).
- If Sentinel is down, the monitored app keeps working: the buffer fills to `maxQueueSize`, then new events are dropped
  and counted. Memory stays bounded.
- `shutdown()` waits for an in-flight batch (bounded by `requestTimeoutMs`) and makes one final flush attempt.

## Overhead

Measured with `npm run benchmark:sdk` against a local Express target, with the stub collector in its own process. Full numbers and method: [docs/sdk-benchmark.md](../../docs/sdk-benchmark.md).

- **Request path:** the middleware plus recording costs about 12–15 µs per request.
- **Steady 300 req/s:** mean latency rose by 0.33 ms (+10%), and throughput was unchanged.
- **CPU saturation** on a ~0.5 ms handler: throughput fell by 17%.

**The 5% target is not met.** No events were lost when the collector was up. With the collector down, slow or failing, the service saw no errors and its latency stayed at the baseline.

## Development

```bash
npm run sdk:build      # tsup → dist (ESM, CJS, .d.ts)
npm run sdk:test       # vitest
npm run sdk:typecheck
npm run benchmark:sdk  # overhead + resilience benchmark (local only)
```

## Limitations

- Node.js only (>= 18.17). Express middleware only; other frameworks can call `client.recordHttp` directly.
- Percentiles come from fixed exponential buckets (growth 1.25), so a reported percentile can be up to 25% above the true value.
- CPU and memory are for this process only, not the host or container.
- The optional [ShopSphere OpenTelemetry bridge](../../docs/observability/TRACING.md) carries W3C context separately from existing correlation IDs. SDK v1 log and error events accept optional traceId and spanId. The optional ioredis observer receives only elapsed time and success. Use one Redis hook. SDK health and delivery remain independent of OTLP.

### Delivery diagnostics and compatibility

Schema v1 accepts optional capacity, overflow, retry state, last successful batch delivery, recent drops (60 s), last drop and cause. A dropped event can represent one aggregate window. Connection snapshots continue when idle. ShopSphere uses recordDbProbe for separate MongoDB ping evidence. Last delivery refers to a batch acknowledgment, independent from heartbeat success. Counters reset when the process restarts. Old SDK payloads remain valid.

The earlier overhead numbers are historical. See the [updated benchmark](../../docs/sdk-benchmark.md) for the worker fallback, measured variation and outstanding 5% target.
