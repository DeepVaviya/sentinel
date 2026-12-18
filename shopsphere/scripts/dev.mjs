#!/usr/bin/env node
// Starts every ShopSphere process (and, with --with-sentinel, Sentinel AI too) in one terminal with
// labelled output. Generates a per-run internal token when none is configured. Ctrl+C stops everything.
import { execSync } from 'node:child_process';
import { randomBytes } from 'node:crypto';
import { existsSync, readFileSync } from 'node:fs';
import net from 'node:net';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { concurrently } from 'concurrently';

const here = dirname(fileURLToPath(import.meta.url));
const shopRoot = join(here, '..');
const repoRoot = join(shopRoot, '..');
const withSentinel = process.argv.includes('--with-sentinel');

function readEnvFile(file) {
  if (!existsSync(file)) return {};
  const out = {};
  for (const line of readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/);
    if (m && m[2] !== '') out[m[1]] = m[2].replace(/^["']|["']$/g, '');
  }
  return out;
}

const fileEnv = readEnvFile(join(shopRoot, '.env'));
const get = (k, d) => process.env[k] || fileEnv[k] || d;

const env = {};
if (!get('SHOP_INTERNAL_TOKEN')) env.SHOP_INTERNAL_TOKEN = randomBytes(32).toString('base64url');
if (!get('SHOP_CSRF_SECRET')) env.SHOP_CSRF_SECRET = randomBytes(32).toString('base64url');

function portInUse(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const s = net.createServer();
    s.once('error', () => resolve(true));
    s.once('listening', () => s.close(() => resolve(false)));
    s.listen(port, host);
  });
}
function reachable(port, host = '127.0.0.1') {
  return new Promise((resolve) => {
    const sock = net.connect({ port, host });
    sock.setTimeout(800);
    sock.once('connect', () => (sock.destroy(), resolve(true)));
    sock.once('error', () => resolve(false));
    sock.once('timeout', () => (sock.destroy(), resolve(false)));
  });
}

const services = [
  { name: 'auth', ws: '@shopsphere/auth-service', port: Number(get('AUTH_SERVICE_PORT', 5001)), color: 'blue' },
  { name: 'product', ws: '@shopsphere/product-service', port: Number(get('PRODUCT_SERVICE_PORT', 5002)), color: 'green' },
  { name: 'cart', ws: '@shopsphere/cart-service', port: Number(get('CART_SERVICE_PORT', 5003)), color: 'yellow' },
  { name: 'order', ws: '@shopsphere/order-service', port: Number(get('ORDER_SERVICE_PORT', 5004)), color: 'magenta' },
  { name: 'payment', ws: '@shopsphere/payment-service', port: Number(get('PAYMENT_SERVICE_PORT', 5005)), color: 'cyan' },
  { name: 'workers', ws: '@shopsphere/workers', port: Number(get('WORKERS_PORT', 5006)), color: 'gray' },
  { name: 'gateway', ws: '@shopsphere/gateway', port: Number(get('GATEWAY_PORT', 5000)), color: 'white' },
  { name: 'shop-web', ws: '@shopsphere/frontend', port: 5174, color: 'redBright' },
];
const sentinel = [
  { name: 'sentinel-api', ws: 'backend', port: 4000, color: 'cyanBright' },
  { name: 'sentinel-web', ws: 'frontend', port: 5173, color: 'magentaBright' },
];
const all = withSentinel ? [...sentinel, ...services] : services;

const busy = [];
for (const s of all) if (await portInUse(s.port)) busy.push(`${s.name} (${s.port})`);
if (busy.length) {
  console.error(`\nThese ports are already in use: ${busy.join(', ')}.\nStop the other process (or a previous dev run) and try again.\n`);
  process.exit(1);
}

const mongoPort = Number((get('SHOP_MONGO_URI', 'mongodb://127.0.0.1:27019').match(/:(\d+)/) ?? [])[1] ?? 27019);
const redisPort = Number((get('SHOP_REDIS_URL', 'redis://127.0.0.1:6380').match(/:(\d+)(\/|$)/) ?? [])[1] ?? 6380);
const [mongoUp, redisUp] = await Promise.all([reachable(mongoPort), reachable(redisPort)]);
if (!mongoUp || !redisUp) {
  console.warn(
    `\n[shop:dev] ${!mongoUp ? `MongoDB (${mongoPort}) ` : ''}${!redisUp ? `Redis (${redisPort}) ` : ''}not reachable.` +
      '\n[shop:dev] Run `npm run shop:db:up` first. Services start anyway and keep retrying.\n',
  );
}

// The services import the Sentinel SDK from its build output; build it once if needed (a few seconds).
if (!existsSync(join(repoRoot, 'packages', 'monitoring-sdk', 'dist', 'index.js'))) {
  console.log('[shop:dev] Building the Sentinel SDK (packages/monitoring-sdk) ...');
  execSync('npm run sdk:build', { cwd: repoRoot, stdio: 'inherit' });
}
const monitoring = get('SENTINEL_ENABLED', 'false') === 'true' && get('SENTINEL_API_KEY', '') !== '';
console.log(
  monitoring
    ? `[shop:dev] Sentinel monitoring ON -> ${get('SENTINEL_ENDPOINT', 'http://127.0.0.1:4000')} (key loaded from shopsphere/.env, not printed)`
    : '[shop:dev] Sentinel monitoring OFF (run `npm run monitor:setup` to connect ShopSphere to Sentinel)',
);

console.log(`\nStarting ${withSentinel ? 'Sentinel AI + ' : ''}ShopSphere. Storefront: http://localhost:5174  Gateway: http://127.0.0.1:${get('GATEWAY_PORT', 5000)}`);
if (env.SHOP_INTERNAL_TOKEN) console.log('Generated a per-run internal service token (set SHOP_INTERNAL_TOKEN in shopsphere/.env to fix one).');
console.log('Press Ctrl+C to stop everything.\n');

const { result } = concurrently(
  all.map((s) => ({ name: s.name, command: `npm run dev --workspace ${s.ws}`, prefixColor: s.color, env, cwd: repoRoot })),
  { prefix: 'name', killOthersOn: ['failure'], restartTries: 0, padPrefix: true },
);
result.then(
  () => process.exit(0),
  () => process.exit(1),
);
