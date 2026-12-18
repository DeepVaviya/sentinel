/**
 * Minimal Express service monitored by Sentinel.
 *
 *   SENTINEL_ENABLED=true SENTINEL_ENDPOINT=http://127.0.0.1:4000 \
 *   SENTINEL_PROJECT_ID=<24-char project id> SENTINEL_API_KEY=<snt_... key> \
 *   node examples/express-basic.mjs
 *
 * The key is read from the environment on the server only. Never put it in browser code or Git.
 * With SENTINEL_ENABLED unset/false the app runs normally and nothing is sent.
 */
import express from 'express';
import { Sentinel } from '@sentinel-ai/sdk';

const sentinel = Sentinel.init({
  serviceName: 'example-api',
  enabled: process.env.SENTINEL_ENABLED === 'true',
  onDiagnostic: (message) => console.warn(`[sentinel] ${message}`), // never prints the key
});

const app = express();
app.use(Sentinel.middleware()); // method, route, status, duration: never bodies, cookies or auth headers

app.get('/health', (_req, res) => res.json({ ok: true })); // excluded by default
app.get('/api/items/:id', (req, res) => res.json({ id: req.params.id }));
app.get('/api/boom', () => {
  throw Object.assign(new Error('example failure'), { status: 500 });
});

app.use(Sentinel.errorHandler()); // records the error class, then passes the error on
app.use((err, _req, res, _next) => res.status(err.status ?? 500).json({ error: 'failed' }));

const server = app.listen(3100, () => console.log('example-api on http://127.0.0.1:3100', sentinel.status().state));

for (const sig of ['SIGINT', 'SIGTERM']) {
  process.once(sig, async () => {
    server.close();
    await Sentinel.shutdown(); // final flush, bounded by requestTimeoutMs
    process.exit(0);
  });
}
