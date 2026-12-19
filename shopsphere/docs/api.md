# ShopSphere API reference

All browser traffic goes through the gateway at `/api` (port 5000, proxied by the storefront dev server on 5174). Responses are plain JSON, not wrapped in an envelope.

## Conventions

- **Authentication.** The `shopsphere_session` HttpOnly cookie, set by login and register. The token is never returned in a response body.
- **CSRF.** Every `POST`, `PATCH`, `PUT` and `DELETE` needs an `X-CSRF-Token` header that matches the `shopsphere_csrf` cookie. `GET /api/auth/csrf` issues both.
- **Errors.** `{ "error": { "code", "message", "details?", "requestId", "correlationId" } }`. Validation errors return 400 with `details: [{ path, message }]`.
- **Pagination.** `?page=&limit=`. The response is `{ items, page, limit, total, totalPages }`.
- **Tracing.** Send `X-Correlation-Id` to set the correlation ID. Every response returns `X-Request-Id` and `X-Correlation-Id`.
- **Caching.** Cached catalogue reads return `X-Cache: HIT|MISS`.
- **Money.** Whole rupees (INR, GST inclusive). Totals: `{ itemCount, subtotal, mrpTotal, discount, shipping, total }`. Shipping is free at ₹999 and above, otherwise ₹49.

Access levels: **public**, **user** (signed in), **admin** (role `admin`, enforced at the gateway and again in each service).

## Session (gateway)

| Method | Path                 | Access | Body / notes                                                                                         |
| ------ | -------------------- | ------ | ---------------------------------------------------------------------------------------------------- |
| GET    | `/api/auth/csrf`     | public | → `{ csrfToken }` and the CSRF cookie                                                                |
| GET    | `/api/auth/session`  | public | → `{ user: { id, name, email, role } \| null }`                                                      |
| POST   | `/api/auth/register` | public | `{ name, email, password }` → 201 `{ user }` and the session cookie. 409 `EMAIL_TAKEN`. Rate limited |
| POST   | `/api/auth/login`    | public | `{ email, password }` → `{ user }` and the session cookie. 401 `INVALID_CREDENTIALS`. Rate limited   |
| POST   | `/api/auth/logout`   | public | → 204. Deletes the session server-side and clears the cookie                                         |

## Account (auth service)

| Method | Path                 | Access | Body / notes                                                                         |
| ------ | -------------------- | ------ | ------------------------------------------------------------------------------------ |
| GET    | `/api/auth/me`       | user   | → `{ user: PublicUser }`                                                             |
| PATCH  | `/api/auth/profile`  | user   | `{ name?, phone? }` (10-digit Indian mobile or empty)                                |
| POST   | `/api/auth/password` | user   | `{ currentPassword, newPassword }` → `{ ok, revokedSessions }`. 400 `WRONG_PASSWORD` |

## Catalogue (product service)

| Method | Path                                  | Access | Notes                                                                                                                                                                                                                             |
| ------ | ------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/products`                       | public | `q, category, brand (csv), minPrice, maxPrice, inStock, featured, sort (relevance, popular, price_asc, price_desc, rating, newest), page, limit≤48` → paginated `ProductSummary` + `searchMode` + `facets { brands, priceRange }` |
| GET    | `/api/products/:slug`                 | public | `Product`. 404 if missing or archived                                                                                                                                                                                             |
| GET    | `/api/products/:slug/recommendations` | public | `{ items }`: up to 8 similar products, each with a `similarity` score                                                                                                                                                             |
| GET    | `/api/categories`                     | public | `{ items: Category[] }` with live `productCount`                                                                                                                                                                                  |

## Cart and wishlist (cart service)

Prices always come from the product service. Any `price` or `total` sent by a client is ignored.

| Method | Path                                    | Access | Body / notes                                                                                                                            |
| ------ | --------------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/cart`                             | user   | `CartView { items[{ productId, quantity, product, lineTotal, issue }], totals, hasIssues }`                                             |
| POST   | `/api/cart/items`                       | user   | `{ productId, quantity 1–10 }` adds to the existing quantity. 409 `INSUFFICIENT_STOCK` (stock or the 10-per-product limit), `CART_FULL` |
| PATCH  | `/api/cart/items/:productId`            | user   | `{ quantity }`                                                                                                                          |
| DELETE | `/api/cart/items/:productId`            | user   | Removes the line                                                                                                                        |
| DELETE | `/api/cart`                             | user   | Clears the cart                                                                                                                         |
| GET    | `/api/wishlist`                         | user   | `{ items: ProductSummary[] }`                                                                                                           |
| POST   | `/api/wishlist`                         | user   | `{ productId }` → 201                                                                                                                   |
| DELETE | `/api/wishlist/:productId`              | user   |                                                                                                                                         |
| POST   | `/api/wishlist/:productId/move-to-cart` | user   | → `CartView`                                                                                                                            |

