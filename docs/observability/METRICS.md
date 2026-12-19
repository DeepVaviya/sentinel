# Metric guide

The shared Metrics methods emit one projection to OpenTelemetry. Cumulative counters acquire the Prometheus total suffix. Duration histograms use seconds and explicit buckets including 0.5. Service, templated route, method, status, collection, operation, outcome, result, queue and state are the allowed dimensions. No customer, order, payment, trace or request identifiers are labels.

| Family | Exported names under shop_ |
|---|---|
| HTTP | http_requests_total, http_request_duration_seconds, active_requests |
| Runtime | cpu_seconds_total, rss_bytes, heap_used_bytes, heap_available_bytes, gc_seconds, event_loop_p99_seconds, uptime_seconds, last_sample_seconds |
| Database | db_operation_duration_seconds, db_operation_errors_total, db_slow_total, db_pool_used, db_pool_size |
| Cache | cache_requests_total, redis_command_duration_seconds, redis_failures_total |
| Workers | queue_depth, jobs_total, job_retries_total, job_duration_seconds |
| Business | checkouts_total, orders_total, payments_total, inventory_reservations_total |

Use the rate of CPU seconds for cores. Cache ratio uses hits divided by hits plus misses. Redis failure events and database failures appear only once observed. Queue depth is sampled by the worker. Active requests are sampled gauges, so short peaks may be missed.

```promql
sum by(service)(rate(shop_http_requests_total[5m]))
histogram_quantile(0.95, sum by(service,le)(rate(shop_http_request_duration_seconds_bucket[5m])))
sum(rate(shop_cache_requests_total{result="hit"}[5m])) / sum(rate(shop_cache_requests_total{result=~"hit|miss"}[5m]))
```

The console uses increase per series before summing, with reset handling. Counts are estimates and may be fractional. Availability excludes 5xx from good requests. Success requires 2xx or 3xx. Both exclude probes, unmatched routes and 4xx from eligibility. Latency uses all eligible histogram observations at or below the threshold. All-service totals count service hops. Select the gateway to measure user-facing requests alone. Checkout compares confirmed outcomes with confirmed, payment failed, reserve failed and out-of-stock outcomes across the order service. Retries count as new outcomes. Cancellations and rejected stale quotes do not change that ratio.

Allowed errors equal eligible attempts times one minus the fractional objective. Consumed equals bad attempts. Remaining may be negative. Burn equals consumed divided by allowed over the same window. No denominator means insufficient data. One scrape cannot establish an increase. The performance rules inspect 500 ms HTTP/downstream calls, 100 ms database calls, five matching DB operations, two matching failures, over 50% misses, more than 20 waiting jobs, 100 ms event-loop delay and error ratios rising by more than two percentage points. These are investigation prompts.

For manual overhead measurement use equivalent local workloads with monitoring disabled, SDK only and SDK plus OTLP. Compare latency, throughput, event counts, drops, CPU and memory across repeated alternating runs. The existing `npm run benchmark:sdk` measures the SDK only. No Phase 4 benchmark has been run and the 5% goal is open.
