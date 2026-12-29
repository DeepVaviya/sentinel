# Phase 11 verification

Run these commands from the repository root. Leave the development servers running. Use Sentinel MongoDB on 127.0.0.1 port 27018 and Redis on port 6380 for the load check. No seed or volume reset is required.

## Local results on 29 December 2026

The Windows PowerShell run used Vitest 5.1.2. The frontend built in 3.73 seconds. All three console journeys passed in a 26.49-second suite run after the authentication redirect fix. The load suite passed its single test in a 10.90-second run.

| Measurement | P50 | P95 | P99 |
| --- | ---: | ---: | ---: |
| Ingestion batch latency | 71.67 ms | 210.64 ms | 223.32 ms |
| Socket.IO delivery latency | 4.42 ms | 10.49 ms | 16.34 ms |

Ingestion handled 400 events at 401 events per second with four concurrent requests. All 600 expected deliveries arrived in order across 12 subscribers. All 12 received revocation and disconnected on logout. The unrelated client received zero leaked events.

These figures describe one local run. Hosted CI, sustained capacity and the separate 5% SDK overhead target require independent evidence.

## Console journey

Use installed Google Chrome on Windows. On Linux, CI installs Chromium through the locked Playwright package.

```powershell
npm.cmd run build --workspace frontend
npm.cmd run test:e2e
```

Rebuild after frontend changes. The test server serves the compiled frontend on a temporary port. Vite changes alone have no effect. The suite uses its own database and a new browser context per viewport, independent of the signed-in desktop browser.

Each case checks the login redirect, registration, the empty Projects page, creation of a project, simulation start and stop, and read-only recovery with execution disabled. It checks for horizontal overflow at 1440, 820 and 390 pixels and fails on uncaught page errors.

Registration must settle on `/projects` with the empty-state heading visible. The desktop case also checks that opening registration with an existing session goes to Overview and that signing in after a protected navigation restores the original URL and query string. The auth guard owns these redirects. Form success handlers only update the session cache and display feedback.

If the Projects assertion fails, check the reported route, headings, dialog count, DOM match count, HTTP statuses and page errors. A successful redirect alone does not establish that the project list loaded. Keep the empty-state assertion and investigate the first failing step.

## Ingestion and Socket.IO

```powershell
npm.cmd run test:load
```

The suite sends 40 batches of 10 events with four concurrent requests, then repeats a batch to check deduplication. It checks 50 ordered broadcasts to 12 subscribers across two servers, isolation of an unrelated client and disconnection of all 12 subscribers on logout. Record the printed latency and throughput alongside the machine and workload. This measurement cannot establish the separate 5% SDK overhead target.

The default runtime uses local sockets. To enable the optional relay, configure `SENTINEL_SOCKET_REDIS_URL` and use the same `SENTINEL_SOCKET_PREFIX` on participating servers. Isolate prefixes between deployments. The relay handles named room events and session disconnects. It provides neither durable replay nor coordination of background workers.

## CI

[Sentinel verification](../.github/workflows/ci.yml) provisions two MongoDB services and Redis. It checks lint, types, tests, builds, recovery restarts, load and browser journeys. Successful pushes to main archive build outputs for seven days. Deployment is separate. Check the actual workflow result before release.
