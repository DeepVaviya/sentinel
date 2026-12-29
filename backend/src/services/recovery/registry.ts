import {
  faults,
  type Fault,
  type LabConfig,
  type LiveIncidentDTO,
  type RecoveryAction,
  type RecoveryPlan,
  type RecoveryRun,
  type RecoverySummary,
  type Observation,
} from '@sentinel/shared';

function define(
  fault: Fault,
  rule: RecoveryAction['rule'],
  id: string,
  title: string,
  before: string,
  after: string,
  check: string,
  risk: RecoveryAction['risk'] = 'low',
  mode: RecoveryAction['mode'] = 'Controlled fault removal',
): RecoveryAction {
  return {
    fault,
    rule,
    id,
    version: 1,
    title,
    mode,
    before,
    after,
    check,
    risk,
    target: 'shopsphere-lab/' + (['worker', 'backlog'].includes(fault) ? 'worker' : 'catalog'),
    permission: risk === 'low' ? 'developer' : 'admin',
    timeoutMs: 30000,
    cooldownMs: 15000,
    maxRetries: 2,
    required: 4,
    preconditions: 'Fresh matching probe, exclusive lab slot, unchanged incident and reversible v1 snapshot',
    idempotency: 'Run ID + configuration revision, atomic compare-and-set',
    rollback: 'Restore only this run’s snapshot (' + before + ') and re-probe the original condition.',
  };
}
export const registry: Record<Fault, RecoveryAction> = {
  'db-latency': define(
    'db-latency',
    'slow_db',
    'clear-db-delay',
    'Remove database latency',
    '120 ms delay',
    'No delay',
    'Database read under 100 ms',
  ),
  'db-offline': define(
    'db-offline',
    'error_rate',
    'restore-mongo',
    'Restore database access',
    'Reads blocked',
    'Reads allowed',
    'Successful catalog read',
    'high',
  ),
  'redis-offline': define(
    'redis-offline',
    'error_rate',
    'restore-redis',
    'Restore Redis access',
    'Cache disconnected',
    'Cache connected',
    'Successful Redis lookup',
    'high',
  ),
  'cache-miss': define(
    'cache-miss',
    'slow_api',
    'restore-cache',
    'Restore cache configuration',
    'Cold cache key',
    'Use isolated cache',
    'Fixture cache hit',
    'low',
    'Isolated recovery',
  ),
  cpu: define(
    'cpu',
    'cpu_sustained',
    'clear-cpu-flag',
    'Clear simulated CPU pressure',
    'Simulated overload',
    'Normal admission',
    'Overload flag cleared and probe admitted',
    'low',
    'Simulation',
  ),
  'slow-api': define(
    'slow-api',
    'slow_api',
    'clear-api-delay',
    'Remove API latency',
    '150 ms delay',
    'No delay',
    'Catalog p95 under 120 ms',
  ),
  'http-errors': define(
    'http-errors',
    'error_rate',
    'clear-http-errors',
    'Remove injected 5xx',
    'Forced HTTP 500',
    'Normal handler',
    'No probe errors',
  ),
  worker: define(
    'worker',
    'heartbeat_stopped',
    'resume-worker',
    'Recover failed fixture job',
    'Worker paused',
    'Process test job once',
    'Job completed and worker ready',
    'high',
    'Isolated recovery',
  ),
  backlog: define(
    'backlog',
    'queue_backlog',
    'drain-queue',
    'Drain fixture backlog',
    'Queue paused',
    'Process three test jobs',
    'No waiting or failed jobs',
    'high',
    'Isolated recovery',
  ),
  unavailable: define(
    'unavailable',
    'heartbeat_stopped',
    'restore-readiness',
    'Restore catalog readiness',
    'Unavailable',
    'Ready',
    'Readable catalog and ready response',
    'high',
  ),
};
export const actions = faults.map((f) => registry[f]);
export function initial(fault: Fault): LabConfig {
  return {
    fault,
    version: 1,
    jobs: fault === 'backlog' ? [1, 2, 3] : fault === 'worker' ? [1] : [],
    completed: [],
  };
}
// The fixture worker has no business handlers. Results and consumption commit together.
export function apply(snapshot: LabConfig): LabConfig {
  return {
    fault: null,
    version: snapshot.version + 1,
    jobs: [],
    completed: [...new Set([...snapshot.completed, ...snapshot.jobs])],
  };
}
export function restore(snapshot: LabConfig, current: LabConfig): LabConfig | null {
  if (JSON.stringify(current) !== JSON.stringify(apply(snapshot))) return null;
  return { ...snapshot, version: current.version + 1 };
}
export function matches(f: Fault, s: Observation) {
  switch (f) {
    case 'db-latency':
      return s.mongo && s.dbMs !== null && s.dbMs >= 110;
    case 'db-offline':
      return !s.mongo && s.errorPct === 100;
    case 'redis-offline':
      return !s.redis && s.errorPct === 100;
    case 'cache-miss':
      return s.missPct === 100;
    case 'cpu':
      return s.simulatedCpu;
    case 'slow-api':
      return s.p95 >= 140 && s.mongo;
    case 'http-errors':
      return s.errorPct === 100 && s.ready;
    case 'worker':
      return s.failed === 1;
    case 'backlog':
      return s.queue === 3;
    case 'unavailable':
      return !s.ready && s.errorPct === 100;
  }
}
export function verified(f: Fault, s: Observation | undefined, now: number) {
  return (
    !!s &&
    now >= s.at &&
    now - s.at < 5000 &&
    s.ready &&
    s.slo &&
    s.successPct === 100 &&
    s.errorPct === 0 &&
    s.mongo &&
    s.redis &&
    s.dbMs !== null &&
    s.dbMs < 100 &&
    s.p95 < 120 &&
    !s.simulatedCpu &&
    s.queue === 0 &&
    s.failed === 0 &&
    (f !== 'cache-miss' || s.hitPct === 100)
  );
}
const executed = (runs: RecoveryRun[]) =>
  runs.filter(
    (r) => r.finished && r.events.some((e) => e.state === 'EXECUTING') && r.action.mode !== 'Simulation',
  );
