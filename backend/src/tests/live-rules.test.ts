import { Types } from 'mongoose';
import { describe, expect, it } from 'vitest';
import { HISTOGRAM_BOUNDS, histogramPercentile } from '@sentinel/shared';
import { HISTOGRAM_BOUNDS as SDK_BOUNDS } from '@sentinel-ai/sdk';
import { computeStatus, dbRecovery, defaultThresholds, observe } from '../services/live/monitor.js';
import { Agg, rangeWindow, stepSeries } from '../services/live/rollup.js';
import { errorFingerprint } from '../services/live/ingest.service.js';
import { generateKey, maskKey } from '../services/live/keys.service.js';

const t = defaultThresholds();
const now = 1_800_000_000_000;
const svc = (lastSeenAgoMs: number | null) => ({
  _id: new Types.ObjectId(),
  organization: new Types.ObjectId(),
  project: new Types.ObjectId(),
  environment: 'development',
  name: 'svc',
  lastHeartbeatAt: lastSeenAgoMs === null ? null : new Date(now - lastSeenAgoMs),
  lastTelemetryAt: null,
});
const win = (over: Partial<Parameters<typeof observe>[1] & object> = {}) => ({
  requests: 100,
  errors5xx: 0,
  p95Ms: 50,
  dbOps: 50,
  dbP95Ms: 5,
  cpuAvg: 10,
  rssMbAvg: 100,
  systemSamples: 12,
  queues: new Map<string, number[]>(),
  ...over,
});

describe('service status', () => {
  it('UNKNOWN before the first heartbeat, OFFLINE after the grace period', () => {
    expect(computeStatus(svc(null), undefined, t, now).status).toBe('UNKNOWN');
    expect(computeStatus(svc(t.offlineAfterMs - 1000), undefined, t, now).status).toBe('HEALTHY');
    expect(computeStatus(svc(t.offlineAfterMs + 1000), win(), t, now).status).toBe('OFFLINE');
  });

  it('DEGRADED on error rate, latency or CPU only with enough requests', () => {
    expect(computeStatus(svc(1000), win({ errors5xx: 20 }), t, now).status).toBe('DEGRADED');
    expect(computeStatus(svc(1000), win({ requests: 5, errors5xx: 5 }), t, now).status).toBe('DEGRADED');
    expect(computeStatus(svc(1000), win({ p95Ms: 2500 }), t, now).status).toBe('DEGRADED');
    expect(computeStatus(svc(1000), win({ cpuAvg: 95 }), t, now).status).toBe('DEGRADED');
  });
});

describe('rule observations', () => {
  const verdict = (w: ReturnType<typeof win>, rule: string) =>
    observe(svc(1000), w, t, now).find((o) => o.rule === rule)?.verdict;

  it('applies thresholds with a hysteresis band', () => {
    expect(verdict(win({ cpuAvg: 90 }), 'cpu_sustained')).toBe('breach');
    expect(verdict(win({ cpuAvg: 75 }), 'cpu_sustained')).toBe('neutral'); // between 80% of threshold and threshold
    expect(verdict(win({ cpuAvg: 50 }), 'cpu_sustained')).toBe('healthy');
    expect(verdict(win({ cpuAvg: 99, systemSamples: 1 }), 'cpu_sustained')).toBe('neutral'); // too few samples
    expect(verdict(win({ rssMbAvg: 2000 }), 'memory_sustained')).toBe('breach');
    expect(verdict(win({ p95Ms: 1600 }), 'slow_api')).toBe('breach');
    expect(verdict(win({ dbP95Ms: 600 }), 'slow_db')).toBe('breach');
    expect(verdict(win({ dbP95Ms: 600, dbOps: 2 }), 'slow_db')).toBe('neutral');
  });

  it('queue backlog must be over the threshold AND growing', () => {
    const q = (series: number[]) =>
      observe(svc(1000), win({ queues: new Map([['emails', series]]) }), t, now).find(
        (o) => o.rule === 'queue_backlog',
      )!.verdict;
    expect(q([100, 150])).toBe('breach');
    expect(q([200, 150])).toBe('neutral');
    expect(q([10, 20])).toBe('healthy');
    expect(q([500])).toBe('neutral');
  });

  it('offline services only evaluate the heartbeat rule', () => {
    const obs = observe(svc(t.offlineAfterMs + 1), win({ cpuAvg: 99 }), t, now);
    expect(obs.map((o) => o.rule)).toEqual(['heartbeat_stopped']);
    expect(obs[0]!.verdict).toBe('breach');
  });
});

