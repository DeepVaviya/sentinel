import type { Observation, RecoveryRun } from '@sentinel/shared';

export function downloadMarkdown(name: string, text: string) {
  const url = URL.createObjectURL(new Blob([text], { type: 'text/markdown;charset=utf-8' }));
  const a = document.createElement('a');
  a.href = url;
  a.download = name + '.md';
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function observation(s: Observation) {
  return [
    'HTTP success ' + s.successPct + '%, errors ' + s.errorPct + '%',
    'p50 / p95 / p99 in ms ' + [s.p50, s.p95, s.p99].join(' / '),
    'DB max ' + (s.dbMs ?? 'unknown') + ' ms',
    'Mongo ' + (s.mongo ? 'reachable' : 'blocked') + ', Redis ' + (s.redis ? 'reachable' : 'blocked'),
    'Cache hits ' + (s.hitPct == null ? 'unknown' : s.hitPct + '%'),
    'Queue ' + s.queue + ' waiting, ' + s.failed + ' failed, ' + s.retries + ' retries',
    'Readiness ' + (s.ready ? 'passed' : 'failed') + ', lab SLO ' + (s.slo ? 'met' : 'missed'),
    'Process CPU ' + s.cpuPct + '%, RSS ' + s.rssMb + ' MB',
    'SDK age ' + (s.sdkAgeMs == null ? 'unavailable' : s.sdkAgeMs + ' ms'),
  ].join(' · ');
}
export function recoveryReport(r: RecoveryRun) {
  const last = r.events.findLast((e) => e.state === 'ROLLED_BACK')?.sample;
  return [
    '# ShopSphere lab · ' + r.action.title,
    r.incident +
      ' · ' +
      r.state +
      ' · ' +
      (r.finished ? ((r.finished - r.detected) / 1000).toFixed(1) + ' s from detection' : 'interim report'),
    '## Scope and evidence',
    r.action.mode +
      ' · ' +
      r.action.target +
      ' · ' +
      r.action.id +
      ' v' +
      r.action.version +
      ' · ' +
      r.action.risk +
      ' risk',
    r.sourceId
      ? 'Linked live incident ' + r.sourceId + ' · ' + r.sourceSummary
      : 'Independent experiment. No linked live incident.',
    'The controlled condition was ' +
      r.action.before +
      '. The planned change was ' +
      r.action.after +
      '. No customer operation was a target. Live health and business impact require independent telemetry.',
    '## Probe measurements',
    'Each evaluation samples three internal requests. CPU and memory include the host process.',
    'Before · ' + observation(r.baseline),
    r.latest ? 'Last verification · ' + observation(r.latest) : 'No post-change verification sample.',
    ...(last ? ['After rollback · ' + observation(last)] : []),
    '## Decisions and execution · UTC',
    ...r.events.map(
      (e) =>
        '- ' +
        new Date(e.at).toISOString() +
        ' · ' +
        e.role +
        ' · ' +
        e.state +
        ' · ' +
        e.message +
        (e.sample ? ' · p95 ' + e.sample.p95 + ' ms' : ''),
    ),
    '## Verification and follow-up',
    r.action.check + ' · ' + r.healthy + '/' + r.action.required + ' healthy evaluations.',
    r.state === 'SUCCEEDED'
      ? 'The isolated probe met the criteria. Confirm current live rule readings before drawing conclusions about the service.'
      : r.state === 'MANUAL_INTERVENTION_REQUIRED'
        ? 'Check the owned revision and dependency health. Manual disposition · ' +
          (r.manualOutcome ?? 'pending') +
          '.'
        : 'Review the last recorded state and evidence before considering a new experiment.',
    'Preventive check · Reconfirm dependency readiness, approval scope and the snapshot revision before the next change.',
  ].join('\n\n');
}
