import { Router } from 'express';
import { connection } from 'mongoose';
import { z } from 'zod';
import { liveQuerySchema, type ObservabilityData } from '@sentinel/shared';
import { orgContext, requirePermission } from '../middleware/auth.js';
import { Project, MonitoredService, TelemetryError, LiveIncident } from '../models/index.js';
import { parseInput } from '../utils/validation.js';
import { notFound, HttpError } from '../utils/http-error.js';
import { analyze, dependencies, servicePattern } from '../services/observability/traces.js';
import { binding, logEntry } from '../services/observability/evidence.js';
import { permitted } from '../services/observability/access.js';
import { metrics, search, registered, operations, readLocal } from '../services/observability/client.js';
import { windows, budget, metricHints } from '../services/observability/metrics.js';

const goal = z.coerce.number().min(1).max(99.9999);
const query = z
  .object({
    projectId: liveQuerySchema.shape.projectId,
    service: z.string().regex(servicePattern).optional(),
    window: z.enum(windows).default('15m'),
    operation: z.string().max(160).optional(),
    correlation: z
      .string()
      .regex(/^[\w.:-]{1,100}$/)
      .optional(),
    level: z.enum(['error', 'warn', 'info', 'debug']).optional(),
    text: z.string().trim().max(80).optional(),
    traceId: z
      .string()
      .regex(/^[a-f0-9]{32}$/)
      .optional(),
    page: z.coerce.number().int().min(0).max(100).default(0),
    min: z.coerce.number().min(0).max(86400000).default(0),
    sort: z.enum(['recent', 'slow', 'failed']).default('recent'),
    goal: goal.default(99.9),
    latencyGoal: goal.default(95),
    checkoutGoal: goal.default(99),
    threshold: z.enum(['0.1', '0.25', '0.5', '1', '2.5', '5']).default('0.5'),
    until: z.coerce.number().int().positive().optional(),
  })
  .strict();
