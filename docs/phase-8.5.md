# Phase 8.5 · Live investigations

Open **Live Monitoring → AI Copilot** and select an incident. The selected incident determines the project and environment for every investigation request. Use **Ask** to return from another panel.

| Try asking | What to verify |
| --- | --- |
| How did this incident recover? | Open the timeline citation and compare the duration with the opening and resolution times. |
| Replay the incident | Play, pause, scrub and jump to opening. A single recorded event has no playback controls enabled. |
| What was the business impact? | Check for observed checkout failures and simulated payment markers. Missing measurements show Unknown. |
| Has this happened before? | Compare earlier resolutions for the same service and rule. Inspecting an older match loads that incident directly. |
| Show the slowest services in the last hour | The comparison uses HTTP p95 for completed minutes. Check sample counts before comparing services. |
| What about the last 15 minutes? | The range changes while the selected metric stays the same. Follow with “And p99?” to change the metric. |
| Draft a postmortem | Review the local draft, optionally add a cited Qwen interpretation and download the text report. An open record produces an interim report. |

## What the evidence means

The conversation holds six recent questions in component memory. Follow-ups use a structured view, metric, time range and incident topic. Previous generated prose is never used as model instructions. Select a previous entry to revisit its answer or dashboard settings. The chart itself uses the latest available data. Changing incidents, leaving the page or clearing the conversation discards it.

The replay preserves the incident's recorded evaluations. Supporting observations run from two minutes before opening through resolution or the current time, capped at one hour after opening. The API examines up to 1,500 HTTP spans, 1,500 payment markers, 1,500 log/error records for the service, and 20 nearby incident openings. It keeps the first sampled failure per service and up to 20 directed failed call pairs. An edge requires an unambiguous parent request ID in the same correlation group. Separately, stored opening evidence can include sampled dependency paths even after request retention expires. The replay advances one event per step. Concurrent events alone do not establish a causal chain.

History uses up to five earlier resolutions matching organization, project, environment, service, rule and subject. Similarity is an exact filter. The explanation panel distinguishes supporting observations from alternative leads, missing data and conflicts. The current live health of a service can differ from the incident record.

## ShopSphere impact

The estimate uses unique correlation groups for sampled checkout and retry routes at the gateway or order service. An HTTP 5xx or transport failure flags the journey. Client rejections do not count. Different retries can carry different correlation IDs, and one ID can span multiple services. No customer, order or transaction identifiers appear in the returned summary. The optional average basket input stays in the page. Multiplying it by affected journeys describes a scenario, not a booked loss. It cannot account for every eventual success.

The payment service emits a generic SDK warning after the winning transition to declined or timed-out status. Replaying a payment does not emit another marker. Markers carry no order ID, payment method, amount or payment reference. Counts show observed simulated attempts. Missing markers, expired spans, filtered logs and partial sampling limit coverage. Old incidents are not backfilled. The payment markers and HTTP failure counts must not be added together.

## Early warnings and report boundaries

Trends compares services in the incident's environment using the last 5 minutes, 15 minutes, hour, 6 hours or 24 hours. The comparison uses retained one-minute rollups and excludes the partial current minute. It lists up to 20 services, placing sparse groups after well-sampled groups. Percentiles come from merged histograms. No histogram yields no percentile. CPU readings come from system samples. A 25,000-row ceiling disables forecasts on a partial result.

The advisory checks four contiguous, fully elapsed minutes for HTTP p95, database p95, 5xx rate or CPU using configured thresholds and sample minimums. All four values must rise, with the last between 75% of the limit and the limit itself. It adds the average of the last three changes to the latest reading. This is a one-step linear extrapolation without a calibrated probability. It only appears in Trends and cannot trigger a live incident or recovery action.

A report uses the current evidence and includes source references. The optional model interpretation is separate. Review before sharing. The application never sends the draft externally.

## Verification

Use the repository's existing local test databases and Redis. The focused tests use isolated test namespaces.

```powershell
npm run test:api -- src/tests/investigation.test.ts src/tests/copilot.test.ts src/tests/phase7.test.ts
npm run test:web -- src/features/live/investigation.test.ts src/features/live/copilot.test.ts src/features/live/analysis.test.ts
```

Run the checkout regression from the repository root with `node node_modules/vitest/vitest.mjs run --root shopsphere/tests src/checkout.test.ts`. No additional installation, model training, migrations or credentials are required.
