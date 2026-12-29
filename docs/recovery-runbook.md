# Recovery Center operator runbook

## Routine checks

| Action | Expected result |
| --- | --- |
| Open the enabled lab as a viewer | Read plans, evidence and history. No request, approval or stop controls. |
| As a developer start **db-latency** and preview the change | The measured delay remains. The preview shows the current revision and proposed change. |
| Request approval, then reject with a reason | The reason is recorded and no worker executes. An empty rejection is blocked. |
| After the cooldown, repeat and approve | An independent execution button appears. Changing tabs or reloading preserves the decision. |
| Execute and observe verification | Four committed probe results precede success. The before/after comparison shows actual samples. Live incidents remain under live monitor control. |
| Request **backlog** as a developer | High-risk approval and execution require an admin or owner. Only three catalog test jobs are eligible. |
| Use emergency stop during verification | Further work is blocked. A changed fixture enters rollback. An unchanged request cancels. Wait for the recorded result before resuming. |
| From an open live incident, inspect a linked proposal in Copilot and start a rehearsal in Recovery Center | Recent SDK evidence is required. Replay and the Markdown or print report show lab events separately. Copilot cannot submit decisions. |

## When a safety check fails

1. Confirm the organization, project, target, run ID, latest revision, decision and timestamps. Preserve the linked report or timeline. Do not repeat a request after an ambiguous network failure. Refresh to inspect the persisted result.
2. For expired evidence, check that the incident is open, the SDK reported within 90 seconds, the cause and severity still match and permissions are current. The ten-minute review window starts at fixture creation. A changed rule band, analysis, target or snapshot needs a fresh review. Wait for the 15-second cooldown.
3. For preflight errors, verify the local MongoDB and Redis ports and inspect Observability Health. Only read checks retry, with delays of two and four seconds. A 30-second deadline includes queueing and verification. Never restart a shared dependency to reproduce failure.
4. A failed verification, missing sample, stopped action or unexpected revision triggers conditional rollback. A verified rollback restores the original **faulted lab state**. It does not establish live health. There is one rollback attempt and a separate check within 15 seconds.
5. If rollback cannot be verified, keep the emergency stop active. Compare the recorded before, applied and current revisions. Check local dependency reachability and any concurrent change. Never force an overwrite, reset a database, clear a shared Redis database, remove a volume or retry a business operation.
6. After investigation an admin or owner records whether the fixture was manually restored or retired, with a short non-sensitive note. If ownership is uncertain leave it blocked. Resume is a separate decision. The historical automated outcome remains manual intervention. Start a fresh run only after review.

## Interruption and reporting

The intended execution record lives in `shopsphere_recovery_lab_v1.recovery_queue_v1` on 27018. Archived terminal runs live in `recovery_history_v1`. Redis database 11 contains only temporary lab keys under `sentinel:recovery:v1:<run>:` for this workflow. Do not edit these records to advance the state machine.

After an ordinary backend restart use the same pin and opt-in. Check that a queued run resumes once, verification continues from recorded evidence and an uncertain mutation is reconciled or escalated.

For a repeatable interruption test, build the backend and run `npm.cmd run test:recovery:restart` from the repository root. This command terminates only the disposable backend it starts. Expect the backlog scenario to reach `SUCCEEDED` with three distinct job receipts and the HTTP error scenario to reach `ROLLED_BACK` with the emergency stop still active. Restoring the original HTTP fault is the expected rollback result. Check for both PASS lines and the test database cleanup message.

Treat historical rates as descriptive. The sample excludes simulated CPU runs, separates manual dispositions and counts completed attempts that reached execution. A dry-run is the acknowledgement proxy. Recovery duration runs from lab fault detection through successful verification. A single sample is never proof of general effectiveness. Revenue loss, causal attribution and the SDK overhead target require independent evidence.
