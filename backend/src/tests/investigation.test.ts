import { it, expect } from 'vitest';
import { LiveIncident, MetricRollup, RequestSpan, TelemetryError } from '../models/index.js';
import { forecast, rankServices } from '../services/live/incident-dashboard.js';
import { checkoutCounts, explainRanking, failureLinks } from '../services/live/investigation.js';
import { API, registerUser, createProject, startTestApp } from './helpers.js';
import type { LiveIncidentDTO, InvestigationDTO } from '@sentinel/shared';

it('projects only a recent, well sampled, consecutive rise below the threshold', () => {
  expect(forecast([60, 70, 80, 95], 100)?.warning).toBe(true);
  for (const values of [
    [50, 60, 70],
    [70, 80, 79, 94],
    [20, 40, 60, 70],
    [70, 80, 90, 100],
    [70, 80, NaN, 94],
  ])
    expect(forecast(values, 100)).toBeNull();
  const now = 600000;
  const rows = [60, 70, 80, 95].map((v, k) => ({
    bucket: new Date(now - (4 - k) * 60000),
    service: 'catalog',
    c: 100,
    v: { s5: v },
  }));
  const report = rankServices(rows, 'errors', '5m', now);
  expect(report.rows[0]).toMatchObject({ value: 76.25, count: 400 });
  expect(
    rankServices([...rows, { ...rows[0]!, bucket: new Date(now) }], 'requests', '5m', now).rows[0]?.value,
  ).toBe(400);
  const cpu = [0.55, 0.72, 0.87, 0.99].map((v, k) => ({
    ...rows[k]!,
    v: { cpu: 3 * v * rankServices([], 'cpu', '5m', now).threshold!, n: 3 },
  }));
  expect(rankServices(cpu, 'cpu', '5m', now).outlook[0]?.warning).toBe(true);
  expect(rankServices(cpu.slice(1), 'cpu', '5m', now).outlook).toEqual([]);
  expect(rankServices(cpu, 'cpu', '5m', now, false).outlook).toEqual([]);
  cpu[1]!.v.n = 1;
  expect(rankServices(cpu, 'cpu', '5m', now).outlook).toEqual([]);
  expect(rankServices(rows, 'p95', '5m', now).rows).toEqual([]);
});

it('deduplicates sampled checkout journeys and excludes unrelated endpoints and client errors', () => {
  const span = {
    service: 'shopsphere-gateway',
    ts: new Date(),
    name: 'POST /api/orders/checkout',
    status: 503,
    outcome: 'error',
    correlationId: 'a',
  };
  expect(
    checkoutCounts([
      span,
      { ...span, service: 'shopsphere-order-service', name: '/orders/checkout' },
      { ...span, name: '/orders/:id/retry-payment', status: 409, correlationId: 'b' },
      { ...span, name: '/products', correlationId: 'c' },
    ]),
  ).toEqual({ observed: 2, failed: 1 });
  expect(checkoutCounts([])).toEqual({ observed: null, failed: null });
  const parent = { ...span, requestId: 'a1' };
  const child = { ...span, service: 'shopsphere-order-service', parentRequestId: 'a1' };
  expect(failureLinks([parent, child, child])).toMatchObject([
    { caller: parent.service, service: child.service, kind: 'link' },
  ]);
  expect(failureLinks([parent, { ...child, correlationId: 'other' }])).toEqual([]);
  expect(failureLinks([parent, parent, child])).toEqual([]);
  expect(
    explainRanking({
      ruleLabel: 'CPU',
      unit: '%',
      threshold: 80,
      peakValue: 95,
      analysis: { traceCount: 0, causes: [], assessment: { label: 'Healthy' } },
    } as unknown as LiveIncidentDTO).map((s) => s.type),
  ).toEqual(['support', 'limit', 'conflict']);
});

