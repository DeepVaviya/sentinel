import type { Budget, Finding } from '@sentinel/shared';
import { servicePattern } from './traces.js';
export const windows = ['5m', '15m', '1h', '6h', '24h'] as const;
export function queries(window: string, service = '', threshold = 0.5) {
  if (
    !windows.some((w) => w === window) ||
    (service && !servicePattern.test(service)) ||
    ![0.1, 0.25, 0.5, 1, 2.5, 5].includes(threshold)
  )
    throw Error('Invalid metric filter');
  const scope = service ? 'service="' + service + '",' : '';
  const base = scope + 'route!~"/(ready|health|metrics)|unmatched"';
  const eligible = base + ',status!~"4.."';
  const sum = (name: string, labels: string, offset = '') =>
    'sum(increase(shop_' + name + '{' + labels + '}[' + window + ']' + offset + '))';
  const http = (labels: string, offset = '') => sum('http_requests_total', labels, offset);
  const pct = (p: number) =>
    'histogram_quantile(' +
    p +
    ', sum by(le)(rate(shop_http_request_duration_seconds_bucket{' +
    eligible +
    '}[' +
    window +
    '])))';
  const total = http(eligible),
    success = http(eligible + ',status=~"[23].."'),
    fail = http(eligible + ',status=~"5.."');
  const sel = service ? 'service="' + service + '"' : '';
  const rate = (offset = '') =>
    '(' +
    http(eligible + ',status=~"5.."', offset) +
    ' or 0*' +
    http(eligible, offset) +
    ') / ' +
    http(eligible, offset);
  const collector = (key: string) =>
    'sum(increase(' + key + '_total[' + window + '])) or sum(increase(' + key + '[' + window + ']))';
  return {
    total,
    success: '(' + success + ' or 0*' + total + ')',
    errors: '(' + fail + ' or 0*' + total + ')',
    errorRatio: rate(),
    previous: rate(' offset ' + window),
    latencyGood: sum(
      'http_request_duration_seconds_bucket',
      eligible + ',le="' + (Number.isInteger(threshold) ? threshold + '.0' : threshold) + '"',
    ),
    latencyTotal: sum('http_request_duration_seconds_count', eligible),
    p50: pct(0.5),
    p95: pct(0.95),
    p99: pct(0.99),
    requestsPerSecond: 'sum(rate(shop_http_requests_total{' + base + '}[' + window + ']))',
    checkout: sum('orders_total', 'outcome=~"confirmed|payment_failed|reserve_failed|out_of_stock"'),
    confirmed: sum('orders_total', 'outcome="confirmed"'),
    misses:
      sum('cache_requests_total', scope + 'result="miss"') +
      ' / ' +
      sum('cache_requests_total', scope + 'result=~"hit|miss"'),
    backlog: 'sum(shop_queue_depth{' + scope + 'state="waiting"})',
    loop: 'max(shop_event_loop_p99_seconds{' + sel + '})',
    exportFailures: collector('otelcol_exporter_send_failed_spans'),
    queueDrops: collector('otelcol_exporter_enqueue_failed_spans'),
    refused: collector('otelcol_receiver_refused_spans'),
    lastSample: 'max(shop_last_sample_seconds{' + sel + '})',
  };
}
export function budget(
  indicator: string,
  goal: number,
  total: number | null | undefined,
  good: number | null | undefined,
): Budget | { indicator: string; goal: number; total: null } {
  // Only absorb summation roundoff. Never hide a mismatched sample or a missing series.
  if (total != null && total > 0 && good != null && Number.isFinite(total) && Number.isFinite(good)) {
    const tolerance = 64 * Number.EPSILON * total;
    if (good > total && good - total <= tolerance) good = total;
    if (good < 0 && -good <= tolerance) good = 0;
  }
  if (
    !total ||
    total < 0 ||
    good == null ||
    !Number.isFinite(total + good) ||
    good < 0 ||
    good > total ||
    !Number.isFinite(goal) ||
    goal <= 0 ||
    goal >= 100
  )
    return { indicator, goal, total: null };
  const bad = Math.max(0, total - good),
    allowed = (total * (100 - goal)) / 100;
  return {
    indicator,
    goal,
    total,
    good,
    bad,
    allowed,
    consumed: bad,
    remaining: allowed - bad,
    burn: bad / allowed,
    compliance: (good / total) * 100,
  };
}
export function metricHints(m: Record<string, number | null>, service: string) {
  const out: Finding[] = [];
  for (const [key, label, ref, action] of [
    ['misses', 'Cache miss ratio', 0.5, 'Inspect cache expiry and invalidation'],
    ['loop', 'Event loop delay (seconds)', 0.1, 'Profile synchronous work and GC'],
    ['backlog', 'Waiting jobs', 20, 'Compare producers with worker throughput'],
    [
      'errorRatio',
      'Rising error ratio',
      m.previous == null ? Infinity : m.previous + 0.02,
      'Compare with the previous equal window',
    ],
  ] as const) {
    const n = m[key];
    if (n != null && n > ref)
      out.push({
        service: service || 'All services',
        observation: label,
        value: n.toFixed(3),
        baseline: ref.toFixed(3),
        action,
        severity: 'warning',
      });
  }
  return out;
}

export function deliveryHealth(connected: boolean, signals: Record<string, number | null>, now = Date.now()) {
  const age = signals.lastSample == null ? null : Math.max(0, now / 1000 - signals.lastSample);
  const evidence =
    age == null ? 'No process sample available.' : 'Last process sample ' + Math.round(age) + 's ago.';
  const failure = ['queueDrops', 'refused', 'exportFailures'].some((key) => (signals[key] ?? 0) > 0);
  const history = failure ? ' Export failures, refusals or queue loss in the last five minutes.' : '';
  if (!connected)
    return { status: 'OFFLINE', detail: 'Collector probe failed. ' + evidence + history } as const;
  if (failure)
    return { status: 'DEGRADED', detail: 'Collector reachable.' + history + ' ' + evidence } as const;
  if (age == null || age > 100)
    return { status: 'UNKNOWN', detail: 'Collector reachable. ' + evidence } as const;
  return {
    status: 'HEALTHY',
    detail: 'Collector reachable. ' + evidence + ' Trace coverage is separate.',
  } as const;
}
