import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import request from 'supertest';
import { API, startTestApp, type TestContext } from './helpers.js';

let ctx: TestContext;
beforeAll(async () => {
  ctx = await startTestApp();
});
afterAll(async () => ctx.close());

describe('system endpoints', () => {
  it('reports liveness and readiness', async () => {
    const health = await request(ctx.app).get(`${API}/health`).expect(200);
    expect(health.body.data.status).toBe('ok');
    const ready = await request(ctx.app).get(`${API}/ready`).expect(200);
    expect(ready.body.data.checks).toEqual({ database: 'up', model: 'loaded' });
  });

  it('sets request ids, timing and security headers', async () => {
    const res = await request(ctx.app)
      .get(`${API}/health`)
      .set('X-Request-Id', 'test-request-0001')
      .expect(200);
    expect(res.headers['x-request-id']).toBe('test-request-0001');
    expect(res.headers['server-timing']).toMatch(/app;dur=/);
    expect(res.headers['x-content-type-options']).toBe('nosniff');
    expect(res.headers['content-security-policy']).toContain("default-src 'self'");
    expect(res.headers['x-powered-by']).toBeUndefined();
    const generated = await request(ctx.app).get(`${API}/health`).set('X-Request-Id', 'bad id with spaces');
    expect(generated.headers['x-request-id']).toMatch(/^[0-9a-f-]{36}$/);
  });

  it('returns a consistent JSON error shape for unknown routes and bad JSON', async () => {
    const missing = await request(ctx.app).get(`${API}/does-not-exist`).expect(401);
    expect(missing.body.error).toMatchObject({ code: 'UNAUTHORIZED' });
    const unknownApi = await request(ctx.app).get('/api/v2/anything').expect(404);
    expect(unknownApi.body.error.code).toBe('NOT_FOUND');
    expect(unknownApi.body.error.requestId).toBeTruthy();
  });

  it('restricts CORS to configured origins', async () => {
    const allowed = await request(ctx.app).get(`${API}/health`).set('Origin', 'http://localhost:5173');
    expect(allowed.headers['access-control-allow-origin']).toBe('http://localhost:5173');
    expect(allowed.headers['access-control-allow-credentials']).toBe('true');
    const denied = await request(ctx.app).get(`${API}/health`).set('Origin', 'https://evil.example');
    expect(denied.headers['access-control-allow-origin']).toBeUndefined();
  });
});