describe('rollup math', () => {
  it('uses the same histogram buckets as the SDK', () => {
    expect(HISTOGRAM_BOUNDS).toEqual(SDK_BOUNDS);
  });

  it('merges histograms across rollups', () => {
    const a = new Agg().add({ bucket: new Date(0), c: 90, sum: 900, max: 10, h: { b17: 90 } });
    a.add({ bucket: new Date(10_000), c: 10, sum: 10_000, max: 1000, h: { b38: 10 } });
    const l = a.latency();
    expect(l.avgMs).toBe(109);
    expect(l.p50Ms).toBeLessThan(15);
    expect(l.p99Ms).toBeGreaterThan(500);
    expect(histogramPercentile([0, 0, 0], 0.5)).toBe(0);
  });

  it('bounds chart points and fills empty steps', () => {
    for (const r of ['5m', '15m', '1h', '6h', '24h'] as const) {
      const w = rangeWindow(r, now);
      const s = stepSeries([], w.from, now, w.stepMs, () => 1, 0);
      expect(s.length).toBeLessThanOrEqual(92);
      expect(s.every((p) => p.value === 0)).toBe(true);
    }
    expect(rangeWindow('1h', now).res).toBe('10s');
    expect(rangeWindow('6h', now).res).toBe('1m');
  });
});

describe('keys and fingerprints', () => {
  it('generates distinct random keys and masks them', () => {
    const a = generateKey();
    const b = generateKey();
    expect(a.apiKey).not.toBe(b.apiKey);
    expect(a.hash).toHaveLength(64);
    const secret = a.apiKey.slice(`snt_${a.prefix}_`.length);
    expect(secret).toHaveLength(32);
    expect(maskKey(a.prefix, a.last4)).not.toContain(secret.slice(0, 8));
  });

  it('groups errors that differ only by numbers or ids', () => {
    expect(errorFingerprint('s', 'E', '/a', 'order 123 failed')).toBe(
      errorFingerprint('s', 'E', '/a', 'order 456 failed'),
    );
    expect(errorFingerprint('s', 'E', '/a', 'x')).not.toBe(errorFingerprint('s', 'F', '/a', 'x'));
  });
});

it('distinguishes low volume, missing data, Redis and Mongo failures', () => {
  expect(computeStatus(svc(10), win({ requests: 1, errors5xx: 1 }), t, now).status).toBe('UNKNOWN');
  for (const dep of ['db', 'cache'])
    expect(
      computeStatus({ ...svc(10), [dep]: { at: new Date(now), state: 'disconnected' } }, undefined, t, now)
        .status,
    ).toBe('DEGRADED');
});
it('requires fresh evidence, supports idle probes, low and normal traffic and rejects errors', () => {
  const s = { ...svc(10), probe: { at: new Date(now), ok: true, ms: 14 } };
  expect(dbRecovery(s, undefined, t, now, now - 1).verdict).toBe('healthy');
  expect(dbRecovery(s, undefined, t, now, now).verdict).toBe('neutral');
  expect(dbRecovery(svc(10), undefined, t, now, 0).verdict).toBe('neutral');
  for (const dbOps of [1, 50])
    expect(dbRecovery(svc(10), win({ dbOps, dbAt: now }), t, now, now - 1).verdict).toBe('healthy');
  expect(dbRecovery(s, win({ dbErrors: 1 }), t, now, 0).verdict).toBe('breach');
});
