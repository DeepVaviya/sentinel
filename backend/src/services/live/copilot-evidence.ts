import { readFile } from 'node:fs/promises';
import { join } from 'node:path';
import type { CopilotSource, LiveIncidentDTO } from '@sentinel/shared';
import { REPO_ROOT } from '../../config/paths.js';
import { TelemetryError } from '../../models/index.js';

import { recommend } from '../recovery/registry.js';
import { history, load } from '../recovery/store.js';
type Excerpt = Omit<CopilotSource, 'id'>;
const docs = ['incident-runbooks.md', 'live-monitoring.md', 'phase-7.md'] as const;

// Only reviewed sections can enter the prompt. Neither questions nor telemetry supply paths.
async function sections(file: (typeof docs)[number]) {
  const body = await readFile(join(REPO_ROOT, 'docs', file), 'utf8').catch(() => '');
  return body
    .split(/^## /m)
    .slice(1)
    .map((section) => {
      const [heading, ...lines] = section.trim().split(/\r?\n/);
      return { file, heading: heading!, text: lines.join('\n').trim().split(/\n\n/)[0]! };
    });
}

const words = (s: string) => new Set(s.toLowerCase().match(/[a-z0-9]{4,}/g) ?? []);
function overlap(question: Set<string>, text: string) {
  return [...words(text)].filter((w) => question.has(w)).length;
}

async function guidance(i: LiveIncidentDTO, question: string): Promise<Excerpt[]> {
  const query = words(question);
  const docsAllowed = ['Interpreting incident evidence', 'Reading current health', 'Reading the results'];
  const candidates = (await Promise.all(docs.map(sections))).flat();
  const best = candidates
    .filter((p) => docsAllowed.includes(p.heading))
    .map((p) => ({
      ...p,
      score:
        overlap(query, p.heading + ' ' + p.text) +
        (/model|estimate|inference|onnx/i.test(question) && p.heading === 'Reading the results' ? 8 : 0),
    }))
    .sort((a, b) => b.score - a.score)[0];
  const result: Excerpt[] = [];
  for (const p of candidates.filter(
    (s) =>
      s.file === 'incident-runbooks.md' &&
      (s.heading === i.rule ||
        (s.heading === 'Redis' && i.analysis?.causes.some((c) => c.target === 'Redis'))),
  )) {
    result.push({
      kind: 'runbook',
      title: 'incident-runbooks.md · ' + p.heading,
      text: p.text.slice(0, 480),
    });
  }
  if (best)
    result.push({ kind: 'docs', title: best.file + ' · ' + best.heading, text: best.text.slice(0, 480) });
  return result;
}

async function logSummary(organization: string, i: LiveIncidentDTO) {
  const end = new Date(i.openedAt);
  // Do not load log messages, attributes, correlation IDs or customer data.
  const rows = await TelemetryError.find({
    organization,
    project: i.projectId,
    environment: i.environment,
    service: i.service,
    ts: { $gte: new Date(end.getTime() - 120000), $lte: end },
  })
    .select('kind level status -_id')
    .sort({ ts: -1 })
    .limit(101)
    .maxTimeMS(1200)
    .lean()
    .catch(() => null);
  if (!rows) return 'Log lookup unavailable.';
  if (!rows.length)
    return 'No retained entries in the two minutes before opening. Older logs may have expired.';
  const sample = rows.slice(0, 100);
  const errors = sample.filter((r) => r.kind === 'error' || r.level === 'error').length;
  const server = sample.filter((r) => r.status != null && r.status >= 500 && r.status < 600).length;
  return (
    'Two minutes ending at opening. ' +
    (rows.length > 100 ? 'Latest ' : '') +
    sample.length +
    ' retained entries, ' +
    errors +
    ' error entries, ' +
    server +
    ' with HTTP 5xx. Counts may overlap.'
  );
}

export async function retrieve(
  organization: string,
  i: LiveIncidentDTO,
  question: string,
): Promise<CopilotSource[]> {
  const [logs, references] = await Promise.all([logSummary(organization, i), guidance(i, question)]);
  const sources: Excerpt[] = [];
  const add = (kind: Excerpt['kind'], title: string, text: string) => sources.push({ kind, title, text });
  add(
    'incident',
    i.ruleLabel,
    [
      i.service,
      i.environment,
      i.status,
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
        i.unit,
    ].join(' · '),
  );
  const events = i.timeline.filter((e) => e.type === 'opened' || e.type === 'resolved');
  const lines = ['Opened ' + i.openedAt + '.'];
  const opened = events.find((e) => e.type === 'opened');
  const resolved = events.find((e) => e.type === 'resolved');
  if (opened) lines.push(opened.message.slice(0, 180) + '.');
  if (i.resolvedAt)
    lines.push(
      'Resolved ' +
        i.resolvedAt +
        ' after ' +
        Math.round((Date.parse(i.resolvedAt) - Date.parse(i.openedAt)) / 1000) +
        ' seconds.',
    );
  else if (i.recovery)
    lines.push(i.recovery.healthy + '/' + i.recovery.required + ' healthy evaluations. ' + i.recovery.reason);
  if (resolved) lines.push(resolved.message.slice(0, 180) + '.');
  add('timeline', 'Incident timeline · UTC', lines.join(' '));
  const a = i.analysis;
  if (a) {
    const edges = a.causes
      .flatMap((c) => c.evidence)
      .filter((e) => e.includes('→'))
      .slice(0, 3);
    add(
      'traces',
      'Sampled dependencies',
      a.state === 'pending'
        ? 'Trace analysis pending.'
        : [a.traceCount + ' matching traces.', ...edges.map((e) => e.slice(0, 140))].join(' '),
    );
    const first = a.causes[0];
    if (first)
      add(
        'hypothesis',
        'Ranked lead at opening',
        'Possible cause only. ' +
          first.target +
          '. ' +
          first.evidence
            .filter((e) => !e.includes('→'))
            .slice(0, 3)
            .join('. ')
            .slice(0, 260),
      );
    if (a.assessment)
      add('hypothesis', 'Catalog estimate at opening', a.assessment.label + '. ' + a.assessment.reason);
  }
  add('logs', 'Service log summary', logs);

  if (
    /fix|safest|approv|proposal|rollback|roll back|worked before|recovery fail|changed after|healthy now|actually healthy|recovery action/i.test(
      question,
    )
  ) {
    const rows = await load(organization, i.projectId)
      .then((h) => history(h))
      .catch(() => null);
    const plan = recommend(i, rows ?? []);
    const best = plan.options.find((o) => o.action.risk === 'low') ?? plan.options[0];
    const run = rows?.find((r) => r.sourceId === i.id);
    const reason = run?.events.find((e) => ['ROLLING_BACK', 'FAILED', 'EXPIRED'].includes(e.state));
    const status = run
      ? [
          'Linked lab run ' + run.id + ' ' + run.state + '.',
          run.action.title + '.',
          reason?.message,
          run.latest
            ? 'Probe p95 ' +
              run.baseline.p95 +
              ' to ' +
              run.latest.p95 +
              ' ms, healthy evaluations ' +
              run.healthy +
              '/' +
              run.action.required +
              '.'
            : 'No post-action measurement.',
        ]
          .filter(Boolean)
          .join(' ')
      : rows
        ? 'No linked run in recent lab history.'
        : 'Lab history unavailable.';
    const advice =
      best && i.status === 'open'
        ? 'Proposed lab rehearsal only: ' +
          best.action.title +
          ' (' +
          best.action.risk +
          ' risk). Approval permits a separate execution step. ' +
          best.action.check +
          '. ' +
          (best.attempts
            ? best.successes + '/' + best.attempts + ' successful recent comparable lab runs.'
            : 'Insufficient comparable outcomes.')
        : 'Manual review only.';
    add(
      'runbook',
      'Recovery Center · advisory',
      status +
        ' ' +
        advice +
        ' Live incident ' +
        i.status +
        '. Lab checks cannot establish current live health. ' +
        plan.manual,
    );
  }
  sources.push(...references);
  // Keep the incident identity first, then prioritize the question's evidence.
  const tokens = words(question);
  const score = (s: Excerpt) =>
    (s.title.startsWith('Recovery Center') ? 60 : 0) +
    overlap(tokens, s.title + ' ' + s.text) +
    (s.kind === 'timeline' && /recover|resolv|duration|how long|when|still open/i.test(question) ? 20 : 0) +
    (s.kind === 'runbook' && /check|prevent|next|fix/i.test(question) ? 10 : 0) +
    (s.kind === 'traces' && /why|cause|trace|dependenc/i.test(question) ? 8 : 0) +
    (s.kind === 'hypothesis' && s.title.startsWith('Ranked') && /why|cause/i.test(question) ? 9 : 0) +
    (s.kind === 'logs' && /log|error entr/i.test(question) ? 10 : 0) +
    (s.kind === 'docs' && /documentation|docs|current health/i.test(question) ? 10 : 0);
  const ranked = sources.slice(1).sort((a, b) => score(b) - score(a));
  return [sources[0]!, ...ranked].map((s, k) => ({
    ...s,
    id: k + 1,
  }));
}

// This is an extract of recorded fields. Keep it separate from generated text.
export function highlight(i: LiveIncidentDTO, question: string, sources: CopilotSource[]) {
  const first = sources[0]!;
  const lead = sources[1] ?? first;
  if (lead.title.startsWith('Recovery Center')) return lead;
  if (/peak|threshold|last reading|maximum/i.test(question)) return first;
  if (lead.kind === 'timeline' && i.resolvedAt && /recover|resolv|how long|duration/i.test(question)) {
    const duration = Math.round((Date.parse(i.resolvedAt) - Date.parse(i.openedAt)) / 1000);
    const event = i.timeline.find((e) => e.type === 'resolved');
    const reading = event?.message.match(/^Recovered: (.+) for (\d+) consecutive evaluation\(s\)$/);
    const summary = reading
      ? 'The rule passed ' +
        reading[2] +
        ' consecutive healthy evaluations. Last reading was ' +
        reading[1] +
        '.'
      : (event?.message ?? '');
    return {
      ...lead,
      title: 'Recovery',
      text: 'Resolved after ' + duration + ' seconds. ' + summary,
    };
  }
  if (lead.kind === 'timeline' && i.status === 'open' && i.recovery)
    return {
      ...lead,
      title: 'Recovery progress',
      text: i.recovery.healthy + '/' + i.recovery.required + ' healthy evaluations. ' + i.recovery.reason,
    };
  if (/dependenc|trace/i.test(question) && !i.analysis)
    return {
      ...first,
      title: 'Limited evidence',
      text: 'No trace analysis was saved for this incident. ' + first.text,
    };
  if (/cause|why/i.test(question) && !i.analysis?.causes.length && lead.kind !== 'timeline')
    return { ...first, title: 'Trigger only', text: 'No ranked cause is available. ' + first.text };
  return lead;
}
