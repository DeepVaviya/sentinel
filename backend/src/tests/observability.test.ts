import { afterEach, expect, it, vi } from 'vitest';
import { budget, queries, deliveryHealth } from '../services/observability/metrics.js';
import { analyze, dependencies, parseTraces } from '../services/observability/traces.js';
import { search, metrics } from '../services/observability/client.js';
import { permitted } from '../services/observability/access.js';
import {
  Observer,
  observer,
  traceFields,
  jobTrace,
  validParent,
  type Runtime,
} from '../../../shopsphere/shared/src/server/observability.js';
import { newContext, runWithContext } from '../../../shopsphere/shared/src/server/context.js';
import { enqueue, type Queues } from '../../../shopsphere/shared/src/server/queues.js';
import {
  ServiceClient,
  type ServiceClientOptions,
} from '../../../shopsphere/shared/src/server/service-client.js';
import { computeTotals, priceSnapshot } from '../../../shopsphere/shared/src/money.js';
const traceId = 'b'.repeat(32),
  parent = '00-' + traceId + '-aaaaaaaaaaaaaaaa-01';
function fake() {
  let seq = 0;
  const finish = vi.fn();
  const start = vi.fn<Runtime['start']>((_n, _k, _a, h) => ({
    header: '00-' + (h?.slice(3, 35) ?? traceId) + '-' + (++seq).toString(16).padStart(16, '0') + '-01',
    finish,
  }));
  return { start, record: vi.fn(), finish, close: vi.fn(async () => {}) };
}
afterEach(async () => {
  await observer.close();
  vi.unstubAllGlobals();
});
it('validates W3C IDs independently from shop correlation IDs', () => {
  expect(validParent(parent)).toBe(parent);
  for (const h of [
    'checkout-corr-123',
    parent.replace(traceId, '0'.repeat(32)),
    parent.replace('a'.repeat(16), '0'.repeat(16)),
    parent + 'extra',
  ])
    expect(validParent(h)).toBeUndefined();
});
it('isolates concurrent requests, preserving parent spans across awaits', async () => {
  const f = fake(),
    o = new Observer(f);
  await Promise.all(
    ['b', 'c'].map(async (c) => {
      const root = o.span('GET', 1, {}, parent.replace(traceId, c.repeat(32)))!;
      await root.run(async () => {
        await Promise.resolve();
        expect(traceFields().traceId).toBe(c.repeat(32));
        o.span('find', 2);
        expect(f.start.mock.calls.at(-1)?.[3]).toBe(root.header);
      });
    }),
  );
  expect(traceFields()).toEqual({});
});
it('propagates only opaque context through the real BullMQ enqueue helper and records retries', async () => {
  const f = fake(),
    o = new Observer(f),
    ctx = newContext({ correlationId: 'checkout-corr-123' });
  const add = vi.fn(async (_q: string, _data: Record<string, string>, _opts: unknown) => {});
  const root = o.span('checkout', 1)!;
  await root.run(() =>
    runWithContext(ctx, () =>
      enqueue({ 'order-status': { add } } as unknown as Queues, 'order-status', 'deliver-1', {
        orderId: '1',
        to: 'DELIVERED',
      }),
    ),
  );
  const args = add.mock.calls[0]!;
  expect(args[1]).toEqual({
    orderId: '1',
    to: 'DELIVERED',
    correlationId: ctx.correlationId,
    parentRequestId: ctx.requestId,
    traceparent: root.header,
  });
  expect(args[2]).toMatchObject({ jobId: 'deliver-1' });
  await o.job('order-status', args[1].traceparent, ctx.correlationId, 2, async () =>
    expect(jobTrace().traceparent).not.toBe(root.header),
  );
  expect(f.start.mock.calls[1]?.slice(2, 4)).toEqual([
    expect.objectContaining({ 'job.attempt': 2, 'sentinel.correlation_id': ctx.correlationId }),
    root.header,
  ]);
});
it('injects a child into real ServiceClient fetch without recording paths or credentials', async () => {
  const f = fake();
  observer.init('test', '1', 'test', true, '', () => f);
  const fetch = vi.fn(async (_url: URL, _opts: RequestInit) => new Response('{}'));
  vi.stubGlobal('fetch', fetch);
  const client = new ServiceClient({
    target: 'cart',
    baseUrl: 'http://localhost',
    internalToken: 'test-secret',
    logger: { debug: vi.fn() },
    metrics: { inc: vi.fn(), observe: vi.fn() },
  } as unknown as ServiceClientOptions);
  await runWithContext(newContext({ correlationId: 'checkout-abc' }), () =>
    observer.span('http', 1)!.run(() => client.raw('GET', '/private/123')),
  );
  expect(fetch.mock.calls[0]![1].headers).toMatchObject({
    'x-correlation-id': 'checkout-abc',
    traceparent: f.start.mock.results[1]!.value.header,
  });
  expect(JSON.stringify(f.start.mock.calls)).not.toMatch(/private|test-secret/);
});
it('initializes once, ends once, and ignores rejected exporter cleanup', async () => {
  const f = fake(),
    load = vi.fn(() => f);
  f.close.mockRejectedValue(Error('offline'));
  const o = new Observer();
  for (let i = 0; i < 2; i++) o.init('test', '1', 'test', true, '', load);
  const s = o.span('request', 1)!;
  s.finish();
  s.finish();
  expect(load).toHaveBeenCalledTimes(1);
  expect(f.finish).toHaveBeenCalledTimes(1);
  await expect(o.close()).resolves.toBeUndefined();
});
it('does not change results or retry business operations when instrumentation is disabled or fails', async () => {
  const f = fake(),
    disabled = new Observer();
  disabled.init('s', '1', 'test', false, '', () => f);
  expect(disabled.span('x', 1)).toBeUndefined();
  f.start.mockImplementation(() => {
    throw Error('unavailable');
  });
  const fn = vi.fn(async () => 42);
  expect(await new Observer(f).job('test', undefined, 'corr', 1, fn)).toBe(42);
  expect(fn).toHaveBeenCalledTimes(1);
});
it('drops high cardinality labels and converts only durations to seconds', () => {
  const f = fake();
  new Observer(f).metric(
    'duration',
    'http_request_duration_ms',
    { route: '/orders/:id', email: 'someone', traceId, userId: '42', status: 200 },
    500,
  );
  expect(f.record).toHaveBeenCalledWith('duration', 'shop_http_request_duration_seconds', 0.5, {
    route: '/orders/:id',
    status: '200',
  });
});
const attribute = (key: string, stringValue: string) => ({ key, value: { stringValue } });
function packet(service: string, i: number, ms: number, db = false) {
  return JSON.stringify({
    result: {
      resourceSpans: [
        {
          resource: { attributes: [attribute('service.name', 'shopsphere-' + service)] },
          scopeSpans: [
            {
              spans: [
                {
                  traceId,
                  spanId: String(i).padStart(16, '0'),
                  parentSpanId: i === 1 ? '' : String(db ? 2 : 1).padStart(16, '0'),
                  name: db ? 'find' : 'GET',
                  startTimeUnixNano: '1000000',
                  endTimeUnixNano: String((1 + ms) * 1e6),
                  status: { code: i === 3 ? 2 : 0 },
                  attributes: [
                    attribute('password', 'secret'),
                    ...(db ? [attribute('db.system.name', 'mongodb')] : []),
                  ],
                },
              ],
            },
          ],
        },
      ],
    },
  });
}
const response = [
  packet('gateway', 1, 800),
  packet('cart-service', 2, 700),
  ...[3, 4, 5, 6, 7].map((i) => packet('cart-service', i, 200, true)),
].join('\n');
it('parses streamed Jaeger v3, deduplicates spans, ignores secrets and measures wall time', () => {
  const t = parseTraces(response + '\n' + packet('gateway', 1, 800))[0]!;
  expect(t.ms).toBe(800);
  expect(t.errors).toBe(1);
  expect(t.spans).toHaveLength(7);
  expect(JSON.stringify(t)).not.toContain('secret');
  expect(() => parseTraces('{"result":{"unexpected":1}}')).toThrow();
});
it('computes only observed directed calls and flags repeated operations', () => {
  const rows = parseTraces(response);
  expect(dependencies(rows)).toMatchObject([
    { from: 'shopsphere-gateway', to: 'shopsphere-cart-service', calls: 1 },
    { to: 'MongoDB', calls: 5, errors: 1, mean: 200 },
  ]);
  expect(analyze(rows).some((f) => f.observation.includes('N+1'))).toBe(true);
  expect(analyze(rows, 'shopsphere-gateway').some((f) => f.service !== 'shopsphere-gateway')).toBe(false);
  expect(analyze(rows, 'shopsphere-cart-service').length).toBeGreaterThan(0);
  expect(analyze(rows, 'shopsphere-payment-service')).toEqual([]);
  expect(dependencies([])).toEqual([]);
});
it('uses a bounded Jaeger time range and handles empty Prometheus data', async () => {
  const fetch = vi.fn(
    async (url: string) =>
      new Response(
        url.includes('/traces')
          ? response
          : JSON.stringify({ status: 'success', data: { resultType: 'vector', result: [] } }),
      ),
  );
  vi.stubGlobal('fetch', fetch);
  expect(await search({ since: 100, until: 200, service: 'shopsphere-gateway' })).toHaveLength(1);
  expect(fetch.mock.calls[0]![0]).toContain('query.searchDepth=40');
  expect((await metrics('5m', '', 0.5)).metrics.total).toBeNull();
});
it('allows only defined queries with reset-aware increases and merged histograms', () => {
  const q = queries('15m', 'shopsphere-gateway');
  expect(q.p99).toContain('sum by(le)(rate(');
  expect(q.total).toContain('increase(');
  expect(q.total).toContain('status!~"4.."');
  expect(() => queries('1m] or up')).toThrow();
  expect(() => queries('5m', 'bad"')).toThrow();
});
it('reports exhausted budgets and missing evidence honestly', () => {
  expect(budget('sli', 99, 1000, 980)).toMatchObject({ bad: 20, remaining: -10, burn: 2, compliance: 98 });
  expect(budget('sli', 99, 0, 0).total).toBeNull();
  expect(budget('sli', 99, 100, null).total).toBeNull();
});
it('denies a different project and organization before infrastructure access', async () => {
  const p = 'a'.repeat(24),
    member = vi.fn(async (id: string, org: string) => id === p && org === 'mine');
  expect(await permitted(p, 'mine', 'b'.repeat(24), member)).toBe(false);
  expect(member).not.toHaveBeenCalled();
  expect(await permitted(p, 'other', p, member)).toBe(false);
  expect(await permitted(p, 'mine', p, member)).toBe(true);
});
it('preserves checkout revalidation across price changes and the shipping threshold', () => {
  const quote = (unitPrice: number) => {
    const lines = [{ productId: 'p', quantity: 1, unitPrice, mrp: 1299 }];
    return priceSnapshot(lines, computeTotals(lines));
  };
  expect(quote(998)).not.toEqual(quote(999));
  expect(quote(998)).not.toEqual(quote(899));
});

