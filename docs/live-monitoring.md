# Live monitoring (Phase 3)

Phase 3 connects Sentinel to **real** telemetry from ShopSphere (or any Node.js/Express service) through the
`@sentinel-ai/sdk` package. Live data and simulation data are kept apart everywhere: separate collections, API
routes, pages, sockets and incidents. Every live page shows **Source: Live** in the top bar, and simulation pages show **Source: Simulation**.

- SDK reference: [packages/monitoring-sdk/README.md](../packages/monitoring-sdk/README.md)
- Overhead benchmark: [sdk-benchmark.md](sdk-benchmark.md)
- ShopSphere side: [shopsphere/docs/environment.md](../shopsphere/docs/environment.md)

## Data flow

```
Browser (ShopSphere 5174) ──X-Correlation-Id──▶ Gateway 5000 ──x-correlation-id / x-parent-request-id──▶ services 5001–5005
                                                    │                                      │ BullMQ job data (_sentinel / meta ids)
                                                    │                                      ▼
                                                    │                                  Workers 5006
   each process: @sentinel-ai/sdk  ── batched, gzip, Bearer snt_… key ──▶ Sentinel API 4000  /api/v1/telemetry/*
                                                                            │ zod validation, key auth, rate limit, dedup
                                                                            ▼
                                     MongoDB (Sentinel, 27018): MetricRollup 10s/1m, errors, spans, services
                                                                            │
                         LiveMonitor (every 15 s): status + RULE-BASED incidents ──Socket.IO──▶ Sentinel UI 5173 (/live/*)
```

- The SDK aggregates in memory (histograms, counters) and sends one batch every 10 s by default. Request handling never waits on the network.
- The server merges histograms into 10-second rollups (kept 24 h) and 1-minute rollups (kept 7 days), using bulk upserts.
- Pages read 10 s rollups for ranges up to 1 h, and 1 m rollups for 6 h and 24 h. Charts are capped at about 90 points.
- Socket events `live:telemetry` (throttled), `live:service` and `live:incident` go only to the project's room, after the usual permission check. With the socket disconnected, pages poll every 15 s.

## Retention

| Data | Collection | Kept |
|---|---|---|
| 10-second rollups (HTTP, DB, cache, jobs, queues, system) | `metricrollups` (`res: 10s`) | 24 hours (TTL) |
| 1-minute rollups | `metricrollups` (`res: 1m`) | 7 days (TTL) |
| Request journey spans | `requestspans` | 24 hours (TTL) |
| Errors | `telemetryerrors` | 14 days (TTL) |
| Batch dedup markers | `telemetrybatches` | 24 hours (TTL) |
| Live incidents | `liveincidents` | never expire |
| Services, ingestion keys | `monitoredservices`, `ingestionkeys` | until the project is deleted |

Deleting a project deletes its live data too.

## Ingestion API (SDK → Sentinel)

Mounted at `/api/v1/telemetry`, before session/CSRF middleware. These routes accept only ingestion keys, never browser sessions.

| Method | Path | Result |
|---|---|---|
| POST | `/register` | 201: service instance registered (name, version, environment, instance id, runtime) |
| POST | `/heartbeat` | 200: marks the instance alive and stores the SDK counters |
| POST | `/batch` | 202 accepted, or 200 `{duplicate: true}` when the `batchId` was already processed |
| GET | `/verify` | 200: key/project check plus the services seen for this project (used by `monitor:verify`) |

- **Headers:** `Authorization: Bearer snt_…` and `X-Sentinel-Project: <projectId>`. If the project doesn't match the key's project, the API returns `403 PROJECT_MISMATCH`.
- **Validation:** zod, with schema version 1. A batch holds at most 1000 events. Body limit: `TELEMETRY_BODY_LIMIT_KB`, applied after gzip decompression.
- **Timestamps:** `sentAt` must be within 1 hour in the past and 5 minutes in the future; otherwise the API returns `422 TIMESTAMP_OUT_OF_RANGE`. Events outside that window are dropped and counted.
- **Rate limit:** `TELEMETRY_RATE_LIMIT_PER_MIN` per key, which returns 429. The SDK retries with backoff.
- **Errors** use the same shape as the rest of the API: `{ error: { code, message, details? } }`.

## Monitoring read API (Sentinel UI → API)

Session cookie plus project permission (`project:read`; incidents need `incident:read`). Common query parameters:
`projectId` (required), `environment`, `range` = `5m | 15m | 1h | 6h | 24h`, and `service`.

