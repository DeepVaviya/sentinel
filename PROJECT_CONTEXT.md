# PROJECT_CONTEXT.md: Sentinel AI

This file lets a developer or AI coding agent pick up Sentinel AI in a new session without re-reading the whole codebase. Keep it current when architecture, conventions or phase status change.

_Last updated 2026-12-20 · Phase 4 source implemented. Local runtime validation and the SDK overhead goal are open._

---

See [the stabilization report](docs/stabilization.md) before modifying checkout, live health or the SDK. Service ownership is unchanged. Live monitoring performs bounded read-only dependency checks. Its evidence can close an incident but cannot execute infrastructure recovery. Checkout and retries compare the displayed quote with fresh catalogue data, and product reservations lock the accepted prices. Failed payments release stock. Admin accounts can preview products and moderate reviews. Only delivered checkout orders qualify customers to review.

## 1. Vision

**Sentinel AI: AI-Powered Autonomous Incident Detection, Root Cause Analysis and Recovery Platform.**

The end goal is a platform where developers monitor applications in real time (logs, metrics, traces), ML models detect anomalies and predict failures, the probable root cause is ranked with evidence, corrective actions are recommended, approved recoveries are executed in isolated environments and verified, and an AI copilot plus a 3D infrastructure map help investigation. The target engineering quality and usability is comparable to Datadog, Grafana, Sentry, New Relic or Better Stack, with an original identity. It is the owner's flagship portfolio project.

**Hard constraints**: ₹0 budget, no paid APIs, no credit card, no GPU, no Python backend (Python only in Colab notebooks), MERN + TypeScript, runs fully locally on Windows 10/11 with npm, no hard-coded secrets, nothing deployed or pushed externally without explicit approval, never fake data presented as real.

## 2. Current state (v0.2)

A working MERN foundation where **all telemetry is simulated** and labelled as such. Users register (and become owner of a new organization), create projects, and run a server-side simulator per project. Each sample is classified by the preserved v0.1 logistic regression model, persisted, and fed into an incident lifecycle state machine. Incidents, timelines and metrics stream to the browser over Socket.IO.

v0.1 (the original prototype: a single React page polling `/api/sample/:id`, with client-side lifecycle) is archived in `legacy/v0.1/`. All of its behaviour was carried forward: the same generator, weights, three-prediction rules and playbook text.

### Phase 2: ShopSphere (`shopsphere/`)

An independent e-commerce application that Sentinel will monitor. It does not import Sentinel code, and Sentinel does not import it. Read `shopsphere/README.md` and `shopsphere/docs/architecture.md` before changing it.

- **Processes and ports.**
  - Storefront 5174 (Vite proxy `/api` → gateway)
  - Gateway 5000
  - auth 5001, product 5002, cart 5003, order 5004, payment 5005
  - workers 5006
  - Docker MongoDB 27019 and Redis 6380
- **Databases.** Each service owns one: `<SHOP_DB_PREFIX>_auth`, `_products`, `_carts`, `_orders`, `_payments`, `_notifications`. Cross-service data moves only over internal HTTP with `X-Internal-Token`.
- **Shared package.** `@shopsphere/shared`: `.` is browser-safe (constants, Zod schemas, DTOs, money); `./server` is the infrastructure every service is built from (`createServiceBase`, `createServiceApp`, `ServiceClient`, `MongoHandle`, `Cache`, queues, `Metrics`, logger, context).
- **Invariants to keep.**
  - Prices and totals come only from the server.
  - Checkout requires `Idempotency-Key`.
  - Every status change goes through `ORDER_TRANSITIONS`.
  - Stock changes are conditional atomic updates.
  - Reservations, payments and jobs are idempotent on deterministic IDs.
  - Payments are simulated and never accept card or UPI data.
  - Logs are redacted.
  - Metrics are measured, never generated.
- **Ports.** Sentinel's MongoDB is Docker on **27018**. The MongoDB on 27017 is unrelated and must never be touched.

### Phase 3: live monitoring (`packages/monitoring-sdk`, `backend/src/services/live`, `frontend/src/pages/live`)

Read `docs/live-monitoring.md` and `packages/monitoring-sdk/README.md` first.

