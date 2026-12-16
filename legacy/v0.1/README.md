# Sentinel v0.1 prototype (archived)

These are the original v0.1 files (`app.jsx`, `server.js`, `index.html`, `style.css`, `README.v0.1.md`), kept for reference only. Their import paths are no longer valid and they are not part of any npm script.

Everything they did lives on in v0.2:

| v0.1 | v0.2 |
|---|---|
| `telemetry.js` (generator, predict, playbook) | `ml/src/telemetry.js`, unchanged |
| `train.js`, `model.json`, `model.test.js` | `ml/training/train.js`, `ml/models/model.json` (same weights + metadata), `ml/tests/` |
| `GET /api/sample/:id` polling | Server-side `SimulationManager` + Socket.IO streaming |
| Client-side lifecycle (3 matching → open, approve, 3 healthy → resolved) | `backend/src/services/simulation/lifecycle.ts` (same rules, persisted) |
| Timeline limited to 40 events per tab | Persistent `IncidentEvent` collection |
