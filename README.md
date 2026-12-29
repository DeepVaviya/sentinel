# Sentinel AI

**AI-powered incident detection, root cause hints and approved recovery for web applications.**

Sentinel AI detects incidents, ranks likely causes and helps operators investigate. The [Phase 9 Recovery Center](docs/phase-9.md) lets authorized users rehearse an approved change against an isolated ShopSphere fixture and verify or revert it. The live monitor alone resolves live incidents.

> **Phase 12 in progress** · Sentinel keeps simulation and live monitoring separate.
>
> - **[Offline portfolio demo](docs/phase-12.md)** · Open `showcase/index.html` in Chrome to investigate a synthetic checkout slowdown and save a report. No login or server is needed.
> - **Simulation → Reports** · Filter simulation incidents by time and project in the signed-in console. Export aggregate status and severity counts as JSON.
> - **[Render pilot](docs/render-pilot.md)** · Prepare a single-origin dashboard, API and Socket.IO service with a dedicated Atlas database. The pilot starts with new registration disabled.
>
> - **[Infrastructure Map](docs/phase-10.md)** in Live Monitoring shows sampled service calls, database dependencies and open incidents. Inspect a node in 3D or use the keyboard-accessible list.
>
> - **Simulation** (Phase 1): a built-in simulator. Its data is labelled **SIMULATED DATA**, and recovery resets only the simulator.
> - **Live** (Phase 3): real telemetry from **[ShopSphere](shopsphere/README.md)** (Phase 2, an independent multi-service shop) collected by the `@sentinel-ai/sdk` package. Live incidents are **rule-based**. The synthetic ML model is not used on real telemetry, and nothing is recovered automatically.
>
> - **Recovery Center** under Live Monitoring is read-only by default. Local execution requires a pinned project, an explicit enable switch, a dry-run and a role-checked decision. See [Windows setup and tests](docs/phase-9.md), the [recovery runbook](docs/recovery-runbook.md) and [roadmap](ROADMAP.md).

---

## Contents

