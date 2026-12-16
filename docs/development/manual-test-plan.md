# Manual UI test plan (v0.2)

Automated tests cover the API, sockets, ML and frontend utilities. The UI is tested by hand in this phase (Playwright arrives in Phase 11).

**Setup:** MongoDB running → `npm run seed -- --reset` (note the owner and viewer passwords) → `npm run dev` → open http://localhost:5173 in Chrome or Edge. Use DevTools device mode for the layout checks.

## 1. Authentication

- [ ] `/` while signed out redirects to `/login`.
- [ ] Register with invalid input (1-character name, bad email, password `short`) shows inline field errors and sends no request.
- [ ] Register a new account → lands on Projects with a welcome toast. The sidebar shows the new organization with role OWNER.
- [ ] Registering the same email again shows "An account with this email already exists" under Email.
- [ ] Sign out (top-right avatar → Sign out) → `/login`. The browser Back button does not show private data.
- [ ] Wrong password → "Invalid email or password". The correct password signs in.
- [ ] **Refresh** on any page keeps you signed in. DevTools → Application → Cookies: `sentinel_session` is HttpOnly. Local Storage contains no token (only `sentinel-ui` preferences).
- [ ] Settings → change the password with a wrong current password → field error; with the correct one → success toast. A second browser profile signed in as the same user is signed out.

## 2. Navigation and layout

- [ ] Sidebar: Overview, Projects, Live Metrics, Incidents, Simulation Lab, Settings work; the active item is highlighted.
- [ ] The "Planned" items are greyed out, not clickable, and the tooltip names the roadmap phase.
- [ ] The collapse button shrinks the sidebar to icons; the state survives a refresh.
- [ ] Breadcrumbs update per page, including project names and incident keys on detail pages.
- [ ] The project selector (top bar) filters Overview; the time-range selector appears only on Overview and Project details.
- [ ] Keyboard only: Tab reaches "Skip to content", navigation, menus (Enter/Arrow keys/Escape) and dialogs (focus trapped, Escape closes).
- [ ] Unknown URL (`/nope`) shows the "Page not found" state.

## 3. Responsive layouts

Check at **1440×900 (desktop)**, **1280×800 (laptop)**, **820×1180 (tablet)** and **390×844 (mobile)**:

- [ ] No horizontal page scroll (tables scroll inside their cards).
- [ ] Mobile: the hamburger opens the navigation drawer, which closes on navigation. KPI cards stack; charts resize.
- [ ] Dialogs fit the screen on mobile.

## 4. Projects

- [ ] As owner: New project → validation (1-character name) → create → card appears.
- [ ] Open the project → Edit (pencil) → rename → the slug updates; Delete → confirmation dialog → deleted and redirected.
- [ ] Sign in as the **viewer**: no New/Edit/Delete buttons; Simulation Lab controls are disabled with a read-only notice.

## 5. Simulation and recovery workflow (main demo)

- [ ] Simulation Lab → Start monitoring → status "Simulator running", phase Monitoring, live chart moving, connection badge "Live".
- [ ] Inject **Database slowdown** → the abnormal streak meter fills → phase _Anomaly detected_ → _Incident open_; an error toast with a "View" action appears.
- [ ] Incident panel: probabilities, playbook action ("Inspect slow queries and test an index"), investigation steps, and the "simulator only" disclaimer.
- [ ] "Model vs. injected fault" shows the ground truth and the prediction separately.
- [ ] Other fault cards are disabled ("Resolve the active incident first").
- [ ] Acknowledge → status Investigating.
- [ ] Approve simulated recovery → dialog → add a note → confirm → phase Verifying, the healthy streak fills 1/3 → 3/3 → Resolved, success toast.
- [ ] Repeat with **Worker saturation** and **Cache misses**.
- [ ] Open the lab in **two tabs**: both update live, and starting in both still runs one simulator (sample rate unchanged).
- [ ] Stop simulation → the incident (if any) stays open with a "telemetry feed stopped" timeline entry.

## 6. Dashboard and Live Metrics

- [ ] Overview KPI cards, the six charts, recent incidents, service health, live event timeline, model card and Simulation Lab card all render with the **SIMULATED DATA** badge.
- [ ] Changing the time range reloads charts; "All projects" vs a single project changes the numbers.
- [ ] With no samples in the range, the "No telemetry in this range" hint appears.
- [ ] Live Metrics: five live values, response chart, stacked probability chart, CPU, DB+cache and error-rate charts update every second. The buffer stays bounded (leave it running for over 5 minutes; the chart keeps ~300 points).

## 7. Incidents

- [ ] The list shows seeded and new incidents. Status chips, severity/project/category selects and date filters work and are reflected in the URL (copy the URL into a new tab → same filters).
- [ ] Pagination works once there are more than 15 incidents (run a few more simulations).
- [ ] A filter combination with no results shows the empty state with "Clear filters".
- [ ] Incident details: summary, probabilities, investigation, before/at-detection/after table, evidence samples, chronological timeline, recovery approvals.

## 8. Failure handling

- [ ] Stop the API only (Ctrl+C, or run just `npm run dev:web`): the connection badge turns "Reconnecting", and pages show "Backend unreachable" with Try again. Restart the API → the badge returns to Live and the charts backfill.
- [ ] Stop MongoDB while the API runs: requests show "The database is unavailable" and `/api/v1/ready` returns 503. Start MongoDB → it recovers without restarting the API.
- [ ] In DevTools, delete the `sentinel_session` cookie and click around → redirected to Login.

## 9. Accessibility and motion

- [ ] Windows Settings → Accessibility → Visual effects → Animation effects **off**: page transitions and chart animations stop.
- [ ] Text contrast is readable on every card; focus rings are visible on all controls.
