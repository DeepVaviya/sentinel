import type { IncidentAnalysis, LiveAssessment, LiveRule, ObservedTrace } from '@sentinel/shared';
import { LIVE_RULE_LABELS } from '@sentinel/shared';
import { dependencies } from '../observability/traces.js';

const targets: Record<LiveRule, string> = {
  slow_db: 'MongoDB',
  heartbeat_stopped: 'Service connectivity',
  error_rate: 'Request failures',
  slow_api: 'Request latency',
  cpu_sustained: 'CPU pressure',
  memory_sustained: 'Memory pressure',
  queue_backlog: 'Background workers',
};
const actions: Record<string, string> = {
  MongoDB: 'Check database connectivity, slow operations and query plans.',
  Redis: 'Check Redis connectivity, key expiry and cache misses.',
  'Service connectivity': 'Check process health, networking and SDK delivery.',
  'Request failures': 'Inspect the first failing spans and correlated error logs.',
  'Request latency': 'Compare endpoint duration with downstream spans.',
  'CPU pressure': 'Compare CPU with request volume and event-loop delay.',
  'Memory pressure': 'Inspect heap growth and recent allocation changes.',
  'Background workers': 'Compare job duration, retries and worker readiness.',
};

type Cause = IncidentAnalysis['causes'][number];
// Priorities rank hypotheses. They are not probabilities. A model can only
// contribute supporting evidence, never outweigh a confirmed disconnection.
function add(list: Cause[], target: string, evidence: string, priority: number) {
  const found = list.find((x) => x.target === target);
  if (!found)
    list.push({
      target,
      evidence: [evidence],
      priority,
      action: actions[target] ?? 'Inspect downstream service health and the matching trace.',
    });
  else if (!found.evidence.includes(evidence)) {
    found.priority += priority;
    found.evidence.push(evidence);
  }
}
const ranked = (list: Cause[]) =>
  list.sort((a, b) => b.priority - a.priority || a.target.localeCompare(b.target)).slice(0, 5);

export function initialAnalysis(
  now: number,
  observation: { rule: LiveRule; value: number; unit: string; samples: number },
  issues: string[],
  dbErrors: number,
  cacheErrors: number,
  assessment?: LiveAssessment,
): IncidentAnalysis {
  const causes: Cause[] = [];
  const { rule, value, unit, samples } = observation;
  add(
    causes,
    targets[rule],
    LIVE_RULE_LABELS[rule] + ' · ' + value + ' ' + unit + ' across ' + samples + ' samples',
    30,
  );
  for (const reason of issues) add(causes, reason.startsWith('Redis') ? 'Redis' : 'MongoDB', reason, 150);
  if (dbErrors > 0) add(causes, 'MongoDB', dbErrors + ' failed database operations', 50);
  if (cacheErrors > 0) add(causes, 'Redis', cacheErrors + ' cache errors', 50);
  if (assessment && assessment.label !== 'Healthy' && assessment.label !== 'Unknown') {
    const target =
      assessment.label === 'Cache misses'
        ? 'Redis'
        : assessment.label === 'Database slowdown'
          ? 'MongoDB'
          : 'CPU pressure';
    add(causes, target, 'Catalog model suggests ' + assessment.label.toLowerCase(), 10);
  }
  return {
    state: 'pending',
    at: new Date(now).toISOString(),
    causes: ranked(causes),
    assessment,
    traceCount: 0,
    note: 'Checking sampled dependency calls.',
  };
}

export function enrich(
  base: IncidentAnalysis,
  service: string,
  traces: ObservedTrace[] | undefined,
): IncidentAnalysis {
  const causes = structuredClone(base.causes);
  const links = dependencies(traces ?? []).filter((e) => e.from === service);
  // Only follow actual parent chains in the same trace. Sibling failures and
  // unrelated requests to the same service are not evidence for this incident.
  const downstream = new Map<string, { path: string; ms: number; failed: boolean }>();
  for (const trace of traces ?? []) {
    const spans = new Map(trace.spans.map((span) => [span.id, span]));
    for (const span of trace.spans) {
      const db = span.attributes['db.system.name'];
      if ((db !== 'mongodb' && db !== 'redis') || span.service === service || (!span.failed && span.ms < 100))
        continue;
      const target = db === 'mongodb' ? 'MongoDB' : 'Redis';
      const path = [span.service, target];
      let cursor = spans.get(span.parent);
      for (let depth = 0; cursor && depth < 16; depth++) {
        if (cursor.service !== path[0]) path.unshift(cursor.service);
        if (cursor.service === service) {
          const prior = downstream.get(target);
          if (
            !prior ||
            (span.failed && !prior.failed) ||
            (span.failed === prior.failed && span.ms > prior.ms)
          )
            downstream.set(target, { path: path.join(' → '), ms: span.ms, failed: span.failed });
          break;
        }
        cursor = spans.get(cursor.parent);
      }
    }
  }
  for (const [target, signal] of downstream)
    add(
      causes,
      target,
      signal.path +
        ' · ' +
        (signal.failed ? 'failed after ' : 'slow operation took ') +
        Math.round(signal.ms) +
        ' ms',
      signal.failed ? 65 : 45,
    );
  for (const edge of links) {
    const limit = edge.to === 'MongoDB' || edge.to === 'Redis' ? 100 : 500;
    if (!edge.errors && edge.mean < limit) continue;
    add(
      causes,
      edge.to,
      service +
        ' → ' +
        edge.to +
        ' · ' +
        edge.errors +
        '/' +
        edge.calls +
        ' calls failed, mean ' +
        Math.round(edge.mean) +
        ' ms',
      (edge.errors ? 60 : 0) + (edge.mean >= limit ? 40 : 0),
    );
  }
  const traceCount = traces?.length ?? 0;
  return {
    ...base,
    causes: ranked(causes),
    traceCount,
    state: traceCount ? 'complete' : 'limited',
    note:
      traces === undefined
        ? 'Trace source unavailable or project unbound. Showing local evidence.'
        : !traceCount
          ? 'No matching sampled traces at incident opening.'
          : links.length
            ? traceCount + ' matching traces. Only outgoing calls contribute to ranking.'
            : 'No outgoing links in the matching traces.',
  };
}
