import type { InvestigationDTO, LiveIncidentDTO } from '@sentinel/shared';
import { LIVE_RULE_LABELS, type LiveRule } from '@sentinel/shared';
import { LiveIncident, MetricRollup, RequestSpan, TelemetryError } from '../../models/index.js';

import { linked } from '../recovery/store.js';
import { recommend } from '../recovery/registry.js';

type Event = InvestigationDTO['events'][number];
type Span = {
  service: string;
  name: string;
  status: number;
  outcome: string;
  correlationId: string;
  requestId?: string | null;
  parentRequestId?: string | null;
  ts: Date;
};
const limit = 1500;
const failed = (r: Span) => r.status >= 500 || (r.outcome === 'error' && r.status < 400);
const checkout = /^(?:POST )?\/(?:api\/)?orders\/(?:checkout|[^/]+\/retry-payment)\/?$/i;

export function checkoutCounts(spans: Span[]) {
  // The same journey can appear at both the gateway and order service.
  const seen = new Set<string>(),
    errors = new Set<string>();
  for (const s of spans) {
    if (
      !s.correlationId ||
      !/^shopsphere-(?:gateway|order-service)$/.test(s.service) ||
      !checkout.test(s.name)
    )
      continue;
    seen.add(s.correlationId);
    if (failed(s)) errors.add(s.correlationId);
  }
  return { observed: seen.size || null, failed: seen.size ? errors.size : null };
}

// A matching time or service name alone is not evidence of a call. Reject ambiguous parents.
export function failureLinks(spans: Span[]): Event[] {
  const parents = new Map<string, Span | null>();
  const key = (span: Span, id: string) => JSON.stringify([span.correlationId, id]);
  for (const s of spans)
    if (s.requestId && s.correlationId) {
      const id = key(s, s.requestId);
      parents.set(id, parents.has(id) ? null : s);
    }
  const links = new Map<string, Event>();
  for (const s of spans) {
    if (!s.parentRequestId || !failed(s)) continue;
    const parent = parents.get(key(s, s.parentRequestId));
    if (!parent || parent.service === s.service) continue;
    const edge = parent.service + ' → ' + s.service;
    if (!links.has(edge))
      links.set(edge, {
        ts: s.ts.toISOString(),
        service: s.service,
        kind: 'link',
        caller: parent.service,
        text: edge + ' · ' + (s.status >= 500 ? 'HTTP ' + s.status : 'transport error'),
      });
    if (links.size >= 20) break;
  }
  return [...links.values()];
}

export function explainRanking(i: LiveIncidentDTO): InvestigationDTO['signals'] {
  const a = i.analysis,
    lead = a?.causes[0];
  const result: InvestigationDTO['signals'] = [
    {
      type: 'support',
      text:
        i.ruleLabel +
        ' peaked at ' +
        i.peakValue +
        ' ' +
        i.unit +
        ' against a threshold of ' +
        i.threshold +
        ' ' +
        i.unit +
        '.',
    },
  ];
  if (lead)
    for (const text of lead.evidence.slice(0, 4))
      result.push({ type: text.startsWith('Catalog model') ? 'limit' : 'support', text });
  if (!a?.traceCount)
    result.push({
      type: 'limit',
      text:
        a?.state === 'pending'
          ? 'Trace enrichment is pending.'
          : 'No sampled traces link the opening to a dependency.',
    });
  if (a?.assessment?.label === 'Unknown')
    result.push({
      type: /conflict/i.test(a.assessment.reason) ? 'conflict' : 'limit',
      text: 'Model abstained. ' + a.assessment.reason,
    });
  if (a?.assessment?.label === 'Healthy')
    result.push({
      type: 'conflict',
      text: 'The catalog estimate was healthy while a live rule breached. Rule evidence takes precedence.',
    });
  if (a?.causes[1])
    result.push({
      type: 'limit',
      text:
        'Another lead is ' +
        a.causes[1].target +
        '. Ranking weights prioritize checks and are not probabilities.',
    });
  return result;
}

