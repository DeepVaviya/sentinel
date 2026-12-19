# Sentinel AI and ShopSphere stabilization

19 December 2026 · Phase 2 and Phase 3 · Windows, Node 22.22.2

**Open work** includes the 5% SDK performance goal, validating the standard tsup builds, and running Redis-dependent integration tests with a working Redis. No Phase 4 changes were made.

## Findings and changes

| Area | Confirmed mechanism | Change |
|---|---|---|
| Checkout | The page displayed a cached cart. Initial payment used a new catalogue read without comparing it to that view. Retry reused saved prices. | Compare every priced line, MRP, quantity, discount, shipping and totals before payment. Revalidate retry ownership and prices, then reserve conditionally. Price edits conflict while any units are reserved. Show both totals and require confirmation. |
| Cart | Success invalidated asynchronously. Retry omitted cart refresh. Cleanup removed whole product IDs and logged failures without retrying. | Refresh cart state before navigation, refresh on transitions, and retain cleanup on the order until acknowledged. Line identities and removed-unit counts protect later additions and replay. |
| History | Every row used the icon of the original stage. | Completed steps get checks. Current, failed, cancelled and refunded states retain distinct labels. History stays newest first. |
| Access | Generic signed-in routes also admitted admins. | Customer guards at the gateway and domain services, protected client routes, admin redirect, read-only storefront preview and review moderation. |
| Categories | Navigation and product assignment used the seeded category list. | Added dashboard management, duplicate checks, search by name and archived-state filtering. Archive keeps existing products available. Reassign products before changing an in-use slug. |
| Reviews | Existing ratings were demo fields. | Delivered paid checkout records allow one atomic customer review per product. Customers edit or delete their review. Admins can remove reviews. Demo ratings are retained separately. Verified stars drive aggregates and distribution. |
| Recovery | The 60 s window required ten DB operations even for recovery. Sparse samples were neutral, missing rules were skipped, and progress and cooldown lived in memory. | Persist progress, sample time, state and reason. Count fresh evidence only. Use bounded independent pings without adding synthetic business operations. Retain opening evidence. |
| Service health | The 20-request threshold suppressed low-volume failure signals. Dashboard ranges could differ from the evaluation window. Idle collectors did not flush connection state. | Surface dependency state, low-volume error clusters and uncertain evidence, and label historical metrics. Health reacts independently of incident-opening thresholds. |
| Redis | The 1500 ms gateway timeout could expire before the downstream 2000 ms checks. It also discarded dependency details. Failed delivery and notification submissions had incomplete retry paths. | Bound Mongo and Redis checks, skip queue checks on unavailable Redis, identify the dependency, reconnect scheduling on readiness and persist pending dispatch. |
| Instances | Registry history was used as a replica denominator. | Count fresh instances only. Show inactive history separately and guard duplicate instance insertion. |
| SDK | Counters were cumulative per process. Queue overflow and exhausted delivery both incremented drops. A restart reset the displayed count. | Report recent, latest-session and retained historical drops, last cause, buffer use, retries and delivery time. Keep bounded storage and privacy filters. |

These findings come from code paths and regression tests. The original outage's exact request counts, incident samples and breakdown of the reported 3,653 drops were unavailable. Individual historic events cannot be reconstructed.

## Data and deployment

No reset, seed, destructive migration, new environment variable, paid service or dependency installation is required. Start the updated SDK, services and browser bundle together. Older storefronts without a quote receive a conflict and need a refresh. Existing user records, cookies, credentials and environment files were left alone. No Docker volumes were changed. The test processes used isolated temporary MongoDB directories on 27018 and 27019. Port 27017 was not used. Redis was configured on 6380.

Schema additions are optional or defaulted. Categories gain an archive flag and sparse unique normalized-name index. Existing names are checked case-insensitively. Verified reviews and derived values live on products. Cart lines gain identity and removal counters. Orders retain pending cleanup and queue work. Live incidents, service registry and rollups gain recovery, dependency, timestamp and delivery evidence. SDK schema v1 remains compatible. Simulation and ML were left separate.

## Verification