- **SDK** `@sentinel-ai/sdk`: a private workspace, built with tsup to ESM + CJS. It aggregates in memory and sends batches; recording calls are O(1) and never throw. The wire format is `telemetryBatchSchema` (schema v1) in `packages/shared/src/telemetry.ts`. The histogram constants are duplicated in the SDK and shared, and a test asserts they are equal.
- **Ingestion** (`backend/src/routes/telemetry.ts`):
  - Mounted before session/CSRF. Auth uses an ingestion key (`Bearer snt_…` plus `X-Sentinel-Project`).
  - Keys are looked up by prefix and compared by sha256, with a 30 s cache.
  - Batches are de-duplicated by `TelemetryBatch` (project, batchId). Rollups are written via `bulkWrite` upserts.
- **Live collections:** `ingestionkeys`, `monitoredservices`, `metricrollups` (10s: 24 h TTL; 1m: 7 d), `telemetryerrors` (14 d), `requestspans` (24 h), `telemetrybatches` (24 h), and `liveincidents` (no TTL; partial unique on open dedupeKey).
- **LiveMonitor** (`services/live/monitor.ts`): rule-based status and incidents, with thresholds from `LIVE_*` env. The clock and thresholds are injectable for tests. **Never** route real telemetry through the synthetic ML model, and never add automatic recovery for live incidents.
- **UI:** the sidebar has separate "Live monitoring" and "Simulation" groups, and the top bar shows `DataSourceIndicator`. Live pages read `/api/v1/monitoring/*` only. Never show a simulated value on a live page, or the reverse.
- **ShopSphere:**
  - `shopsphere/shared/src/server/monitoring.ts` creates the client from `SENTINEL_*`, or returns null and warns, so ShopSphere runs unchanged without Sentinel.
  - Hooks live in `MongoHandle.record`, `Cache.track`, `createServiceApp`, `Base`, the workers and `enqueue` (`parentRequestId`).
- **Secrets:** `SENTINEL_API_KEY` lives only in `shopsphere/.env`, which is git-ignored. It must never be in a `VITE_*` variable, a log or a bundle.

## 3. Repository layout

| Path                 | Role                                                                                                                                                                                                     |
| -------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `package.json`       | npm workspaces root (`packages/shared`, `ml`, `backend`, `frontend`) and all root scripts                                                                                                                |
| `frontend/`          | `@sentinel/frontend`: React 19 + Vite 8 + Tailwind 4 SPA                                                                                                                                                 |
| `backend/`           | `@sentinel/backend`: Express 5 + Socket.IO + Mongoose API                                                                                                                                                |
| `packages/monitoring-sdk/` | `@sentinel-ai/sdk` (Phase 3): `src/{core,collectors,middleware,integrations,transport,metrics,config,types,utils}`, `tests/`, `examples/` |
| `scripts/benchmark/` | SDK overhead and resilience benchmark (`npm run benchmark:sdk`) |
| `packages/shared/`   | `@sentinel/shared`: TS source consumed directly (no build step): constants, roles/permissions, scenarios, lifecycle enums, DTO types, socket event types, Zod schemas                                    |
| `ml/`                | `@sentinel/ml`: plain-JS classifier (`src/telemetry.js` unchanged from v0.1), `model-utils.js` (version hash, validation), `training/train.js`, `models/model.json`, `tests/`, `notebooks/`              |
| `docs/`              | architecture, API reference, development docs and the manual UI test plan                                                                                                                                |
| `legacy/v0.1/`       | Original prototype files, for reference only (imports are no longer valid)                                                                                                                               |
| `docker-compose.yml` | Optional MongoDB 8 (127.0.0.1:27018) with a named volume                                                                                                                                                 |
| `shopsphere/`        | Phase 2 demo shop: `frontend/`, `gateway/`, `services/{auth,product,cart,order,payment}-service/`, `workers/`, `shared/`, `tests/`, `scripts/`, `docs/`, its own `docker-compose.yml` and `.env.example` |

The user asked for **separate frontend and backend folders** at the top level (instead of `apps/web` and `apps/api`). Keep it that way.

## 4. Architectural decisions (and why)

