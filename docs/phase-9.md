# Phase 9 · Controlled recovery

Use **Live Monitoring → Recovery Center** at [localhost:5173/live/recovery](http://localhost:5173/live/recovery). Live recommendations are advisory. Only an explicitly enabled local fixture can execute. The existing simulator, SDK, ShopSphere processes, customer records and Qwen model require no changes.

## Start on Windows

Use the existing workspace dependencies and Docker services. The lab needs Sentinel MongoDB at 127.0.0.1 port 27018 and Redis at 127.0.0.1 port 6380. The regular ShopSphere database on 27019 is outside the lab. No new Docker service, environment file, model, secret, seed or migration is required.

Run the following at the **next normal Sentinel startup**. Avoid a second backend against the same database. If the standard API is already running and only the UI is needed, use `npm.cmd run dev:web` in a separate terminal. An already running API cannot inherit new PowerShell variables.

```powershell
Set-Location 'C:\Users\Vaviya\Downloads\sentinel'
$env:SENTINEL_RECOVERY_PROJECT = (Get-Content -Raw -LiteralPath '.\infrastructure\observability\.env.project').Trim()
if ($env:SENTINEL_RECOVERY_PROJECT -notmatch '^[a-f0-9]{24}$') { throw 'Check the local ShopSphere project binding.' }
$env:SENTINEL_RECOVERY_ENABLED = 'true'
npm.cmd run dev
```

The pin above uses this installation’s existing observability project ID. If that file is unavailable, use the 24-character ID shown in the disabled Recovery Center for the intended ShopSphere project. Confirm the selected project before starting. For read-only mode leave both switches unset or set `$env:SENTINEL_RECOVERY_ENABLED = 'false'` before startup. The development server must bind to loopback. Production execution is always off. Do not expose an enabled instance through a tunnel.

Use **Emergency stop** before disabling a running lab. Wait for any compensating rollback or manual warning. Disabling the process switch stops the worker, including reconciliation. Re-enable the same pin to reconcile outstanding work. Never switch the pin to abandon a pending recovery.

## What the experiment changes

| Scenario | Scope and recovery | Minimum approver |
| --- | --- | --- |
| db-latency | Remove the injected 120 ms database read delay | Developer |
| db-offline | Reopen the fixture's database read gate | Admin |
| redis-offline | Reopen the fixture's cache lookup gate | Admin |
| cache-miss | Switch from a cold test key to the prepared catalog key and verify a hit | Developer |
| cpu | Clear a simulated overload flag. No CPU load generator runs | Developer |
| slow-api | Remove the handler's 150 ms delay | Developer |
| http-errors | Clear forced 500 responses in the probe handler | Developer |
| worker | Validate the failed catalog test job and record its completion once | Admin |
| backlog | Validate three queued test jobs and commit their receipts together | Admin |
| unavailable | Restore the fixture's readiness gate | Admin |

The internal catalog calls use real MongoDB reads and Redis lookups. HTTP status and timing cover the in-process handler only. Network faults use dependency gates. Worker jobs check a disposable catalog record against its isolated cache. The registry has no container restart, OS, live network, live order or payment adapter. The global admin switch controls one pinned lab project. Admin and owner have equivalent recovery permissions. High-risk actions require the elevated role at approval and execution. Two-person sign-off is not enforced.

## Verification

Each evaluation issues three lightweight probes. With three samples p95 and p99 both use the maximum. These observations cannot establish a production percentile or prove SDK overhead. CPU and memory come from the Sentinel process. SDK age applies only when linked to a live incident. Healthy means all requests succeeded, readiness and dependency checks passed, DB maximum was below 100 ms, p95 below 120 ms, no pending or failed jobs remain and the applicable cache check passed. Four fresh evaluations are required. No signal means no success.

Select a run in history to download its Markdown report or print it, including before, verification and rollback samples when available. Linked incident postmortems also incorporate the recovery timeline.

Open a live incident to see its rule, trace count, suspected cause, model indication when available, potential impact, alternatives and proposed checks. The live monitor continues to determine its status. The lab binds a linked rehearsal to a snapshot of this evidence. An unlinked experiment can be used when the SDK is silent. No live resolution is attributed to an unlinked run.

## Reproduce the checks

From the repository root, run one suite at a time. Vitest uses one thread to bound memory. Backend integration tests create random `sentinel_test_*` databases and clean up only their own records. Lab keys expire in 20 minutes. The optional ShopSphere checkout regression uses disposable test databases and Redis prefixes.

```powershell
$env:MONGODB_URI_TEST = 'mongodb://127.0.0.1:27018'
$env:TEST_RECOVERY_REDIS = '1'
$env:TEST_ANALYSIS_REDIS = '1'
npm.cmd run test --workspace backend -- --pool=threads --maxWorkers=1
npm.cmd run test --workspace frontend -- --pool=threads --maxWorkers=1
$env:SHOP_TEST_MONGO_URI = 'mongodb://127.0.0.1:27019'
$env:SHOP_TEST_REDIS_URL = 'redis://127.0.0.1:6380/12'
node node_modules/vitest/vitest.mjs run --root shopsphere/tests src/checkout.test.ts --pool=threads --maxWorkers=1
npm.cmd run typecheck
npm.cmd run lint
npm.cmd run build --workspace backend
npm.cmd run test:recovery:restart
npm.cmd run build --workspace frontend
```

For a shorter run add `src/tests/recovery.test.ts` to the backend test command. See the [operator checklist and rollback runbook](recovery-runbook.md), [API contract](api/reference.md) and [architecture](architecture/overview.md).

The restart test uses the compiled backend, MongoDB on 27018 and Redis on 6380. No development server is required. It creates a temporary account and two projects in a random test database, starts its own loopback backend, and interrupts that process during verification and again during rollback. Each replacement process must preserve the audit history and reject duplicate execution. The test removes its database on exit. This covers backend process failure while the data stores remain available. It does not simulate a host crash or a database failover.
