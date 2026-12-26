# ShopSphere

**A realistic multi-service e-commerce demo, built as the application Sentinel AI will monitor.**

ShopSphere is an independent storefront for considered everyday goods: audio, home, kitchen, travel and more. It has a React storefront, an admin dashboard, an API gateway, five backend services and a background-job worker. Each service owns its database. They talk to each other over authenticated internal HTTP and to Redis for caching and BullMQ queues.

> **Demo application.** Products and brands are fictional and prices are in INR. **Every payment is simulated**: no payment provider is integrated, no card numbers, UPI IDs or PINs are collected, and no money moves. Emails are simulated too and delivered to an in-app inbox. Seeded order history is labelled `source: "seed"`; new orders come from real checkouts.
>
> **Phase 3: connected to Sentinel (opt-in).** Every ShopSphere process runs `@sentinel-ai/sdk` when `SENTINEL_ENABLED=true` in `shopsphere/.env`: the gateway, auth, product, cart, order, payment and workers. With monitoring off, or Sentinel stopped, ShopSphere behaves exactly as before. See [Sentinel monitoring](#sentinel-monitoring-phase-3).

---

## Contents

- [Architecture](#architecture)
- [Services and ports](#services-and-ports)
- [Data ownership](#data-ownership)
- [Install and run (Windows 10/11)](#install-and-run-windows-1011)
- [Demo accounts](#demo-accounts)
- [Commands](#commands)
- [How checkout stays correct](#how-checkout-stays-correct)
- [Background jobs](#background-jobs)
- [Caching](#caching)
- [Observability (monitoring preparation)](#observability-monitoring-preparation)
- [Testing](#testing)
- [Security](#security)
- [Limitations](#limitations)
- [Sentinel monitoring (Phase 3)](#sentinel-monitoring-phase-3)

Detailed references: [docs/architecture.md](docs/architecture.md) · [docs/api.md](docs/api.md) · [docs/environment.md](docs/environment.md)

---

## Architecture

```
                          Browser
                             │  http://localhost:5174  (one origin: HttpOnly session cookie + CSRF header)
                             ▼
                 ┌───────────────────────┐
                 │  Storefront + Admin   │  React 19 · Vite · Tailwind · Motion · TanStack Query
                 │  (Vite dev, :5174)    │  proxies /api ──┐
                 └───────────────────────┘                 │
                                                           ▼
                 ┌──────────────────────────────────────────────────┐
                 │  API Gateway :5000                                │  sessions, CSRF, CORS, rate limits,
                 │  route table → service, X-Internal-Token, user    │  helmet, request + correlation IDs
                 └──┬────────┬─────────┬─────────┬─────────┬────────┘
                    │        │         │         │         │
           ┌────────▼──┐ ┌───▼──────┐ ┌▼───────┐ ┌▼───────┐ ┌▼──────────┐
           │ auth :5001│ │product   │ │cart    │ │order   │ │payment    │
           │ users,    │ │:5002     │ │:5003   │ │:5004   │ │:5005      │
           │ sessions  │ │catalogue,│ │cart,   │ │checkout│ │SIMULATED  │
           │           │ │inventory,│ │wishlist│ │orders, │ │gateway    │
           │           │ │reserv.   │ │        │ │address │ │           │
           └─────┬─────┘ └────┬─────┘ └───┬────┘ └───┬────┘ └────┬──────┘
                 │            │  ▲        │  ▲       │ │ ▲        │
                 │            │  └────────┘  └───────┘ │ └────────┘   internal HTTP (service → service)
                 │            │                        │ enqueue
                 ▼            ▼                        ▼
      ┌─────────────────────────────────────┐   ┌──────────────────────────┐
      │ MongoDB 8 :27019 (Docker)           │   │ Redis 7.4 :6380 (Docker) │
      │ shopsphere_auth / _products /       │   │ cache · BullMQ queues    │
      │ _carts / _orders / _payments /      │   └────────────┬─────────────┘
      │ _notifications                      │                │
      └─────────────────────────────────────┘   ┌────────────▼─────────────┐
                                                 │ workers :5006            │
                                                 │ confirmation, emails,    │
                                                 │ fulfilment, reconciliation│
                                                 └──────────────────────────┘
```

Every arrow carries `x-correlation-id` (one per user action) and `x-parent-request-id`, so a single checkout can be followed through the gateway, order, product, cart and payment services, the queue and the worker job.

## Services and ports

| Process    | Port      | Package                       | Responsibility                                                                                                 |
| ---------- | --------- | ----------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Storefront | **5174**  | `@shopsphere/frontend`        | Shop, product pages, search, cart, wishlist, checkout, orders, account, admin dashboard                        |
| Gateway    | **5000**  | `@shopsphere/gateway`         | The only public API. Session cookie → user, CSRF, CORS allow-list, rate limits, routing, aggregate readiness   |
| Auth       | **5001**  | `@shopsphere/auth-service`    | Registration, login, sessions (hashed tokens, TTL), profile, password change, customer admin views             |
| Products   | **5002**  | `@shopsphere/product-service` | Catalogue, categories, search, filters, sorting, pagination, recommendations, inventory and stock reservations |
| Cart       | **5003**  | `@shopsphere/cart-service`    | Cart and wishlist with server-side pricing and stock validation                                                |
| Orders     | **5004**  | `@shopsphere/order-service`   | Addresses, idempotent checkout, order lifecycle, cancellation, compensation, admin stats                       |
| Payments   | **5005**  | `@shopsphere/payment-service` | **Simulated** UPI, card and cash on delivery: success, decline, timeout, retry, refund, void                   |
| Workers    | **5006**  | `@shopsphere/workers`         | BullMQ consumers, simulated email inbox, queue admin endpoints                                                 |
| MongoDB    | **27019** | Docker `shopsphere-mongo`     | `mongo:8.0`, bound to 127.0.0.1, volume `shopsphere_shopsphere-mongo`                                          |
| Redis      | **6380**  | Docker `shopsphere-redis`     | `redis:7.4-alpine`, AOF persistence, `noeviction` (BullMQ needs it), volume `shopsphere_shopsphere-redis`      |

Sentinel keeps its own ports: web 5173, API 4000, MongoDB 27018. The local MongoDB on 27017 is never used by either app.

## Data ownership

Each service has its own database on the shared MongoDB server and never reads another service's database. Cross-service data moves only through internal HTTP APIs.

| Service | Database                   | Collections                              |
| ------- | -------------------------- | ---------------------------------------- |
| auth    | `shopsphere_auth`          | `users`, `sessions` (TTL)                |
| product | `shopsphere_products`      | `categories`, `products`, `reservations` |
| cart    | `shopsphere_carts`         | `carts`, `wishlists`                     |
| order   | `shopsphere_orders`        | `orders`, `addresses`, `counters`        |
| payment | `shopsphere_payments`      | `payments`                               |
| workers | `shopsphere_notifications` | `notifications`                          |

Orders keep a snapshot of item names, prices and the shipping address, so later catalogue edits never change history.

## Install and run (Windows 10/11)

Prerequisites: Node.js 22, npm 10+, Docker Desktop. Run from the repository root (`sentinel/`).

```powershell
npm install                 # installs Sentinel and ShopSphere workspaces
npm run shop:db:up          # MongoDB :27019 + Redis :6380 (separate containers and volumes)
npm run shop:seed           # 12 categories, 108 products, demo accounts, 45 days of order history
npm run shop:dev            # all ShopSphere processes in one terminal, labelled
```

Open **http://localhost:5174**. Press Ctrl+C once to stop every process.

To run Sentinel and ShopSphere together: `npm run db:up` (Sentinel MongoDB on 27018), then `npm run dev:all`. The launcher checks that all ten ports are free first.

From inside `shopsphere`, run `npm run dev` to start the same ShopSphere processes. Use a separate terminal at the repository root for Sentinel's `npm run dev`. Install dependencies only at the repository root.

Optional configuration: copy `shopsphere/.env.example` to `shopsphere/.env`. ShopSphere never reads Sentinel's root `.env`. Without a `.env`, `shop:dev` generates a random internal service token and CSRF secret for each run.

## Demo accounts

`npm run shop:seed` creates:

| Account             | Email                       | Password                                                                                                                       |
| ------------------- | --------------------------- | ------------------------------------------------------------------------------------------------------------------------------ |
| Administrator       | `admin@shopsphere.local`    | `SHOP_SEED_ADMIN_PASSWORD` if set, otherwise generated, printed once and saved to `shopsphere/.demo-credentials` (git-ignored) |
| Customer            | `customer@shopsphere.local` | `SHOP_SEED_CUSTOMER_PASSWORD`, or generated as above                                                                           |
| 24 sample customers | `…@example.com`             | Unusable random passwords (they exist to give the order history realistic customers)                                           |

No password is hard-coded anywhere. Re-running the seed leaves existing data alone. `npm run shop:seed -- --reset` drops only the ShopSphere databases and `shop:*` Redis keys and seeds again. Docker volumes are never deleted.

## Commands

| Command                  | What it does                                                                                               |
| ------------------------ | ---------------------------------------------------------------------------------------------------------- |
| `npm run shop:db:up`     | Starts `shopsphere-mongo` and `shopsphere-redis` (`docker compose -f shopsphere/docker-compose.yml up -d`) |
| `npm run shop:db:down`   | Stops and removes the two containers. **Volumes are kept** (no `-v`)                                       |
| `npm run shop:seed`      | Seeds the catalogue, accounts and history (idempotent; `-- --reset` to rebuild)                            |
| `npm run shop:dev`       | Gateway, five services, workers and the storefront, with labelled output                                   |
| `npm run dev:all`        | Sentinel (API + web) and ShopSphere together                                                               |
| `npm run shop:test`      | Integration tests (real MongoDB + Redis, throwaway databases) and frontend unit tests                      |
| `npm run shop:typecheck` | `tsc --noEmit` for every ShopSphere workspace                                                              |
| `npm run shop:build`     | Bundles every service with tsup into `dist/` and builds the storefront                                     |
| `npm run lint`           | ESLint for the whole repository, ShopSphere included                                                       |

## How checkout stays correct

The browser also echoes the displayed price snapshot for comparison on each checkout and retry. **Prices and totals are always computed on the server** from the product service's current data.

1. **Idempotency.** `POST /api/orders/checkout` requires an `Idempotency-Key` header. The storefront creates one key per checkout, so a double click or network retry gets the same order back (`replayed: true`). A unique index on `(userId, idempotencyKey)` backs this up under concurrency.
2. **Reservation.** The order service asks the product service to reserve stock. Each line is a conditional atomic update (`stock >= qty`), so concurrent shoppers can never oversell. A reservation is all-or-nothing and idempotent on its ID, so retries never deduct twice.
3. **Payment.** The simulated gateway returns the outcome the shopper chose: success, decline or timeout.
   - Success commits the reservation (`reserved` → `sold`).
   - A decline or timeout leaves the order `PAYMENT_FAILED`, with stock released and cart lines intact. A retry checks current prices and reserves again.
4. **Compensation.** If a step fails halfway (a service is down, or the payment result is lost), the order records a `pendingCompensation`. Reconciliation then voids or refunds the payment and releases the stock.
5. **Lifecycle.** Every status change goes through one transition table:

   ```
   PENDING → PAYMENT_PROCESSING → CONFIRMED → SHIPPED → DELIVERED
                     │                 └────→ CANCELLED (refund, restock)
                     └→ PAYMENT_FAILED → PAYMENT_PROCESSING (retry) | CANCELLED
   ```

   Customers can cancel `CONFIRMED` and `PAYMENT_FAILED` orders. Admins can mark orders shipped, delivered or cancelled.

The tests prove that 8 concurrent shoppers buying the last 3 units produce exactly 3 orders, and that concurrent requests with the same key produce one order.

## Background jobs

BullMQ on Redis, in the `workers` process:

| Queue                      | Job                                                                                                                        |
| -------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| `order-confirmation`       | Confirmation email for each confirmed order, then marks it sent                                                            |
| `notifications`            | Renders and stores simulated emails (confirmed, payment failed, shipped, delivered, cancelled)                             |
| `order-status`             | Simulated courier: CONFIRMED → SHIPPED → DELIVERED on delays (COD marked collected)                                        |
| `inventory-reconciliation` | Every 5 minutes, or on demand: releases expired holds, fails stale checkouts, fixes `reserved` drift, retries compensation |

Jobs have deterministic IDs (no duplicate enqueue), 5 attempts with exponential backoff, and idempotent handlers. For example, an email is stored once per unique `dedupeKey`. Failed jobs are kept and can be retried from **Admin › Background jobs**. Queue depth is sampled as a gauge. Workers shut down gracefully, finishing active jobs.

## Caching

Redis cache-aside in the product service (lists 60 s, product detail 300 s, categories and recommendations 600 s), the cart service (raw cart, 900 s) and the auth service (session verification, at most 60 s).

- **Invalidation.** Any catalogue or inventory change bumps a version key, which retires every cached list at once. A detail entry is deleted by slug.
- **Visibility.** Responses carry `X-Cache: HIT|MISS`. Access logs record cache hits and misses.
- **Failure.** If Redis is down, the cache fails open: requests go straight to MongoDB and readiness reports the problem.

## Observability (monitoring preparation)

Every process exposes:

| Endpoint       | Content                                                                                                                                                                                                                                                |
| -------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `GET /health`  | Liveness: `service`, `version`, uptime                                                                                                                                                                                                                 |
| `GET /ready`   | Readiness with per-dependency checks and latency (MongoDB, Redis, queues; the gateway aggregates all six services). 503 when not ready                                                                                                                 |
| `GET /metrics` | JSON snapshot of real in-process counters and timings: HTTP requests by route and status, p50/p95/p99 latency, DB operation durations, cache hits and misses, dependency call durations, job durations, retries, queue depth, event-loop delay, memory |

Logs are structured JSON (Pino), one line per event. Each request's access log includes:

- `service`, `version`, `requestId` and `correlationId`
- `route` (the template, not the raw URL), `method`, `status` and `durationMs`
- `errorClass`: validation, authentication, authorization, not_found, conflict, business_rule, rate_limited, dependency_unavailable, dependency_timeout, database or internal
- per-request `db` operation count and time, `cache` hits and misses, and downstream `deps` timings

Slow queries above `SHOP_SLOW_DB_MS` are logged separately. Cookies, authorization headers, internal tokens, CSRF tokens, passwords, session tokens, emails and phone numbers are redacted. Payment logs never contain card or UPI data, because none is ever collected.

All of these numbers are measured from real requests. Nothing is generated or estimated.

Rate limits are configured (see Security) but not covered by an automated test.

## Testing

```powershell
npm run shop:db:up
npm run shop:test
```

The integration suite (`shopsphere/tests`, Vitest + Supertest) starts every service in-process on free ports. It uses a random `sstest_*` database prefix and Redis key prefix, and drops both afterwards.

| File                  | Covers                                                                                                                                                                                                                                                                                               |
| --------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `unit.test.ts`        | Totals and shipping, lifecycle transition table, config defaults and validation, metric quantiles, error classification, CSRF signing, gateway routing, recommendation scoring, email rendering                                                                                                      |
| `health.test.ts`      | `/health` and `/ready` on every service, gateway readiness aggregation, measured metrics, internal-token enforcement, correlation-ID propagation, log redaction, classified 503 when a service is down and recovery                                                                                  |
| `auth.test.ts`        | Registration, duplicate and invalid input, persistent HttpOnly sessions, logout invalidation, CSRF, profile and password change (other sessions signed out), anonymous/customer/admin authorization at the gateway and in services                                                                   |
| `products.test.ts`    | Pagination, category/brand/price/stock filters, sorting, text search with partial-match fallback, details and 404, recommendations, category counts, cache HIT/MISS, invalidation on admin edits, serving from MongoDB with Redis down, admin CRUD and inventory                                     |
| `cart.test.ts`        | Server-side pricing (client prices ignored), add/update/remove, stock and per-item limits, persistence and later price changes, Redis cart cache invalidation, wishlist and move-to-cart                                                                                                             |
| `checkout.test.ts`    | UPI success with a single stock deduction, COD, decline (stock returned), timeout and retry with another method, idempotent replay without double charge, empty/invalid carts, cancellation with restock and refund, admin ship/deliver/COD collection, order isolation, addresses, admin statistics |
| `concurrency.test.ts` | 8 shoppers racing for 3 units (no oversell), concurrent same-key checkout (one order), unit conservation after mixed outcomes, reconciliation of expired reservations and reserved-counter drift                                                                                                     |
| `jobs.test.ts`        | Confirm → ship → deliver with COD collection and one email per step, payment-failure email, no shipping after cancellation, duplicate-job email suppression, retries with backoff and permanent-failure tracking, queue depth and job durations, correlation ID into jobs, on-demand reconciliation  |

The storefront has unit tests for formatting, query building and the post-login redirect guard. UI checks are manual; see the checklist in the Phase 2 report.

## Security

- **Sessions.** A 256-bit token in an **HttpOnly, SameSite=Lax** cookie. The auth service stores only its SHA-256 hash. The browser never sees it in JavaScript, and nothing is stored in `localStorage`.
- **CSRF.** A signed double-submit token (`shopsphere_csrf` cookie + `X-CSRF-Token` header) on every state-changing request.
- **Passwords.** bcrypt (12 rounds), timing-equalised logins and generic error messages. Changing a password signs out the account's other sessions.
- **Internal calls.** Services accept requests only with the shared `X-Internal-Token`. The user identity comes from the gateway, never from the browser.
- **Rate limits and headers.** 30 auth requests per 15 minutes and 1200 API requests per minute per IP. Helmet CSP (images only from `images.unsplash.com`), a CORS allow-list and a 100 kB JSON limit.
- **Inputs.** Every input is validated with Zod schemas shared with the storefront. Admin routes check the role at the gateway and again in the service.
- **Data.** No real payment data exists anywhere in the system.

## Limitations

- Payments, emails and delivery are simulated by design.
- Product photos are hot-linked from Unsplash (free licence, credited on each product page). They need internet access; without it the storefront shows a local placeholder.
- Search uses MongoDB text indexes with a partial-match fallback. It has no typo tolerance or synonyms.
- Seeded orders are generated history, labelled `source: "seed"` in the database.
- `GET /metrics` is a JSON snapshot for local inspection, not a Prometheus endpoint. Metrics reset when a process restarts.
- No Playwright end-to-end tests yet; UI testing is manual.
- Single instance of each service. There is no service discovery or horizontal scaling.

## Sentinel monitoring (Phase 3)

ShopSphere services register with Sentinel under these names: `shopsphere-gateway`, `shopsphere-auth-service`, `shopsphere-product-service`, `shopsphere-cart-service`, `shopsphere-order-service`, `shopsphere-payment-service` and `shopsphere-workers`. Each one sends heartbeats and telemetry.

| Source | What Sentinel receives |
|---|---|
| `createServiceApp` | requests: route label, status, duration, aborted, correlation ids. `/health`, `/ready` and `/metrics` are excluded |
| `MongoHandle.record` and the Mongoose connection | collection, operation, duration, errors, slow ops, connection state, pool size. **No documents or filters** |
| `Cache.track` and ioredis | hits, misses, command timings, errors, connection state. **No keys or values** |
| Workers | job duration, completed, failed and retried; queue depth and oldest waiting job. **No job data** (only the correlation ids under `meta`) |
| Process | CPU, memory, event-loop delay, uptime |

Journeys: the storefront sends a random `X-Correlation-Id` with every API call. The gateway and services pass it on with `x-parent-request-id`, and `enqueue` adds it to job metadata. Sentinel's **Request Journey** page shows the whole chain.

**Setup** (from the repository root):

```powershell
npm run db:up; npm run shop:db:up
npm run monitor:setup -- --email <your Sentinel login email>
npm run dev:all
npm run monitor:verify
```

- `monitor:setup` fills only **empty** `SENTINEL_*` values in `shopsphere/.env`, and creates the file from `.env.example` if it doesn't exist. It prints the key masked.
- `shop:dev` prints `Sentinel monitoring ON` or `OFF`, never the key.
- **Turn monitoring off:** set `SENTINEL_ENABLED=false` and restart.
- **Invalid config:** each service logs one warning and runs unmonitored.

Resilience: if Sentinel is down or slow, the SDK's buffer is bounded (5000 events per process). Extra events are dropped and counted, and requests are never delayed by sending.

Full reference: [../docs/live-monitoring.md](../docs/live-monitoring.md).

### Storefront and administration

Administrators land on the dashboard. The storefront is read-only for them, with review removal available on product pages. Use **Categories** to create, edit, archive or restore, and **Products** to assign a category. Archived categories leave navigation, filters and new assignments. Existing products remain sellable. Move all products before renaming an in-use slug. Category images use the existing images.unsplash.com content policy.

Reviews require delivery and captured or collected payment for the exact item on a customer checkout. Seed history and demo stars do not qualify. Verified ratings alone drive review summaries and sorting. See [API](docs/api.md) and [run results](../docs/stabilization.md).

## Phase 4 observability

Use [the manual guide](../docs/observability/MANUAL_TESTING.md) at the repository root. Seven Node processes share one bootstrap. A matching local project binding enables OTLP. Missing optional packages leave checkout and SDK collection available.