- Sentinel backend 70/70, frontend 6/6, ML 8/8, SDK 35/35. The restart integration test recreates the monitor using the same test database. A 5,018 ms peak and 14 ms recovery reached 2/4, stayed open on repeated telemetry, then resolved after two new probes.
- ShopSphere frontend 9/9. All nine new service regression scenarios passed, including payment methods, shipping threshold crossings, tampering, retries, replacement lines, reconciliation, reservation conflicts, roles, categories, reviews and Redis-down readiness.
- ShopSphere service and shared tests ran with 59 passed, 3 failed and 15 skipped out of 77. Redis refused connections on 6380. Cart cache lookup, product cache hit and reconnect checks failed. Health and worker fixture setup failed at Redis ping, skipping 7 health and 8 job tests. Across all six suites, 187 passed, 3 failed and 15 were skipped. The no-Redis test option permits non-worker fixtures to boot. It leaves Redis assertions in place.
- Lint and workspace TypeScript checks passed. Both Vite frontend production builds passed. The standard npm build and shop:build commands failed when tsup attempted to spawn esbuild (EPERM). Rolldown bundled both Sentinel entry points, seven ShopSphere entry points and the SDK in ESM and CommonJS. TypeScript emitted SDK declarations from its workspace. The fallback does not validate the tsup packaging path.
- Browser preview on a temporary stack verified customer login, a ₹499 line plus ₹49 shipping, an admin API edit to ₹650, the ₹548 → ₹699 conflict, disabled payment, explicit acceptance, successful simulated UPI checkout, zero cart count and current history marker. Admin login redirected to the dashboard even with a customer return URL. Creation, navigation visibility, archive, restore and the direct cart redirect passed. Review CRUD and the remaining payment paths were exercised via HTTP. Mobile visual coverage and a live Docker outage cycle remain unverified.

### Test commands used

From each Vitest workspace run the local Vitest CLI with **run --pool=threads**. Use **--maxWorkers=2** for the service suites. ShopSphere was tested with SHOP_TEST_WITHOUT_REDIS=1 for this session only. For the ML workspace use **node --experimental-test-isolation=none --test "tests/*.test.js"**. Other checks included **npm run typecheck --workspaces --if-present**, **npm run lint** and **npm run build -w frontend -w @shopsphere/frontend**.

## Performance

The original process-isolated benchmark recorded +10.0% mean latency at 300 requests/s and −17.0% saturated throughput. The final worker-thread rerun measured +8.4% (3.05 → 3.31 ms) and −14.7% (1748.83 → 1491.88 requests/s). Saturated latency rose 17.8%. Healthy comparisons matched all SDK and collector counts. Failure scenarios produced zero transport errors at the client, with counted telemetry losses. The Windows process restriction and baseline variability prevent a reliable speedup claim. See [measurements, profiling and failure runs](sdk-benchmark.md).

## Limitations and checks to repeat

- Redis and Docker access prevented real reconnect, cache-hit and worker delivery verification. Job IDs and reconciliation reduce duplication risk but do not prove exactly-once delivery through all crashes. The database and queue do not share a distributed transaction.
- The app targets one instance per service. During the heartbeat grace period old and new instances can overlap. Prior session drops cover retained registry entries only. Older SDKs cannot supply missing historic diagnostics.
- Existing failed orders created before line identities were recorded have no safe cleanup snapshot. Their retry can require manual cart review. Embedded reviews are suited to this demo's volume and subject to MongoDB's document size limit.
- The gateway uses order readiness as a proxy for shared dependencies. A ping verifies connectivity and latency, not correctness of every application query. No real infrastructure recovery is automated.

### Manual regression checklist

1. Open checkout in a customer session. In a separate admin session raise and lower prices across ₹999. Confirm the warning, both totals and disabled payment until reconfirmation.
2. Decline a card payment, add another unit, retry using UPI or COD, then refresh. Verify stock, one order, cart contents and timeline.
3. Preview as admin, check customer route denial and manage a category. Confirm assigned products survive archival. Check customer denial on admin routes.
4. Deliver a paid order. Create, edit, delete and moderate a review. Check that an unrelated customer cannot review and demo stars never enter the average.
5. In an isolated test stack interrupt ShopSphere MongoDB, restore it and watch recovery during idle and sparse traffic. Restart Sentinel halfway through and verify persisted progress and no duplicate incident.
6. Interrupt Redis on the test stack. Check gateway readiness, place an order, restore Redis and verify one confirmation, shipment, delivery and notification per event. Repeat service restarts and inspect active counts.
7. Interrupt Sentinel, keep browsing, restore it and inspect queue use, loss and delivery timestamps. Repeat the original four-round benchmark on a quiet host with normal process permissions.

