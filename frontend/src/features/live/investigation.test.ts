import { it, expect } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import type { InvestigationDTO, LiveIncidentDTO } from '@sentinel/shared';
import { understand, exposure, report } from './investigation';
import { Replay, Impact, History, Postmortem } from './incident-panels';

const ts = '2026-12-26T18:54:54.000Z';
const i: LiveIncidentDTO = {
  id: '1',
  projectId: 'p',
  source: 'LIVE',
  detectionMethod: 'RULE_BASED',
  environment: 'development',
  rule: 'slow_db',
  ruleLabel: 'Database slowdown',
  service: 'catalog',
  subject: null,
  title: 'slow',
  severity: 'warning',
  status: 'open',
  openedAt: ts,
  resolvedAt: null,
  threshold: 500,
  unit: 'ms',
  lastValue: 620,
  peakValue: 630,
  evidence: [],
  timeline: [],
};
const data: InvestigationDTO = {
  id: i.id,
  from: ts,
  until: ts,
  asOf: ts,
  truncated: false,
  events: [{ kind: 'opened', ts, text: 'Opened', service: 'catalog' }],
  prior: [],
  related: [],
  signals: [],
  metrics: null,
  logs: null,
  impact: { observed: null, failed: null, payments: null, timeouts: null, scope: 'sampled' },
};
it('keeps topic and metric for follow-ups without treating model replies as instructions', () => {
  const first = understand('Show me the slowest services in the last hour');
  expect(first).toMatchObject({ view: 'Trends', metric: 'p95', range: '1h' });
  const second = understand('What about the last 15 minutes?', first);
  expect(second).toMatchObject({ view: 'Trends', metric: 'p95', range: '15m' });
  expect(understand('And p99?', second)).toMatchObject({ view: 'Trends', metric: 'p99', range: '15m' });
  expect(understand('Explain that', understand('How did it recover?')).topic).toBe('recovery');
  expect(understand('What likely caused this incident?', second).view).toBe('Ask');
  expect(understand('show similar incidents').view).toBe('History');
  expect(understand('replay the incident').view).toBe('Replay');
  expect(understand('How many failed payments?').view).toBe('Impact');
  expect(understand('draft a postmortem').view).toBe('Postmortem');
});
it('keeps absent data unknown and computes only explicitly requested basket exposure', () => {
  expect(exposure(null, '123')).toBeNull();
  expect(exposure(2, '')).toBeNull();
  expect(exposure(3, '-1')).toBeNull();
  expect(exposure(3, '50.77')).toBe(152.31);
  expect(exposure(0, '50')).toBe(0);
  expect(report(i, data)).toContain('No retained checkout samples');
  expect(report(i, data)).toContain('Still open');
});
it('exports linked rehearsals with independent evidence and printable Markdown controls', () => {
  const linked = {
    ...data,
    lab: ['Run 7 · ROLLED_BACK'],
    events: [
      ...data.events,
      { kind: 'lab' as const, ts, service: 'shopsphere-lab/catalog', text: 'Restored snapshot' },
    ],
  };
  const draft = report(i, linked);
  expect(draft).toContain('Run 7 · ROLLED_BACK');
  expect(draft).toContain('Restored snapshot');
  expect(draft).toContain('Still open');
  expect(renderToStaticMarkup(createElement(Postmortem, { data: linked, incident: i }))).toContain(
    'Print report',
  );
});
it('renders the single-event state without fabricating links, lost revenue or prior incidents', () => {
  const props = { data, incident: i };
  expect(renderToStaticMarkup(createElement(Replay, props))).toContain('Replay position');
  expect(renderToStaticMarkup(createElement(History, props))).toContain('No earlier matching');
  expect(renderToStaticMarkup(createElement(Impact, props))).toContain('Estimate unavailable');
  expect(renderToStaticMarkup(createElement(Postmortem, props))).toContain('Interim report');
});
