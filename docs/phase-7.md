# Phase 7 · Live incident analysis

## Reading the results

Expand the product service in **Live Monitoring → Services**. The estimate is updated by the background live monitor. Its timestamp is independent of the historical chart range. Only the ShopSphere project associated with the observability stack and the service named `shopsphere-product-service` use the model. Other services can still have ranked incident evidence.

The input order is mean database duration in milliseconds, process CPU percentage and cache miss percentage. The last metric uses cache lookups only. Each input needs fresh measurements and at least three observations. Live aggregates differ from the four-second training windows, the experiment thread CPU and the individual review lookup used in training. Treat the result as an experimental suggestion.

The pinned Random Forest uses the Phase 6D temperature of 0.75 and a 70% review floor. Measurements outside its limits, weak scores, suspected faults within healthy ranges, missing data and a healthy prediction that conflicts with a breached rule all produce **Unknown**. After two distinct elevated CPU buckets, a sudden drop back into the training range also triggers review. A repeated reading cannot count as two separate buckets. A hung call has a 250 ms deadline and cannot build up more in-flight requests.

**Live Incidents** preserves the opening assessment. A rule breach, observed dependency failures, database or cache errors and model output seed the ranked list. Trace enrichment uses the two minutes before opening, restricted to the bound project and matching environment. It checks outgoing calls and parent chains to slower or failing databases. An absent trace is labeled as limited evidence. Ranking weights prioritize investigation and have no statistical confidence interpretation. Previous incidents without analysis retain their original history.

## Runtime and storage

The application loads the reviewed model once. The optional CPU package is installed on this workstation. To reproduce that isolated installation on Windows from the repository root, run

```powershell
npm.cmd install --prefix .\backend\node_modules\.sentinel-ort --no-save --package-lock=false --ignore-scripts onnxruntime-node@1.22.0
```

Restart the backend after installation. A normal workspace install of the optional peer also works. If the native session cannot initialize, the portable implementation reads only the checksum-pinned tree ensemble. Missing or altered model bytes disable ML. Set `SENTINEL_CATALOG_MODEL=false` to keep rule evidence alone. No installation is necessary for simulation.

Development uses the existing Redis at 127.0.0.1 port 6380, database 9 with queue prefix `sentinel`. The queue starts lazily. Set `SENTINEL_ANALYSIS_QUEUE=false` for local processing or `true` to opt in outside development. MongoDB stores pending work on the incident itself. Startup and periodic scans recover pending records. Queue jobs contain only project and incident IDs, use the incident ID for deduplication and retry with backoff. Local processing covers unavailable Redis or stalled jobs. A conditional update commits one analysis per incident. No recovery action or storefront write occurs.

Optional fields are added to service and incident documents and a partial index covers pending incidents. Normal Mongoose index creation handles this in development. No record reset, backfill or credential change is required.

## Verification

With the local Sentinel MongoDB on port 27018 and ShopSphere Redis on 6380 running, execute from the repository root

```powershell
$env:TEST_ANALYSIS_REDIS = '1'
npm run test:api -- src/tests/phase7.test.ts src/tests/phase7-live.test.ts
npm run test:web -- src/features/live/analysis.test.ts
```

The database tests use disposable records and an isolated Redis prefix. For a browser check generate normal catalog traffic, inspect the Services estimate and verify a newly opened incident in Live Incidents. Confirm its evidence and timeline remain available after resolution. Historical simulation incidents and the offline Model Performance report are separate.

The native and portable implementations agreed on 273 recorded windows. Both reproduced the Phase 6D labels on all 117 test windows. The original model classified 115 correctly. The temporal guard marked both known errors for review along with two correctly classified windows already below the review floor. This is a retrospective replay. New measurements are required to establish the guard's independent performance.
