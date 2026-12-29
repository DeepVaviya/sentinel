import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { expect, it } from 'vitest';
import type { RecoveryRun } from '@sentinel/shared';
import { recoveryReport } from './recovery-report';
import { Metrics, Stage } from './recovery-panels';
it('does not present unobserved rates or durations as zero or successful', () => {
  const html = renderToStaticMarkup(
    createElement(Metrics, {
      stats: {
        manual: { restored: 0, retired: 0 },
        n: 0,
        successes: 0,
        failed: 0,
        rollbacks: 0,
        repeated: 0,
        timings: [],
        groups: [],
      },
    }),
  );
  expect(html).toContain('Insufficient data');
  expect(html).not.toContain('0%');
  expect(html).toContain('Manual outcomes unknown');
});
it('separates rollback failure, intervention and verified status', () => {
  for (const state of [
    'ROLLBACK_FAILED',
    'MANUAL_INTERVENTION_REQUIRED',
    'SUCCEEDED',
    'CANCELLED',
  ] as const) {
    const html = renderToStaticMarkup(createElement(Stage, { state }));
    expect(html).toContain(state.toLowerCase().replaceAll('_', ' '));
    expect(html.includes('text-critical')).toBe(
      state === 'ROLLBACK_FAILED' || state === 'MANUAL_INTERVENTION_REQUIRED',
    );
  }
});

it('keeps a standalone lab report separate from live health and does not invent an after measurement', () => {
  const run = {
    incident: 'lab-check',
    state: 'REJECTED',
    detected: 1000,
    finished: 3000,
    healthy: 0,
    action: {
      title: 'Test cache',
      target: 'shopsphere-lab/catalog',
      id: 'restore-cache',
      version: 1,
      mode: 'Isolated recovery',
      risk: 'low',
      before: 'Cold key',
      after: 'Warm key',
      check: 'Check hit',
      required: 4,
    },
    baseline: {
      successPct: 100,
      errorPct: 0,
      p50: 1,
      p95: 3,
      p99: 3,
      dbMs: 1,
      mongo: true,
      redis: true,
      hitPct: 0,
      queue: 0,
      failed: 0,
      retries: 0,
      ready: true,
      slo: true,
      cpuPct: 1,
      rssMb: 10,
    },
    events: [{ at: 3000, state: 'REJECTED', role: 'developer', message: 'Needs review' }],
  } as RecoveryRun;
  const text = recoveryReport(run);
  expect(text).toContain('Needs review');
  expect(text).toContain('No post-change verification sample');
  expect(text).toContain('No linked live incident');
  expect(text).not.toContain('undefined');
});
