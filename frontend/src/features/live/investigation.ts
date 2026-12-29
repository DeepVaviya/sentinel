import type {
  CopilotReply,
  DashboardMetric,
  InvestigationDTO,
  LiveIncidentDTO,
  LiveRange,
} from '@sentinel/shared';

export type View = 'Ask' | 'Replay' | 'Impact' | 'History' | 'Trends' | 'Postmortem';
export type Context = { view: View; metric: DashboardMetric; range: LiveRange; topic?: string };
export const initialContext: Context = { view: 'Ask', metric: 'p95', range: '1h' };

export const isHelp = (input: string) =>
  /^(?:hi+e*|hello|hey|help|what can you do)[!?. ]*$/i.test(input.trim());

// Carry structured context only. Never turn prior untrusted model text into instructions.
export function understand(question: string, last: Context = initialContext): Context {
  const q = question.toLowerCase();
  const period = q.match(/\b(5|15|60|1|6|24)\s*(minutes?|mins?|m|hours?|hrs?|h)\b/);
  const duration = period ? Number(period[1]) * (period[2]!.startsWith('h') ? 60 : 1) : 0;
  const range =
    ({ 5: '5m', 15: '15m', 60: '1h', 360: '6h', 1440: '24h' } as Record<number, LiveRange>)[duration] ??
    (/\b(last|past|previous) hour\b/.test(q) ? '1h' : /\b(last|past) day\b/.test(q) ? '24h' : undefined);
  const metric: DashboardMetric | undefined = /cpu|processor/.test(q)
    ? 'cpu'
    : /database|mongodb|\bdb\b/.test(q)
      ? 'db'
      : /5xx|error rate|errors/.test(q)
        ? 'errors'
        : /p99/.test(q)
          ? 'p99'
          : /p50|median/.test(q)
            ? 'p50'
            : /p95|slowest|latency|response time/.test(q)
              ? 'p95'
              : /traffic|volume|requests|busiest/.test(q)
                ? 'requests'
                : undefined;
  let view: View = 'Ask';
  if (/post.?mortem|incident report|write.*report/.test(q)) view = 'Postmortem';
  else if (/replay|sequence|spread|playback|show.*timeline/.test(q)) view = 'Replay';
  else if (
    /business impact|revenue|at risk|affected (checkout|journey|customer)|failed payments|checkouts|impact/.test(
      q,
    )
  )
    view = 'Impact';
  else if (/similar|last time|happened before|previous incidents?|compare.*incident|history|recurr/.test(q))
    view = 'History';
  else if (
    range ||
    /trend|slowest|busiest|predict|forecast|warning|dashboard|rank.*service|show.*chart/.test(q) ||
    (metric && (/^(show|graph|chart|which service|compare|rank)\b/.test(q) || last.view === 'Trends'))
  )
    view = 'Trends';
  else if (/^(and |what about |explain |tell me )?(it|that|this|more|those|them|again)\b/.test(q))
    view = last.view;
  const topic = /recover|resolv|how long|still open/.test(q)
    ? 'recovery'
    : /trace|dependenc/.test(q)
      ? 'dependencies'
      : /log/.test(q)
        ? 'logs'
        : /cause|why/.test(q)
          ? 'cause'
          : /check|prevent|fix|next/.test(q)
            ? 'next checks'
            : /peak|threshold/.test(q)
              ? 'threshold'
              : undefined;
  const follow =
    /^(and\b|what about|how about|why\b|explain|tell me|what else)|\b(that|those|them|it|this)\b/.test(q);
  return {
    view,
    metric: metric ?? last.metric,
    range: range ?? last.range,
    topic: topic ?? (follow ? last.topic : undefined),
  };
}