1. **Workspace packages ship source.** `@sentinel/shared` exports `.ts` and `@sentinel/ml` exports `.js` + `.d.ts`. Vite and tsx compile them directly; the backend production build (`tsup`) bundles them via `noExternal`. This avoids a build-order dependency in dev.
2. **The simulation runs on the server** (`backend/src/services/simulation/manager.ts`). One `Runtime` per project in memory, plus a **unique partial index** `{project}` where `status: 'running'` on `SimulationSession`. Every mutation for a project (tick, start, stop, recover, acknowledge) runs through a **per-project promise lock**. Interval ticks skip if the previous tick is still running.
3. **Model input isolation.** `InferenceService.predict(x)` receives only `[dbMs, cpuPct, cacheMissPct]`. The injected scenario is stored as `MetricSample.injectedScenario` (ground truth) and is never passed to the model. A test spies on `predict` to assert this.
4. **Pure lifecycle** (`services/simulation/lifecycle.ts`): `step(state, classIndex) → { next, actions }`. The manager executes the actions (DB writes, events, socket emits). Rules: open after `DETECTION_STREAK = 3` consecutive matching abnormal predictions; while open/investigating, record `prediction_changed` once per change; `recovery_approved` → `verifying` on the next tick; resolve after `VERIFICATION_STREAK = 3` consecutive healthy predictions; an abnormal prediction during verification resets the streak.
5. **Duplicate incident prevention**: an app-level check plus a **unique partial index** `{project, isActive}` where `isActive: true`. If the index fires (race), the manager attaches to the existing incident.
6. **Incident numbers** come from an atomic `$inc` on `Organization.incidentSeq` and are formatted as `INC-0001` per organization.
7. **Auth**: an opaque 32-byte token in the `sentinel_session` HttpOnly/SameSite=Lax cookie. The DB stores `sha256(token)` with a TTL index on `expiresAt`. The active organization is stored on the session (`PATCH /auth/session` switches it). Logout deletes the session and disconnects that session's sockets (`session:<id>` room).
8. **CSRF**: a signed double-submit token: `nonce.HMAC(SESSION_SECRET, sha256(sessionCookie)|'anonymous' : nonce)` in the non-HttpOnly `sentinel_csrf` cookie, echoed in `X-CSRF-Token` for every non-GET request. Login, register and logout re-issue it for the new session binding. The frontend reads the cookie on every mutation and refetches `/auth/csrf` once on `CSRF_INVALID`.
9. **Realtime**: `RealtimeHub` wraps Socket.IO. Rooms are `project:<id>`, `org:<id>` and `session:<id>`. Incident events go to the **union** of project and org rooms in one emit (`io.to([a, b])`), so a socket in both receives them exactly once (this is tested). Subscriptions re-validate the session and check that the project belongs to the socket's organization.
10. **Frontend realtime**: one `SocketManager` per tab (`frontend/src/services/socket.ts`) with a dispatcher registry (handlers survive reconnects; `on()` returns an unsubscribe) and **ref-counted** project watches. On every (re)connect it re-subscribes and delivers a fresh snapshot (recent 120 samples, state, active incident), then merges it into the bounded 300-sample buffer, de-duplicated by timestamp.
11. **Error rate** isn't produced by the v0.1 generator. It is derived consistently from simulated latency (`backend/src/services/simulation/telemetry.ts`), displayed, but never fed to the model.
12. **Severity** is rule-based on average response time of the evidence (≥600 critical, ≥350 high, ≥200 medium, else low). **Service health** uses rule thresholds in `packages/shared/src/constants.ts` (`SERVICES`), independent of the model.
13. **MongoDB down**: `bufferCommands=false`, so queries fail fast and map to `503 DATABASE_UNAVAILABLE`. The API keeps retrying the connection, and `/ready` returns 503.
14. **Restart behaviour**: sessions still `running` at boot are marked `interrupted`. Active incidents persist; starting the simulator again resumes the lifecycle from the incident's status.

## 5. Data model (MongoDB, `backend/src/models`)

