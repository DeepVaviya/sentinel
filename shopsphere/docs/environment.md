# ShopSphere environment

ShopSphere reads `shopsphere/.env` if it exists; copy it from [`../.env.example`](../.env.example). Variables already set in the process environment win, and `.env` never overrides them. Empty values mean "use the default". ShopSphere never reads Sentinel's root `.env`.

Every variable is validated at startup with Zod. An invalid value stops the process with a message that names the variable.

| Variable                                      | Default                                       | Purpose                                                                                                               |
| --------------------------------------------- | --------------------------------------------- | --------------------------------------------------------------------------------------------------------------------- |
| `NODE_ENV`                                    | `development`                                 | `production` serves `frontend/dist` from the gateway and requires real secrets                                        |
| `SHOP_HOST`                                   | `127.0.0.1`                                   | Bind address for every service (localhost only by default)                                                            |
| `SHOP_LOG_LEVEL`                              | `info`                                        | Pino level                                                                                                            |
| `SHOP_LOG_PRETTY`                             | `false`                                       | Colourised logs instead of JSON lines                                                                                 |
| `GATEWAY_PORT`                                | `5000`                                        | API gateway                                                                                                           |
| `AUTH_SERVICE_PORT` … `PAYMENT_SERVICE_PORT`  | `5001` … `5005`                               | Auth 5001, products 5002, cart 5003, orders 5004, payments 5005                                                       |
| `WORKERS_PORT`                                | `5006`                                        | Workers health, metrics and queue admin                                                                               |
| `SHOP_MONGO_URI`                              | `mongodb://127.0.0.1:27019`                   | ShopSphere MongoDB server (Docker `shopsphere-mongo`)                                                                 |
| `SHOP_DB_PREFIX`                              | `shopsphere`                                  | Databases are `<prefix>_auth`, `_products`, `_carts`, `_orders`, `_payments`, `_notifications`                        |
| `SHOP_REDIS_URL`                              | `redis://127.0.0.1:6380`                      | ShopSphere Redis (Docker `shopsphere-redis`)                                                                          |
| `SHOP_REDIS_PREFIX`                           | `shop`                                        | Prefix for cache keys and BullMQ (`<prefix>:bull`)                                                                    |
| `SHOP_INTERNAL_TOKEN`                         | generated per `shop:dev` run                  | Shared secret for service-to-service calls (32+ characters). Required when services run individually or in production |
| `SHOP_CSRF_SECRET`                            | random per gateway process                    | Signs CSRF tokens. Set it so tokens survive gateway restarts                                                          |
| `SHOP_CLIENT_ORIGIN`                          | `http://localhost:5174,http://127.0.0.1:5174` | CORS and origin allow-list (comma separated)                                                                          |
| `SHOP_COOKIE_SECURE`                          | `false`                                       | Set `true` behind HTTPS                                                                                               |
| `SHOP_SESSION_TTL_HOURS`                      | `168`                                         | Session lifetime (sessions are deleted by a TTL index)                                                                |
| `SHOP_BCRYPT_ROUNDS`                          | `12`                                          | Password hashing cost                                                                                                 |
| `SHOP_AUTH_RATE_LIMIT_MAX`                    | `30`                                          | Login and register attempts per IP per 15 minutes                                                                     |
| `PAYMENT_SIM_LATENCY_MS`                      | `400`                                         | Simulated gateway processing time                                                                                     |
| `PAYMENT_SIM_TIMEOUT_MS`                      | `4000`                                        | How long the simulated "timeout" outcome hangs before failing                                                         |
| `PAYMENT_CLIENT_TIMEOUT_MS`                   | `15000`                                       | Order service's timeout when calling the payment service                                                              |
| `RESERVATION_TTL_MINUTES`                     | `15`                                          | How long stock stays held for a failed payment awaiting retry                                                         |
| `FULFILMENT_SHIP_DELAY_MS`                    | `120000`                                      | Simulated courier: confirmed → shipped                                                                                |
| `FULFILMENT_DELIVER_DELAY_MS`                 | `300000`                                      | Simulated courier: shipped → delivered                                                                                |
| `RECONCILE_INTERVAL_MS`                       | `300000`                                      | Scheduled inventory and order reconciliation                                                                          |
| `QUEUE_DEPTH_SAMPLE_MS`                       | `15000`                                       | Queue-depth gauge sampling interval                                                                                   |
| `SHOP_SLOW_DB_MS`                             | `200`                                         | Database operations slower than this are logged as `slow_db_operation`                                                |
| `SHOP_SERVE_FRONTEND`                         | `true` in production                          | Gateway serves the built storefront                                                                                   |
| `SHOP_SEED_ADMIN_EMAIL` / `_PASSWORD`         | `admin@shopsphere.local` / generated          | Seeded admin. Generated passwords are printed once and saved to `shopsphere/.demo-credentials` (git-ignored)          |
| `SHOP_SEED_CUSTOMER_EMAIL` / `_PASSWORD`      | `customer@shopsphere.local` / generated       | Seeded demo customer                                                                                                  |
| `SHOP_TEST_MONGO_URI` / `SHOP_TEST_REDIS_URL` | `:27019` / `:6380`                            | Servers used by `npm run shop:test`. Tests create and drop their own `sstest_*` databases and keys                    |
| `SHOP_GATEWAY_PROXY_TARGET`                   | `http://127.0.0.1:5000`                       | Storefront dev-server proxy target                                                                                    |

### Sentinel monitoring (Phase 3, server-side only)

| Variable | Default | Purpose |
|---|---|---|
| `SENTINEL_ENABLED` | `false` | `true` turns the SDK on in every ShopSphere process |
| `SENTINEL_ENDPOINT` | `http://127.0.0.1:4000` | Sentinel API base URL |
| `SENTINEL_PROJECT_ID` | empty | Sentinel project id (24 hex characters) |
| `SENTINEL_API_KEY` | empty | Ingestion key `snt_…`. **Secret**: never commit it, log it or expose it to the storefront. Written by `npm run monitor:setup` |
| `SENTINEL_ENVIRONMENT` | `development` | `development`, `staging`, `production` or `test` |
| `SENTINEL_FLUSH_INTERVAL_MS` | `10000` | How often batches are sent |
| `SENTINEL_SYSTEM_INTERVAL_MS` | `5000` | Process metric sampling interval |
| `SENTINEL_HEARTBEAT_INTERVAL_MS` | `15000` | Heartbeat interval. Sentinel marks a service OFFLINE after 45 s of silence (Sentinel's `LIVE_OFFLINE_AFTER_MS`) |
| `SENTINEL_SPAN_SAMPLE_RATE` | `1` | Fraction of requests recorded as journey spans (0–1) |

If monitoring is enabled but the config is incomplete or invalid, each process logs a warning and runs without monitoring.

The storefront bundle contains **no** environment secrets. It only calls `/api` on its own origin.
