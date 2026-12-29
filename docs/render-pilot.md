# Sentinel AI on Render

The [Render Blueprint](../infrastructure/render/sentinel.yaml) prepares one web service for a pilot. No cloud resources have been provisioned. Keep this deployment separate from the three-file public replay.

## Release checks

Local results on 29 December 2026 · The supplied PowerShell output showed 4/4 configuration tests passing, successful SDK, backend and frontend builds, and a passing release asset check. The owner confirmed the subsequent pilot integration and browser runs passed. These results cover the local build. Cloud connectivity, proxy behavior and public access are still unverified.

From the repository root with dependencies installed, run these without Docker, Atlas credentials or dev servers.

```powershell
npm.cmd run test:render
npm.cmd run render:build
```

The second command builds the SDK, backend and frontend. It checks compiled entry points, referenced assets and the required model, and rejects public source maps and environment files. Ordinary development builds retain their original source map settings.

For integration tests, start only Sentinel MongoDB on port 27018. The test helper creates and removes a dedicated random test database. Never point the test variable at Atlas.

```powershell
npm.cmd run db:up
npm.cmd run test --workspace backend -- src/tests/render-pilot.test.ts --pool=threads --maxWorkers=1
npm.cmd run test:e2e
```

The pilot tests check closed registration, existing account login, uncached responses, project visibility and socket room authorization. The normal browser suite uses open registration in its isolated test environment.

## When the owner approves a cloud deployment

1. Choose the reviewed GitHub revision and create a new Render Blueprint with path `infrastructure/render/sentinel.yaml`. Use the repository root as the build directory. Check the free plan and Singapore region before provisioning. Keep unrelated services separate.
2. Supply the dedicated Atlas SRV connection string through Render's secret input for `MONGODB_URI`. Include the database name before the query string, such as `/sentinel_pilot`. Use a database-scoped account and URL-encode credentials. Render generates the session secret. Keep both values out of Git, build logs and chat.
3. In Atlas, allow only the Render service's outbound ranges. Check that `/api/v1/ready` returns HTTP 200 after the database and model are ready. Check the dashboard and open a protected deep link while signed out.
4. The start script sets all-interface binding on Render's assigned port. It uses the Render HTTPS URL for browser requests and sockets. An optional additional `CLIENT_ORIGIN` must be one exact HTTPS origin. The deployment uses secure cookies and the existing one-hop proxy setting. It skips local dotenv loading and keeps lab execution, external observability and local model generation disabled.
5. The Blueprint sets `SENTINEL_REGISTRATION_OPEN=false`. Complete the access and resource review below before changing it. Setting it to `true` allows **anyone** to register, even during a brief test window. Restrict access upstream for a private trial. Closing registration preserves existing logins. Keep the Blueprint and dashboard aligned.
6. Automatic deployments are off. Roll out reviewed revisions manually until hosted checks and rollback are verified.

The Render-only configuration is opt-in. Existing local configuration, databases, users and keys are independent. No migration or seeding is needed.

## Service boundary

| Component | First deployment |
| --- | --- |
| Web service | One Render Node instance from the GitHub repository root. Serve the built React app, API, SDK ingestion and Socket.IO from one HTTPS origin. |
| Storage | A new Atlas database dedicated to this deployment. Leave the two local databases, seeds, credentials and volumes in place. |
| Monitored applications | Each project uses its own SDK key from its server environment. ShopSphere is an optional monitored application. |
| Analysis | Verify that the runtime can load the required model artifacts. Start with evidence-based answers and keep local Ollama independent. |
| Optional infrastructure | Start without the cross-instance Redis relay. Keep features requiring additional services unavailable until their dependencies are configured and tested. |
| Recovery | Keep automated execution disabled. Never connect the public service to the local recovery fixture. |

## Before connecting the repository

1. Verify that the chosen commit contains the workspace lockfile, shared packages, build inputs and model assets. Check tracked files and history for exposed credentials. Rotate any exposed secret before deployment.
2. Rehearse a clean production build from the repository root using the CI Node version and lockfile. The Render start command is `node scripts/render/start.mjs`. It validates configuration and files before importing `backend/dist/server.js`. Do not run development watchers, seeds or setup scripts on service start.
3. Verify that the server listens on the assigned port on all interfaces, serves the SPA for deep links, returns JSON for API errors and exposes a bounded readiness check. Confirm a browser refresh on a protected route and Socket.IO reconnect after a restart.
4. Store fresh production secrets in the hosting dashboard. Restrict the Atlas database user to the dedicated database and limit network access to Render's outbound ranges. Set the exact public client origin, secure cookies and correct proxy handling. Keep CSRF, tenant authorization and redaction enabled.
5. Start with controlled access. Verify signup limits, ingestion quotas, telemetry expiry and storage alarms before opening registration. Exclude customer payloads and secrets from telemetry and exported reports.

## Acceptance before public signup

- Register two independent accounts. Confirm that neither can access the other's projects, events, sockets or exports. Verify that replacing or revoking an ingestion key stops the old key.
- Send a known request from an external test service. Verify the correct project receives it once. Check freshness, correlation, incident detection, recovery and isolation from simulation.
- Test a cold start and a redeploy. Compare accepted, retried, deduplicated and dropped events. Check that stale evidence is visible and no incident resolves during a gap. A sleeping monitor cannot run scheduled checks or verify an outage.
- Check the workspace's remaining compute allowance and projected database growth with the pilot workload. Reduce the pilot size or pause onboarding before exhausting capacity. Keep the SDK overhead benchmark separate.
- Record the tested commit, public URL, resource use, observed cold-start time and rollback version. If a release fails, restrict access and restore the previous verified release without clearing stored data.

## Operating limits

Render Free sleeps after 15 minutes without inbound traffic and may need about a minute to wake. Its 750 monthly instance hours are shared by the workspace, including other active free projects. Atlas Free provides 0.5 GB of storage. An always-on monitoring commitment requires a different capacity plan.

[Render free limits](https://render.com/docs/free) · [Web service binding](https://render.com/docs/web-services) · [WebSockets](https://render.com/docs/websocket) · [Atlas network setup](https://render.com/docs/connect-to-mongodb-atlas) · [Atlas limits](https://www.mongodb.com/docs/atlas/reference/free-shared-limitations/)
