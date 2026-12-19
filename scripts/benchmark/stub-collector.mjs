/**
 * Local stub of the Sentinel ingestion API for the benchmark. Runs in its own process so that decoding
 * batches never competes with the load generator or the target. Behaviour (BENCH_COLLECTOR_MODE):
 * ok | 503 | slow (replies after 3 s). Talks to the parent over IPC: 'stats' → stats, 'stop' → exit.
 */
import { parentPort } from 'node:worker_threads';
if (parentPort) {
  process.send = (m) => parentPort.postMessage(m);
  parentPort.on('message', (m) => process.emit('message', m));
}
import http from 'node:http';
import { gunzipSync } from 'node:zlib';

const behaviour = process.env.BENCH_COLLECTOR_MODE ?? 'ok';
const stats = { batches: 0, events: 0, heartbeats: 0, requests: 0, bytes: 0 };
const server = http.createServer((req, res) => {
  const chunks = [];
  req.on('data', (c) => chunks.push(c));
  req.on('end', () => {
    stats.requests++;
    const raw = Buffer.concat(chunks);
    stats.bytes += raw.length;
    if (behaviour === '503') return void res.writeHead(503).end('{"error":{"message":"unavailable"}}');
    const reply = () => {
      try {
        const body = JSON.parse(
          (req.headers['content-encoding'] === 'gzip' ? gunzipSync(raw) : raw).toString(),
        );
        if (req.url.endsWith('/batch')) {
          stats.batches++;
          stats.events += body.events.length;
        } else if (req.url.endsWith('/heartbeat')) stats.heartbeats++;
      } catch {
        /* ignore */
      }
      res.writeHead(202, { 'content-type': 'application/json' }).end('{"data":{"ok":true}}');
    };
    if (behaviour === 'slow') setTimeout(reply, 3000);
    else reply();
  });
});
server.listen(0, '127.0.0.1', () => process.send({ port: server.address().port }));
process.on('message', (m) => {
  if (m === 'stats') process.send({ stats });
  if (m === 'stop') {
    server.closeAllConnections();
    server.close(() => process.exit(0));
  }
});