export async function investigate(
  organization: string,
  i: LiveIncidentDTO,
  now = Date.now(),
): Promise<InvestigationDTO> {
  const open = Date.parse(i.openedAt),
    from = new Date(open - 120000);
  const end = i.resolvedAt ? Date.parse(i.resolvedAt) : now;
  const until = new Date(Math.min(end, open + 3600000));
  const base = { organization, project: i.projectId, environment: i.environment };
  const ts = { $gte: from, $lte: until };
  const scope = { ...base, ts };
  const [past, adjacent, spans, markers, logs, rollups] = await Promise.all([
    LiveIncident.find({
      ...base,
      rule: i.rule,
      service: i.service,
      subject: i.subject ?? null,
      status: 'resolved',
      resolvedAt: { $lte: new Date(open) },
      openedAt: { $lt: new Date(open) },
    })
      .select('openedAt resolvedAt peakValue timeline analysis.causes.target')
      .sort({ openedAt: -1 })
      .limit(5)
      .maxTimeMS(2500)
      .lean(),
    LiveIncident.find({ ...base, _id: { $ne: i.id }, openedAt: ts })
      .select('openedAt resolvedAt rule service')
      .sort({ openedAt: 1 })
      .limit(21)
      .maxTimeMS(2500)
      .lean(),
    RequestSpan.find({ ...scope, kind: 'http' })
      .select('ts name service status outcome correlationId requestId parentRequestId -_id')
      .sort({ ts: 1 })
      .limit(limit + 1)
      .maxTimeMS(2000)
      .lean()
      .catch(() => null),
    TelemetryError.find({
      ...scope,
      service: 'shopsphere-payment-service',
      kind: 'log',
      message: { $in: ['ShopSphere simulated payment failed', 'ShopSphere simulated payment timeout'] },
    })
      .select('message -_id')
      .limit(limit + 1)
      .maxTimeMS(2000)
      .lean()
      .catch(() => null),
    TelemetryError.find({ ...scope, service: i.service })
      .select('kind level -_id')
      .limit(limit + 1)
      .maxTimeMS(2000)
      .lean()
      .catch(() => null),
    MetricRollup.find({
      ...base,
      service: i.service,
      res: '1m',
      kind: { $in: ['db', 'http'] },
      key: '_total',
      bucket: { $gte: new Date(Math.floor(from.getTime() / 60000) * 60000), $lte: until },
    })
      .select('kind c v -_id')
      .limit(130)
      .maxTimeMS(2000)
      .lean()
      .catch(() => null),
  ]);
  const observed = spans?.slice(0, limit) ?? [];
  const events: Event[] = failureLinks(observed);
  const push = (ts: string, kind: Event['kind'], text: string, service = i.service) =>
    events.push({ ts, kind, text, service });
  push(i.openedAt, 'opened', i.timeline.find((e) => e.type === 'opened')?.message ?? i.ruleLabel);
  if (i.resolvedAt)
    push(
      i.resolvedAt,
      'resolved',
      i.timeline.find((e) => e.type === 'resolved')?.message ?? 'Recovery confirmed',
    );
  for (const sample of i.evidence)
    if (sample.ts !== i.openedAt && sample.ts !== i.resolvedAt)
      push(sample.ts, 'reading', sample.value + ' ' + i.unit + ' · ' + sample.samples + ' samples');

  const runs = await linked(organization, i.projectId, i.id).catch(() => null);
  const plan = recommend(i, runs ?? []);
  const lab = [
    'Live service · manual review. ' + plan.manual,
    ...plan.options.map(
      (o) =>
        'Suggested rehearsal · ' +
        o.action.title +
        ' (' +
        o.action.risk +
        ' risk). Verify ' +
        o.action.check +
        '.',
    ),
  ];
  if (!runs) lab.push('Lab history unavailable.');
  for (const r of runs ?? []) {
    lab.push(
      'Run ' +
        r.id +
        ' · ' +
        r.action.title +
        ' · ' +
        r.state +
        (r.finished ? ' · ' + Math.round((r.finished - r.detected) / 1000) + ' s' : ''),
    );
    for (const e of r.events) {
      const s = e.sample;
      const line =
        e.state +
        ' · ' +
        e.role +
        ' · ' +
        e.message +
        (s ? ' · p95 ' + s.p95 + ' ms, HTTP errors ' + s.errorPct + '%, queue ' + s.queue : '');
      push(new Date(e.at).toISOString(), 'lab', line, r.action.target);
    }
    lab.push(
      r.state === 'SUCCEEDED'
        ? 'Lesson · Recheck the original live rule separately before declaring recovery.'
        : 'Follow-up · Check the last successful probe and review any reverted configuration before repeating.',
    );
  }
  const seen = new Set<string>();
  for (const s of observed) {
    if (!failed(s) || seen.has(s.service) || seen.size >= 20) continue;
    seen.add(s.service);
    push(
      s.ts.toISOString(),
      'failure',
      s.status >= 500 ? 'First sampled HTTP ' + s.status + ' in the window' : 'First sampled transport error',
      s.service,
    );
  }
  const related = adjacent.slice(0, 20).map((a) => {
    const rule = LIVE_RULE_LABELS[a.rule as LiveRule];
    push(a.openedAt.toISOString(), 'related', rule + ' opened', a.service);
    return {
      id: String(a._id),
      service: a.service,
      rule,
      openedAt: a.openedAt.toISOString(),
      resolvedAt: a.resolvedAt?.toISOString() ?? null,
    };
  });
  const prior = past.map((p) => ({
    id: String(p._id),
    openedAt: p.openedAt.toISOString(),
    resolvedAt: p.resolvedAt!.toISOString(),
    peak: p.peakValue,
    recovery: p.timeline.find((e) => e.type === 'resolved')?.message ?? null,
    lead: typeof p.analysis?.causes?.[0]?.target === 'string' ? String(p.analysis.causes[0].target) : null,
  }));
  const truncated =
    until.getTime() < end ||
    adjacent.length > 20 ||
    [spans, markers, logs].some((rows) => rows && rows.length > limit);
  const metrics = rollups?.length ? { requests: 0, serverErrors: 0, dbOps: 0, dbErrors: 0 } : null;
  if (metrics)
    for (const row of rollups ?? []) {
      if (row.kind === 'http') {
        metrics.requests += row.c ?? 0;
        metrics.serverErrors += Number(row.v?.s5 ?? 0);
      } else {
        metrics.dbOps += row.c ?? 0;
        metrics.dbErrors += Number(row.v?.err ?? 0);
      }
    }
  const signals = explainRanking(i);
  if (metrics?.dbErrors)
    signals.push({
      type: 'support',
      text:
        metrics.dbErrors +
        ' of ' +
        metrics.dbOps +
        ' database operations failed in overlapping minute buckets.',
    });
  if (i.rule === 'slow_db' && metrics?.dbOps && !metrics.dbErrors)
    signals.push({
      type: 'limit',
      text: 'Database operations were slow, but retained minute buckets show no database errors. A disconnection is unconfirmed.',
    });
  if (logs === null || rollups === null)
    signals.push({ type: 'limit', text: 'A supporting log or metric lookup was unavailable.' });
  return {
    lab,
    id: i.id,
    asOf: new Date(now).toISOString(),
    from: from.toISOString(),
    until: until.toISOString(),
    truncated,
    events: events.sort((a, b) => a.ts.localeCompare(b.ts)),
    prior,
    related,
    metrics,
    logs: logs?.length
      ? {
          entries: Math.min(limit, logs.length),
          errors: logs.slice(0, limit).filter((l) => l.kind === 'error' || l.level === 'error').length,
        }
      : null,
    impact: {
      ...checkoutCounts(observed),
      payments: markers?.length ? Math.min(markers.length, limit) : null,
      timeouts: markers?.length
        ? markers.slice(0, limit).filter((m) => m.message.endsWith('timeout')).length
        : null,
      scope: !spans || !markers ? 'unavailable' : truncated ? 'limited' : 'sampled',
    },
    signals,
  };
}