export function exposure(failed: number | null, amount: string) {
  if (failed === null || !/^\d{1,8}(\.\d{1,2})?$/.test(amount) || Number(amount) <= 0) return null;
  return (Math.round(Number(amount) * 100) * failed) / 100;
}
export function report(i: LiveIncidentDTO, d: InvestigationDTO, ai?: CopilotReply) {
  const lines = [
    '# ' + i.ruleLabel + ' · ' + i.service,
    i.environment + ' · ' + i.status + ' · Snapshot ' + d.asOf,
    '## Summary',
    'Opened ' +
      i.openedAt +
      (i.resolvedAt ? '. Resolved ' + i.resolvedAt : '. Still open at snapshot time') +
      '. [1]',
    'Peak ' +
      i.peakValue +
      ' ' +
      i.unit +
      ', last ' +
      i.lastValue +
      ' ' +
      i.unit +
      ', threshold ' +
      i.threshold +
      ' ' +
      i.unit +
      '. [1]',
    '## Leading explanation',
    i.analysis?.causes[0]
      ? 'Investigate ' + i.analysis.causes[0].target + ' first. This is a hypothesis. [2]'
      : 'No ranked cause was recorded. [2]',
    ...d.signals.map((s) => '- ' + s.type + ' · ' + s.text + ' [1–3]'),
    '## Observed impact',
    'Observation window ' + d.from + ' to ' + d.until + '. Includes two minutes before opening. [3]',
    ...(d.metrics?.requests
      ? [
          d.metrics.serverErrors +
            ' HTTP 5xx out of ' +
            d.metrics.requests +
            ' requests in overlapping minute buckets. [3]',
        ]
      : []),
    ...(d.metrics?.dbOps
      ? [
          d.metrics.dbErrors +
            ' database errors out of ' +
            d.metrics.dbOps +
            ' operations in overlapping minute buckets. [3]',
        ]
      : []),
    ...(d.logs
      ? [d.logs.errors + ' error entries in ' + d.logs.entries + ' retained logs and errors. [3]']
      : []),
    d.impact.observed !== null
      ? d.impact.failed +
        ' of ' +
        d.impact.observed +
        ' sampled checkout or retry journeys had a server or transport failure. [3]'
      : 'No retained checkout samples. [3]',
    d.impact.payments !== null
      ? d.impact.payments +
        ' failed simulated payment attempts including ' +
        d.impact.timeouts +
        ' timeouts. [3]'
      : 'No failed payment markers available. [3]',
    'Concurrent activity cannot establish lost revenue or causation.',
    ...(d.truncated || d.impact.scope === 'unavailable' ? ['Some telemetry is unavailable or limited.'] : []),
    '## Timeline',
    ...d.events.map(
      (e) => '- ' + e.ts + ' · ' + e.service + ' · ' + e.text + (e.kind === 'lab' ? ' [Lab]' : ' [1, 3]'),
    ),
    '## Recurrence',
    d.prior.length
      ? 'Earlier resolved matches for this rule, environment and service [4]'
      : 'No earlier matching resolution found. [4]',
    ...d.prior.map(
      (p) => '- ' + p.openedAt + ' to ' + p.resolvedAt + ' · ' + (p.recovery ?? 'Resolution recorded'),
    ),
    ...(d.lab?.length
      ? [
          '## Controlled recovery',
          'Lab events describe isolated rehearsals. Only live rules establish resolution.',
          ...d.lab.map((line) => '- ' + line),
        ]
      : []),
    '## Suggested checks',
    ...(i.analysis?.causes.length
      ? i.analysis.causes.map((c) => c.action)
      : ['Review the first failing spans and compare with recent deployments.']
    ).map((s) => '- ' + s),
    '## Sources',
    ...(d.lab?.length
      ? [
          '[Lab] Recovery Center audit events for this incident. Measurements are from isolated fixture probes.',
        ]
      : []),
    '[1] Live incident ' + i.id + ' and recorded evaluations',
    '[2] Opening analysis · ' + (i.analysis?.traceCount ?? 0) + ' sampled traces',
    '[3] Retained spans, minute rollups, log counts, payment markers and nearby incidents in this project and environment',
    '[4] Earlier resolved incident IDs · ' + (d.prior.map((p) => p.id).join(', ') || 'none'),
  ];
  if (ai?.incidentId === i.id && ai.suggestion) {
    lines.push(
      '## Local model interpretation · verify before sharing',
      ai.suggestion.model + ' · ' + ai.suggestion.text + ' [5]',
      '[5] ' +
        ai.sources
          .filter((s) => ai.suggestion!.citations.includes(s.id))
          .map((s) => s.title + ' · ' + s.text)
          .join(' '),
    );
  }
  return lines.join('\n\n');
}
