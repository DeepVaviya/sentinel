# Troubleshooting

| Symptom | Check |
|---|---|
| npm cannot reach the registry | Run the install command on a network with access to the npm registry. The optional bridge stays off without its packages. No new account is needed. |
| Project mismatch | Choose the existing ShopSphere project. Compare the public project ID only with the binding. Never repoint retained data to another organization. |
| Collector or Jaeger restarting | Run `npm run obs:logs`. Check YAML errors, pinned image availability, memory, mounted paths and Docker Desktop file sharing. |
| Port already in use | Inspect `Get-NetTCPConnection -State Listen`. Resolve only the relevant local conflict. Do not stop unrelated processes. |
| Metrics absent | Check the collector's localhost 8889 metrics and Prometheus targets. Confirm SDK registration and that the OTLP switch is enabled. Generate traffic over multiple scrape periods. A missing counter is not a zero. |
| No trace after checkout | Check sampling, selected time range and the gateway service. Inspect Jaeger first. Check terminal output for missing OpenTelemetry packages. Wait for delayed jobs and search the same ID again. |
| No log link | Rebuild the SDK manually and restart dev:all. Only new SDK events with trace context can link. |
| Grafana login fails | Use the original credentials from the first initialization. A retained Grafana database keeps its original administrator password. Do not reset volumes. |
| Monitoring outage | ShopSphere should keep serving. Restore the stack and recheck fresh telemetry. Expired batches are not replayed. |
| Disabled or unknown | Disabled means the bridge or binding is off. Unknown means missing or stale evidence. An unreachable collector does not prove a shop outage. |

The implementation was checked using isolated tests and static configuration validation only. Runtime package installation, container configuration acceptance, dashboard queries, visual layout and overhead measurements need local verification.