## Addresses, checkout and orders (order service)

| Method | Path                            | Access | Body / notes                                                                                                                                                                                                                                                                                                    |
| ------ | ------------------------------- | ------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| GET    | `/api/addresses`                | user   | `{ items: Address[] }`, default first                                                                                                                                                                                                                                                                           |
| POST   | `/api/addresses`                | user   | `{ label, fullName, phone, line1, line2?, city, state (Indian state/UT), pincode, isDefault? }`. Up to 10 per user                                                                                                                                                                                              |
| PATCH  | `/api/addresses/:id`            | user   | Partial address                                                                                                                                                                                                                                                                                                 |
| POST   | `/api/addresses/:id/default`    | user   | Makes it the only default                                                                                                                                                                                                                                                                                       |
| DELETE | `/api/addresses/:id`            | user   | 204. Promotes another address if the default is removed                                                                                                                                                                                                                                                         |
| POST   | `/api/orders/checkout`          | user   | Header **`Idempotency-Key`** (16–80 chars, required). Body `{ addressId, quote, paymentMethod: upi\|card\|cod, simulatedOutcome: success\|decline\|timeout }` → 201 `{ order, replayed: false }`, or 200 `{ order, replayed: true }` for a repeated key. 409 `CART_INVALID` (details list the lines), 400 `CART_EMPTY` |
| GET    | `/api/orders`                   | user   | `status?, page, limit≤50`, own orders only                                                                                                                                                                                                                                                                      |
| GET    | `/api/orders/:id`               | user   | 404 for other users' orders                                                                                                                                                                                                                                                                                     |
| POST   | `/api/orders/:id/cancel`        | user   | From `CONFIRMED` or `PAYMENT_FAILED`. Restocks and refunds (simulated). 409 `NOT_CANCELLABLE`                                                                                                                                                                                                                   |
| POST   | `/api/orders/:id/retry-payment` | user   | `{ quote, paymentMethod, simulatedOutcome }`, from `PAYMENT_FAILED` only. 409 `NOT_RETRYABLE`                                                                                                                                                                                                                          |

## Payments (payment service, simulated)

| Method | Path                           | Access | Notes                                                                         |
| ------ | ------------------------------ | ------ | ----------------------------------------------------------------------------- |
| GET    | `/api/payments/order/:orderId` | user   | `{ items: Payment[] }` in attempt order. Admins may read any order's payments |

Payment statuses: `processing`, `captured`, `failed` (declined), `timeout`, `cod_pending`, `cod_collected`, `refunded`, `voided`. Every record has `simulated: true`.

## Notifications (workers)

| Method | Path                          | Access | Notes                                               |
| ------ | ----------------------------- | ------ | --------------------------------------------------- |
| GET    | `/api/notifications`          | user   | `{ items, unread }`: the latest 50 simulated emails |
| POST   | `/api/notifications/:id/read` | user   |                                                     |
| POST   | `/api/notifications/read-all` | user   | `{ updated }`                                       |

## Admin