## Files modified or added

73 files in the project workspace, including this report.

- `PROJECT_CONTEXT.md`
- `README.md`
- `ROADMAP.md`
- `backend/src/models/live.model.ts`
- `backend/src/routes/telemetry.ts`
- `backend/src/services/live/ingest.service.ts`
- `backend/src/services/live/monitor.ts`
- `backend/src/services/live/query.service.ts`
- `backend/src/tests/live-rules.test.ts`
- `backend/src/tests/live.test.ts`
- `docs/live-monitoring.md`
- `docs/sdk-benchmark.md`
- `docs/stabilization.md`
- `frontend/src/pages/live/integrations-page.tsx`
- `frontend/src/pages/live/live-incidents-page.tsx`
- `frontend/src/pages/live/live-overview-page.tsx`
- `frontend/src/pages/live/services-page.tsx`
- `packages/monitoring-sdk/README.md`
- `packages/monitoring-sdk/src/core/client.ts`
- `packages/monitoring-sdk/src/metrics/aggregators.ts`
- `packages/monitoring-sdk/src/middleware/express.ts`
- `packages/monitoring-sdk/src/transport/http-transport.ts`
- `packages/monitoring-sdk/src/types/index.ts`
- `packages/monitoring-sdk/src/utils/index.ts`
- `packages/monitoring-sdk/tests/client.test.ts`
- `packages/shared/src/telemetry.ts`
- `scripts/benchmark/bench-server.mjs`
- `scripts/benchmark/sdk-overhead.mjs`
- `scripts/benchmark/stub-collector.mjs`
- `shopsphere/README.md`
- `shopsphere/docs/api.md`
- `shopsphere/docs/architecture.md`
- `shopsphere/frontend/src/App.tsx`
- `shopsphere/frontend/src/components/layout.tsx`
- `shopsphere/frontend/src/components/order-parts.tsx`
- `shopsphere/frontend/src/components/product.tsx`
- `shopsphere/frontend/src/components/reviews.tsx`
- `shopsphere/frontend/src/hooks/catalog.ts`
- `shopsphere/frontend/src/hooks/orders.ts`
- `shopsphere/frontend/src/hooks/shop.ts`
- `shopsphere/frontend/src/lib/status.test.ts`
- `shopsphere/frontend/src/lib/status.ts`
- `shopsphere/frontend/src/pages/admin/categories.tsx`
- `shopsphere/frontend/src/pages/admin/layout.tsx`
- `shopsphere/frontend/src/pages/checkout.tsx`
- `shopsphere/frontend/src/pages/confirmation.tsx`
- `shopsphere/frontend/src/pages/login.tsx`
- `shopsphere/frontend/src/pages/product.tsx`
- `shopsphere/gateway/src/routes.ts`
- `shopsphere/gateway/src/service.ts`
- `shopsphere/services/cart-service/src/models.ts`
- `shopsphere/services/cart-service/src/service.ts`
- `shopsphere/services/order-service/src/engine.ts`
- `shopsphere/services/order-service/src/mappers.ts`
- `shopsphere/services/order-service/src/models.ts`
- `shopsphere/services/order-service/src/service.ts`
- `shopsphere/services/payment-service/src/service.ts`
- `shopsphere/services/product-service/src/inventory.ts`
- `shopsphere/services/product-service/src/mappers.ts`
- `shopsphere/services/product-service/src/models.ts`
- `shopsphere/services/product-service/src/service.ts`
- `shopsphere/shared/src/money.ts`
- `shopsphere/shared/src/schemas.ts`
- `shopsphere/shared/src/server/app.ts`
- `shopsphere/shared/src/server/base.ts`
- `shopsphere/shared/src/server/mongo.ts`
- `shopsphere/shared/src/server/queues.ts`
- `shopsphere/shared/src/server/redis.ts`
- `shopsphere/shared/src/types.ts`
- `shopsphere/tests/src/checkout.test.ts`
- `shopsphere/tests/src/harness.ts`
- `shopsphere/tests/src/stabilization.test.ts`
- `shopsphere/workers/src/service.ts`
