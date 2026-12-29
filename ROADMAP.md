# Sentinel AI Roadmap

Legend: ✅ done · 🟡 partially done · ⬜ not started

Only features that are implemented and tested are marked done. Each phase introduces the technologies it needs, and no earlier.

---

## Phase 1: MERN architecture and dashboard ✅ (v0.2)

- ✅ Monorepo with npm workspaces: `frontend/`, `backend/`, `packages/shared/`, `ml/`
- ✅ Express 5 + TypeScript API under `/api/v1`: env validation, Pino logging, request IDs, Server-Timing, Helmet, restricted CORS, centralized errors, graceful shutdown, `/health` + `/ready`
- ✅ MongoDB + Mongoose schemas: Users, Organizations, Memberships, Sessions, Projects, MetricSamples (TTL), SimulationSessions, Incidents, IncidentEvents, AuditLogs
- ✅ Cookie sessions (hashed tokens), CSRF, rate limiting, bcrypt, Owner/Admin/Developer/Viewer RBAC, organization isolation
- ✅ Socket.IO with authenticated handshake, origin allow-list, per-project rooms, reconnect resynchronisation, session revocation
- ✅ Server-side simulation engine (one worker per project) and a pure incident lifecycle state machine
- ✅ ML inference service around the preserved v0.1 classifier (versioning, validation, graceful degradation)
- ✅ Midnight Titanium UI: Login, Register, Overview, Projects, Project details, Live Metrics, Incidents, Incident details, Simulation Lab, Settings
- ✅ Development seed built from the real pipeline. 57 automated tests (ML, API, sockets, frontend units)
- ⬜ Organization invitations and member management UI (still open; not in the Phase 3 spec)
- ⬜ Playwright end-to-end tests (moved to Phase 11)

## Phase 2: ShopSphere distributed demo application ✅

A real target to monitor, in `shopsphere/`, independent from Sentinel (own ports, databases, containers, env file).

- ✅ React + Vite + Tailwind + Motion storefront (5174):
  - shop pages: home, listing, search, categories, product details with recommendations
  - customer pages: cart, wishlist, checkout, confirmation, order history and details, login and registration, profile with addresses and an inbox
  - an admin dashboard
- ✅ API gateway (5000): HttpOnly cookie sessions, CSRF, CORS allow-list, rate limits, routing table, aggregate readiness
- ✅ Services with their own MongoDB databases:
  - auth (5001)
  - products (5002), with search, filters, sorting, pagination, inventory, reservations and similarity recommendations
  - cart and wishlist (5003)
  - orders (5004), with idempotent checkout, the lifecycle state machine and compensation
  - **simulated** payments (5005): UPI, card and COD; success, decline, timeout, retry, refund and void
- ✅ Redis caching with TTLs, version-key invalidation, `X-Cache` headers and fail-open behaviour
- ✅ BullMQ workers (5006):
  - jobs: order confirmation, simulated emails, fulfilment (ship and deliver), inventory reconciliation
  - retries with backoff, failed-job tracking and admin retry, idempotent handlers, queue depth, graceful shutdown
- ✅ No oversell or double deduction under concurrency, proven by tests. Duplicate orders are prevented by `Idempotency-Key` plus a unique index.
- ✅ Monitoring preparation on every process:
  - `/health`, `/ready` and `/metrics` (measured counters, latency quantiles, DB, cache, dependency, job and queue metrics)
  - structured JSON logs with request and correlation IDs propagated across services and jobs, error classes and redaction
- ✅ Reproducible seed (108 products in INR with credited Unsplash photos, demo accounts, 45 days of labelled history) and Docker Compose (MongoDB 27019, Redis 6380, named volumes)
- ✅ 86 automated ShopSphere checks including role, quote, cleanup, verified review and category regressions. See the [run report](docs/stabilization.md) for Redis-dependent checks still outstanding.
- ⬜ Synthetic traffic generator and reversible fault switches (moved to Phase 5, where controlled experiments need them)
- ⬜ Playwright end-to-end tests (Phase 11)

