# API reference (v1)

## Incident Copilot

Both read endpoints below require the session, organization and `incident:read` permission. Each verifies `projectId` and derives the environment from the live incident. Responses use `Cache-Control: no-store`.

- `GET /api/v1/monitoring/incidents/:id/investigation?projectId=…` returns the observation window, bounded replay events, earlier resolutions, nearby incidents, diagnostic signals and aggregate impact. Missing coverage yields nullable counts.
- `GET /api/v1/monitoring/incidents/:id/dashboard?projectId=…&metric=p95&range=1h` returns service rankings and advisory projections. Metrics are p50, p95, p99, db, requests, errors and cpu. Ranges are 5m, 15m, 1h, 6h and 24h.

`POST /api/v1/monitoring/incidents/:id/copilot` requires an authenticated organization member with `incident:read` and the standard CSRF header. The JSON body contains `projectId`, `question` (3–500 characters after trimming) and optional `evidenceOnly`. Set it to true to skip generation. A request with generation enabled retrieves its own scoped evidence. The per-user limit is 10 requests per minute, including previews.

The no-store response wraps `CopilotReply` in `data`. It includes `incidentId`, `asOf`, a highlighted excerpt, numbered `sources` and a nullable `suggestion` with model, text and citation IDs. An unavailable, busy, disabled, timed-out or unsupported model returns evidence with a fallback reason. IDs apply only to the sources in that reply. Other tenants' records and project mismatches return 404.

> This is the Sentinel API. ShopSphere (Phase 2) has its own API behind its gateway on port 5000: see [shopsphere/docs/api.md](../../shopsphere/docs/api.md).

Base URL: `/api/v1`. JSON only. Cookies: `sentinel_session` (HttpOnly) and `sentinel_csrf` (readable).

**Every POST/PATCH/DELETE must send `X-CSRF-Token: <value of sentinel_csrf cookie>`.** Get one with `GET /auth/csrf`.

Success: `{ "data": ... }`. Error: `{ "error": { "code", "message", "details"?, "requestId" } }`.

Common error codes: `VALIDATION_ERROR` (400), `UNAUTHORIZED` (401), `INVALID_CREDENTIALS` (401), `FORBIDDEN` / `NO_ORGANIZATION` / `CSRF_INVALID` (403), `NOT_FOUND` (404), `CONFLICT` / `EMAIL_IN_USE` / `FAULT_ACTIVE` / `INCIDENT_ACTIVE` / `SIMULATION_RUNNING` / `SIMULATION_NOT_RUNNING` / `NO_ACTIVE_INCIDENT` / `RECOVERY_ALREADY_APPROVED` / `INVALID_TRANSITION` (409), `RATE_LIMITED` (429), `DATABASE_UNAVAILABLE` (503).

## System

| Method | Path      | Notes                                                                                                   |
| ------ | --------- | ------------------------------------------------------------------------------------------------------- |
| GET    | `/health` | Liveness: `{ status, version, uptimeSec, time }`                                                        |
| GET    | `/ready`  | 200 or 503 with `{ checks: { database: up\|down, model: loaded\|unavailable } }`                        |
| GET    | `/model`  | `ModelInfoDTO` (version, classes, features, trainedAt, syntheticHoldout, error, note). Session required |

## Auth

| Method | Path                    | Body                                          | Result                                                                                   |
| ------ | ----------------------- | --------------------------------------------- | ---------------------------------------------------------------------------------------- |
| GET    | `/auth/csrf`            | none                                          | `{ csrfToken }` + cookie                                                                 |
| POST   | `/auth/register`        | `{ name, email, password, organizationName }` | 201 `{ session, csrfToken }`, sets cookies; the user becomes owner of a new organization |
| POST   | `/auth/login`           | `{ email, password }`                         | `{ session, csrfToken }`                                                                 |
| POST   | `/auth/logout`          | none                                          | Deletes the session, disconnects its sockets                                             |
| GET    | `/auth/me`              | none                                          | `SessionDTO` (user, memberships, activeOrganizationId, role, expiresAt)                  |
| PATCH  | `/auth/me`              | `{ name }`                                    | Updated `SessionDTO`                                                                     |
| POST   | `/auth/change-password` | `{ currentPassword, newPassword }`            | `{ ok, revokedSessions }` (other sessions signed out)                                    |
| PATCH  | `/auth/session`         | `{ organizationId }`                          | Switches the active organization (must be a member)                                      |

Passwords: 10–128 characters with at least one letter and one number. Register/login/change-password are rate limited (`AUTH_RATE_LIMIT_MAX` per 15 minutes per IP).

## Projects

| Method | Path            | Role   | Body / Notes                                                                         |
| ------ | --------------- | ------ | ------------------------------------------------------------------------------------ |
| GET    | `/projects`     | viewer | Includes `activeIncidentCount` and `simulation` state                                |
| POST   | `/projects`     | admin  | `{ name, description?, environment? }`, environment ∈ production/staging/development |
| GET    | `/projects/:id` | viewer |                                                                                      |
| PATCH  | `/projects/:id` | admin  | Any subset of the create fields                                                      |
| DELETE | `/projects/:id` | owner  | 204. Deletes samples, incidents, events and simulation sessions                      |

## Dashboard

