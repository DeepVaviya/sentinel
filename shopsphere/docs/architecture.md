# ShopSphere architecture

ShopSphere is a set of small Node.js services that behave like a real shop's backend: a gateway, five domain services and a job worker, each with its own database. The [README](../README.md#architecture) has the system diagram. This page explains how the pieces work.

## Code layout

```
shopsphere/
├─ shared/            @shopsphere/shared
│  ├─ src/            browser-safe: constants (statuses, transitions, labels), money, Zod schemas, DTO types
│  └─ src/server/     Node only: config, logger, request context, metrics, errors, Express app factory,
│                     service client, Mongo handle, Redis cache, BullMQ queues, lifecycle, service base
├─ services/
│  ├─ auth-service/       users, sessions
│  ├─ product-service/    catalogue, search, recommendations, inventory + reservations; seed/catalog.ts
│  ├─ cart-service/       cart, wishlist
│  ├─ order-service/      addresses, checkout engine (engine.ts), lifecycle, admin stats
│  └─ payment-service/    simulated gateway, refunds, voids
├─ workers/           BullMQ processors, email templates, notifications, queue admin
├─ gateway/           public API: sessions, CSRF, CORS, rate limits, routing (routes.ts)
├─ frontend/          React storefront and admin dashboard
├─ tests/             integration suite and harness (starts every service in-process)
├─ scripts/           dev.mjs (labelled launcher), seed.ts
└─ docker-compose.yml MongoDB 27019 + Redis 6380, localhost only, named volumes
```

Every service exposes `createXService(config, deps)`, which returns `{ app, start, stop, ... }`, and a thin `main.ts` that calls `runProcess`. The tests use the same factories, so they exercise real HTTP, MongoDB and Redis.

## Request path

1. **Browser → gateway.** The storefront calls `/api/...` on its own origin, and Vite proxies to `:5000`. The gateway:
   - checks the Origin allow-list and applies rate limits
   - verifies the CSRF token for unsafe methods
   - resolves the session cookie through the auth service (`/internal/sessions/verify`, cached in Redis for up to 60 s)
   - picks the target from the routing table and checks the access level (public, user or admin)
2. **Gateway → service.** The request is forwarded with:
   - `X-Internal-Token`
   - the user headers (`x-user-id`, `x-user-role`, `x-user-email`, `x-user-name`, `x-session-id`)
   - `x-correlation-id` and `x-parent-request-id`

   The gateway relays the response unchanged, apart from the request-ID headers.

3. **Service → service.** For example, order calls product, cart and payment through `ServiceClient`, which:
   - adds the token and the trace headers
   - applies a timeout
   - turns network failures into `503 DEPENDENCY_UNAVAILABLE` and timeouts into `504 DEPENDENCY_TIMEOUT`
   - records the call duration in the request context and in metrics

Services reject requests without the internal token. They also re-check roles (`requireAdmin`), so bypassing the gateway grants nothing.

## Checkout sequence

```
order-service                         product-service         cart-service      payment-service
  │ find (userId, idempotencyKey) ── replay if it exists
  │ GET cart ─────────────────────────────────────────────────► │
  │ POST products/batch ───────────► │ (current prices, stock)
  │ create Order PENDING (unique key index)
  │ POST reservations ─────────────► │ atomic per line, all-or-nothing, TTL
  │ → PAYMENT_PROCESSING
  │ POST payments ───────────────────────────────────────────────────────────────► │ simulated outcome
  │ success: commit reservation ───► │ reserved → sold
  │          → CONFIRMED, remove ordered lines ───────────────► │, enqueue confirmation + fulfilment
  │ decline/timeout: → PAYMENT_FAILED (stock is released), enqueue failure email
  │ any step failed halfway: pendingCompensation = void/refund + release; reconcile retries it
```

- **Status changes.** Each one is a conditional update on the current status, through `ORDER_TRANSITIONS`. Concurrent actions such as a cancel racing a ship cannot both win.
- **Stable IDs.** The reservation ID is `${orderId}-a${attempt}`, and the payment idempotency key matches it. A retried call never reserves or charges twice.
- **Cancellation.** It releases or restocks the units and refunds a captured payment. A COD payment that was never collected is voided instead.

## Inventory model

Each product has `stock` (available to sell) and `reserved` (held by checkouts in progress). A `Reservation` document records each hold and moves through four states:

- `active`: units moved from `stock` to `reserved`
- `committed`: `reserved` → `soldCount`
- `released`: `reserved` → `stock`
- `restocked`: sold units go back into `stock` after a cancellation

Every transition is a conditional update on the reservation's state, so repeating one has no effect.

Reconciliation (scheduled, or triggered from the admin dashboard):

1. Releases active reservations past their expiry.
2. Marks stale PENDING or PAYMENT_PROCESSING orders as failed, voiding any payment.
3. Recomputes `reserved` from active reservations and corrects drift, logging each correction.
4. Retries pending compensations.

## Background jobs

Queues are created by `createQueues()` with the prefix `<SHOP_REDIS_PREFIX>:bull`. Default job options: 5 attempts, exponential backoff starting at 2 s, keep up to 2000 completed jobs (7 days) and 5000 failed.