## Phase 3: Sentinel monitoring SDK and live monitoring 🟡

- Implemented dependency-aware health, fresh evidence and persisted recovery progress, active instance counts and SDK delivery diagnostics.
- Open work includes full Redis outage and reconnect verification and the SDK performance target.

Real telemetry from ShopSphere into Sentinel. Live data never mixes with simulation data.

- ✅ `@sentinel-ai/sdk` (`packages/monitoring-sdk`, private, ESM + CJS + types):
  - config validation and env loading
  - Express middleware: normalized routes, p50/p95/p99, 4xx/5xx, aborted requests; health checks excluded
  - process metrics: CPU, memory, event-loop delay, uptime, active requests
  - error capture with sanitized messages, opt-in log forwarding
  - opt-in Mongoose, ioredis and BullMQ adapters
  - AsyncLocalStorage correlation
  - batched transport: bounded buffer, gzip, timeouts, backoff with jitter, dedup ids, dropped-event counters, graceful shutdown
- ✅ Ingestion API `/api/v1/telemetry/{register,heartbeat,batch,verify}`:
  - zod validation, ingestion-key auth, project isolation
  - size and rate limits, batch dedup, timestamp window
  - bulk rollup writes with TTL retention: 10 s rollups 24 h, 1 m rollups 7 d, errors 14 d; incidents never expire
- ✅ Ingestion keys:
  - sha256 hashes only, one project per key; masked list
  - full key shown once; revoke and rotate; last-used dates; audit log
  - `monitor:setup` (fills empty env values only) and `monitor:verify`
- ✅ ShopSphere integration in the gateway, auth, product, cart, order, payment and workers: registration, heartbeats, DB/cache/queue telemetry, and journeys from browser → gateway → services → workers
- ✅ Live mode in the Sentinel UI:
  - pages: Live Overview, Services (HEALTHY/DEGRADED/OFFLINE/UNKNOWN), API Performance, Database, Cache & Queues, Error Explorer, Request Journey, Live Incidents, SDK Integrations
  - environment and range selectors (5m/15m/1h/6h/24h), Socket.IO updates, data-source indicator
- ✅ RULE-BASED live incidents:
  - rules: heartbeat stopped, sustained CPU, sustained memory, error rate, slow API, slow DB, growing queue backlog
  - minimum samples, sustained windows, hysteresis, cooldowns, no duplicates, stored evidence, auto-resolve
  - no ML diagnosis of real telemetry and no recovery actions
- 🟡 SDK overhead benchmark (`npm run benchmark:sdk`): the 5% goal remains open at fixed load and under saturation. See [docs/sdk-benchmark.md](docs/sdk-benchmark.md).
- ⬜ Organization invitations, member roles UI and audit log viewer (not part of the Phase 3 spec; still open)

## Phase 4: OpenTelemetry and production observability 🟡

- Implemented optional Node tracing, metrics, collector, Prometheus, Jaeger and Grafana configuration.
- Added trace and log explorers, dependency graph, rule-based analysis, incident snapshots, reliability and infrastructure health. Simulation stays separate.
- Pending [local runtime checks](docs/observability/MANUAL_TESTING.md), real package and container compatibility checks, and overhead measurement.

## Phase 5: Dataset generation and controlled experiments ⬜

- Implemented a [local experiment runner](ml/datasets/README.md) with read-only ShopSphere catalog traffic, bounded query delay, CPU load and cache TTL changes.
- Record a seeded matrix of two traffic levels and seven conditions. Preserve complete runs in versioned datasets with disjoint train and test assignments.
- Compare fixed thresholds with the frozen logistic model on held-out runs.
- Pending combined verification with Phase 4 and a measured ShopSphere dataset. Fixture rehearsals do not establish live accuracy.

## Phase 6: Advanced machine learning models ⬜

- The Colab pilot and expanded experiments compare classifiers, evaluate an Isolation Forest baseline and export ONNX candidates. Phase 6C Extra Trees scored 62/66 with three false positives in 12 healthy windows.
- The Phase 6D notebook adds healthy examples, confidence calibration and an Unknown review decision. Independent confirmation of improved false alarm rates and detection of unseen faults remains open.
- The offline Model Performance page compares trial recall, detection delay, extrapolated false alarms per hour and confusion matrices. Deployment stays outside Phase 6.

