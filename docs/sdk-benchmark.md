# SDK overhead benchmark

These are measured numbers from `npm run benchmark:sdk -- --seconds 10 --rounds 4 --concurrency 16`, run on 2026-12-17. Nothing in this file is estimated.

**Result: the target of under 5% latency overhead is NOT met.**

- At a steady 300 req/s, mean latency rose by 0.33 ms (+10%).
- Under CPU saturation, throughput fell by 17%.

## Method

- **Setup** (all on 127.0.0.1, nothing sent anywhere else):
  - Target: an Express 5 service in its own process (`scripts/benchmark/bench-server.mjs`).
  - Collector: a local stub of the ingestion API, also in its own process (`stub-collector.mjs`).
  - Load generator: the parent process (`sdk-overhead.mjs`).
- **Workload:**
  - `GET /api/products/:id`: two async hops recorded as a DB operation and a cache lookup, a sha256 over a 40-item catalogue, and a JSON response.
  - 5% of requests go to `GET /api/fail`, which returns 500.
  - The handler costs about 0.5 ms of CPU, so it is a deliberately cheap handler that makes SDK cost as visible as possible.
- **Comparison:** monitoring disabled vs enabled, in alternating rounds (4 each) with 2 s warm-up and fresh processes for each round.
- **SDK settings:** more aggressive than the defaults, which is a worse case. Flush every 2 s (default 10 s), system metrics every 1 s (default 5 s), and spans for 100% of requests.
- **Machine:** Windows 11, Node 22.22.2, 12 logical CPUs, on a laptop with other apps open.
- **A/A control row:** monitoring disabled in both columns. It shows how much the numbers move with no SDK at all; here that was about ±6%.

## A. Steady load: 300 req/s fixed rate (realistic for a dev shop)

| Metric | Disabled | Enabled | Difference |
|---|---|---|---|
| Mean latency | 3.25 ms | 3.58 ms | **+10.0%** (+0.33 ms) |
| p50 latency | 2.98 ms | 3.12 ms | +5.0% |
| p95 latency | 5.83 ms | 7.00 ms | +20.1% |
| p99 latency | 9.03 ms | 11.37 ms | +25.9% |
| Throughput | 300.0 req/s | 300.1 req/s | 0% |
| Process CPU | 49.1% of a core | 51.0% of a core | +3.8% |
| RSS | 93.6 MB | 101.2 MB | +8.2% |

Mean latency ranged 3.17–3.35 ms over the disabled rounds and 3.41–3.87 ms over the enabled rounds.

## B. Saturation: closed loop, 16 concurrent clients

| Metric | Disabled | Enabled | Difference |
|---|---|---|---|
| Mean latency | 9.03 ms | 10.89 ms | **+20.6%** |
| p95 latency | 13.66 ms | 17.48 ms | +28.0% |
| p99 latency | 18.76 ms | 23.27 ms | +24.0% |
| Throughput | 1767 req/s | 1467 req/s | **−17.0%** |
| Process CPU | 110.9% | 115.9% | +4.5% |
| RSS | 107.1 MB | 135.0 MB | +26.0% |

The A/A control under the same load came out at −5.7% mean latency and +5.7% throughput, so differences under about 6% are noise.

## C. Saturation without the app's own request context

In this case the SDK creates the AsyncLocalStorage context itself. The results were mean latency +26.0% and throughput −20.6%. Apps that already keep a request context, as ShopSphere does, should pass it in with `contextResolver` or `setContextProvider`. That is case B.

## Delivery

| Run | Events accepted by collector | Collector counted | Dropped | Failed batches |
|---|---|---|---|---|
| A (4 rounds) | 15 270 | 15 270 | 0 | 0 |
| B (4 rounds) | 70 085 | 70 085 | 0 | 0 |
| C (4 rounds) | 74 207 | 74 207 | 0 | 0 |

Counts cover each process's whole life, including warm-up and the shutdown flush. No event was lost or duplicated.

## D. Resilience (monitoring enabled, 300 req/s, 10 s)

| Scenario | Mean latency | p99 | Client errors | SDK state | Buffered | Dropped | Failed batches | Retries | RSS |
|---|---|---|---|---|---|---|---|---|---|
| Collector up (baseline) | 3.25 ms | 8.51 ms | 0 | connected | 0 | 0 | 0 | 0 | 100 MB |
| Sentinel stopped / network drop (connection refused) | 3.19 ms | 8.12 ms | 0 | offline | 2307 | 1500 | 3 | 6 | 101 MB |
| Sends failing (HTTP 503) | 3.29 ms | 9.53 ms | 0 | offline | 1809 | 2000 | 4 | 8 | 103 MB |
| Collector slow (3 s, timeout 1 s) | 3.31 ms | 9.22 ms | 0 | offline | 2300 | 1500 | 3 | 3 | 104 MB |
| Buffer full (`maxQueueSize` 10) | 3.26 ms | 9.45 ms | 0 | connected | 0 | 3772 | 0 | 0 | 101 MB |

In every failure case:

- The service kept serving at full rate with no client errors and latency at the baseline.
- Memory stayed bounded.
- Lost data was counted in `droppedEvents` and `failedBatches`, never hidden.

**Missing config** is covered by unit tests (`packages/monitoring-sdk/tests/config.test.ts`) and by ShopSphere's `createMonitoring`. With missing or invalid config, each process logs one warning and runs unmonitored. No benchmark run is needed for it.

## Where the cost comes from