- **Deterministic job IDs.** For example `confirm-<orderId>`, `ship-<orderId>` and `deliver-<orderId>`. BullMQ ignores a duplicate add, and handlers are idempotent:
  - Emails are unique by `dedupeKey`.
  - `advance` treats an already-reached status as done and skips an invalid transition. For example, it never ships a cancelled order.
- **Context.** Every job runs inside a request context carrying the correlation ID of the checkout that created it.
- **Metrics.** `job_duration_ms`, `jobs_total{queue,status}`, `job_retries_total` and the `queue_depth{queue,state}` gauges.
- **Shutdown.** On SIGINT or SIGTERM the workers stop taking jobs, wait for active ones, then close the queues and connections.

## Caching

`Cache` (shared/src/server/redis.ts) is cache-aside with JSON values and a TTL. A missing Redis never fails a request.

- **Lists.** List keys include a catalogue version number. Any product, inventory or category change runs `INCR` on it, which retires every cached list and recommendation at once.
- **Details.** Detail entries are deleted by slug.
- **Carts.** Cart views read current lines from MongoDB, refresh the raw cache and reprice through product HTTP. The cache is invalidated on writes.
- **Sessions.** The session cache is deleted on logout and on password change.

## Observability

`createServiceApp` adds the same instrumentation to every process:

- **Request context.** `AsyncLocalStorage` holds `requestId`, `correlationId`, `parentRequestId`, the user, and accumulators for DB operations (count, total ms, slowest), cache hits and misses, and dependency calls.
- **Access log.** One JSON line per request:

  ```json
  {"level":"info","service":"shopsphere-order-service","version":"0.1.0","event":"http_request",
   "requestId":"…","correlationId":"…","parentRequestId":"…","method":"POST","route":"/orders/checkout",
   "status":201,"durationMs":512.4,"userId":"…","db":{"ops":9,"ms":21.3},"cache":{"hits":0,"misses":0},
   "deps":[{"target":"product","ms":8.1,"status":200}, …]}
  ```

  Failed requests add `errorClass` and `errorCode`.

- **Metrics.** `/metrics` returns counters, summaries (count, sum, min, max, p50/p95/p99 from a bounded reservoir of real observations) and gauges:
  - `http_requests_total`, `http_request_duration_ms` by route and status class
  - `db_operation_duration_ms` by collection and operation
  - `cache_requests_total` by result
  - `dependency_request_duration_ms`
  - job and queue metrics
  - event-loop delay and memory
- **Probes.** `/health` is always cheap. `/ready` pings MongoDB and Redis (and checks queues and workers where relevant) with latencies. The gateway's `/ready` aggregates every downstream service's readiness.
- **Redaction.** Pino `redact` paths remove cookies, authorization, internal and CSRF tokens, passwords, session tokens, emails and phone numbers. Emails in log messages are masked.

## Storefront

- **Stack.** React 19, React Router 8, TanStack Query, Tailwind 4 (warm light theme, Inter + Instrument Serif), Motion for page transitions and micro-interactions, and sonner for toasts.
- **API client.** `src/lib/api.ts` sends cookies same-origin and adds the CSRF header, refreshing once on `CSRF_INVALID`. It generates one `Idempotency-Key` per checkout.
- **Server state.** It lives in the query cache only. Prices shown in the cart and checkout come from the server's `CartView`.
- **Fallbacks.** Images fall back to `/placeholder.svg`. Every page has loading skeletons, empty states and error states with request IDs.
- **Admin charts.** Daily revenue and sign-ups are single-series bar charts with hover/focus tooltips and a table view. Breakdowns use labelled bars. Status colours always come with an icon and a text label.

## Consistency during concurrent changes

The cart supplies a canonical comparison string of product IDs, quantities, selling prices, MRPs and every totals field. The order service recomputes it before creating or retrying an order. The payment amount always comes from that server calculation. Each stock reservation atomically checks both prices. Price writes require zero reserved units and unchanged prior prices. Partial reservation failures unwind prior holds. A fresh explicit customer action is required after a conflict.

Each new cart line has a random identity and a monotonically increasing count of removed units. Checkout records the identity and quantity boundary. Cleanup removes only units below that boundary and can be replayed after an interruption. Old cart lines with no identity match only legacy lines. The order retains pending cleanup until acknowledgment. Redis queue submissions use deterministic IDs. Failed notification submissions and outstanding delivery work persist on orders for reconciliation alongside confirmation and shipment jobs. The worker installs its schedule on Redis readiness and retries setup on failure.

The product service owns categories and verified reviews. It checks delivery through the order service's internal HTTP endpoint. Review ownership, duplicate prevention, and rating recalculation use one atomic product update. Public responses omit buyer identifiers. Original demo rating fields remain unchanged.

## OpenTelemetry

See [signal ownership](../../docs/observability/ARCHITECTURE.md). Explicit ESM bootstrap precedes the service modules. One span represents the incoming HTTP request with its resolved Express route. Database and Redis timing use the existing hooks. Workers continue the producer trace across queue retries.
