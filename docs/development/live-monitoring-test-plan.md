# Manual test plan: live monitoring (Phase 3)

Run this after the ShopSphere plan ([shopsphere/docs/manual-test-plan.md](../../shopsphere/docs/manual-test-plan.md)) and the Sentinel plan ([manual-test-plan.md](manual-test-plan.md)). Mark each step ✅ or ❌ and note what you saw.

**Before you start**

- Docker Desktop is running.
- Start the databases with `npm run db:up` and `npm run shop:db:up`.
- Seed both apps (`npm run seed`, `npm run shop:seed`).
- Note your Sentinel login email.

## A. Setup and connection (the 18-step integration journey)

1. Run `npm run sdk:build`. It finishes with no errors, and `packages/monitoring-sdk/dist` contains `index.js`, `index.cjs` and `index.d.ts`.
2. Run `npm run monitor:setup -- --email <your email>`.
   - It prints the project id and a **masked** key (`snt_…_••••••••abcd`). The full key never appears in the terminal.
   - Open `shopsphere/.env`. The `SENTINEL_*` lines are filled and every other line is unchanged.
3. Run `npm run monitor:setup -- --email <your email>` again. It reports that the existing key is kept and writes nothing new.
4. Use two terminals so each app can be stopped on its own: terminal 1 runs `npm run dev` (Sentinel), terminal 2 runs `npm run shop:dev` (ShopSphere). The ShopSphere output shows `Sentinel monitoring ON … (key … not printed)`.
5. Sign in to Sentinel at http://localhost:5173.
   - The sidebar has separate **Live monitoring** and **Simulation** groups.
   - On a live page the top bar says **Source: Live**. On Simulation Lab it says **Source: Simulation**.
6. Pick the "ShopSphere" project and open **Live → Services**. Within about 20 s, seven services appear, each **HEALTHY** with a recent heartbeat: `shopsphere-gateway`, `-auth-service`, `-product-service`, `-cart-service`, `-order-service`, `-payment-service` and `-workers`.
7. Run `npm run monitor:verify`. Every check passes and the seven services are listed.
8. In ShopSphere (http://localhost:5174), browse products, search, and open a product.
   - In **API Performance**, routes like `GET /api/products/:id` appear with real RPS and p50/p95/p99.
   - No product ids, query strings or emails appear in route names.
9. Add to cart, check out, and pay with simulated UPI (success).
   - **Database** shows operations such as `orders.insertOne` and `products.updateOne`.
   - **Cache & Queues** shows cache hits and misses, and jobs completed in the queues.
10. Check out again with the "decline" outcome.
    - **Error Explorer** shows the error class with a sanitized message.
    - There is no card or UPI data, no email and no stack trace.
11. Open **Request Journey** and pick a recent checkout correlation id. The spans go from gateway → order-service → payment-service/product-service → worker jobs, in time order.
12. Switch the range between 5m, 15m, 1h, 6h and 24h.
    - Charts redraw and stay readable (no thousands of points).
    - 6h and 24h may be sparse at first. That is expected: no data is invented.
13. Switch the environment selector to an environment with no data. The page shows "No telemetry" and no numbers.
14. Stop ShopSphere (Ctrl+C in terminal 2).
    - Within about 45–60 s the services turn **OFFLINE**.
    - After about 15 s more, a **heartbeat stopped** live incident opens, labelled **Source: LIVE · Detection method: RULE-BASED**.
15. Start ShopSphere again (`npm run shop:dev`).
    - The services return to HEALTHY.
    - The heartbeat incident auto-resolves after the healthy evaluations, and its timeline shows breach → resolve.
    - No recovery action was offered or run.
16. Stop Sentinel (Ctrl+C in terminal 1) and keep using the shop for a minute.
    - The shop works normally, with no errors and no slowdowns you can notice.
    - Start Sentinel again with `npm run dev`. Fresh data appears within about 10–20 s.
17. Open **SDK Integrations**.
    - The key is listed masked, with created and last-used dates.
    - Create a new key: the full key shows **once**, with a copy button. Close the dialog; it can't be shown again.
    - Rotate it, then revoke it, and confirm both dialogs.
18. Revoke the key ShopSphere is using.
    - Within about 30 s, ShopSphere's SDK stops sending (the state becomes unauthorized) and services go OFFLINE in Sentinel. ShopSphere itself keeps working.
    - Run `npm run monitor:setup -- --email <your email> --rotate`, then restart ShopSphere. Telemetry resumes.

## B. Permissions and isolation

1. Sign in as the seeded **viewer**.
   - Live pages are readable.
   - SDK Integrations shows no key list and no create, rotate or revoke actions. The API returns 403.
2. As **developer**: you can list keys but cannot create, rotate or revoke them.
3. Create a second project. Its live pages show "No telemetry yet" and never show ShopSphere data.

## C. Simulation is untouched

1. Open **Simulation Lab**, start monitoring, and inject a fault.
   - The simulation incident works exactly as in Phase 1.
   - It appears under **Incidents**, not under **Live Incidents**.
2. Live pages never show SIMULATED badges or simulator values. Simulation pages never show live data.

## D. Secrets

1. Run `npm run shop:build` and `npm run build`, then search the build output for keys:
   ```powershell
   Get-ChildItem -Recurse frontend/dist, shopsphere/frontend/dist | Select-String -Pattern 'snt_' -List
   ```
   Expect **no matches**.
2. Run `git status`. `shopsphere/.env` is not listed (it is git-ignored).
3. Browser devtools → Network, on any ShopSphere request: the only Sentinel-related header is `X-Correlation-Id` (a random uuid). There is no key.