it('uses one Prometheus instant for all SLO series including historical windows', async () => {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', async (url: string) => {
    requests.push(new URL(url));
    return Response.json({
      status: 'success',
      data: { resultType: 'vector', result: [{ value: [123, '49.836'] }] },
    });
  });
  const m = (await metrics('15m', '', 0.5, 123456)).metrics;
  expect(requests).toHaveLength(Object.keys(queries('15m')).length);
  expect(new Set(requests.map((u) => u.searchParams.get('time')))).toEqual(new Set(['123.456']));
  expect(budget('success', 99.9, m.total, m.success)).toMatchObject({ compliance: 100, bad: 0, burn: 0 });
});

it('normalizes machine rounding without masking inconsistent series or traffic gaps', () => {
  expect(budget('sli', 99, 0.3, 0.1 + 0.2)).toMatchObject({ good: 0.3, compliance: 100, bad: 0 });
  expect(budget('sli', 99, 49.836, 49.837).total).toBeNull();
  expect(budget('sli', 99, 100, 0)).toMatchObject({ remaining: -99, burn: 100, compliance: 0 });
  expect(budget('sli', 99, undefined, 0).total).toBeNull();
  expect(budget('sli', 99, 10, Number.NaN).total).toBeNull();
});

it('a recent Prometheus sample cannot hide an offline Collector', () => {
  expect(deliveryHealth(false, { lastSample: 199 }, 200000).status).toBe('OFFLINE');
  expect(deliveryHealth(true, { lastSample: 199 }, 200000).status).toBe('HEALTHY');
  expect(deliveryHealth(true, { lastSample: 199, exportFailures: 2 }, 200000).status).toBe('DEGRADED');
  expect(deliveryHealth(true, { lastSample: 1 }, 200000).status).toBe('UNKNOWN');
  expect(deliveryHealth(true, {}, 200000).status).toBe('UNKNOWN');
});