## Phase 7: Model inference and root cause analysis ⬜

- Implemented advisory inference for the bound ShopSphere catalog using the Phase 6D ONNX export, a portable evaluator and rule fallback.
- Added evidence-ranked causes, directional trace analysis and durable background enrichment through BullMQ and Redis. See [verification notes](docs/phase-7.md).
- The browser check confirmed a MongoDB incident, 20 matching traces and recovery after four healthy evaluations. Independent temporal validation, healthy-cache calibration and the SDK performance target remain open.

## Phase 8: AI Copilot and RAG (in validation)

- Implemented scoped live incident retrieval with numbered sources, runbooks and documentation. Recorded facts, ranked leads and optional local Qwen interpretations are labeled separately.
- CPU testing of Qwen 2.5 1.5B on one resolved incident yielded three accepted explanations for four prompts. Continue testing across services and incident types. Evidence retrieval remains the default. See [Phase 8](docs/phase-8.md).

## Phase 8.5: Live investigations (in validation)

- Added incident follow-ups, replay, earlier resolutions, evidence explanations, sampled impact, natural-language comparison charts and local report drafts. See [Phase 8.5](docs/phase-8.5.md).
- The next-minute trend projection is advisory. Measure predictive accuracy and payment marker coverage on additional live sessions before relying on them.

## Phase 9: Controlled recovery automation (validated in the local lab)

- [Recovery Center](docs/phase-9.md) with a project-pinned fixture, ten scenarios, dry-run, role-based approval, emergency stop and durable runs.
- Four healthy evaluations, conditional rollback, manual review, outcome summaries, linked replay, advisory Copilot evidence and Markdown reports.
- CPU pressure is simulated. Network outages and 5xx responses use local gates. Container restarts and live business jobs remain outside the registry.
- Local API tests verified developer-to-admin handoff, viewer restrictions and expiry after approval permissions changed. Disposable backend restarts during verification and rollback preserved the audit trail and rejected duplicate execution.
- The 5% SDK overhead target remains open pending a comparable benchmark.

## Phase 10: Interactive 3D infrastructure visualization (validated locally)

- [Infrastructure Map](docs/phase-10.md) uses Three.js and React Three Fiber to display sampled calls, health and project-scoped incident overlays. The existing 2D Dependency Map remains available.
- GSAP camera transitions respect reduced motion. Rendering runs on demand, with a list for large graphs or unavailable WebGL.
- Live Chrome validation matched a catalog request to its trace, checked the service details and zero open incidents, and confirmed project switching cleared the selection. Active incident overlays and WebGL fallback were checked with isolated sample data.

## Phase 11: Performance testing and CI/CD 🟡

- [Local verification](docs/phase-11.md) passed all three Playwright journeys on desktop, tablet and mobile after a fresh frontend build.
- The local ingestion and Socket.IO load test passed persistence, deduplication, ordered delivery, room isolation and logout checks across two servers.
- GitHub Actions runs lint, type checks, tests and builds with isolated MongoDB and Redis services. Confirm the workflow on a hosted runner before release.
- The optional Redis adapter relays room events and session disconnects. Background work still needs a single owner.

## Phase 12: Deployment and portfolio presentation 🟡

- [Simulation-only portfolio demo](docs/phase-12.md) passed local checks at 390, 820 and 1366 px. Hosting and public verification pending.
- Architecture diagram, local benchmark table and walkthrough prepared. A local 1440 px WebM recording succeeded. Hardware details and comparable SDK measurements remain open.
- Authenticated console journeys including the simulation Reports page and aggregate JSON download passed on desktop, tablet and mobile.
- [Render pilot](docs/render-pilot.md) passed local configuration and release checks. The owner also confirmed the pilot integration and browser suites passed. GitHub revision verification, Atlas provisioning and cloud verification remain open.
