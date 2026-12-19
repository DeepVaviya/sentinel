# Phase 4 manual check on Windows

Open Docker Desktop and wait until its engine is running. In VS Code open the **sentinel** folder. Use PowerShell in the root folder. Stop any old `dev:all` terminals with Ctrl+C first. Keep your existing databases and project.

## 1. One time in terminal 1

```powershell
Set-Location C:\Users\Vaviya\Downloads\sentinel
npm run obs:install
npm run obs:setup
npm run sdk:build
npm run obs:test
```

Stop at any error. Setup reads your existing ShopSphere SDK connection. It creates a local project binding and Grafana login. No seed or database reset is needed. Repeat the SDK build after future SDK edits.

## 2. Every session in terminal 1

```powershell
npm run infra:up
npm run dev:all
```

If your existing databases and Redis are already running, you may replace the first command with `npm run obs:up`. Leave this terminal running. First launch downloads container images and adds health probes. Wait for both applications.

## 3. Generate real traffic

1. Open [ShopSphere](http://localhost:5174) as a customer. Browse a product, add it to the cart and complete a simulated checkout. Refresh the order after the worker runs. Use only demo purchases.
2. In [Sentinel](http://localhost:5173), sign in and choose your existing ShopSphere project. Open **Live monitoring** in the sidebar. Allow a few export and scrape cycles. Repeat a product request so counter changes are visible.
3. Open another PowerShell terminal in the same folder.

```powershell
npm run infra:status
npm run obs:verify
```

Expect four observability containers, successful probes, three scrape targets up, recent metrics, gateway traces and SDK registrations for seven processes. An empty trace result means no matching recent samples. See [troubleshooting](TROUBLESHOOTING.md).

## 4. Check the screens

| Click | Expected result |
|---|---|
| Trace Explorer | Choose shopsphere-gateway. Open a checkout trace by ID. Expand a span, zoom and inspect parallel calls. Copy the correlation ID from a server span and search it. |
| Related logs | Matching events appear when the SDK flushes. Expand a row and follow its trace link. Check pause, resume, severity and copy. |
| Dependency Map | Select a service to see observed calls, latency and errors. Pan and reset. Missing calls must not be invented. |
| Performance Analysis | Inspect a flagged operation and supporting trace when available. A quiet system may have no findings. |
| Reliability | Select 15m and adjust a goal. Eligible counts, compliance and burn should follow the data. Empty windows show insufficient data. |
| Observability Health | Compare application connections and the four infrastructure probes. |
| Live Incidents | Expand Related evidence on a new live incident if one exists. Earlier incidents may lack a snapshot. |
| [Grafana](http://127.0.0.1:3001) | Read the username and password locally in infrastructure/observability/.env. Go to Dashboards → Sentinel. Check all six dashboards. |
| [Jaeger](http://127.0.0.1:16686) and [Prometheus targets](http://127.0.0.1:9090/targets) | Match a trace ID and verify the three targets. |

Optional regression check using a second browser profile: change a product price as admin during customer checkout. The customer should see both totals and reconfirm before payment. COD should show collected after the delivery job finishes. A different Sentinel project must not display this stack's data.

## 5. Safe shutdown

In terminal 1 press Ctrl+C. Then in terminal 2 run `npm run obs:down`. Named volumes stay in place. Jaeger traces expire. Existing database containers stay running. If you started them only for this session, use `npm run shop:db:down` and `npm run db:down` separately. Never add volume deletion flags.
