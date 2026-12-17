import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { SERVICE_NAMES, SHOP_VERSION } from '@shopsphere/shared';
import { memoryLogger, newShopper, seedCatalog, startStack, type Stack } from './harness.js';

let stack: Stack;
const productLogs = memoryLogger('shopsphere-product-service');
const gatewayLogs = memoryLogger('shopsphere-gateway');

beforeAll(async () => {
  stack = await startStack({ loggers: { product: productLogs.logger, gateway: gatewayLogs.logger } });
});
afterAll(async () => stack?.close());

describe('health, readiness and metrics', () => {
  it('every service reports its name and version on /health and is ready', async () => {
    for (const name of ['auth', 'product', 'cart', 'order', 'payment', 'workers'] as const) {
      const base = `http://127.0.0.1:${stack.ports[name]}`;
      const health = await request(base).get('/health');
      expect(health.status).toBe(200);
      expect(health.body).toMatchObject({ service: SERVICE_NAMES[name], version: SHOP_VERSION, status: 'ok' });
      const ready = await request(base).get('/ready');
      expect(ready.status, `${name} ready: ${JSON.stringify(ready.body)}`).toBe(200);
      expect(ready.body.checks.mongodb.ok).toBe(true);
    }
  });

  it('the gateway readiness aggregates every downstream service', async () => {
    const r = await request(stack.gatewayUrl).get('/ready');
    expect(r.status).toBe(200);
    expect(Object.keys(r.body.checks).sort()).toEqual(['auth', 'cart', 'order', 'payment', 'product', 'workers']);
  });

  it('exposes measured request, database and cache metrics', async () => {
    await seedCatalog(stack, [{ name: 'Metric Probe' }]);
    await request(stack.gatewayUrl).get('/api/products');
    await request(stack.gatewayUrl).get('/api/products');
    const m = await request(`http://127.0.0.1:${stack.ports.product}`).get('/metrics');
    expect(m.status).toBe(200);
    expect(m.body.service).toBe(SERVICE_NAMES.product);
    const names = new Set(m.body.durations.map((d: { name: string }) => d.name));
    expect(names.has('http_request_duration_ms')).toBe(true);
    expect(names.has('db_operation_duration_ms')).toBe(true);
    const hits = m.body.counters.filter((c: { name: string; labels: { result: string } }) => c.name === 'cache_requests_total' && c.labels.result === 'hit');
    expect(hits.length).toBeGreaterThan(0);
    expect(m.body.process.eventLoopDelayMs).toBeDefined();
  });

  it('services reject calls that do not come through the gateway', async () => {
    const r = await request(`http://127.0.0.1:${stack.ports.order}`).get('/orders');
    expect(r.status).toBe(401);
    expect(r.body.error.code).toBe('INTERNAL_AUTH_REQUIRED');
  });
});

describe('correlation and structured logs', () => {
  it('propagates the correlation id from the gateway to downstream services', async () => {
    const correlationId = 'test-corr-1234567890';
    const r = await request(stack.gatewayUrl).get('/api/categories').set('x-correlation-id', correlationId);
    expect(r.status).toBe(200);
    expect(r.headers['x-correlation-id']).toBe(correlationId);
    const downstream = productLogs.lines.find((l) => l.event === 'http_request' && l.correlationId === correlationId);
    expect(downstream).toBeDefined();
    expect(downstream).toMatchObject({ route: '/categories', status: 200, service: 'shopsphere-product-service' });
    expect(typeof downstream!.durationMs).toBe('number');
    expect(downstream!.parentRequestId).toBeTruthy();
    const edge = gatewayLogs.lines.find((l) => l.event === 'http_request' && l.correlationId === correlationId);
    expect(edge).toMatchObject({ upstream: 'product', route: '/api/categories/*' });
  });

  it('never writes passwords, tokens or emails into logs', async () => {
    const shopper = await newShopper(stack);
    expect(shopper.user).toBeTruthy();
    const all = JSON.stringify([...productLogs.lines, ...gatewayLogs.lines]);
    expect(all).not.toContain('secret123');
    expect(all).not.toContain(shopper.user!.email);
    expect(all).not.toContain('shopsphere_session=');
  });
});

describe('dependency failures', () => {
  it('returns a classified 503 when a service is down, and recovers when it is back', async () => {
    const shopper = await newShopper(stack);
    await stack.stopService('cart');
    const down = await shopper.get('/api/cart');
    expect(down.status).toBe(503);
    expect(down.body.error.code).toBe('DEPENDENCY_UNAVAILABLE');
    const ready = await request(stack.gatewayUrl).get('/ready');
    expect(ready.status).toBe(503);
    expect(ready.body.checks.cart.ok).toBe(false);
    await stack.restartService('cart');
    expect((await shopper.get('/api/cart')).status).toBe(200);
  });
});