`GET /dashboard/overview?projectId=<optional>&range=15m|1h|6h|24h` returns a `DashboardOverviewDTO`: summary (health, avg latency/CPU/error/db/cache, active incidents, sample count), `series` (about 60 buckets), `incidentHistory` (12 buckets), `services` (rule-threshold health of the latest 10 samples), `recentIncidents`, `latestPrediction`, `simulation`, `model`. `dataSource` is always `"simulator"` in v0.2.

## Incidents

| Method | Path                         | Role      | Notes                                                                                                                                                                       |
| ------ | ---------------------------- | --------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/incidents`                 | viewer    | Query: `page`, `pageSize` (≤100), `status` (comma list), `severity` (comma list), `projectId`, `category` (1–3), `from`, `to` (ISO dates). Returns `Paginated<IncidentDTO>` |
| GET    | `/incidents/:id`             | viewer    | `IncidentDetailDTO` = incident + chronological `timeline`                                                                                                                   |
| POST   | `/incidents/:id/acknowledge` | developer | open → investigating                                                                                                                                                        |

## Simulations

| Method | Path                            | Role      | Body                            | Notes                                                                                                                   |
| ------ | ------------------------------- | --------- | ------------------------------- | ----------------------------------------------------------------------------------------------------------------------- |
| GET    | `/simulations/scenarios`        | viewer    | none                            | Scenario catalogue                                                                                                      |
| GET    | `/simulations/state?projectId=` | viewer    | none                            | `SimulationStateDTO`                                                                                                    |
| POST   | `/simulations/start`            | developer | `{ projectId, scenario: 0..3 }` | Starts monitoring (any scenario) or injects a fault into a healthy running simulation. Idempotent for the same scenario |
| POST   | `/simulations/stop`             | developer | `{ projectId }`                 | Idempotent                                                                                                              |
| POST   | `/simulations/recover`          | developer | `{ projectId, note? }`          | Requires a running simulation and an open/investigating incident. Resets the **simulator only**                         |

## Live monitoring (Phase 3)

Full details, including query parameters, response shapes, limits and status codes: [../live-monitoring.md](../live-monitoring.md). DTO and zod types: `packages/shared/src/telemetry.ts`.

| Method | Path | Role | Notes |
| ------ | ---- | ---- | ----- |
| GET | `/monitoring/services`, `/overview`, `/metrics`, `/endpoints`, `/errors`, `/database`, `/cache`, `/queues`, `/requests`, `/requests/:correlationId`, `/environments`, `/thresholds` | viewer | `?projectId=&environment=&range=5m\|15m\|1h\|6h\|24h` (`service=` where relevant). Real SDK data only |
| GET | `/monitoring/incidents`, `/monitoring/incidents/:id` | viewer | LIVE, RULE-BASED incidents (separate from `/incidents`) |
| GET | `/projects/:id/ingestion-keys` | developer | Masked keys only |
| POST | `/projects/:id/ingestion-keys` | admin | `{ name }`. Returns the full key **once** (`IngestionKeySecretDTO`). 409 `KEY_LIMIT` at 20 active keys |
| POST | `/projects/:id/ingestion-keys/:keyId/revoke` | admin | Idempotent |
| POST | `/projects/:id/ingestion-keys/:keyId/rotate` | admin | Revokes the old key and returns the new key once. 409 `KEY_REVOKED` if the key is already revoked |

SDK-only ingestion routes (no session or CSRF; `Authorization: Bearer snt_…` and `X-Sentinel-Project`):

| Method | Path | Success | Errors |
| ------ | ---- | ------- | ------ |
| POST | `/telemetry/register` | 201 | 400 `VALIDATION_ERROR`, 401 `INVALID_API_KEY`, 403 `PROJECT_MISMATCH`, 413, 429 `RATE_LIMITED` |
| POST | `/telemetry/heartbeat` | 200 | same |
| POST | `/telemetry/batch` | 202, or 200 with `duplicate: true` | same, plus 422 `TIMESTAMP_OUT_OF_RANGE` |
| GET | `/telemetry/verify` | 200 | 401, 403 |

## Socket.IO

Path `/socket.io`. Authenticated by the session cookie during the handshake. The browser `Origin` must be in `CLIENT_ORIGIN`. Connect errors: `UNAUTHORIZED`, `NO_ORGANIZATION`.

Client → server

| Event                 | Payload         | Ack                                                                                                             |
| --------------------- | --------------- | --------------------------------------------------------------------------------------------------------------- |
| `project:subscribe`   | `{ projectId }` | `{ ok: true, data: { projectId, simulation, recentSamples (≤120), activeIncident } }` or `{ ok: false, error }` |
| `project:unsubscribe` | `{ projectId }` | none                                                                                                            |

Server → client (live mode adds `live:telemetry` (throttled per service), `live:service` and `live:incident`, sent to the subscribed project room only)

| Event                                  | Room          | Payload                            |
| -------------------------------------- | ------------- | ---------------------------------- |
| `metrics:sample`                       | project       | `MetricSampleDTO`                  |
| `simulation:state`                     | project       | `SimulationStateDTO`               |
| `incident:created`, `incident:updated` | project ∪ org | `IncidentDTO`                      |
| `incident:event`                       | project ∪ org | `IncidentEventDTO & { projectId }` |
| `session:revoked`                      | session       | none (followed by disconnect)      |