- [Problem and solution](#problem-and-solution)
- [ShopSphere (Phase 2)](#shopsphere-phase-2)
- [Live monitoring (Phase 3)](#live-monitoring-phase-3)
- [Features in v0.2](#features-in-v02)
- [Architecture](#architecture)
- [Technology stack](#technology-stack)
- [Folder structure](#folder-structure)
- [Installation (Windows 10/11)](#installation-windows-1011)
- [Environment variables](#environment-variables)
- [Database setup](#database-setup)
- [Commands](#commands)
- [Using the Simulation Laboratory](#using-the-simulation-laboratory)
- [Machine learning](#machine-learning)
- [API overview](#api-overview)
- [Testing](#testing)
- [Security model](#security-model)
- [Current limitations](#current-limitations)
- [Roadmap](#roadmap)

---

## Problem and solution

When a checkout slows down, on-call engineers have to work out quickly whether the database is struggling, workers are saturated, or caches are missing. Dashboards show the symptoms, but they don't say which fault is most likely, what to check first, or whether a fix actually worked.

Sentinel AI does four things:

1. **Detect.** A classifier reads each telemetry sample (database time, worker CPU, cache miss rate). It opens an incident only after **three consecutive matching abnormal predictions**, which filters out single-sample noise.
2. **Explain.** Each incident records the triggering evidence samples, class probabilities, the model version, and before/during snapshots. It presents a recommended investigation. The prediction is shown as a _probable_ cause, never as a confirmed one.
3. **Approve.** Recovery requires a human with the right role to approve it. The approval, the approver and an optional note are written to the incident timeline.
4. **Verify.** The incident resolves only after **three consecutive healthy predictions**. A single abnormal sample resets the count.

## ShopSphere (Phase 2)

The [stabilization report](docs/stabilization.md) covers checkout revalidation, role separation, verified reviews, categories, low-traffic recovery and SDK benchmarks. Existing installations need no reseed or environment edits. Restart the updated services and frontend together. Checkout now requires the quote returned by the cart. The 5% SDK performance goal remains open.

[ShopSphere](shopsphere/README.md) is the application Sentinel will monitor: a realistic storefront and admin dashboard. It runs on its own ports, databases and Docker containers, and shares nothing with Sentinel at runtime.

| Process                                 | Port         | Role                                                                                    |
| --------------------------------------- | ------------ | --------------------------------------------------------------------------------------- |
| Storefront + admin                      | 5174         | React, Tailwind, Motion: shop, search, cart, wishlist, checkout, orders, account, admin |
| Gateway                                 | 5000         | Sessions, CSRF, CORS, rate limits, routing                                              |
| auth / product / cart / order / payment | 5001–5005    | One database each. Payments are **simulated** (no real money, cards or UPI)             |
| Workers                                 | 5006         | BullMQ: confirmations, simulated emails, fulfilment, inventory reconciliation           |
| MongoDB / Redis                         | 27019 / 6380 | Docker containers `shopsphere-mongo` and `shopsphere-redis` (localhost only)            |

```powershell
npm run shop:db:up   # ShopSphere MongoDB + Redis
npm run shop:seed    # 108 products in INR, demo accounts, order history
npm run shop:dev     # everything, labelled, in one terminal → http://localhost:5174
npm run dev:all      # Sentinel and ShopSphere together
```

Every ShopSphere service already exposes `/health`, `/ready` and `/metrics`, and writes structured JSON logs with request and correlation IDs. This is the groundwork for the Phase 3 SDK. Details: [shopsphere/README.md](shopsphere/README.md), [architecture](shopsphere/docs/architecture.md), [API](shopsphere/docs/api.md), [environment](shopsphere/docs/environment.md).

## Live monitoring (Phase 3)

ShopSphere's gateway, five services and workers each run the [Sentinel SDK](packages/monitoring-sdk/README.md). The SDK sends batched, privacy-safe telemetry to Sentinel's ingestion API. That telemetry covers requests, latency percentiles, errors, process CPU and memory, MongoDB operations, Redis cache, BullMQ queues and request journeys. Sentinel shows it under **Live monitoring** in the sidebar:

- Live Overview, Services, API Performance, Database, Cache & Queues, Error Explorer, Request Journey, Live Incidents and SDK Integrations.
- The top bar always says **Source: Live** or **Source: Simulation**.

Connect ShopSphere (both apps' databases running, Sentinel account created):

```powershell
npm run db:up; npm run shop:db:up                  # Sentinel Mongo 27018, ShopSphere Mongo 27019 + Redis 6380
npm run monitor:setup -- --email <your Sentinel login email>   # creates project + key, fills empty values in shopsphere/.env
npm run dev:all                                    # Sentinel 4000/5173 + ShopSphere 5000–5006/5174
npm run monitor:verify                             # checks API, DB, key and which services registered
```

- The key is shown **masked**, and only its hash is stored in Sentinel. It lives in `shopsphere/.env`, which is git-ignored, and never in a browser bundle.
- You can also create, rotate and revoke keys on the **SDK Integrations** page. A new key is shown once.
- If Sentinel is stopped, ShopSphere keeps working: the SDK buffers within a bounded limit, then drops and counts events.

Details:

- [docs/live-monitoring.md](docs/live-monitoring.md): architecture, ingestion API, keys, status and rule thresholds, retention, privacy, troubleshooting.
- [docs/sdk-benchmark.md](docs/sdk-benchmark.md): measured SDK overhead.

## Features in v0.2

| Area           | What works today                                                                                                                                                                                                                              |
| -------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication | Register, login, logout, persistent HttpOnly-cookie sessions, server-side expiry, CSRF protection, rate limiting, password change (signs out your other sessions)                                                                             |
| Organizations  | Users belong to organizations with **Owner / Admin / Developer / Viewer** roles. Permissions are enforced on the server for every request and socket subscription                                                                             |
| Projects       | Create, list, view, edit and delete projects. Each project is isolated to its organization                                                                                                                                                    |
| Dashboard      | Health, average latency, CPU, error rate, active incidents and database latency. Charts for response time, CPU, database time, cache misses and incident history. Also recent incidents, service health, a live event timeline and model info |
| Live Metrics   | Real-time charts over Socket.IO, live class-probability chart, a bounded 300-sample buffer, and automatic backfill after reconnecting                                                                                                         |
| Simulation Lab | Four scenarios (healthy, database slowdown, worker saturation, cache misses), lifecycle stepper, streak meters, injected-vs-predicted comparison, acknowledge and approve-recovery actions, live timeline                                     |
| Incidents      | Filter by status, severity, project, category and date range, with pagination. The detail page shows the timeline, evidence, probabilities, before/after metrics and approval history                                                         |
| ML             | The original v0.1 logistic regression model, its training script, tests and Colab notebook, preserved. A reusable inference service adds input validation and model versioning                                                                |
| Ops            | Structured logs (Pino), request IDs, a `Server-Timing` header, `/health` and `/ready`, graceful shutdown, and an API that starts and reports 503 while MongoDB is down                                                                        |

## Architecture

```
 Browser (React SPA, :5173 in dev)
   │  HTTP /api/v1/*  +  WebSocket /socket.io   (same origin via Vite proxy)
   ▼
 Express API + Socket.IO (:4000)
   ├─ middleware: request id → logging → helmet → CORS → JSON → cookies → CSRF → auth → RBAC
   ├─ controllers → services
   │     ├─ SimulationManager  (one worker per project; per-project lock)
   │     │     tick: generate sample → InferenceService.predict(x) → MetricSample
   │     │           → lifecycle state machine → Incident / IncidentEvent → Socket.IO rooms
   │     ├─ InferenceService   (loads ml/models/model.json once; validates input)
   │     ├─ ProjectService, DashboardService, incident queries, auth, audit
   │     └─ RealtimeHub        (project / organization / session rooms)
   ▼
 MongoDB (local service, Docker or Atlas)
```

Key decisions (see [PROJECT_CONTEXT.md](PROJECT_CONTEXT.md) for the full list):

- **The simulation runs on the server**, not in the browser. One worker runs per project, enforced in memory _and_ by a unique partial index on running `SimulationSession` documents. Opening many tabs never multiplies workers.
- **The model never sees the injected scenario.** `predict()` receives only the 3-feature vector. The injected scenario is stored separately as ground truth for the lab view and future evaluation.
- **Duplicate incidents are impossible at the database level.** A unique partial index allows one active incident per project.
- **The lifecycle is a pure state machine** (`backend/src/services/simulation/lifecycle.ts`), unit-tested independently of the database.

More detail: [docs/architecture/overview.md](docs/architecture/overview.md).

## Technology stack

| Layer    | Technologies                                                                                                                                                                                                                                                   |
| -------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Frontend | React 19, TypeScript, Vite 8, Tailwind CSS 4, Radix UI primitives (shadcn-style components), Lucide icons, React Router 8, TanStack Query 5, Zustand, React Hook Form + Zod, Apache ECharts 6, Motion, Sonner toasts, Geist + JetBrains Mono (bundled locally) |
| Backend  | Node.js 22+, Express 5, TypeScript, MongoDB + Mongoose 9, Socket.IO 4, Zod 4, Pino, Helmet, express-rate-limit, bcryptjs                                                                                                                                       |
| ML       | Plain JavaScript multiclass logistic regression (no Python runtime required), optional Google Colab notebook                                                                                                                                                   |
| Tooling  | npm workspaces, ESLint 10 + typescript-eslint, Prettier, Vitest, Supertest, socket.io-client, tsx, tsup, concurrently, Docker Compose (optional MongoDB)                                                                                                       |

TypeScript is pinned to `~6.0` because typescript-eslint does not support TypeScript 7 yet.

## Folder structure

```
sentinel/
├─ frontend/                 React + Vite web console (npm workspace @sentinel/frontend)
│  └─ src/
│     ├─ components/         ui primitives, brand (logo), charts (ECharts wrapper + theme)
│     ├─ features/           auth, incidents, metrics, projects, simulation building blocks
│     ├─ hooks/              session, projects, live project stream
│     ├─ layouts/            app shell (sidebar, top bar), auth layout
│     ├─ pages/              one file per route
│     ├─ services/           REST client (CSRF aware), endpoints, socket manager, query client
│     ├─ stores/             Zustand UI + connection state
│     ├─ styles/             Tailwind theme tokens (Midnight Titanium)
│     └─ utils/              formatting, bounded buffers, cn()
├─ backend/                  Express + Socket.IO API (npm workspace @sentinel/backend)
│  └─ src/
│     ├─ config/             env validation, logger, database, paths
│     ├─ controllers/        HTTP handlers (thin)
│     ├─ middleware/         request context, auth + RBAC, CSRF, errors
│     ├─ models/             Mongoose schemas and indexes
│     ├─ routes/             /api/v1 router
│     ├─ services/           auth, projects, incidents, dashboard, inference, realtime, simulation/*
│     ├─ sockets/            authenticated Socket.IO server
│     ├─ scripts/seed.ts     development seed
│     ├─ tests/              Vitest + Supertest + socket.io-client
│     └─ types/              Express request augmentation
├─ packages/shared/          Types, constants, roles, scenarios, Zod schemas used by both apps
├─ ml/                       Classifier: src/ (generator + predict), training/, models/model.json,
│                            tests/, notebooks/Sentinel-Training.ipynb
├─ docs/                     architecture/, api/, development/
├─ shopsphere/               Phase 2 demo shop: frontend/, gateway/, services/*, workers/, shared/,
│                            tests/, scripts/, docs/, docker-compose.yml (see shopsphere/README.md)
├─ legacy/v0.1/              The original single-page prototype, kept for reference (not wired in)
├─ docker-compose.yml        Optional local MongoDB with a persistent volume
├─ .env.example
├─ README.md · PROJECT_CONTEXT.md · ROADMAP.md
└─ package.json              Workspace root and scripts
```

## Installation (Windows 10/11)

**Prerequisites**

1. **Node.js 22.22 or newer** (Node 24 LTS also works) with npm 10+. Check with `node -v` and `npm -v`.
2. **MongoDB**, using either option below (see [Database setup](#database-setup)):
   - MongoDB Community Server installed as a Windows service (recommended), or
   - Docker Desktop, then `npm run db:up`.
3. Git (optional) and VS Code (recommended).

**Steps** (PowerShell or the VS Code terminal, inside the project folder)

```powershell
npm install
Copy-Item .env.example .env
npm run secret --workspace backend   # copy the output into SESSION_SECRET in .env
npm run seed                          # optional: demo organization, projects and history
npm run dev                           # starts API (:4000) and web (:5173)
```

Open **http://localhost:5173**. Register a new account, or sign in with the credentials the seed printed.

> Windows notes: the project uses only cross-platform npm scripts. If port 5173 or 4000 is busy, stop the other process or change `PORT` (API) in `.env`. The Vite port is fixed (`strictPort`) so the proxy and CORS settings stay consistent. If PowerShell blocks `npm` scripts, run `Set-ExecutionPolicy -Scope CurrentUser RemoteSigned` once.

## Environment variables

All Sentinel variables are documented in [.env.example](.env.example). ShopSphere has its own, separate file: [shopsphere/.env.example](shopsphere/.env.example) ([reference](shopsphere/docs/environment.md)). The backend validates them at startup and exits with a clear message if one is invalid. Empty values count as unset.

| Variable                                     | Default                                       | Purpose                                                              |
| -------------------------------------------- | --------------------------------------------- | -------------------------------------------------------------------- |
| `MONGODB_URI`                                | `mongodb://127.0.0.1:27018/sentinel`          | Local or Atlas (`mongodb+srv://…`) connection string                 |
| `SESSION_SECRET`                             | random per process in dev                     | Signs CSRF tokens. **Required in production**, ≥ 32 characters       |
| `PORT` / `HOST`                              | `4000` / `127.0.0.1`                          | API bind address                                                     |
| `CLIENT_ORIGIN`                              | `http://localhost:5173,http://127.0.0.1:5173` | Allowed browser origins (CORS + WebSocket)                           |
| `SESSION_TTL_HOURS`                          | `168`                                         | Session lifetime                                                     |
| `COOKIE_SECURE`                              | `false` (dev)                                 | Set `true` behind HTTPS                                              |
| `AUTH_RATE_LIMIT_MAX`                        | `20`                                          | Login/register attempts per IP per 15 minutes                        |
| `SIMULATION_TICK_MS`                         | `1000`                                        | Simulator sample interval                                            |
| `METRIC_RETENTION_HOURS`                     | `24`                                          | TTL for stored samples                                               |
| `MODEL_PATH`                                 | `ml/models/model.json`                        | Model file loaded at startup                                         |
| `LOG_LEVEL`                                  | `info`                                        | Pino log level                                                       |
| `SEED_OWNER_EMAIL/PASSWORD`, `SEED_VIEWER_*` | generated                                     | Seed credentials                                                     |
| `MONGODB_URI_TEST`                           | `mongodb://127.0.0.1:27018`                   | MongoDB server used by tests (a fresh random database per test file) |
| `TELEMETRY_BODY_LIMIT_KB` / `TELEMETRY_RATE_LIMIT_PER_MIN` | `1024` / `1200`                         | Ingestion body limit (after gzip) and per-key rate limit             |
| `LIVE_*` (17 variables)                      | see `.env.example`                            | Live status thresholds, offline grace period and rule-based incident thresholds ([docs](docs/live-monitoring.md#service-status)) |

ShopSphere's `SENTINEL_ENABLED`, `SENTINEL_ENDPOINT`, `SENTINEL_PROJECT_ID`, `SENTINEL_API_KEY` and `SENTINEL_ENVIRONMENT` live in `shopsphere/.env` (server-side only).

## Database setup

Atlas isn't needed for local development. Choose one option:

**A. MongoDB Community Server (Windows service)**

1. Download the MSI from https://www.mongodb.com/try/download/community and choose _Install MongoD as a Service_.
2. It listens on `127.0.0.1:27017`. Set `MONGODB_URI=mongodb://127.0.0.1:27017/sentinel` in `.env` to use it. The defaults point at the Docker option (27018) so Sentinel never touches another MongoDB already running on 27017.

**B. Docker**

```powershell
npm run db:up     # mongo:8.0 on 127.0.0.1:27018 with the named volume sentinel-mongo
npm run db:down   # stop it (data is kept)
```

**C. MongoDB Atlas (optional, free M0 tier)**: put the `mongodb+srv://…/sentinel` URI in `MONGODB_URI` and allow your IP address in Atlas Network Access.

Indexes (unique, partial and TTL) are created automatically when the API connects. If MongoDB is down, the API still starts, retries every 5 seconds, reports `503` on `/api/v1/ready`, and returns `503 DATABASE_UNAVAILABLE` for data requests. The UI shows a "Backend unreachable / database unavailable" state with a retry button.

## Commands

Run from the repository root.

| Command                                               | What it does                                                                                   |
| ----------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| `npm install`                                         | Installs all workspaces                                                                        |
| `npm run dev`                                         | Starts the API (tsx watch) and the web app (Vite) together                                     |
| `npm run dev:api` / `npm run dev:web`                 | Starts one side only                                                                           |
| `npm run build`                                       | Bundles the API (`backend/dist`) and builds the SPA (`frontend/dist`)                          |
| `npm start`                                           | Runs the built API. With `NODE_ENV=production` it also serves `frontend/dist` on the same port |
| `npm run test`                                        | ML tests (node:test), then API tests (Vitest + MongoDB), then frontend unit tests              |
| `npm run lint` / `npm run lint:fix`                   | ESLint across all workspaces                                                                   |
| `npm run typecheck`                                   | `tsc --noEmit` for shared, backend and frontend                                                |
| `npm run format`                                      | Prettier                                                                                       |
| `npm run train`                                       | Retrains the classifier and writes `ml/models/model.json`                                      |
| `npm run seed` / `npm run seed -- --reset`            | Creates (or recreates) the demo organization                                                   |
| `npm run db:up` / `npm run db:down`                   | Optional Docker MongoDB (127.0.0.1:27018; volumes are kept)                                    |
| `npm run dev:all`                                     | Sentinel and ShopSphere together, one labelled terminal                                        |
| `npm run shop:db:up` / `shop:db:down`                 | ShopSphere MongoDB (27019) and Redis (6380); volumes are kept                                  |
| `npm run shop:seed` / `shop:dev`                      | Seed ShopSphere / run all ShopSphere processes                                                 |
| `npm run shop:test` / `shop:build` / `shop:typecheck` | ShopSphere integration and unit tests / production bundles / type checks                       |
| `npm run sdk:build` / `sdk:test` / `sdk:typecheck`    | Build (ESM + CJS + types), test and type-check `@sentinel-ai/sdk`                              |
| `npm run monitor:setup -- --email <login>`            | Creates the ShopSphere project + ingestion key; fills **empty** `SENTINEL_*` values only (`--rotate` to replace) |
| `npm run monitor:verify`                              | Checks Sentinel API/DB, the key, and which ShopSphere services have registered                 |
| `npm run benchmark:sdk`                               | SDK overhead and resilience benchmark (local only)                                            |

## Using the Simulation Laboratory

1. Sign in as a Developer, Admin or Owner, then open **Simulation Lab**. Pick the project in the top bar.
2. Click **Start monitoring**. Healthy samples stream once per second and the lifecycle shows _Monitoring_.
3. Click **Inject fault** on _Database slowdown_. The abnormal streak meter fills 1/3 → 3/3, the phase moves to _Anomaly detected_ and then _Incident open_, and a toast announces the incident.
4. Read the incident panel: prediction probabilities, the playbook action and the investigation steps. Optionally click **Acknowledge**, which moves the incident to _Investigating_.
5. Click **Approve simulated recovery**, add a note and confirm. The simulator resets to healthy conditions, the phase moves to _Verifying_, and after three healthy predictions the incident becomes _Resolved_.
6. Try **Cache misses**. Database time rises there too, which shows why correlation alone can't establish a cause.
7. Open **Incidents** → the incident to see the timeline, evidence and before/after metrics.

The Simulation Laboratory’s recovery affects only the simulator. No operating system setting, real service, external infrastructure or cloud resource is ever touched.

## Machine learning

| Item                                                           | Location                                    |
| -------------------------------------------------------------- | ------------------------------------------- |
| Generator + `predict()` (unchanged from v0.1)                  | `ml/src/telemetry.js`                       |
| Version hash + model validation                                | `ml/src/model-utils.js`                     |
| Training (seed 42, 4,000 train / 1,000 holdout, 20 epochs SGD) | `ml/training/train.js`                      |
| Trained weights + metadata                                     | `ml/models/model.json`                      |
| Tests                                                          | `ml/tests/*.test.js`                        |
| Colab notebook                                                 | `ml/notebooks/Sentinel-Training.ipynb`      |
| Server inference                                               | `backend/src/services/inference.service.ts` |

**Classes:** 0 Healthy, 1 Database slowdown, 2 Worker saturation, 3 Cache misses.
**Features:** database ms, worker CPU %, cache miss %.

```powershell
npm run train    # prints the confusion matrix and rewrites ml/models/model.json
npm run test:ml
```

Retraining is deterministic and reproduces the shipped weights exactly. The shipped model classifies **995/1000 synthetic holdout samples** correctly. Train and test data come from the same simple generator, so **this number does not represent real-world accuracy**. Mixed faults, unknown causes and changing traffic are out of scope.

The model version (`lr-<sha256 prefix>`) is derived from the weights, so every prediction and incident records exactly which weights produced it. If `model.json` is missing or invalid, the API still runs, `/ready` reports `model: unavailable`, samples are stored without predictions, and no incidents open.

**Colab:** upload `ml/notebooks/Sentinel-Training.ipynb` at https://colab.research.google.com, use a CPU runtime, run all cells, and copy the downloaded `model.json` to `ml/models/model.json`.

## API overview

All endpoints are under `/api/v1`. Successful responses return `{ "data": … }`. Errors return `{ "error": { code, message, details?, requestId } }`. Full reference: [docs/api/reference.md](docs/api/reference.md).

| Method           | Path                                                                  | Auth / role                 |
| ---------------- | --------------------------------------------------------------------- | --------------------------- |
| GET              | `/health`, `/ready`                                                   | public                      |
| GET              | `/auth/csrf`                                                          | public                      |
| POST             | `/auth/register`, `/auth/login`                                       | public + CSRF, rate limited |
| POST             | `/auth/logout`                                                        | session                     |
| GET/PATCH        | `/auth/me`                                                            | session                     |
| POST             | `/auth/change-password`                                               | session                     |
| PATCH            | `/auth/session` (switch organization)                                 | session                     |
| GET              | `/model`                                                              | session                     |
| GET              | `/dashboard/overview?projectId&range`                                 | viewer+                     |
| GET/POST         | `/projects`                                                           | viewer+ / admin+            |
| GET/PATCH/DELETE | `/projects/:id`                                                       | viewer+ / admin+ / owner    |
| GET              | `/incidents?status&severity&projectId&category&from&to&page&pageSize` | viewer+                     |
| GET              | `/incidents/:id`                                                      | viewer+                     |
| POST             | `/incidents/:id/acknowledge`                                          | developer+                  |
| GET              | `/simulations/scenarios`, `/simulations/state?projectId`              | viewer+                     |
| POST             | `/simulations/start`, `/simulations/stop`                             | developer+                  |
| POST             | `/simulations/recover`                                                | developer+                  |

| GET              | `/monitoring/{services,overview,metrics,endpoints,errors,database,cache,queues,requests,requests/:correlationId,incidents,incidents/:id,environments,thresholds}?projectId&environment&range` | viewer+ |
| GET/POST         | `/projects/:id/ingestion-keys`, `POST …/:keyId/revoke`, `POST …/:keyId/rotate` | developer+ (list) / admin+ |
| POST/GET         | `/telemetry/{register,heartbeat,batch}`, `/telemetry/verify`          | ingestion key (SDK only)    |

Socket.IO events (`/socket.io`, cookie-authenticated): client sends `project:subscribe` / `project:unsubscribe`; server sends `metrics:sample`, `simulation:state`, `incident:created`, `incident:updated`, `incident:event`, `session:revoked`, and for live mode `live:telemetry`, `live:service`, `live:incident`.

## Testing

```powershell
npm run test        # requires MongoDB on 127.0.0.1:27018 (or MONGODB_URI_TEST)
npm run lint
npm run typecheck
npm run build
```

| Suite                           | Covers                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                |
| ------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ml/tests` (8)                  | Reference classifications, probability sums, version stability, model validation, scenario-free prediction                                                                                                                                                                                                                                                                                                                                                                                            |
| `backend/src/tests` (70)        | Registration, login, logout, session expiry and replay, CSRF, protected endpoints, validation, project CRUD, organization isolation, role permissions, ML inference and unavailable model, the full simulation lifecycle, duplicate incident prevention (app + DB index), concurrent tab starts, recovery verification, filters/pagination, dashboard aggregation, WebSocket auth, origin check, tenant isolation, reconnect resync, exactly-once delivery, logout revocation, security headers, CORS |
| `backend/src/tests/live*.test.ts` (27 of the backend total) | Ingestion keys (hash-only, masked, revoke/rotate, roles), register/heartbeat/batch, gzip, dedup, validation, timestamp window, project isolation, real SDK → API, status and rule-based incidents (sustain, hysteresis, cooldown, no duplicates), live sockets |
| `packages/monitoring-sdk/tests` (35) | Config validation, histograms, aggregators, batching, retry/backoff, bounded buffer, unauthorized stop, shutdown flush, privacy filters, middleware, Mongoose/Redis/BullMQ adapters |
| `frontend/src/**/*.test.ts` (6) | Bounded chart buffers, formatting, role matrix                                                                                                                                                                                                                                                                                                                                                                                                                                                        |

Each API test file uses its own randomly named database and drops it afterwards. ShopSphere's suite runs with `npm run shop:test` (77 service and shared tests, 9 frontend tests); see [shopsphere/README.md](shopsphere/README.md#testing). Run the [automated browser and load checks](docs/phase-11.md) alongside the [manual test plan](docs/development/manual-test-plan.md).

## Security model

- Sessions: a 256-bit random token in an **HttpOnly, SameSite=Lax** cookie. Only its SHA-256 hash is stored. A TTL index removes expired sessions, and logout deletes the session and disconnects its sockets.
- CSRF: a signed double-submit token bound to the session, required on every state-changing request.
- Passwords: bcrypt (12 rounds), with a timing-equalised login for unknown emails and generic error messages.
- Every query is scoped by organization. Cross-tenant IDs return 404. Roles are checked on the server.
- Helmet security headers and CSP, an allow-list for CORS and WebSocket origins, a 100 kB JSON limit, and rate-limited authentication.
- No tokens in `localStorage`. No hard-coded credentials: the seed generates random passwords unless you set them in `.env`.

## Current limitations

- Simulation mode is **simulated** by design. Live mode uses real ShopSphere telemetry, but:
  - detection is rule-based only;
  - OpenTelemetry is opt-in with the dedicated Phase 4 stack. See [manual setup](docs/observability/MANUAL_TESTING.md).
  - percentiles come from histogram buckets (up to 25% high);
  - rule state is held in memory in a single API process.
- SDK overhead at fixed load and saturation is above the 5% target ([benchmark](docs/sdk-benchmark.md)).
- Error rate is derived from simulated latency (timeouts above ~250 ms). The model doesn't use it.
- The classifier is trained and evaluated on synthetic data from the same generator. It has no "unknown" class and handles single faults only.
- Organization invitations and member management are not implemented (memberships exist in the data model, and the seed adds a viewer to demonstrate roles).
- Simulations stop when the API restarts. Sessions left running are marked `interrupted`, and active incidents persist and resume when monitoring restarts.
- A single API process remains the default. The optional Socket.IO Redis relay shares room events and session disconnects across servers.
- [Phase 11 verification](docs/phase-11.md) covers the Playwright console journey, ingestion and socket load checks, and CI.

## Roadmap

## Phase 4 local observability

[Windows walkthrough](docs/observability/MANUAL_TESTING.md) · [Configuration](docs/observability/SETUP.md) · [Architecture and API](docs/observability/ARCHITECTURE.md) · [Metrics](docs/observability/METRICS.md) · [Tracing](docs/observability/TRACING.md)

Use the Live monitoring sidebar for Trace Explorer, Dependency Map, Log Explorer, Performance Analysis, Reliability and Observability Health. The implementation targets one existing ShopSphere project. Runtime validation remains open. See [ROADMAP.md](ROADMAP.md).

---

## Phase 5 local experiments

Run `npm run experiment:plan` to inspect the controlled workload without starting traffic. Use `npm run experiment:run -- --quick` with the local ShopSphere data services running, or add `--fixture` to rehearse entirely in memory. See [datasets and evaluation](ml/datasets/README.md) for scope, commands, safety limits and the combined regression checklist.

## Phase 8.5 live investigations

Open **AI Copilot** and choose a live incident. Use Replay for chronological evidence, Impact for sampled checkout and payment outcomes, History for prior resolutions, Trends for service comparisons and Postmortem for a local report. Try “Show the slowest services in the last hour” followed by “What about the last 15 minutes?” See [investigation examples and data limits](docs/phase-8.5.md).

## Phase 8 incident Copilot

Open **Live Monitoring → AI Copilot** or choose **Ask Copilot** on a live incident. Select a question such as “How did this incident recover?” and follow the numbered citation to its source. The default view retrieves evidence without loading a language model. Select **Add a local Qwen explanation** before asking for a short interpretation alongside the evidence.

The local model defaults to `qwen2.5:1.5b` in Ollama. No API key or cloud endpoint is required. See [operation and limitations](docs/phase-8.md) and [incident runbooks](docs/incident-runbooks.md).

## Phase 7 live incident analysis

Expand **Live Monitoring → Services → shopsphere-product-service** for the experimental catalog estimate. **Live Incidents** shows ranked explanations with supporting observations, sampled dependencies and suggested checks. Live rules retain control of incident creation and resolution. See [Phase 7 operation and verification](docs/phase-7.md) for scope, optional ONNX Runtime installation, fallback behavior and tests.

## Phase 6 model evaluation

Open **Workspace → Model Performance** at `/models` after signing in. The recorded Phase 6C results cover controlled ShopSphere trials. To compare a new candidate, extract `evaluation.json` from the [Phase 6D Colab results](ml/README.md#phase-6d-confidence-and-false-alarms) and choose **Open evaluation**. Files stay in the current tab. Reset returns to the recorded example. Model evaluation has no effect on live incident rules or simulation.

Sentinel AI is a portfolio project. It runs entirely locally at no cost: no paid APIs, no cloud account and no GPU are required.
