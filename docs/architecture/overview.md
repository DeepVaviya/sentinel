# Architecture overview

## Runtime topology (development)

```
Browser ──► Vite dev server :5173 ──proxy /api, /socket.io (ws)──► Express + Socket.IO :4000 ──► MongoDB :27018 (Docker; the local MongoDB on 27017 is never used)
```

The browser only talks to `:5173`, so the session cookie is first-party and same-origin. In production (`npm run build && NODE_ENV=production npm start`) Express serves `frontend/dist` itself on one port.

## Request pipeline

`requestContext` (X-Request-Id, Server-Timing) → `pino-http` → `helmet` (CSP) → `cors` (allow-list) → `express.json` (100 kB) → `cookie-parser` → **router** (`/health`, `/ready`, `/auth/csrf` public → `csrfProtection` → `/auth/register|login` (rate limited) → `authenticate` → `requireOrganization` → `requirePermission(...)` per route) → `notFoundHandler` → `errorHandler`.

## Simulation tick

```
SimulationManager.tick(projectId)            [per-project lock]
  ├─ generateTelemetry(scenario)              ml/src/telemetry.js sample() + derived error rate
  ├─ inference.predict([db, cpu, miss])       scenario is NOT passed
  ├─ MetricSample.create(... expiresAt)       TTL retention
  ├─ emit metrics:sample → project room
  ├─ lifecycle.step(state, classIndex)        pure function
  │     └─ actions: open | prediction_changed | start_verification |
  │                 verification_sample | verification_reset | resolve
  ├─ apply actions → Incident / IncidentEvent writes → emit incident:* to project ∪ org rooms
  └─ emit simulation:state
```

## Incident lifecycle

```
MONITORING ─(abnormal)→ ANOMALY_DETECTED ─(3 matching)→ INCIDENT_OPEN
   ─(acknowledge, developer+)→ INVESTIGATING
   ─(approve recovery, developer+; simulator reset to healthy)→ RECOVERY_APPROVED
   ─(next tick)→ VERIFYING ─(3 consecutive healthy)→ RESOLVED
                     └─(abnormal) streak reset, stays VERIFYING
```

Approval is allowed from OPEN or INVESTIGATING. Approving from OPEN also records the acknowledgement.

## Isolation guarantees

| Concern             | Mechanism                                                                                                                                        |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------ |
| Tenant data         | Every query filters by the session's active organization; foreign IDs return 404                                                                 |
| Realtime            | Handshake requires a valid session; `project:subscribe` re-validates the session and checks project ownership; rooms are per project/org/session |
| Duplicate workers   | In-memory map + per-project lock + unique partial index on running SimulationSessions                                                            |
| Duplicate incidents | Lifecycle state + unique partial index on active incidents                                                                                       |
| Duplicate UI events | Union-room emits; client buffers de-duplicate by timestamp/id                                                                                    |

## Frontend data flow

- REST via TanStack Query (`services/endpoints.ts`); org-wide socket events invalidate `incidents`, `overview` and `projects` queries.
- `useProjectStream(projectId)` combines the snapshot and live events into a bounded buffer for charts, the lifecycle and the event feed.
- On reconnect: re-subscribe → snapshot merge → invalidate REST queries.

## ShopSphere (Phase 2)

ShopSphere is a separate application in `shopsphere/`, which Sentinel monitors in live mode (Phase 3). It runs on:

- storefront 5174
- gateway 5000
- services 5001–5005
- workers 5006
- Docker MongoDB 27019 and Redis 6380

Its design is in [shopsphere/docs/architecture.md](../../shopsphere/docs/architecture.md). Sentinel and ShopSphere share no database, cookie or environment file. `npm run dev:all` only launches both side by side.

## Live monitoring (Phase 3)

```
ShopSphere processes ──@sentinel-ai/sdk (in-memory aggregates → batched POST, gzip, Bearer key)──▶ /api/v1/telemetry
        ▲ the only shared code is the SDK package                                       │ validate → auth → rate limit → dedup
        │                                                                               ▼
        │                                         rollups (bulkWrite) · errors · spans · service registry (MongoDB 27018)
        │                                                                               │
        └── ShopSphere keeps running if Sentinel is down     LiveMonitor (15 s): status + RULE-BASED incidents ──▶ Socket.IO ──▶ /live/* pages
```

- **Separation:** live and simulation data never share collections, routes, socket events or pages.
- **Rule-based only:** the synthetic ML model is not applied to live telemetry, and live incidents never trigger recovery.
- **Details:** [../live-monitoring.md](../live-monitoring.md).

## Phase 9 controlled recovery

The Recovery Center consumes the existing organization-scoped live query, Phase 7 opening hypotheses and catalog estimate. Rule matches, lower risk and explicit dependency evidence determine order. A comparable history of at least five completed executions contributes a bounded ranking adjustment. The UI reports a historical mean only after three successes. Neither value represents a probability. Copilot supplies read-only cited suggestions. The recovery router never receives LLM output.

The lab is an in-process catalog and test worker backed by a separate database on the existing Sentinel MongoDB connection. The only authorized cache endpoint is loopback Redis 6380, logical database 11, with UUID-specific keys. Only fixture setup inserts an immutable catalog item and prepares a disposable key. The internal handler makes three timed requests per observation. These use database reads and cache lookups with controlled fault gates. There is no network listener on a ShopSphere process.

One MongoDB queue slot per pinned project contains the run ID, revision, snapshot, execution deadline, policy, job IDs, readiness samples and chronological events. The worker polls the indexed project key every 1.25 seconds when enabled. An atomic revision comparison fences competing workers and requests. Expensive checks are read-only. The only effect of applying an action is the conditional commit of the owned fixture state, job receipts and transition together. Recovery queueing consequently needs no additional Redis consumer or cross-store transaction. Existing BullMQ analysis and ShopSphere workers run independently.

The worker re-reads state on each tick. A confirmed pre-change snapshot can resume. A committed change resumes verification. An uncertain change enters rollback. Only a byte-equivalent expected configuration can be reverted, with a fresh revision and a separate observation. A failed comparison or unverified rollback freezes the slot. An admin or owner must record a manual disposition before separately resuming. A preflight read may retry twice with backoff. Side effects never retry independently.

Run events are append-only through the service API. Before a new run claims the slot the preceding terminal record is archived once by run ID using insert-only semantics. Readers suppress duplicates across interrupted archival. This provides application-level history, without database-level tamper resistance. Control decisions stay on the project record. Socket.IO sends only an invalidation to the organization room. Authenticated requests fetch current data on notification, reconnect and periodic refresh. The UI caps recent history at 50 runs and linked replay at ten.
