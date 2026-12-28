import {
  LIVE_RANGE_MS,
  type DashboardMetric,
  type IncidentDashboard,
  type LiveIncidentDTO,
  type LiveRange,
} from '@sentinel/shared';
import { MetricRollup } from '../../models/index.js';
import { env } from '../../config/env.js';
import { Agg, floorTo, round, type RollupLike } from './rollup.js';

const minute = 60000;
type Row = RollupLike & { service: string };
function sample(a: Agg, metric: DashboardMetric) {
  if (metric === 'cpu')
    return a.val('n') ? { value: round(a.val('cpu') / a.val('n')), count: a.val('n') } : null;
  if (!a.c) return null;
  if (metric === 'requests') return { value: a.c, count: a.c };
  if (metric === 'errors') return { value: round((100 * a.val('s5')) / a.c), count: a.c };
  if (a.h.reduce((sum, v) => sum + v, 0) !== a.c) return null;
  const latency = a.latency();
  return {
    value: metric === 'p50' ? latency.p50Ms : metric === 'p99' ? latency.p99Ms : latency.p95Ms,
    count: a.c,
  };
}

// Require four adjacent, sufficiently populated minutes. Do not fill gaps or extrapolate
// a falling trend. This advisory cannot open, suppress or resolve an incident.
export function forecast(values: number[], threshold: number) {
  if (values.length !== 4 || values.some((v) => !Number.isFinite(v) || v < 0)) return null;
  const last = values[3]!;
  const rising = values.every((v, n) => n === 0 || v > values[n - 1]!);
  if (!rising || last >= threshold || last < 0.75 * threshold) return null;
  const slope = (last - values[0]!) / 3;
  const next = round(last + slope);
  return { values, next, warning: next >= threshold };
}

export function rankServices(
  rows: Row[],
  metric: DashboardMetric,
  range: LiveRange,
  now: number,
  complete = true,
): IncidentDashboard {
  const until = floorTo(now, minute),
    from = until - LIVE_RANGE_MS[range];
  const r = env.live.rules;
  const threshold = {
    p95: r.p95Ms,
    p99: null,
    p50: null,
    db: r.dbP95Ms,
    requests: null,
    errors: r.errorRatePct,
    cpu: r.cpuPct,
  }[metric];
  const minimum =
    metric === 'db' ? r.minDbOps : metric === 'cpu' ? 3 : metric === 'requests' ? 1 : r.minRequests;
  const unit = metric === 'cpu' || metric === 'errors' ? '%' : metric === 'requests' ? 'requests' : 'ms';
  const byService = new Map<string, { all: Agg; recent: Agg[] }>();
  for (const row of rows) {
    const time = row.bucket.getTime();
    if (time < from || time >= until) continue;
    let data = byService.get(row.service);
    if (!data) {
      data = { all: new Agg(), recent: Array.from({ length: 4 }, () => new Agg()) };
      byService.set(row.service, data);
    }
    data.all.add(row);
    data.recent[4 - (until - time) / minute]?.add(row);
  }
  const ranking: IncidentDashboard['rows'] = [],
    outlook: IncidentDashboard['outlook'] = [];
  for (const [service, { all, recent }] of byService) {
    const total = sample(all, metric);
    if (total) ranking.push({ service, ...total });
    if (threshold !== null && complete) {
      const values = recent
        .map((row) => sample(row, metric))
        .map((s) => (s && s.count >= minimum ? s.value : NaN));
      const trend = forecast(values, threshold);
      if (trend) outlook.push({ service, ...trend });
    }
  }
  return {
    metric,
    range,
    threshold,
    unit,
    minimum,
    from: new Date(from).toISOString(),
    until: new Date(until).toISOString(),
    complete,
    rows: ranking
      .sort(
        (a, b) =>
          Number(b.count >= minimum) - Number(a.count >= minimum) ||
          b.value - a.value ||
          a.service.localeCompare(b.service),
      )
      .slice(0, 20),
    outlook: outlook.sort((a, b) => b.next - a.next).slice(0, 10),
  };
}

export async function dashboard(
  organization: string,
  i: LiveIncidentDTO,
  metric: DashboardMetric,
  range: LiveRange,
  now = Date.now(),
) {
  const until = floorTo(now, minute);
  const kind = metric === 'db' ? 'db' : metric === 'cpu' ? 'system' : 'http';
  const limit = 25000;
  const docs = await MetricRollup.find({
    organization,
    project: i.projectId,
    environment: i.environment,
    res: '1m',
    key: '_total',
    kind,
    bucket: { $gte: new Date(until - LIVE_RANGE_MS[range]), $lt: new Date(until) },
  })
    .select('service bucket c sum min max h v -_id')
    .sort({ bucket: -1 })
    .limit(limit + 1)
    .maxTimeMS(3500)
    .lean<Row[]>();
  return rankServices(docs.slice(0, limit), metric, range, now, docs.length <= limit);
}