| GET | Returns |
|---|---|
| `/api/v1/monitoring/services` | services with status (HEALTHY/DEGRADED/OFFLINE/UNKNOWN), reason, instances, last heartbeat, SDK counters |
| `/api/v1/monitoring/overview` | totals: RPS, p95, error rate, services by status, open live incidents |
| `/api/v1/monitoring/metrics` | time series: requests, latency p50/p95/p99, 4xx/5xx, CPU, RSS, heap, event-loop delay |
| `/api/v1/monitoring/endpoints` | per route: RPS, avg/p50/p95/p99, error rate, 4xx/5xx; slowest and most frequent |
| `/api/v1/monitoring/errors` | error groups (fingerprint, class, count, first/last seen, routes) and recent errors |
| `/api/v1/monitoring/database` | per collection.operation: count, p95, slow ops, errors; connection state and pool size |
| `/api/v1/monitoring/cache` | hits, misses, hit %, command p95, errors, connection state |
| `/api/v1/monitoring/queues` | per queue: waiting/active/completed/failed/delayed, oldest waiting age, job p95, failures, retries |
| `/api/v1/monitoring/requests` | recent journeys (correlation ids) |
| `/api/v1/monitoring/requests/:correlationId` | the journey: every span across gateway → services → workers, ordered, with timings |
| `/api/v1/monitoring/incidents`, `/incidents/:id` | LIVE incidents with evidence |
| `/api/v1/monitoring/environments`, `/thresholds` | environments seen, and the active thresholds |

## Ingestion keys

UI: **Live monitoring → SDK Integrations**. API: `/api/v1/projects/:id/ingestion-keys`.

| Action | Who | Notes |
|---|---|---|
| List | Developer and above (`integration:read`) | masked: `snt_<prefix>_••••••••<last4>`, created, last used, revoked |
| Create | Admin and above (`integration:manage`) | the full key is shown **once**; at most 20 active keys per project |
| Revoke | Admin and above | takes effect within 30 s (auth cache) |
| Rotate | Admin and above | revokes the old key and returns a new one, shown once |

- Format: `snt_<12-hex prefix>_<32-char secret>`.
- The database stores the prefix, `sha256(full key)` and the last 4 characters. The full key is never stored, logged or returned again.
- Each key belongs to exactly one project, which gives organization and project isolation.
- Every create, revoke and rotate is written to the audit log.

### Local setup helper

```powershell
npm run monitor:setup -- --email <your Sentinel login email>
```

What the helper does:

- Creates (or reuses) the project, by default "ShopSphere", in your organization.
- Creates a key and writes `SENTINEL_ENABLED=true`, `SENTINEL_ENDPOINT`, `SENTINEL_PROJECT_ID` and `SENTINEL_API_KEY` into `shopsphere/.env`. If that file doesn't exist, it is created from `.env.example`.
- **Fills only empty values.** It never overwrites an existing key unless you pass `--rotate`.
- Prints only the masked key.

Options: `--org`, `--project`, `--endpoint`, `--environment`, `--rotate`.

Verify with:

```powershell
npm run monitor:verify
```

This checks the config, the API's `/health` and `/ready`, the Sentinel database, key acceptance, and which `shopsphere-*` services have registered. It exits with code 1 on any failure.

## Service status

Evaluated every `LIVE_EVAL_INTERVAL_MS`, over the last `LIVE_WINDOW_MS`:

| Status | When |
|---|---|
| UNKNOWN | no heartbeat, stale probe, or insufficient evidence after sparse failures |
| OFFLINE | no heartbeat or telemetry for `LIVE_OFFLINE_AFTER_MS` (the grace period, 45 s by default) |
| DEGRADED | confirmed dependency failure, a low-volume error cluster, elevated DB p95, 5xx ≥ `LIVE_DEGRADED_ERROR_RATE_PCT` with at least `LIVE_MIN_REQUESTS` requests, or p95 ≥ `LIVE_DEGRADED_P95_MS`, or CPU ≥ `LIVE_DEGRADED_CPU_PCT` |
| HEALTHY | recent heartbeat with no detected degradation or ambiguous failure evidence |

## LIVE incidents: rule-based detection

Every live incident is labelled **Source: LIVE · Detection method: RULE-BASED**.

> The Phase 1 ML classifier was trained on synthetic data. It is **not** used on real telemetry, and nothing in the UI claims it diagnoses ShopSphere. Live incidents never trigger any recovery action.

| Rule | Breach condition (defaults) | Minimum data |
|---|---|---|
| `heartbeat_stopped` (critical) | service OFFLINE | opens and resolves after one evaluation |
| `cpu_sustained` | average process CPU ≥ 85% | ≥ 3 system samples |
| `memory_sustained` | average RSS ≥ 1024 MB | ≥ 3 system samples |
| `error_rate` | 5xx ≥ 5% (critical at ≥ 10%) | ≥ 20 requests |
| `slow_api` | p95 ≥ 1500 ms | ≥ 20 requests |
| `slow_db` | DB p95 ≥ 500 ms | ≥ 10 DB operations |
| `queue_backlog` (per queue) | waiting ≥ 100 **and** growing across the window | ≥ 2 snapshots |

