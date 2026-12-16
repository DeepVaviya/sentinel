# Sentinel AI
### An incident response lab for a simulated checkout service

A checkout slows down. Is the database struggling, are workers saturated, or did cache misses spike? Sentinel collects sample measurements, predicts the likely fault, shows what to investigate, and asks an operator to approve a simulated recovery. It checks three consecutive healthy predictions before closing the incident.

**Status • v0.1** — Working educational simulation. JavaScript throughout the application and model. No cloud credentials, paid APIs, GPU or database required. The measurements are generated. This release cannot repair infrastructure or inspect a live application.

## Run locally

Install Node.js 24 with npm. Unzip the archive, open the sentinel folder in VS Code, and run these commands in its terminal.

```sh
npm ci
npm start
```

Open http://127.0.0.1:3000 in a modern browser. Keep the terminal running. Press Ctrl+C to stop. A trained model is included. The first install needs internet access. Startup bundles React locally with esbuild.

## A one-minute demo

1. Observe the healthy checkout and its three metrics.
2. Select **Database slowdown**. Watch response time rise and compare database time with CPU and cache misses.
3. After three matching fault predictions the incident opens. Explain the suggested investigation. Click **Approve simulated recovery**.
4. The simulator switches back to healthy samples. The console waits for three healthy predictions and records resolution.
5. Try **Cache misses**. Database time also rises, but the miss rate gives the model another clue. Discuss why correlation alone cannot establish a root cause.

The timeline is limited to 40 events per tab and resets on refresh. Each tab runs independently. Closing the tab stops polling.

## How the code fits together

| File | Purpose |
|---|---|
| server.js | Express serves the React bundle and a read-only sample API on loopback by default |
| telemetry.js | Generates metrics and calculates class scores |
| train.js | Trains and evaluates the classifier with seeded synthetic data |
| model.json | Feature means, scales and weights loaded once at startup |
| app.jsx | Polls roughly once a second, renders the chart and manages the incident lifecycle |
| public/ | HTML and CSS, plus the bundle generated on startup |
| model.test.js | Four representative prediction checks |
| Sentinel-Training.ipynb | Optional Colab copy of the JS training source |

GET /api/sample/0 returns a JSON object with x (database milliseconds, worker CPU percent, cache miss percent), ms (simulated checkout time) and guess (predicted class index). Modes 0–3 select healthy, database, worker and cache scenarios. Other IDs return HTTP 400. The scenario ID controls generation and is excluded from the model inputs. Response time is displayed separately. The suggestions are fixed playbook text.

## Retrain and verify

Stop the server first. Run the following in the project folder.

```sh
npm run train
npm test
npm start
```

Training fits multiclass logistic regression on 4,000 examples. Standardization uses training data only. The trainer prints a confusion matrix for 1,000 held-out samples and replaces model.json. Rows are actual labels, columns are predictions. The bundled run classified 995 of 1,000 synthetic examples correctly. Both sets come from the same simple generator, so these results cannot establish real-world accuracy. Mixed faults, unknown causes and changing traffic are outside this model's scope.

For cloud training, visit https://colab.research.google.com/ and choose File → Upload notebook. Open Sentinel-Training.ipynb and use a CPU runtime. Run all cells. Python handles notebook setup and download, while Node trains the model. Copy the downloaded model.json into the project root and restart. The notebook contains a snapshot of the source. Keep it in sync if you change the feature order or training code.

## Roadmap for a portfolio release

1. **Measure a real demo app.** Build a separate Express checkout and worker, with a local MongoDB database. Generate synthetic orders in your own test environment. Use OpenTelemetry trace IDs to connect requests, database calls and worker spans. Record latency, error rate, queue depth and cache misses. Remove customer data and secrets before saving logs.
2. **Persist incidents.** Move the state machine to the server. Store incidents, timestamped transitions, evidence, model version and operator decisions in MongoDB. Add Socket.IO updates, reconnect handling and incident replay. Verify refresh and duplicate events do not lose or duplicate incidents.
3. **Evaluate honestly.** Collect independent runs under different traffic levels. Hold out entire later runs. Compare fixed thresholds, logistic regression and an anomaly detector on the same runs. Report false alarms per hour, incident recall, median detection delay and time to recovery. Add an unknown state for weak evidence. Retain the simplest model that performs well.
4. **Add controlled recovery.** Start with one reversible, allowlisted action inside a disposable demo. Require approval, log the action and check latency and errors against baseline. Stop on failure. Keep public visitors in simulation mode.
5. **Publish evidence.** Add integration tests, CI, a dependency map built from traces, a short demo video and a benchmark table with hardware, workload and limitations. Consider a public demo only after testing isolation and request limits.

## Free deployment options

Local development is sufficient for every milestone. Use local MongoDB or an optional Atlas Free cluster later. For a temporary Render web service use the sentinel directory as root, npm ci for build, npm start for start and HOST=0.0.0.0. The server reads PORT. Free services can sleep and local file changes disappear on restart. Keep model.json in the repository. Do not commit credentials. No deployment is included.

- https://research.google.com/colaboratory/faq.html
- https://render.com/docs/free
- https://www.mongodb.com/docs/atlas/tutorial/deploy-free-tier-cluster/
