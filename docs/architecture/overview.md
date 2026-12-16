# Architecture overview

## Runtime topology (development)

```
Browser ──► Vite dev server :5173 ──proxy /api, /socket.io (ws)──► Express + Socket.IO :4000 ──► MongoDB :27017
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
