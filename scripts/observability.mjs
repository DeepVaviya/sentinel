import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { randomBytes } from 'node:crypto';
import { parse } from 'dotenv';
const dir = 'infrastructure/observability/';
const shop = existsSync('shopsphere/.env') ? parse(readFileSync('shopsphere/.env')) : {};
const project = shop.SENTINEL_PROJECT_ID;
const file = dir + '.env.project';
if (process.argv[2] === 'setup') {
  if (
    !project ||
    !/^[a-f0-9]{24}$/.test(project) ||
    !shop.SENTINEL_API_KEY ||
    shop.SENTINEL_ENABLED !== 'true'
  )
    throw Error('Complete the ShopSphere Sentinel SDK connection first.');
  if (existsSync(file) && readFileSync(file, 'utf8').trim() !== project)
    throw Error('This stack is already bound to a different project. Use a separate stack and data store.');
  if (!existsSync(file)) writeFileSync(file, project + '\n', { flag: 'wx' });
  if (!existsSync(dir + '.env'))
    writeFileSync(
      dir + '.env',
      'OBS_GRAFANA_USER=admin\nOBS_GRAFANA_PASSWORD=' +
        randomBytes(24).toString('base64url') +
        '\nOBS_TRACE_LIMIT=5000\nOBS_RETENTION=7d\nOBS_BATCH_TIMEOUT=2s\n',
      { flag: 'wx', mode: 0o600 },
    );
  console.log(
    'Project bound. Grafana login is in infrastructure/observability/.env. Existing values preserved.',
  );
} else {
  const check = async (name, port, path, inspect, headers = {}) => {
    try {
      const res = await fetch('http://127.0.0.1:' + port + path, {
        headers,
        redirect: 'error',
        signal: AbortSignal.timeout(4000),
      });
      if (!res.ok) throw Error('HTTP ' + res.status);
      const message = inspect ? inspect(await res.text()) : 'ready';
      console.log(name, '·', message);
    } catch {
      process.exitCode = 1;
      console.error(name, '· unavailable or invalid response');
    }
  };
  const prom = (q) => '/api/v1/query?' + new URLSearchParams({ query: q });
  const now = Date.now();
  await Promise.all([
    check('Collector', 13133, '/'),
    check('Prometheus', 9090, '/-/ready'),
    check('Grafana', 3001, '/api/health', (t) => {
      const state = JSON.parse(t).database;
      if (state !== 'ok') process.exitCode = 1;
      return state;
    }),
    check('Scrapes', 9090, '/api/v1/targets?state=active', (t) => {
      const rows = JSON.parse(t).data.activeTargets;
      if (rows.length < 3 || rows.some((r) => r.health !== 'up')) process.exitCode = 1;
      return rows.map((a) => a.labels.job + ' ' + a.health).join(', ') || 'none';
    }),
    check('Metrics', 9090, prom('time() - max by(service)(shop_last_sample_seconds)'), (t) => {
      const samples = JSON.parse(t).data.result;
      if (!samples.length || samples.some((x) => +x.value[1] > 100)) process.exitCode = 1;
      return (
        samples.map((x) => x.metric.service + ' ' + Math.round(x.value[1]) + 's ago').join(', ') ||
        'no samples'
      );
    }),
    check(
      'Jaeger',
      16686,
      '/api/v3/services',
      (t) => (JSON.parse(t).services ?? []).join(', ') || 'no services observed',
    ),
    check(
      'Gateway traces',
      16686,
      '/api/v3/traces?' +
        new URLSearchParams({
          'query.serviceName': 'shopsphere-gateway',
          'query.startTimeMin': new Date(now - 900000).toISOString(),
          'query.startTimeMax': new Date(now).toISOString(),
          'query.searchDepth': '5',
        }),
      (t) =>
        t.includes('resourceSpans') && t.includes('spanId')
          ? 'received in last 15m'
          : 'none in last 15m · generate traffic and check sampling',
    ),
    check(
      'SDK services',
      4000,
      '/api/v1/telemetry/verify',
      (t) => {
        const data = JSON.parse(t).data;
        if (data.project.id !== readFileSync(file, 'utf8').trim()) throw Error('Project mismatch');
        return (
          data.services
            .map((s) => s.name + ' ' + s.status + ' · ' + (s.lastTelemetryAt ?? 'no samples'))
            .join('\n') || 'no registrations'
        );
      },
      { Authorization: 'Bearer ' + (shop.SENTINEL_API_KEY ?? '') },
    ),
  ]);
}
