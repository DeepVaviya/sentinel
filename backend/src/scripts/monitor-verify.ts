/**
 * Checks the Sentinel <-> ShopSphere monitoring connection without printing secrets.
 *
 *   npm run monitor:verify
 *
 * Sentinel availability, Sentinel database, ShopSphere SENTINEL_* configuration, key validity,
 * registered services, heartbeat age and recent telemetry. Exit code 1 when a check fails.
 */
import { join } from 'node:path';
import mongoose from 'mongoose';
import type { IntegrationVerifyDTO } from '@sentinel/shared';
import { env } from '../config/env.js';
import { REPO_ROOT } from '../config/paths.js';
import { readEnvFile } from './env-file.js';

const EXPECTED = ['gateway', 'auth-service', 'product-service', 'cart-service', 'order-service', 'payment-service', 'workers'].map((n) => `shopsphere-${n}`);
let failures = 0;
let warnings = 0;
const ok = (m: string) => console.log(`  ✔ ${m}`);
const warn = (m: string) => (warnings++, console.log(`  ! ${m}`));
const bad = (m: string) => (failures++, console.log(`  ✖ ${m}`));
const age = (iso: string | null) => (iso ? Math.round((Date.now() - Date.parse(iso)) / 1000) : null);

async function getJson<T>(url: string, init: RequestInit = {}): Promise<{ status: number; body: T | null }> {
  const res = await fetch(url, { ...init, signal: AbortSignal.timeout(4000) });
  const text = await res.text();
  try {
    return { status: res.status, body: JSON.parse(text) as T };
  } catch {
    return { status: res.status, body: null };
  }
}

async function main() {
  const shop = readEnvFile(join(REPO_ROOT, 'shopsphere', '.env'));
  const endpoint = (shop.SENTINEL_ENDPOINT || `http://127.0.0.1:${env.port}`).replace(/\/+$/, '');

  console.log('\nShopSphere configuration (shopsphere/.env)');
  if (!Object.keys(shop).length) bad('shopsphere/.env not found. Run npm run monitor:setup');
  if (shop.SENTINEL_ENABLED !== 'true') bad(`SENTINEL_ENABLED is "${shop.SENTINEL_ENABLED ?? ''}" (must be true)`);
  else ok('SENTINEL_ENABLED=true');
  if (!/^[a-f0-9]{24}$/i.test(shop.SENTINEL_PROJECT_ID ?? '')) bad('SENTINEL_PROJECT_ID missing or invalid');
  else ok(`SENTINEL_PROJECT_ID=${shop.SENTINEL_PROJECT_ID}`);
  const key = shop.SENTINEL_API_KEY ?? '';
  if (!/^snt_[a-f0-9]{12}_[A-Za-z0-9_-]{32}$/.test(key)) bad('SENTINEL_API_KEY missing or malformed');
  else ok(`SENTINEL_API_KEY=snt_${key.slice(4, 16)}_•••• (present)`);
  ok(`SENTINEL_ENDPOINT=${endpoint}`);

  console.log('\nSentinel API');
  try {
    const health = await getJson<{ data: { version: string } }>(`${endpoint}/api/v1/health`);
    if (health.status === 200) ok(`reachable (version ${health.body?.data.version})`);
    else bad(`health returned HTTP ${health.status}`);
    const ready = await getJson<{ data: { status: string; checks: Record<string, string> } }>(`${endpoint}/api/v1/ready`);
    if (ready.status === 200) ok('ready (database up, model loaded)');
    else warn(`not ready: ${JSON.stringify(ready.body?.data.checks ?? {})}`);
  } catch (err) {
    bad(`not reachable at ${endpoint} (${(err as Error).message}). Start it with npm run dev or npm run dev:all`);
  }

  console.log('\nSentinel database');
  try {
    await mongoose.connect(env.mongodbUri, { serverSelectionTimeoutMS: 3000 });
    ok('MongoDB reachable');
    await mongoose.disconnect();
  } catch (err) {
    bad(`MongoDB not reachable (${(err as Error).message}). Start it with npm run db:up`);
  }

  console.log('\nIngestion key and telemetry');
  if (!key) {
    bad('skipped: no key');
  } else {
    try {
      const r = await getJson<{ data: IntegrationVerifyDTO; error?: { code: string; message: string } }>(`${endpoint}/api/v1/telemetry/verify`, {
        headers: { authorization: `Bearer ${key}` },
      });
      if (r.status !== 200 || !r.body?.data) {
        bad(`key rejected: HTTP ${r.status} ${r.body?.error?.code ?? ''}. Run npm run monitor:setup -- --rotate`);
      } else {
        const d = r.body.data;
        ok(`key "${d.key.name}" (${d.key.masked}) is valid for project "${d.project.name}"`);
        if (d.project.id !== shop.SENTINEL_PROJECT_ID) bad('SENTINEL_PROJECT_ID does not match the key\'s project');
        if (!d.services.length) warn('no services registered yet. Start ShopSphere (npm run shop:dev) and wait ~15 s');
        const names = new Set(d.services.map((s) => s.name));
        for (const s of d.services) {
          const hb = age(s.lastHeartbeatAt);
          const tel = age(s.lastTelemetryAt);
          const line = `${s.name.padEnd(16)} ${s.status.padEnd(9)} heartbeat ${hb === null ? 'never' : `${hb}s ago`}, telemetry ${tel === null ? 'never' : `${tel}s ago`}, ${s.instances} instance(s)`;
          if (s.status === 'OFFLINE' || hb === null || hb > 60) warn(line);
          else ok(line);
        }
        const missing = EXPECTED.filter((n) => !names.has(n));
        if (d.services.length && missing.length) warn(`not registered: ${missing.join(', ')}`);
      }
    } catch (err) {
      bad(`verify call failed (${(err as Error).message})`);
    }
  }

  console.log(`\n${failures ? `✖ ${failures} check(s) failed` : '✔ All required checks passed'}${warnings ? `, ${warnings} warning(s)` : ''}\n`);
  process.exit(failures ? 1 : 0);
}

void main();
