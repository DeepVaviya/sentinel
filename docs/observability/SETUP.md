# Local observability on Windows

Start with [the manual checklist](MANUAL_TESTING.md). This is a single-project development stack. Use the existing Node 22 workspace, npm and Docker Desktop with Linux containers and Compose v2. Allow roughly 2 GB extra Docker memory plus space for images and volumes. This is a planning estimate. The terminal must have npm and container registry access for initial installation.

## Setup and lifecycle

Run all commands at the repository root. The existing ShopSphere SDK connection must be enabled in `shopsphere/.env` with a valid `SENTINEL_PROJECT_ID`, `SENTINEL_ENDPOINT` and `SENTINEL_API_KEY`. Leave existing credentials alone.

| Command | Purpose |
|---|---|
| `npm run obs:install` | One-time install in infrastructure/observability/node. The root dependency tree is unchanged. |
| `npm run obs:setup` | One-time local Grafana credential generation and binding to the connected project. Refuses a different project. |
| `npm run sdk:build` | Refresh the SDK after source changes. The development launcher skips an existing bundle. |
| `npm run infra:up` | Start the two existing database stacks and the separate observability stack. |
| `npm run obs:up` | Start only observability when both database stacks are already running. Builds two health-probe image layers. |
| `npm run dev:all` | Start Sentinel and ShopSphere together in one terminal. |
| `npm run infra:status` | List all three Compose projects. |
| `npm run obs:status` / `npm run obs:logs` | Check observability containers or follow their logs. |
| `npm run obs:verify` | Read health endpoints, scrape state, SDK registrations, sample age and recent gateway traces. |
| `npm run obs:test` | Isolated unit tests with mocked dependencies. |
| `npm run obs:down` | Stop only observability and retain named volumes. In-memory traces expire. |

## Configuration

Setup creates ignored files under `infrastructure/observability`. The file `.env.project` contains the single authorized project ID. The file `.env` supplies `OBS_GRAFANA_USER`, a random `OBS_GRAFANA_PASSWORD`, `OBS_RETENTION` (7d), `OBS_TRACE_LIMIT` (5000) and `OBS_BATCH_TIMEOUT` (2s). Grafana persists its first initialized credentials. Do not commit or share these files. Do not reassign a stack with data to another project.

Optional controls in `shopsphere/.env` include `SHOP_OTEL_ENABLED=false` to disable OTLP, `SHOP_OTEL_SAMPLE_RATE` from 0 to 1 (default 1 for local exploration) and `SHOP_OTEL_INTERVAL_MS` from 5000 to 60000 (default 10000). Phase 3 uses its existing independent sampling policy. Root `OBS_ENABLED=false` disables Sentinel's external reads and new snapshots. Restart app processes after changing settings.

| Local address | Use |
|---|---|
| http://localhost:5173 and http://127.0.0.1:4000 | Sentinel console and API |
| http://localhost:5174 and http://127.0.0.1:5000 | ShopSphere and gateway |
| 5001–5006 | Auth, products, cart, orders, payments and workers |
| 27018, 27019, 6380 | Sentinel MongoDB, ShopSphere MongoDB and Redis |
| 4317, 4318 | Collector OTLP gRPC and HTTP |
| http://127.0.0.1:13133/ and http://127.0.0.1:8889/metrics | Collector readiness and exported app metrics |
| http://127.0.0.1:9090 | Prometheus |
| http://127.0.0.1:16686 | Jaeger |
| http://127.0.0.1:3001 | Grafana |

All new host bindings use IPv4 loopback. Containers resolve services by Compose DNS. Collector self-metrics on 8888 and Jaeger OTLP on 4317 stay internal. Host port 27017 is unrelated and must stay untouched.
