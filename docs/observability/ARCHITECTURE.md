# Phase 4 signal ownership

```mermaid
flowchart TD
  A["ShopSphere shared hooks"] --> B["Sentinel SDK"]
  A --> C["OpenTelemetry providers"]
  B --> D["Sentinel ingestion"]
  D --> E["Sentinel MongoDB"]
  C --> F["Collector"]
  F --> G["Jaeger"]
  F --> H["Prometheus scrape"]
  H --> I["Grafana"]
  G --> I
  E --> J["Authenticated Sentinel API"]
  H --> J
  G --> J
  J --> K["Live console"]
```

One hook measures each operation. The SDK owns registration, heartbeat, application health, correlation journeys, logs, errors and incident decisions. The OpenTelemetry bridge owns the W3C span tree and the Prometheus projection of shared measurements. Never sum the two projections. Phase 3 request summaries stay available even if the collector fails. Only the existing live monitor opens and resolves incidents. No simulation labels, training features or automated remediation enter this path.

New incidents keep the existing metric evidence. A best-effort asynchronous snapshot adds service version, environment, up to four logs, three traces and four database operation labels per trace from the prior two minutes. Late telemetry may miss the snapshot. Correlation in time is not proof of causation.

Official OpenTelemetry JS API 1.9.0, SDK 2.2.0 and HTTP exporters 0.208.0 live in an isolated Node package. The ESM entry points load shared bootstrap before service modules. It loads the optional CommonJS adapter once. Explicit Express, fetch, Mongoose, ioredis and BullMQ hooks avoid loader patching, exporter recursion and duplicated HTTP spans. The Node tracer provider and meter provider use a shared resource. Traces batch up to 256 with a 2,048 span queue and 2s HTTP budget. Collector memory limiting, allowlists, bounded queues and retry protect the local stack. Queue overflow or timeouts can lose telemetry. Business operations never wait for export.

Collector Contrib 0.140.0 sends OTLP to Jaeger 2.23.0. Prometheus 3.5.0 scrapes the collector and itself every 10s. Grafana 12.3.1 provisions both data sources and six dashboards. Jaeger keeps bounded in-memory traces. Prometheus and Grafana use dedicated persistent volumes. Existing MongoDB TTLs remain in force, including 14 days for logs and errors. MongoDB receives optional trace/span references, an index and small incident snapshots, never full Jaeger datasets.

The stack is for a trusted single-user workstation. Direct loopback access to Jaeger, OTLP and Prometheus bypasses the Sentinel UI. Never expose those ports on a shared network. Sentinel reads require organization membership, project read permission, an organization-owned project and matching binding. Incident snapshots also require incident read permission. Neither raw PromQL nor upstream URLs are client inputs.

## API

All paths use authenticated GET under `/api/v1/observability`. Supply `projectId`. Responses use the existing data envelope.

| Path | Scope |
|---|---|
| /status | Probe health, fresh driver states, SDK services and collector metrics |
| /services | Jaeger service names and operations for optional service |
| /metrics and /reliability | Approved PromQL and SLO calculations |
| /traces and /traces/:id | Bounded search and exact 32-hex ID lookup |
| /dependencies and /bottlenecks | Sample-based calls and rule evidence |
| /logs | Sanitized events, 40 per page |
| /incidents/:id | Saved evidence |

Use window 5m, 15m, 1h, 6h or 24h. Service uses the registered ShopSphere name. Trace and log searches support correlation, traceId, page starting at zero and until in epoch milliseconds. Traces support operation, min in ms and sort recent, slow or failed. Logs support text and level. Reliability accepts percentage goals goal, latencyGoal and checkoutGoal, plus threshold in seconds at a configured histogram boundary. Prometheus calculations share one evaluation timestamp per response, including historical windows ending at `until`. Live infrastructure probes bypass the response cache. The Collector probe takes precedence over historical OTLP samples when it fails. Reads time out after 3.5s per call and reject bodies above 4 MB. Small successful reads cache for four seconds. A failed dependency produces a warning or a scoped error.

### Recovery and trace context

The SDK and OpenTelemetry use separate delivery paths. Jaeger can retain a trace even when an SDK log or journey was lost. The SDK keeps the oldest retryable batch inside its existing in-memory queue, reuses the batch ID across flushes and preserves original event timestamps. See the [SDK delivery limits](../../packages/monitoring-sdk/README.md). Restarting a monitored process discards its in-memory queue.

Performance findings are scoped to the selected service before ranking. Opening a trace shows its full cross-service context. Focus on Checkout uses the enclosing request span to exclude later jobs from the displayed timeline. Show full trace restores all recorded spans.

## References

[OpenTelemetry JS](https://github.com/open-telemetry/opentelemetry-js), [Collector configuration](https://opentelemetry.io/docs/collector/configuration/), [Jaeger v3 API](https://www.jaegertracing.io/docs/2.23/architecture/apis/), [Prometheus HTTP API](https://prometheus.io/docs/prometheus/latest/querying/api/) and [Grafana provisioning](https://grafana.com/docs/grafana/latest/administration/provisioning/). Version pins require local image and runtime validation.