| Method | Path                                         | Service | Notes                                                                                             |
| ------ | -------------------------------------------- | ------- | ------------------------------------------------------------------------------------------------- |
| GET    | `/api/admin/products`                        | product | `q, category, status (all\|active\|inactive), stock (all\|low\|out), page, limit≤100`             |
| GET    | `/api/admin/products/:id`                    | product | `AdminProduct` (includes `reserved`, `soldCount`)                                                 |
| POST   | `/api/admin/products`                        | product | Full product input. The slug is generated. Invalidates caches                                     |
| PATCH  | `/api/admin/products/:id`                    | product | Partial update (stock changes go through the inventory endpoint)                                  |
| DELETE | `/api/admin/products/:id`                    | product | **Archives** the product (inactive, unfeatured); history keeps working                            |
| PATCH  | `/api/admin/products/:id/inventory`          | product | `{ stock }` to set or `{ delta }` to adjust. 409 `INSUFFICIENT_STOCK` instead of going negative   |
| GET    | `/api/admin/inventory/summary`               | product | Totals, low/out of stock, reserved units, value, by category                                      |
| GET    | `/api/admin/orders`                          | order   | `q (order number or customer name), status, page, limit≤100`                                      |
| GET    | `/api/admin/orders/stats`                    | order   | `days 7–90` → totals, byStatus, daily revenue/orders, top products, recent orders                 |
| GET    | `/api/admin/orders/:id`                      | order   |                                                                                                   |
| PATCH  | `/api/admin/orders/:id/status`               | order   | `{ status: SHIPPED\|DELIVERED\|CANCELLED, note? }`. Lifecycle enforced (409 `INVALID_TRANSITION`) |
| POST   | `/api/admin/customers/summary`               | order   | `{ userIds ≤100 }` → orders, spent, last order per customer                                       |
| GET    | `/api/admin/customers`                       | auth    | `q, page, limit`, customers only                                                                  |
| GET    | `/api/admin/customers/stats`                 | auth    | Total, new in 7/30 days, sign-ups per day                                                         |
| GET    | `/api/admin/payments`                        | payment | `status, method, page, limit`                                                                     |
| GET    | `/api/admin/payments/stats`                  | payment | `days` → byStatus, byMethod, captured, refunded, attempts, failureRate (0–1)                      |
| GET    | `/api/admin/queues`                          | workers | Per queue: counts and up to 20 failed jobs                                                        |
| POST   | `/api/admin/queues/:queue/jobs/:jobId/retry` | workers | Retries a failed job. 409 `JOB_NOT_FAILED`                                                        |
| POST   | `/api/admin/queues/reconcile`                | workers | Queues an inventory reconciliation → 202 `{ jobId }`                                              |

## Internal service API (not reachable through the gateway)

These require `X-Internal-Token` and are called only by other ShopSphere services:

- `POST /internal/sessions/verify` (auth)
- `POST /internal/products/batch` (product)
- `POST /internal/reservations`, with `/:id/commit`, `/:id/release` and `/:id/restock` (product)
- `POST /internal/reconcile` (product and order)
- `GET /internal/carts/:userId` and `POST /internal/carts/:userId/remove-ordered` (cart)
- `POST /internal/payments`, `/internal/payments/void`, `/:ref/refund`, `/:ref/collect`, and `GET /internal/payments/by-key/:key` (payment)
- `GET /internal/orders/:id`, `POST /internal/orders/:id/advance` and `/:id/confirmation-sent` (order)

## Probes (every process, no auth)

`GET /health` (liveness), `GET /ready` (dependencies; 503 when not ready) and `GET /metrics` (JSON snapshot of measured counters, latency quantiles, DB, cache, dependency, job and queue metrics). See [architecture.md](architecture.md#observability).

## Stabilization contract

Shopping, addresses, personal orders, payments, notifications and reviews require a customer. Account/session routes remain shared. Every admin path requires an administrator.

- Echo `GET /api/cart`'s `quote` to checkout. Retry uses `priceSnapshot(order.items, order.totals)`. Missing or stale comparison returns 409 `PRICE_CHANGED`. Refresh the cart or display the returned retry totals and quote, then require explicit confirmation. A successful replay keeps its original order.
- Admin `GET/POST /api/admin/categories`, `PATCH /api/admin/categories/:slug`. Fields are name, slug, description, image (URL and alt text) and archived. Send archived true or false to archive or restore. In-use slug changes return 409.
- Public `GET /api/products/:id/reviews` returns anonymous reviews, rating, count and distribution from 5 down to 1. Customer `GET /api/reviews/:id` reports eligibility and the customer's own review. POST and PATCH on that path take integer stars 1–5 and text of 1–2000 characters. DELETE removes the customer's own review. Admin `DELETE /api/admin/reviews/:id/:reviewId` moderates a review.

## Trace headers

The optional bridge accepts valid W3C traceparent version 00. Existing X-Correlation-Id and X-Request-Id remain separate. Internal clients propagate child span context. No public checkout fields change. See [the authenticated Sentinel observability API](../../docs/observability/ARCHITECTURE.md).