it('investigates one live project and environment, including prior evidence without exposing IDs from requests', async () => {
  const ctx = await startTestApp();
  try {
    const owner = await registerUser(ctx.app),
      other = await registerUser(ctx.app);
    const project = await createProject(owner, 'Test shop'),
      foreign = await createProject(owner, 'Second project');
    const now = Date.now(),
      openedAt = new Date(now - 30000),
      resolvedAt = new Date(now - 5000);
    const base = {
      project: project.id,
      organization: owner.organizationId,
      environment: 'development',
      service: 'shopsphere-order-service',
    };
    const fields = {
      ...base,
      openedAt,
      resolvedAt,
      rule: 'slow_api',
      status: 'resolved',
      threshold: 500,
      unit: 'ms',
      lastValue: 30,
      peakValue: 600,
      dedupeKey: 'test',
      title: 'Latency',
      severity: 'warning',
    } as const;
    const i = await LiveIncident.create(fields);
    const earlier = { ...fields, openedAt: new Date(now - 1000000), resolvedAt: new Date(now - 900000) };
    await LiveIncident.create([
      earlier,
      { ...earlier, environment: 'test' },
      { ...earlier, project: foreign.id },
      { ...fields, service: 'gateway' },
    ]);
    const span = {
      ...base,
      kind: 'http',
      status: 503,
      outcome: 'error',
      correlationId: 'private-correlation',
      eventId: 'abc1',
      name: '/orders/checkout',
      ts: openedAt,
      expireAt: new Date(now + 600000),
      durationMs: 190,
    } as const;
    await RequestSpan.create([
      span,
      { ...span, eventId: 'abc2', environment: 'production', correlationId: 'other' },
    ]);
    await TelemetryError.create({
      ...base,
      service: 'shopsphere-payment-service',
      instanceId: 'test',
      kind: 'log',
      message: 'ShopSphere simulated payment timeout',
      eventId: 'm1',
      ts: openedAt,
      expireAt: span.expireAt,
      fingerprint: 'x',
    });
    const bucket = new Date(Math.floor(now / 60000) * 60000 - 60000);
    const row = {
      ...base,
      bucket,
      res: '1m',
      kind: 'http',
      key: '_total',
      expireAt: span.expireAt,
      c: 20,
      v: { s5: 2 },
    } as const;
    await MetricRollup.create([
      row,
      { ...row, environment: 'production', c: 300 },
      { ...row, project: foreign.id, c: 600 },
    ]);
    const path = API + '/monitoring/incidents/' + i._id.toString() + '/';
    for (const route of ['investigation', 'dashboard']) {
      await other.agent
        .get(path + route)
        .query({ projectId: project.id, ...(route === 'dashboard' ? { metric: 'errors' } : {}) })
        .expect(404);
      await owner.agent
        .get(path + route)
        .query({ projectId: foreign.id, ...(route === 'dashboard' ? { metric: 'errors' } : {}) })
        .expect(404);
    }
    const res = await owner.agent
      .get(path + 'investigation')
      .query({ projectId: project.id })
      .expect(200);
    const data = res.body.data as InvestigationDTO;
    expect(data.prior).toHaveLength(1);
    expect(data.related).toHaveLength(1);
    expect(data.events.at(-1)?.kind).toBe('resolved');
    expect(data.events.map((e) => e.ts)).toEqual(data.events.map((e) => e.ts).sort());
    expect(data.impact).toMatchObject({ observed: 1, failed: 1, payments: 1, timeouts: 1 });
    expect(JSON.stringify(data)).not.toContain('private-correlation');
    expect(res.headers['cache-control']).toBe('no-store');
    const chart = await owner.agent
      .get(path + 'dashboard')
      .query({ projectId: project.id, metric: 'errors', range: '1h' })
      .expect(200);
    expect(chart.body.data.rows).toEqual([{ service: base.service, value: 10, count: 20 }]);
    await owner.agent
      .get(path + 'dashboard')
      .query({ projectId: project.id, metric: 'arbitrary' })
      .expect(400);
  } finally {
    await ctx.close();
  }
}, 40000);
