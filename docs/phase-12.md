# Phase 12 · Sentinel AI portfolio and release

[Open the demo source](../showcase/index.html) · [Local test evidence](phase-11.md) · [CI workflow](../.github/workflows/ci.yml)

## What to show

Sentinel AI helps an operator answer three questions about a checkout slowdown. Which operation took the time? What evidence is missing? When is recovery credible?

The public demonstration is a self-contained, scripted replay. Open `showcase/index.html` in Chrome. It starts at the peak, with 5,042 ms spent in the database path during a 5,100 ms checkout. Press **Restart replay** to begin at the healthy baseline. Advance one sample at a time, expand **View samples**, and open **Report** to save a text snapshot. A gap leaves the incident open. The fourth healthy sample closes it at T+120 s, 105 seconds after the first alert.

The 200 ms cutoff and 15-second steps are scenario parameters. The replay runs no inference and makes no API calls. It cannot see the signed-in console, create a real incident, or run recovery. Its engineering table describes a separate local test.

## Architecture

```mermaid
flowchart TD
  Visitor[Portfolio visitor] --> Replay[Static replay in browser]
  subgraph Private environment
    Shop[ShopSphere gateway, services and workers] --> Store[(ShopSphere MongoDB and Redis)]
    Shop --> SDK[Bounded telemetry SDK]
    SDK --> API[Sentinel API]
    Shop --> OTel[OpenTelemetry Collector]
    OTel --> Traces[Jaeger]
    Metrics[Prometheus] -->|scrapes| Shop
    API -->|queries| Metrics
    API -->|queries| Traces
    API --> SentinelDB[(Sentinel MongoDB)]
    API -->|Socket.IO| Console[Authenticated console]
    Console -->|Project-scoped requests| API
    API -->|Approved rehearsal| Fixture[Isolated lab fixture]
    Console -->|Simulation incidents only| Reports[Reports and JSON export]
  end
```

ShopSphere owns business data. Sentinel stores monitoring evidence separately. SDK delivery and trace export can fail independently. The optional Redis relay distributes room events and revocations. It does not coordinate job ownership. A successful lab rehearsal cannot resolve a live incident on its own.

### Authenticated reports

Use **Simulation → Reports** at `/reports`. Select a project or all projects, then 24 hours, 7 days or 30 days. The console queries the existing authenticated incident endpoint with one fixed detection window per refresh. It groups the returned simulation incidents by their current status and severity. The download includes the selected scope name, timestamps and aggregate counts. Review project names before sharing.

To bound API work the console reads at most ten pages of 15 records. Duplicate IDs count once. A partial flag warns about truncation, repeated rows or changing totals. The query is a paginated read, so rows can change while it runs. An empty result says nothing about live availability. The standalone replay never reads these reports.

## Local benchmark evidence

Windows PowerShell, Vitest 5.1.2, 29 December 2026. CPU and RAM were absent from the test output. One run supports the observations below.

| Workload | Result | P50 | P95 | P99 |
| --- | --- | ---: | ---: | ---: |
| 40 batches × 10 events, concurrency 4 | 401 events/s | 71.67 ms | 210.64 ms | 223.32 ms |
| Two servers, 12 clients × 50 broadcasts | 600 ordered deliveries, zero leaks | 4.42 ms | 10.49 ms | 16.34 ms |

Hosted CI, sustained capacity and the 5% SDK overhead target remain unverified. A performance comparison requires the same hardware, workload and warm-up with the SDK disabled and enabled. Include saturation, receiver downtime, failures and event loss.

### Local acceptance results · 29 December 2026

| Check | Result |
| --- | --- |
| Frontend Vitest | 34 tests passed in 12 files, including four simulation report tests |
| Frontend build | TypeScript passed and Vite built in 3.22 seconds |
| Standalone showcase | Passed at 390, 820 and 1366 px after scoping the duration assertion to the report |
| Video capture | Passed at 1440 px and wrote a local WebM |
| Authenticated console | 3/3 passed in 30.30 seconds including Reports, JSON export and read-only recovery checks |

The authenticated browser tests cover an empty incident set and the seven-day export window. The report unit tests cover populated and changing result sets. Public hosting and a check of the deployed URL remain outstanding.

To capture hardware for a future run without collecting hostnames or serial numbers, run these on the benchmark machine.

```powershell
Get-CimInstance Win32_Processor | Select-Object Name, NumberOfCores, NumberOfLogicalProcessors
Get-CimInstance Win32_ComputerSystem | Select-Object TotalPhysicalMemory
node --version
```

## Offline acceptance

From the repository root with dependencies installed, run the following. Chrome is required for the Windows demo test. Docker, the dev servers and Ollama can stay off.

```powershell
npm.cmd run test:showcase
npm.cmd run test --workspace frontend -- --pool=threads --maxWorkers=1
npm.cmd run build --workspace frontend
```

The standalone test checks three sizes, file allowlisting, outbound requests, the missing sample, resolution, report download, navigation, overflow and reset. The private console test requires Sentinel test MongoDB on localhost port 27018 and the fresh frontend build. Run `npm.cmd run test:e2e` when it is available.

## Release boundary

For the authenticated application, follow the separate [Render pilot plan](render-pilot.md). The steps below cover only the static replay.

1. Keep the private console and its API private. Use a separate static site with a dedicated origin and no credentials, API proxy or server functions.
2. Run the standalone check. For a free static host that accepts folder uploads, use only the `showcase` directory or the extracted `sentinel-showcase-<commit>` CI artifact. The complete file list is `index.html`, `screen.css` and `replay.js`. Never upload a repository archive, environment file, source map, application build, database export or lab fixture.
3. Preview the folder. Verify the Simulation only label, missing sample, four-check recovery, keyboard navigation and downloadable report. Inspect requests in a clean browser. There should be no API, socket, third-party or tracking requests.
4. Publish only after the owner chooses the site and approves release. Recheck the HTTPS URL, including direct loads of `#report` and `#architecture`. The replay restarts at the peak on reload. Keep a known-good three-file release for rollback.

The CI workflow archives files without publishing a site. No public URL is claimed.

## Video walkthrough

The optional recorder uses the same isolated browser test at 1440 × 900. Run `npm.cmd run showcase:record` when Playwright's video encoder is available. The command writes a local WebM under `artifacts/showcase/` and prints its path. Keep recordings out of the static release. Review the video before sharing.

| Scene | Narration |
| --- | --- |
| Peak and baseline | A 5.1-second checkout spent most of its time waiting on the database path. Let's follow the evidence. |
| Missing sample | An empty interval leaves the incident open. A faster response can also miss the target. |
| Four checks | Each healthy observation advances recovery. The fourth closes the simulated incident. |
| Report | The timeline records a 105-second incident. The separate benchmark measures delivery under a small local workload. |
| Architecture | The private console monitors real services. This browser-only replay gives visitors a safe way to explore the investigation. |