- **The request path itself is cheap.** Measured directly, the middleware plus recording costs about 12 µs per request with the app's context, or about 15 µs standalone. Optimizations made: one `close` listener, a lazy timestamp, and gzip level 1.
- **The rest is background work on the same thread:**
  - building one span event per request;
  - JSON-serializing batches every flush;
  - extra garbage collection from the buffered events (heap +5 to +27 MB in these runs).
- **Measured on a cheap handler:** with a ~0.5 ms handler, that background work is a visible share. Handlers that wait on real I/O, as ShopSphere's do, are affected proportionally less, but that was not benchmarked here.

**Ways to lower it** (tradeoffs, not defaults):

- `SENTINEL_SPAN_SAMPLE_RATE` below 1. Fewer journeys are recorded.
- A longer `SENTINEL_FLUSH_INTERVAL_MS`. The default of 10 s is already lighter than the 2 s used here.
- Pass an existing request context instead of letting the SDK create one.

## Reproduce

```powershell
npm run benchmark:sdk                              # defaults: 3 rounds × 10 s, 32 clients, 300 req/s
npm run benchmark:sdk -- --seconds 10 --rounds 4 --concurrency 16 --rate 300
```

Close other heavy apps first, and compare against the A/A control row.

## 2026-12-19 stabilization runs

**The 5% goal remains open.** Windows denied the standard esbuild child process and Node fork IPC with spawn EPERM. The fallback uses Rolldown-built SDK code and separate Node workers for the target and collector. The pre-change run used a temporary equivalent wrapper. The checked-in harness now supports the same option. The default still uses separate processes. Use Node 22.22.2 with a built SDK and run:

    node scripts/benchmark/sdk-overhead.mjs --workers --seconds 10 --rounds 4 --concurrency 16 --rate 300

The handler, load, 2 s warm-up, 2 s flush, system sampling, errors, 100% spans and collector remain the same. Threads share process CPU and RSS. The host was also used for development and validation. Results are directional. The historical separate-process run above is not directly comparable.

| Run | 300/s mean off → on | Saturated mean off → on | Saturated req/s off → on | A/A latency noise |
|---|---|---|---|---|
| Before, worker fallback | 3.52 → 7.45 ms (+111.9%) | 12.46 → 18.84 ms (+51.2%) | 1290.82 → 1032.95 (−20.0%) | −34.7% |
| Initial changes | 3.40 → 3.95 ms (+16.2%) | 12.09 → 14.91 ms (+23.3%) | 1318.30 → 1072.28 (−18.7%) | +1.7% |
| Final changes | 3.05 → 3.31 ms (+8.4%) | 9.11 → 10.73 ms (+17.8%) | 1748.83 → 1491.88 (−14.7%) | +0.2% |

The first run had an enabled fixed-rate round at 19.53 ms and unusually large A/A drift. Do not infer a speedup from the before/after difference. Final fixed-rate throughput was 300.08 vs 300.00 requests/s. Fixed-rate p95 rose from 5.06 to 5.94 ms and p99 from 7.98 to 10.06 ms. Saturation p95 rose from 14.10 to 16.83 ms and p99 from 18.39 to 21.93 ms. With standalone SDK context the final saturation mean rose 30.2% and throughput fell 23.8%.

In the three final enabled healthy comparisons the collector counted all 15,266 / 71,130 / 62,606 events, with zero dropped, failed or buffered after shutdown. This includes warm-up. A/A is a noise control, never evidence of meeting the goal.

### Profiling

A separate diagnostic loop recorded HTTP, DB, cache and spans for 200 groups of 490 requests, flushing to an in-process fetch stub with gzip enabled. The CPU profile attributed 189 samples to timestamp formatting, 139 to transport preparation and 27 to GC. Changes reuse identical millisecond ISO strings, avoid extra middleware closures and BigInt conversions, avoid duplicate aggregate lookups, keep span fields stable and prepare each payload once across retries without copying gzip buffers. Queue cardinality is bounded. All 98,600 diagnostic events were reported in both runs. The profiled first loop spent 603 ms recording and 833 ms flushing, with 36 GC observations and 12.85 ms event-loop p99. A later unprofiled loop measured 229 ms and 731 ms, 33 GC observations and 8.41 ms p99. These loops differ in profiler overhead and cannot quantify production gains.

### Final failure tests

Each scenario sustained 300 requests/s with zero client transport errors. The deliberate HTTP 500 workload remained enabled. The numbers are from the health snapshot before shutdown.

| Collector / buffer | Mean ms | p99 ms | Buffered | Dropped | Failed batches | Retries |
|---|---:|---:|---:|---:|---:|---:|
| SDK disabled, refused | 3.05 | 7.01 | 0 | 0 | 0 | 0 |
| Available | 3.19 | 7.84 | 0 | 0 | 0 | 0 |
| Refused | 3.75 | 11.55 | 2307 | 1500 | 3 | 6 |
| HTTP 503 | 3.40 | 9.38 | 1811 | 2000 | 4 | 8 |
| 3 s response, 1 s timeout | 3.93 | 11.78 | 2302 | 1500 | 3 | 3 |
| 10-event buffer | 3.35 | 8.97 | 0 | 3775 | 0 | 0 |

Before the changes the refused, HTTP 503 and timeout runs measured 3.20, 3.53 and 5.08 ms, with 1500, 2000 and 1500 drops respectively. The 10-event buffer dropped 3770. A healthy collector cannot recover events already discarded during an outage. Lower drop counts during a single snapshot can also mean more events are waiting to retry.
