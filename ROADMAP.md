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
- ⬜ Organization invitations and member management UI (moved to Phase 3)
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
- ✅ 76 automated tests (68 integration against real MongoDB and Redis, 8 frontend unit tests)
- ⬜ Synthetic traffic generator and reversible fault switches (moved to Phase 5, where controlled experiments need them)
- ⬜ Playwright end-to-end tests (Phase 11)

## Phase 3: Sentinel monitoring SDK ⬜

- `packages/monitoring-sdk`: an Express middleware and Node client that send metrics to Sentinel
- Project API keys (hashed at rest, scoped, revocable) and an ingestion endpoint with validation and back-pressure
- Organization management: invitations, member roles, audit log viewer
- Integrations page

## Phase 4: OpenTelemetry and real application monitoring ⬜

- OpenTelemetry traces and metrics from ShopSphere; Prometheus-compatible scraping
- Log Explorer and Distributed Traces pages
- Trace IDs linking requests, database calls and worker spans
- Replace simulated samples with ingested telemetry (the simulator stays available for demos)

## Phase 5: Dataset generation and controlled experiments ⬜

- Synthetic ShopSphere traffic generator (local only) and reversible fault switches (slow query, CPU burn, cache TTL), moved from Phase 2

- Recorded runs under different traffic levels and fault intensities
- Train/test splits by entire run (no leakage); dataset versioning in `ml/datasets/`
- Baselines: fixed thresholds against the current logistic regression

## Phase 6: Advanced machine learning models ⬜

- Anomaly detection (e.g. isolation forest, seasonal baselines) plus an "unknown" class for weak evidence
- Training in Google Colab, export to ONNX
- Model Performance page: false alarms per hour, incident recall, detection delay, confusion matrices on held-out runs

## Phase 7: Model inference and root cause analysis ⬜

- ONNX Runtime inference in Node (worker threads if needed)
- Multi-signal root cause ranking using trace dependencies
- Background jobs with BullMQ + Redis for heavier analysis

## Phase 8: AI Copilot and RAG ⬜

- Local LLM (no paid API) answering questions about an incident
- Retrieval over incident timelines, runbooks and docs, with citations to evidence
- Clear separation between model output and confirmed facts

## Phase 9: Controlled recovery automation ⬜

- An allow-list of reversible actions executed against ShopSphere only (isolated environment)
- Approval policies, dry-runs, automatic rollback on failed verification
- Never touches real or external infrastructure

## Phase 10: Interactive 3D infrastructure visualization ⬜

- Three.js / React Three Fiber service map built from traces, with incident overlays
- GSAP-driven transitions with reduced-motion fallbacks

## Phase 11: Performance testing and CI/CD ⬜

- Playwright end-to-end suite (desktop, tablet, mobile), load tests for ingestion and sockets
- GitHub Actions: lint, typecheck, tests (MongoDB service container), build
- Socket.IO Redis adapter for horizontal scaling

## Phase 12: Deployment and portfolio presentation ⬜

- Free-tier deployment with a public demo kept in simulation mode
- Benchmark table (hardware, workload, limitations), architecture write-up, demo video
- Reports page
