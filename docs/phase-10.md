# Phase 10 · Infrastructure Map

Open **Live Monitoring → [Infrastructure Map](http://localhost:5173/live/observability/infrastructure)** with the ShopSphere observability project selected. The page uses the existing Sentinel API, ShopSphere instrumentation and local Jaeger configuration. No recovery flags, seed, migration or new Docker container are needed.

## Reading the map

- An arrow goes from caller to callee. A red route includes at least one failed sampled span. Select a model or its label to see incoming and outgoing call counts, mean duration and failures. Select a connected route to inspect the neighboring node.
- The window covers up to 40 sampled traces. Counts exclude calls outside that sample. Missing links can reflect sampling, light traffic or unavailable traces. No synthetic edges are added.
- Health and open incidents reflect the current project across environments. The most severe reported state sets the node color. An exclamation mark shows the open incident count. The panel keeps SDK health separate from incident severity and includes each incident's environment.
- A gray node has no confirmed health reading. A database span shows a dependency without proving database health. Services without sampled calls can still have a health report or an open incident.
- The map refreshes every 15 seconds while visible. Live telemetry can also refresh incident data. Use **Refresh** for an immediate check. **View service traces** opens Trace Explorer for the same window. Database nodes link to all traces. **Investigate in Copilot** opens the selected incident.

## Controls and limits

Drag to orbit. The camera buttons rotate, zoom and fit the scene. Operating system reduced motion skips camera transitions. Use **Inspect node** or **List** for keyboard navigation, or switch to the existing **2D dependency map**. The renderer runs on demand with a pixel ratio capped at 1.5. The list takes over if WebGL 2 is unavailable, the renderer fails, or the graph exceeds 16 nodes or 48 routes.

## Local validation on 29 December 2026

All seven ShopSphere services reported healthy. The map showed nine nodes, including MongoDB and Redis, with six sampled routes and 20 calls during the check. Counts change with traffic and the selected window. A single catalog GET produced a gateway-to-product call with a 174.6 ms product span. Trace Explorer showed the same trace ID as the automated test, nine spans, six data operations and zero failed spans.

The map and the Open filter in Live Incidents both showed zero open incidents. Switching to an unbound project removed ShopSphere data. Returning to ShopSphere cleared the selected service. Active incident overlays, a narrow layout and the WebGL fallback were checked separately with sample data. No live fault was induced. These observations are functional checks and do not establish an SDK overhead figure.

## Verification

From the repository root, run the focused test and build separately.

```powershell
npm.cmd run test --workspace frontend -- --pool=threads --maxWorkers=1 src/features/live/infrastructure.test.ts
npm.cmd run build --workspace frontend
```

For the live check, use the existing [observability setup](observability/MANUAL_TESTING.md) with one running instance of each service. Browse the ShopSphere catalog, then compare a sampled gateway request in Trace Explorer with the same window on the map. Inspect the matching service, check the trace link and compare any open alerts with Live Incidents. If the selected project changes, its previous service and incident details must disappear. No fault injection or checkout is necessary.

For a repeatable check on the running local stack, the opt-in test sends one public catalog GET to port 5000. It waits for trace export, matches the correlation ID in Jaeger and verifies that the map receives a successful gateway-to-product call. It assumes normal local sampling and low traffic so the request remains in the latest 40 traces. The test skips by default and does not start any services.

```powershell
$env:TEST_INFRASTRUCTURE_LIVE = '1'
try {
  npm.cmd run test --workspace backend -- --pool=threads --maxWorkers=1 src/tests/infrastructure-live.test.ts
} finally {
  Remove-Item Env:TEST_INFRASTRUCTURE_LIVE -ErrorAction SilentlyContinue
}
```