const successes = (rows: RecoveryRun[]) => rows.filter((r) => r.state === 'SUCCEEDED');
const rolled = (rows: RecoveryRun[]) =>
  rows.filter((r) => r.events.some((e) => e.state === 'ROLLING_BACK')).length;
function mean(values: number[]) {
  return values.length ? Math.round(values.reduce((a, b) => a + b, 0) / values.length) : null;
}
export function summary(runs: RecoveryRun[]): RecoverySummary {
  const rows = executed(runs);
  const timing = (
    label: string,
    start: 'created' | 'detected' | RecoveryRun['state'],
    end: RecoveryRun['state'] | 'detected',
  ) => {
    const values = runs
      .filter((r) => r.action.mode !== 'Simulation')
      .flatMap((r) => {
        const time = (key: typeof start) =>
          key === 'created' || key === 'detected' ? r[key] : r.events.find((e) => e.state === key)?.at;
        const a = time(start),
          b = time(end);
        return a !== undefined && b !== undefined && b >= a ? [b - a] : [];
      });
    return { label, n: values.length, ms: mean(values) };
  };
  return {
    n: rows.length,
    successes: successes(rows).length,
    rollbacks: rolled(rows),
    failed: rows.length - successes(rows).length,
    manual: {
      restored: runs.filter((r) => r.manualOutcome === 'restored').length,
      retired: runs.filter((r) => r.manualOutcome === 'retired').length,
    },
    repeated: rows.length - new Set(rows.map((r) => r.service + '/' + r.parameters.fault)).size,
    timings: [
      timing('Detection', 'created', 'detected'),
      timing('Acknowledgement', 'detected', 'DRY_RUN'),
      timing('Approval', 'PENDING_APPROVAL', 'APPROVED'),
      timing('Recovery', 'detected', 'SUCCEEDED'),
      timing('Verification', 'VERIFYING', 'SUCCEEDED'),
    ],
    groups: [...new Set(rows.map((r) => r.action.id + ' · ' + r.service))].map((label) => {
      const subset = rows.filter((r) => r.action.id + ' · ' + r.service === label);
      return { label, n: subset.length, successes: successes(subset).length, rollbacks: rolled(subset) };
    }),
  };
}
export function recommend(i: LiveIncidentDTO, history: RecoveryRun[]): RecoveryPlan {
  const lead = i.analysis?.causes[0],
    model = i.analysis?.assessment;
  const hint = [lead?.target, model?.label, ...(lead?.evidence ?? [])].join(' ');
  const options = actions
    .filter(
      (a) =>
        a.rule === i.rule ||
        (/redis|cache/i.test(hint) && a.fault === 'redis-offline') ||
        (/mongo|database/i.test(hint) && a.fault === 'db-offline'),
    )
    .map((action) => {
      const rows = executed(history).filter(
        (r) => r.action.id === action.id && r.action.version === action.version && r.service === i.service,
      );
      const won = successes(rows);
      const relevance =
        Number(action.rule === i.rule) * 4 +
        Number(action.risk === 'low') +
        Number(
          (/redis|cache/i.test(hint) && /redis|cache/.test(action.fault)) ||
            (/mongo|database/i.test(hint) && action.fault.startsWith('db')),
        ) *
          2;
      return {
        action,
        attempts: rows.length,
        successes: won.length,
        durationMs: won.length >= 3 ? mean(won.map((r) => r.finished! - r.detected)) : null,
        score: relevance + (rows.length >= 5 ? won.length / rows.length : 0),
      };
    })
    .sort((a, b) => b.score - a.score)
    .map(({ score: _score, ...option }) => option);
  return {
    incident: i.id,
    title: i.ruleLabel,
    service: i.service,
    environment: i.environment,
    cause: lead?.target ?? 'Trigger identified only',
    evidence:
      i.ruleLabel +
      ' · last ' +
      i.lastValue +
      ' ' +
      i.unit +
      ' / threshold ' +
      i.threshold +
      ' · ' +
      (i.analysis?.traceCount ?? 0) +
      ' matching traces' +
      (model ? ' · Catalog estimate ' + model.label : ''),
    confidence: lead
      ? 'Ranked hypothesis only. Verify against current dependencies.'
      : 'Insufficient evidence to confirm a root cause.',
    manual: lead?.action ?? 'Inspect readiness, recent changes and dependency traces with the service owner.',
    impact:
      'Potential delay or disruption to ' +
      i.service +
      '. Check sampled checkout exposure in Copilot. Lab changes have no customer target.',
    alternatives: i.analysis?.causes.slice(1, 3).map((c) => c.action) ?? [],
    options,
  };
}
