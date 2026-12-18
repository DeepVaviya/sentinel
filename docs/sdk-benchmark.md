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