How incidents open and close:

- **Sustained:** an incident opens after `LIVE_BREACHES_TO_OPEN` (3) consecutive breaching evaluations, about 45 s.
- **Hysteresis:** it resolves automatically after `LIVE_HEALTHY_TO_RESOLVE` (4) healthy evaluations below 80% of threshold with fresh evidence. A repeated or missing sample cannot advance recovery. The database rule also rejects window errors and elevated latency.
- **No duplicates:** a partial unique index allows one open incident per project, service, rule and subject.
- **Cooldown:** after an incident resolves, the same rule doesn't reopen for that service for `LIVE_COOLDOWN_MS` (5 min).
- **Evidence:** each incident stores the measured value, threshold, sample count, window and a timeline of breach and resolve evaluations.
- **Restarts:** opening streaks restart in memory. Open incident recovery progress and the last counted sample are persisted. Cooldown is restored from recently resolved incidents.

## Privacy

- **The SDK never captures:**
  - request or response bodies, cookies or `Authorization` headers;
  - query-string values or passwords;
  - DB documents or filters, cache keys, job payloads or stack traces.
- **Error messages are sanitized:** emails, long ids, tokens and numbers are masked.
- **Log fields** with names like pass, secret, token, key, auth, cookie, card, upi or email are dropped.
- **Keys stay server-side:** they live only in server-side env files (`shopsphere/.env`, which is git-ignored). The browser never sees an ingestion key. The ShopSphere frontend sends only a random `X-Correlation-Id`.

## Troubleshooting

| Symptom | Check |
|---|---|
| Services page says "No telemetry yet" | `SENTINEL_ENABLED=true` in `shopsphere/.env`? Run `npm run monitor:verify`. ShopSphere logs `monitoring ON/OFF` at start |
| SDK state `unauthorized` | the key was revoked or rotated, or belongs to another project. Run `npm run monitor:setup -- --email … --rotate` |
| SDK state `offline`, `droppedEvents` rising | the Sentinel API isn't running on `SENTINEL_ENDPOINT`. ShopSphere keeps working; start Sentinel with `npm run dev` |
| `422 TIMESTAMP_OUT_OF_RANGE` | the machine clock is off by more than 5 min, or batches were held over an hour |
| Service stuck OFFLINE | the process stopped or can't reach Sentinel. It recovers on the next heartbeat (15 s) |
| Charts empty for 6h/24h | 1-minute rollups start at first ingestion. Older ranges fill over time |
| Windows: `monitor:setup` can't reach Mongo | start Sentinel's DB with `npm run db:up` (port 27018). The unrelated MongoDB on 27017 is never used |

## Limitations

- Single Sentinel API process: rule state is in memory, and the rate limiter is per process.
- Percentiles are bucket upper bounds, so they can read up to 25% high.
- Mongoose and ioredis are the only DB and cache clients with adapters. BullMQ is the only queue.
- Journey spans are sampled per process (`SENTINEL_SPAN_SAMPLE_RATE`). With a rate below 1, a journey can have gaps.
- [Phase 4 API and signal ownership](observability/ARCHITECTURE.md) adds optional correlated evidence to live incidents. Live recovery stays manual.

## Interpreting incident evidence

The opening and resolution timestamps describe the incident lifecycle. Peak and last readings describe the monitored rule. A resolved incident records sustained healthy evidence, but its historical readings do not establish current service health. Check Services for current health.

## Reading current health

The historical chart range is independent from the evaluation window (default 60 s, checked every 15 s, offline after 45 s). DB and Redis connection events are flushed when idle. ShopSphere services issue a MongoDB ping every 10 s when monitoring is enabled, with a 1 s driver timeout. These measurements never inflate business operation counts. The gateway samples the order service's shared MongoDB and Redis readiness every 15 s. A dependency failure degrades current health without opening extra incidents. At low volume, at least three 5xx failures and a failure rate of at least 50% (or the configured degradation rate, if higher) degrade the service. Smaller ambiguous failures show UNKNOWN. Normal incident opening thresholds are unchanged.

For an open slow DB incident, an error-free window with fresh fast operation evidence or a successful fresh ping can advance recovery once. Bad DB evidence takes precedence. Insufficient evidence pauses progress. Each rule retains its opening evidence and recent samples. Live incident resolution only updates monitoring state.

The instance count uses the heartbeat grace period. A stopped process can overlap its replacement until it ages out. The registry retains up to 20 entries and prunes entries older than an hour on registration. Old processes are history, never an expected replica count. SDK details show the latest reporting session, prior retained instances, recent drops, queue capacity, retry state and last successful batch. While Sentinel is unreachable the last report is necessarily stale. SDK counters are optional additions to schema v1.