| Collection           | Key fields                                                                                                                                                                                                                                                                                           | Indexes / retention                                                                                              |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- |
| `users`              | name, email (lowercase), passwordHash (`select:false`), lastLoginAt                                                                                                                                                                                                                                  | unique email                                                                                                     |
| `organizations`      | name, slug, incidentSeq, createdBy                                                                                                                                                                                                                                                                   | unique slug                                                                                                      |
| `memberships`        | user, organization, role (owner/admin/developer/viewer)                                                                                                                                                                                                                                              | unique (user, organization)                                                                                      |
| `sessions`           | tokenHash, user, activeOrganization, expiresAt, lastSeenAt, userAgent, ip                                                                                                                                                                                                                            | unique tokenHash; TTL on expiresAt                                                                               |
| `projects`           | organization, name, slug, description, environment, createdBy                                                                                                                                                                                                                                        | unique (organization, slug)                                                                                      |
| `metricsamples`      | organization, project, simulationSession, ts, source='simulator', responseMs, dbMs, cpuPct, cacheMissPct, errorRatePct, injectedScenario, prediction{classIndex,label,confidence,probabilities,modelVersion,predictedAt}, expiresAt                                                                  | (project, ts), (organization, ts); TTL on expiresAt (`METRIC_RETENTION_HOURS`, default 24)                       |
| `simulationsessions` | organization, project, startedBy, scenario, status (running/stopped/interrupted), startedAt, stoppedAt, stopReason, scenarioChanges[]                                                                                                                                                                | **unique partial (project) where running**                                                                       |
| `incidents`          | organization, project, number, key, title, status, isActive, severity, category, service, fingerprint, detectedAt, acknowledgedAt/By, recoveryApprovedAt, resolvedAt, modelVersion, prediction, evidence[], metricsBefore/AtDetection/After, recommendedAction, investigation[], recoveryApprovals[] | **unique partial (project, isActive) where isActive**; unique (organization, number); (organization, detectedAt) |
| `incidentevents`     | organization, project, incident, type, fromStatus, toStatus, message, actor, actorName, data, at, seq                                                                                                                                                                                                | (incident, at, seq)                                                                                              |
| `auditlogs`          | organization, user, action, targetType, targetId, metadata, ip, requestId, createdAt                                                                                                                                                                                                                 | TTL 180 days                                                                                                     |

Incident statuses: `open → investigating → recovery_approved → verifying → resolved`. UI phases add `monitoring` and `anomaly_detected` in front (`MONITOR_PHASES`).

## 6. Roles and permissions (`packages/shared/src/constants.ts`)

| Permission                                                 | Minimum role |
| ---------------------------------------------------------- | ------------ |
| project:read, incident:read                                | viewer       |
| incident:acknowledge, simulation:control, recovery:approve | developer    |
| project:create, project:update                             | admin        |
| project:delete                                             | owner        |
| integration:read (list ingestion keys, SDK Integrations)   | developer    |
| integration:manage (create / revoke / rotate keys)         | admin        |

The server checks permissions with `requirePermission()` (`backend/src/middleware/auth.ts`). The UI uses `useCan()` only as a hint.

## 7. API and realtime contract

Prefix `/api/v1`. Envelope `{ data }` / `{ error: { code, message, details, requestId } }`. Full list: `docs/api/reference.md`. Socket event types are in `packages/shared/src/socket.ts`; REST DTOs are in `packages/shared/src/dto.ts`. **Change the shared types first**, then both sides.

## 8. ML

- Classes: `['Healthy','Database slowdown','Worker saturation','Cache misses']`. Features: `['Database ms','Worker CPU %','Cache miss %']`. Playbook `actions` live in `ml/src/telemetry.js`.
- `npm run train` is deterministic (seed 42) and reproduces the shipped weights exactly. It writes a `meta` block (version, trainedAt, synthetic holdout 995/1000, confusion matrix, disclaimer).
- Version = `lr-` + the first 10 hex characters of sha256(mean, scale, weights). Notebook output without `meta` still works (the version is computed on load).
- Never claim production accuracy. Always present predictions as probable causes.

## 9. Frontend conventions

