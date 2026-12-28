# Phase 5 catalog experiments

Run from the repository root with the existing workspace dependencies and SDK build. Use a development machine. The default driver needs the existing ShopSphere product database on local MongoDB 27019 and Redis on 6380. No Sentinel backend, customer login, checkout, external API or additional environment variable is needed.

## Commands

```powershell
npm run experiment:plan
npm run experiment:test
npm run experiment:run -- --fixture --quick
npm run experiment:run -- --quick
npm run experiment:run -- --seed 42 --repeats 2
```

The plan prints assignments without connecting to services. The fixture uses an in-memory cache and timed reads for a pipeline rehearsal. The other two runs start a private product service, use the real catalog and exercise its HTTP handlers. Each command prints the dataset ID. To score a saved dataset again, substitute that ID below.

```powershell
npm run experiment:report -- <dataset-id>
```

Quick mode records one two-second window per run, about one minute plus warm-up. Default mode records three four-second windows per run, about six minutes plus warm-up. Use the latter for comparison. Repetitions range from two to five. Change the seed to shuffle the schedule and split, keeping it fixed for repeatability. Wall-clock timings vary.

## Isolation and fault controls

- Each visit reads one of four catalog pages and one review summary. Only these GET requests are allowed on the private loopback port. The driver uses a fresh internal token. Raw responses, identifiers, credentials and customer details are excluded from the dataset.
- The adapter uses the existing database prefix, disables automatic collection and index creation and bypasses normal startup index creation. Cache entries have a random prefix, a separate namespace per run and expiry of at most 60 seconds. Normal application cache keys are untouched.
- SDK delivery is disabled for this instance and no OpenTelemetry bootstrap runs. Experiment traffic does not feed live incidents or simulation. The shared machine, MongoDB and Redis still see resource use. Avoid concurrent benchmarks or deliberate outages.
- Press Ctrl+C to interrupt. A run restores its settings in a finally block, stops CPU work and closes the private service on exit. The runner only publishes complete matrices. It never resets data or performs order writes.

### Phase 6 independent validation

Use `node ml/experiments/run.js --seed 20261225` for a fresh standard matrix. Use `node ml/experiments/run.js --challenge --seed 20261226` for the separate evaluation matrix. Run these sequentially on an otherwise idle machine. Add `--plan` to inspect either schedule offline. Each collection gets a fresh dataset ID.

The challenge schema reserves all 18 runs for testing. At each of 3 and 5 visits per second, it records three healthy runs plus one run for each of two query delays (45 and 200 ms), two CPU duty targets (20% and 50%) and two list cache TTLs (3 and 1 seconds). Three four-second windows per run yield 54 windows. The pilot notebook builder rejects challenge data. The original matrix, seeded assignments and default settings are unchanged.

Score an already frozen model on the entire new collection only if it has never seen any of those runs. The ordinary Phase 5 report still uses just its designated test split. Record both denominators when comparing them. Keep the collection used for external evaluation separate from any future tuning. Collect a new independent set after tuning. Adjacent windows in a single run are correlated.

| Condition | Low | High |
|---|---:|---:|
| Healthy | No injection | Same baseline |
| Query delay | 120 ms | 280 ms |
| CPU duty target | 35% | 65% |
| List cache TTL | 2 s | 1 s |

Each pass has one healthy condition and six single-fault conditions at both 2 and 6 visits/s. Four list keys are warmed before measurement. Concurrency is capped at four visits. Missed slots are counted. CPU work uses at most 13 ms per 20 ms timer tick in the isolated process. Query delay is injected around the review lookup without changing MongoDB configuration. Cache TTL changes only affect isolated list keys. CPU and cache outcomes depend on scheduling and load.

## Dataset and evaluation

Each completed experiment writes a new ignored directory under `ml/datasets/v1/<source>-<uuid>/`. Keep the original `dataset.json` and `report.json` together. The manifest records the schema, fixture or ShopSphere source, seed, times, workload, faults and whole-run splits. Each window contains elapsed time, completed and skipped visits, p95 visit duration and three ordered features.

1. Mean review lookup latency in milliseconds including any injected delay.
2. CPU utilization of the experiment thread, including the local driver. This is a proxy for worker CPU, not a production worker measurement.
3. Percentage of product-list requests that missed the cache.

One complete repetition per traffic and fault combination is held out. No window from that run enters training. The training partition is reserved for future work. Evaluation uses only held-out features and labels, with no fitting. The fixed rule chooses the largest normalized breach of 100 ms, 50% CPU or 45% cache misses, otherwise healthy. The classifier uses the existing versioned logistic weights. Reports show per-class recall, raw and balanced accuracy and confusion matrices with actual classes in rows. Labels describe injected conditions, which can be weaker than the detection thresholds. Fixture or quick scores do not establish real-world performance.

## Phase 6C expanded matrix

Run `node ml/experiments/run.js --expanded --seed 60626` with ShopSphere MongoDB and Redis available. Add `--plan` to inspect the schedule without connecting. The expanded design fixes the repetition count and window length. It rejects `--quick`, `--challenge` and `--repeats`. Only complete, measured ShopSphere matrices without skipped visits are eligible for the expanded notebook.

Each run records three consecutive four-second windows. Assignments are fixed before shuffling. Each rate uses separate cache namespaces.

| Scope | Visits/s | Healthy runs per rate | Query delay | CPU duty | Cache TTL |
|---|---|---:|---|---|---|
| Train | 2, 3, 5, 6 | 2 | 30 and 65 ms | 15% and 28% | 2 s |
| Test | 2, 3, 5, 6 | 1 | 45 ms | 20% | 3 s |
| Additional test | 3, 5 | 0 | 200 ms | 50% | 1 s |

The 28 new training runs join just the original pilot's 14 training runs. All 22 test runs are new. The evaluation covers 66 windows across those 22 runs. Since consecutive windows correlate, treat the runs as the independent units. The plan targets 2,400 measured visits plus warm-ups. Keep results in the ignored dataset directory.

## Combined verification with Phase 4

1. Run the Phase 4 live checks first. Verify session recovery without losing filters, map reset and refreshed selections, checkout focus, service-scoped sorting, SLO counts and Collector health. Restore each stopped component before the next test.
2. Confirm all services have recovered. Run the quick ShopSphere matrix and check that order, inventory and wallet records are unchanged. Verify there is no additional monitored product-service replica.
3. Run the default matrix and replay the report. Expect 28 runs, 14 held out, 84 windows and 42 evaluated windows. Review any skipped visits before interpreting scores.
4. Check that the normal storefront remains responsive after the experiment. Keep SDK overhead benchmarking separate.
