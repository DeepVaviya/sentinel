# Live incident runbooks

These checks are read-only. Use the environment and opening time from the selected incident.

## slow_db

Compare database latency with failed operations and the service's MongoDB probe. Inspect outgoing database spans in Trace Explorer. If failures cluster across services, check shared connectivity before investigating individual query plans. Confirm recovery with fresh successful operations or healthy probes.

## slow_api

Find the slow route in Performance Analysis. Compare its latency with downstream spans in the same trace. Check whether a slow dependency or time spent inside the service accounts for most of the request.

## error_rate

Compare the 5xx count with request volume. Find the earliest failing service in Trace Explorer and inspect matching entries in Log Explorer. Separate gateway responses from downstream failures before assigning a cause.

## heartbeat_stopped

Compare instance activity with SDK delivery and Collector health. Missing heartbeats can reflect a service outage or a broken telemetry path. Verify a fresh heartbeat before declaring recovery.

## cpu_sustained

Compare CPU with traffic and event loop latency for the affected instance. Look for work concentrated on one route or worker. Confirm that CPU stays below the recovery threshold under comparable traffic.

## memory_sustained

Compare RSS and heap trends with request and job volume. Check whether memory falls after a workload spike. A single reading cannot establish a leak.

## queue_backlog

Inspect waiting jobs, worker heartbeats, Redis connectivity and retry counts together. Verify that the backlog drains and completed jobs increase. Check idempotency before considering any replay.

## Redis

Check Redis readiness, connection errors and cache expiry. Compare misses with a warmed cache under similar traffic. Ordinary first visits can miss the cache. An advisory score alone cannot establish a Redis failure.