- Theme tokens: `frontend/src/styles/globals.css` (`@theme`: bg, bg-2, card, elevated, border, accent #56E6C2, accent-2 #779EFF, warning, critical, fg, muted). Fonts are Geist Variable and JetBrains Mono Variable via @fontsource (no CDN).
- UI primitives: `components/ui/*` (Button, LinkButton, Card, Badge/StatusDot/SimulatedBadge, Input/Select/Textarea/Field, Dialog, Menu, Skeleton/EmptyState/ErrorState, PageHeader). Use `LinkButton` for navigation; never put a `<button>` inside an `<a>`.
- Charts: `components/charts/echart.tsx` (tree-shaken ECharts core, ResizeObserver, reduced-motion aware) plus option builders in `theme.ts`.
- Data: TanStack Query (`services/endpoints.ts` with `queryKeys`), Zustand for UI preferences only (`stores/ui-store.ts`, persisted), and connection status (`stores/connection-store.ts`). **Never store auth tokens client-side.**
- Every simulated value must carry the **SIMULATED DATA** badge context. Unfinished features appear only in the sidebar "Planned" group (non-interactive), never as fake pages.
- Respect `prefers-reduced-motion` (CSS media query and `<MotionConfig reducedMotion="user">`).

## 10. Backend conventions

- Controllers are thin. Validate input with `parseInput(schema, value)` using the shared Zod schemas, and throw `HttpError` helpers (`utils/http-error.ts`).
- Always scope queries by `organizationId` from `orgContext(req)`. Return 404, not 403, for other tenants' resources.
- Audit important actions with `audit(req, {...})`. It is best-effort and never fails a request.
- Use `returnDocument: 'after'` (Mongoose 9 deprecates `new: true`).
- Tests: `backend/src/tests`. `startTestApp()` gives each file a random DB, a manual-tick simulation manager (`autoTick:false`) and a seeded RNG. Drive the engine with `services.simulations.tick(projectId)`.

## 11. Important files

| Concern                | File                                                                                                                                              |
| ---------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------- |
| Env/config             | `backend/src/config/env.ts`, `.env.example`                                                                                                       |
| App + middleware order | `backend/src/app.ts`, `backend/src/routes/index.ts`                                                                                               |
| Simulation engine      | `backend/src/services/simulation/{manager,lifecycle,telemetry}.ts`                                                                                |
| Inference              | `backend/src/services/inference.service.ts`                                                                                                       |
| Sockets                | `backend/src/sockets/index.ts`, `backend/src/services/realtime.ts`, `frontend/src/services/socket.ts`, `frontend/src/hooks/use-project-stream.ts` |
| Auth                   | `backend/src/services/auth.service.ts`, `backend/src/middleware/{auth,csrf}.ts`, `frontend/src/services/api.ts`                                   |
| Dashboard aggregation  | `backend/src/services/dashboard.service.ts`                                                                                                       |
| Seed                   | `backend/src/scripts/seed.ts`                                                                                                                     |
| Shared contract        | `packages/shared/src/{constants,dto,schemas,socket}.ts`                                                                                           |
| Pages                  | `frontend/src/pages/*.tsx`, router in `frontend/src/App.tsx`                                                                                      |

## 12. Commands

Sentinel: `npm run dev | dev:api | dev:web | build | start | test | lint | typecheck | train | seed [-- --reset] | db:up | db:down`. Tests need MongoDB on `127.0.0.1:27018` (or `MONGODB_URI_TEST`).

ShopSphere: `npm run shop:db:up | shop:db:down | shop:seed [-- --reset] | shop:dev | shop:test | shop:build | shop:typecheck`, and `npm run dev:all` for both apps. `shop:test` needs `shop:db:up`.

Phase 3: `npm run sdk:build | sdk:test | sdk:typecheck | benchmark:sdk | monitor:setup -- --email <login> | monitor:verify`.

## 13. Known limitations

See README › Current limitations: simulated data only, derived error rate, synthetic-only model evaluation, no invitations UI, simulations stop on restart, a single process without a Socket.IO Redis adapter, and manual UI testing.

## 14. Phase 4 observability

See [architecture](docs/observability/ARCHITECTURE.md) and [Windows verification](docs/observability/MANUAL_TESTING.md). The stack binds once to the existing SDK project. Keep the isolated Node adapter under infrastructure/observability/node separate from the root workspace. Load bootstrap before the service factory. Rebuild the SDK for changes to the optional Redis observer and trace references. Live reads are scoped by organization and project. The graph counts only sampled inter-service or database spans. Prometheus supplies reliability and Grafana metrics. SDK live rules remain the only source of incidents. No new ML labels, diagnosis, recovery or 3D work is included. The 5% overhead target remains open.

## 15. Phase 5 controlled experiments

The [experiment runner](ml/datasets/README.md) creates a private, loopback ShopSphere product service and drives anonymous catalog reads. Experiment switches are injected only in that instance. There are no fault endpoints on the regular services. The dataset is separate from SDK ingestion, OpenTelemetry, simulation and the model artifact. Run IDs group all windows in one split. The thresholds and current logistic model are frozen before scoring. Phase 4 live regression, measured ShopSphere validation and the SDK 5% benchmark remain open.

## 16. Phase 6 offline validation

The measured Phase 6C Extra Trees candidate correctly classified 62 of 66 held-out windows. Three healthy windows were classified as CPU faults. CPU duty is a requested workload and can overlap normal measured CPU in individual windows. Phase 6D addresses this with new normal examples, grouped validation, calibrated scores and a separate manual-review policy. See the [training workflow](ml/README.md). The authenticated `/models` route displays the Phase 6C example and parses local evaluation JSON without upload or persistence. It does not run classifiers or change incident creation. Keep the simulation model, project telemetry and experimental results separate.

## 17. Phase 7 incident analysis

The [live advisory path](docs/phase-7.md) uses the reviewed Phase 6D Random Forest in `ml/models/catalog-v1.onnx`. The simulation still uses `ml/models/model.json`. Only the bound ShopSphere product service has an eligible feature set. Incident decisions remain rule-based. The live incident stores opening evidence and optional analysis. The worker can enrich an already resolved record without changing its status or timeline. Redis jobs carry scoped identifiers only. Versioned model updates require fresh validation and a matching digest and calibration policy. There is no automatic remediation.

## 18. Phase 8 incident Copilot

The [read-only Copilot](docs/phase-8.md) at `/live/copilot` uses session-authenticated live incidents, sampled trace summaries, projected log counts, reviewed documentation and runbooks. Retrieval works independently of the optional local Qwen 2.5 1.5B generation step. The UI retains the cited evidence alongside model suggestions. Validated interpretations may be reused for two minutes within the same user, organization, project, incident, question and source snapshot. No migrations, new credentials or recovery actions are required.

## 19. Phase 8.5 investigations

The [investigation workspace](docs/phase-8.5.md) adds six-question local context, replay from incident evidence and paired request spans, prior matching resolutions, ShopSphere payment failure markers, sampled checkout exposure estimates, minute-rollup comparisons and local postmortem drafts. The dashboard warning is a short linear projection with freshness and sample guards. It has no authority over incident state. Work stays on the existing authenticated live APIs. Simulation and automatic remediation remain separate.

## 20. Phase 9 controlled recovery

The [Recovery Center](docs/phase-9.md) is a protected view at `/live/recovery`. The independent lab project pin and global opt-in default to off. Preserve that boundary. Event records, configuration and fixture-job completion commit together using the revision of one MongoDB document. The worker never invokes shell commands, container control, arbitrary addresses or storefront operations. The simulation manager, live monitor, ONNX classifier and Qwen retain their existing responsibilities.

Review `packages/shared/src/recovery.ts`, `backend/src/services/recovery/`, `frontend/src/pages/live/recovery-page.tsx`, the [architecture](docs/architecture/overview.md), [API](docs/api/reference.md) and [operator runbook](docs/recovery-runbook.md). Never infer live resolution from a lab outcome. Keep the SDK overhead target open pending a comparable benchmark.

## 21. Phase 10 infrastructure visualization

The [Infrastructure Map](docs/phase-10.md) at `/live/observability/infrastructure` is a read-only view of the existing dependencies and open incidents endpoints. Keep node identity keyed by full service name and reset selection on project changes. The trace window applies to sampled calls. Health and open incidents are current across environments. The map adds no collection, backend worker, incident rules or control actions.

## 22. Phase 11 verification

See [Phase 11 verification](docs/phase-11.md) for browser and load checks. The browser suite runs against the built SPA on a temporary API port with a dedicated database. Preserve the exact empty-state heading, viewport checks and disabled recovery assertions. The optional Redis relay forwards named-room events and session disconnects. Keep simulation ownership and background processing separate from socket fan-out. Track the SDK overhead benchmark independently.

## 23. Phase 12 portfolio and reporting

The [Render deployment](docs/render-pilot.md) has its own opt-in startup path. It checks release assets before importing the compiled server and uses a dedicated Atlas database. Registration defaults closed on Render and stays open locally. Preserve the distinction between the standalone portfolio replay and the authenticated application.

The [standalone showcase](docs/phase-12.md) contains only synthetic replay data and published aggregate benchmark figures. Its three static assets must remain independent of the private API, sockets, environment files and accounts. The protected console route `/reports` uses the simulation incident endpoint and the current project selection. It excludes live incidents, limits pagination and marks incomplete reports. Run the standalone check with `npm run test:showcase`. Recording is optional. The release artifact does not publish anything.