type Q = z.infer<typeof query>;
const duration = { '5m': 300000, '15m': 900000, '1h': 3600000, '6h': 21600000, '24h': 86400000 };
async function health(project: string): Promise<ObservabilityData> {
  const checks = [
    ['Collector', 'collector', '/'],
    ['Prometheus', 'prometheus', '/-/ready'],
    ['Grafana', 'grafana', '/api/health'],
    ['Jaeger', 'jaeger', '/api/v3/services'],
  ] as const;
  const items: NonNullable<ObservabilityData['health']> = await Promise.all(
    checks.map(async ([name, target, path]) => {
      try {
        const raw = await readLocal(target, path);
        const degraded = target === 'grafana' && JSON.parse(raw).database !== 'ok';
        return {
          name,
          status: degraded ? 'DEGRADED' : 'HEALTHY',
          detail: degraded ? 'Storage check failed' : 'HTTP probe succeeded',
        };
      } catch {
        return { name, status: 'OFFLINE', detail: 'No successful response within probe budget' };
      }
    }),
  );
  items.unshift(
    { name: 'Sentinel API', status: 'HEALTHY', detail: 'Authenticated read' },
    {
      name: 'Sentinel MongoDB',
      status: connection.readyState === 1 ? 'HEALTHY' : 'OFFLINE',
      detail: 'Driver connection',
    },
  );
  const services = await MonitoredService.find({ project }).limit(50).lean();
  for (const s of services)
    items.push({
      name: s.name,
      status: s.status,
      detail:
        s.environment +
        ' · ' +
        s.statusReason +
        ' · last telemetry ' +
        (s.lastTelemetryAt?.toISOString() ?? 'unknown'),
    });
  for (const [key, name] of [
    ['cache', 'ShopSphere Redis'],
    ['db', 'ShopSphere MongoDB'],
  ] as const) {
    const states = services
      .map((s) => s[key])
      .filter((v) => v?.at && Date.now() - v.at.getTime() < 90000)
      .map((v) => v?.state)
      .filter((s) => s && s !== 'unknown');
    items.push({
      name,
      status: !states.length
        ? 'UNKNOWN'
        : states.every((v) => v === 'connected')
          ? 'HEALTHY'
          : states.every((v) => v === 'disconnected')
            ? 'OFFLINE'
            : 'DEGRADED',
      detail: states.length ? states.join(' · ') : 'No fresh connection samples',
    });
  }
  const readings = await metrics('5m', '', 0.5);
  const signals = readings.metrics;
  const bad = ['queueDrops', 'refused', 'exportFailures'].some((k) => (signals[k] ?? 0) > 0);
  const stale = signals.lastSample == null || Date.now() / 1000 - signals.lastSample > 100;
  items.push({
    name: 'OTLP delivery',
    status: bad ? 'DEGRADED' : stale ? 'UNKNOWN' : 'HEALTHY',
    detail: bad
      ? 'Collector reports failure, refusal or queue loss in the last five minutes'
      : stale
        ? 'No recent process sample'
        : 'Fresh process samples. Check export metrics for trace coverage.',
  });
  return { health: items, services: services.map((s) => s.name), ...readings };
}
async function read(resource: string, q: Q, id?: string): Promise<ObservabilityData> {
  const { projectId: project, service, page } = q;
  const until = Math.min(q.until ?? Date.now(), Date.now()),
    since = until - duration[q.window];
  if (resource === 'status') return health(project);
  if (resource === 'services')
    return { services: await registered(), operations: service ? await operations(service) : [] };
  if (resource === 'logs') {
    const filter = {
      project,
      ts: { $gte: new Date(since), $lte: new Date(until) },
      ...(service ? { service } : {}),
      ...(q.traceId ? { traceId: q.traceId } : {}),
      ...(q.correlation ? { correlationId: q.correlation } : {}),
      ...(q.level === 'error'
        ? { $or: [{ kind: 'error' as const }, { level: 'error' }] }
        : q.level
          ? { level: q.level }
          : {}),
      ...(q.text
        ? { message: { $regex: q.text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'), $options: 'i' } }
        : {}),
    };
    const docs = await TelemetryError.find(filter)
      .sort({ ts: -1, _id: -1 })
      .skip(page * 40)
      .limit(41)
      .maxTimeMS(2000)
      .lean();
    return { logs: docs.slice(0, 40).map(logEntry), next: docs.length > 40 };
  }
  if (resource === 'metrics' || resource === 'reliability') {
    const out = await metrics(q.window, service ?? '', Number(q.threshold));
    if (resource === 'metrics') return out;
    const m = out.metrics;
    return {
      ...out,
      budgets: [
        budget(
          'Availability',
          q.goal,
          m.total,
          m.total != null && m.errors != null ? m.total - m.errors : null,
        ),
        budget('Successful requests', q.goal, m.total, m.success),
        budget('Latency ≤ ' + q.threshold + ' s', q.latencyGoal, m.latencyTotal, m.latencyGood),
        budget('Checkout · all orders', q.checkoutGoal, m.checkout, m.confirmed ?? (out.warning ? null : 0)),
      ],
    };
  }
  if (!['traces', 'dependencies', 'bottlenecks'].includes(resource)) throw notFound('Resource');
  const traceId = id ? parseInput(query.shape.traceId.unwrap(), id) : q.traceId;
  const result: ObservabilityData = {};
  const traces = await search({ ...q, since, until, traceId }).catch(() => {
    result.warning = 'Jaeger unavailable, trace expired or invalid response.';
    return [];
  });
  if (resource === 'dependencies') {
    const rows = await MonitoredService.find({ project }).select('name status statusReason').limit(50).lean();
    return {
      ...result,
      edges: dependencies(traces),
      services: [
        ...new Set([...rows.map((s) => s.name), ...traces.flatMap((t) => t.spans.map((s) => s.service))]),
      ],
      health: rows.map((s) => ({ name: s.name, status: s.status, detail: s.statusReason })),
    };
  }
  if (resource === 'bottlenecks') {
    const out = await metrics(q.window, service ?? '', Number(q.threshold));
    return {
      ...out,
      warning: [out.warning, result.warning].filter(Boolean).join(' '),
      findings: [...metricHints(out.metrics, service ?? ''), ...analyze(traces)],
    };
  }
  const list = traces
    .filter((t) => t.ms >= q.min && (q.sort !== 'failed' || t.errors))
    .sort((a, b) => (q.sort === 'slow' ? b.ms - a.ms : b.start - a.start));
  return { ...result, traces: list.slice(page * 10, page * 10 + 10), next: list.length > (page + 1) * 10 };
}
export function observability() {
  const router = Router();
  router.use(requirePermission('project:read'));

  router.get(
    ['/:resource', '/:resource/:id'],
    (req, res, next) =>
      req.params.resource === 'incidents' ? requirePermission('incident:read')(req, res, next) : next(),
    async (req, res) => {
      const q = parseInput(query, req.query);
      const { organizationId } = orgContext(req);
      const bound = binding();
      if (!bound && req.params.resource === 'status') {
        res.json({
          data: {
            health: [
              {
                name: 'Observability',
                status: 'DISABLED',
                detail: 'Run npm run obs:setup and restart Sentinel.',
              },
            ],
          },
        });
        return;
      }
      if (!bound)
        throw new HttpError(
          503,
          'DISABLED',
          'Observability disabled. Run npm run obs:setup and restart Sentinel.',
        );
      if (
        !(await permitted(
          q.projectId,
          organizationId,
          bound,
          async (_id, organization) => !!(await Project.exists({ _id, organization })),
        ))
      )
        throw notFound('Observability project');
      res.set('Cache-Control', 'no-store');
      const resource = String(req.params.resource),
        id = req.params.id ? String(req.params.id) : undefined;
      if (resource === 'incidents' && id) {
        const incident = await LiveIncident.findOne({
          _id: parseInput(liveQuerySchema.shape.projectId, id),
          organization: organizationId,
          project: q.projectId,
        })
          .select('contextSnapshot')
          .lean();
        if (!incident) throw notFound('Incident');
        res.json({ data: { snapshot: incident.contextSnapshot } });
        return;
      }
      try {
        res.json({ data: await read(resource, q, id) });
      } catch (err) {
        if (err instanceof HttpError) throw err;
        throw new HttpError(
          503,
          'OBS_UNAVAILABLE',
          'Observability source unavailable or returned invalid data.',
        );
      }
    },
  );
  return router;
}
