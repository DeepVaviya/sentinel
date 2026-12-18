import { describe, expect, it } from 'vitest';
import { HttpAggregator } from '../src/metrics/aggregators.js';
import { HISTOGRAM_BOUNDS, LatencyRecorder, bucketIndex, percentileFromHistogram } from '../src/metrics/histogram.js';
import { SystemCollector } from '../src/collectors/system.js';
import { backoffMs, normalizePath, sanitizeMessage } from '../src/utils/index.js';

describe('histogram percentiles', () => {
  it('estimates percentiles within one bucket (~25%) of the exact value', () => {
    const r = new LatencyRecorder();
    const values = Array.from({ length: 1000 }, (_, i) => i + 1); // 1..1000 ms
    for (const v of values) r.record(v);
    const s = r.summary();
    expect(s.count).toBe(1000);
    expect(s.minMs).toBe(1);
    expect(s.maxMs).toBe(1000);
    for (const [p, exact] of [[50, 500], [95, 950], [99, 990]] as const) {
      const est = s[`p${p}` as 'p50'];
      expect(est).toBeGreaterThanOrEqual(exact * 0.99);
      expect(est).toBeLessThanOrEqual(exact * 1.26);
    }
  });

  it('never reports a percentile above the observed max', () => {
    const r = new LatencyRecorder();
    r.record(3);
    expect(r.percentile(99)).toBe(3);
  });

  it('puts values into increasing buckets and clamps the extremes', () => {
    expect(bucketIndex(0)).toBe(0);
    expect(bucketIndex(10)).toBeLessThan(bucketIndex(100));
    expect(bucketIndex(1e12)).toBe(HISTOGRAM_BOUNDS.length - 1);
  });

  it('merges sparse histograms exactly', () => {
    const a = new LatencyRecorder();
    const b = new LatencyRecorder();
    for (let i = 0; i < 90; i++) a.record(10);
    for (let i = 0; i < 10; i++) b.record(1000);
    const merged = new Array(HISTOGRAM_BOUNDS.length).fill(0);
    for (const [i, c] of [...a.sparse(), ...b.sparse()]) merged[i] += c;
    expect(percentileFromHistogram(merged, 0.5, 1000)).toBeLessThan(13);
    expect(percentileFromHistogram(merged, 0.95, 1000)).toBeGreaterThan(800);
  });
});

describe('HTTP aggregation', () => {
  it('splits 2xx/4xx/5xx and aborted per route, then resets', () => {
    const h = new HttpAggregator(10);
    h.record('GET', '/a', 200, 5);
    h.record('GET', '/a', 404, 5);
    h.record('GET', '/a', 503, 5);
    h.record('GET', '/a', 499, 5, true);
    const ev = h.drain()!;
    expect(ev.routes).toHaveLength(1);
    expect(ev.routes[0]).toMatchObject({ count: 4, status2xx: 1, status4xx: 2, status5xx: 1, aborted: 1 });
    expect(h.drain()).toBeNull();
  });

  it('folds routes beyond maxRoutes into [other]', () => {
    const h = new HttpAggregator(2);
    for (let i = 0; i < 10; i++) h.record('GET', `/r${i}`, 200, 1);
    expect(h.size).toBe(3);
    expect(h.drain()!.routes.find((r) => r.route === '[other]')!.count).toBe(8);
  });
});

describe('system metrics', () => {
  it('reads real process values', () => {
    const c = new SystemCollector();
    let x = 0;
    for (let i = 0; i < 2e6; i++) x += Math.sqrt(i);
    const ev = c.sample(3);
    c.stop();
    expect(x).toBeGreaterThan(0);
    expect(ev.cpuPercent).toBeGreaterThan(0);
    expect(ev.rssBytes).toBeGreaterThan(1e6);
    expect(ev.heapUsedBytes).toBeLessThanOrEqual(ev.heapTotalBytes);
    expect(ev.activeRequests).toBe(3);
    expect(ev.uptimeSec).toBeGreaterThanOrEqual(0);
  });
});

describe('utils', () => {
  it('normalizes dynamic path segments and drops queries', () => {
    expect(normalizePath('/api/products/65f1a2b3c4d5e6f708192a3b/reviews?page=2')).toBe('/api/products/:id/reviews');
    expect(normalizePath('/orders/123')).toBe('/orders/:id');
    expect(normalizePath('/api/products/blue-shirt')).toBe('/api/products/blue-shirt');
  });

  it('redacts secrets from messages', () => {
    const m = sanitizeMessage('user a@b.com token=abc123 Bearer xyz.abc snt_abcdefghijklmnopqrstuvwxyz mongodb://u:p@h/db card 4111111111111111 /x?password=1');
    for (const leaked of ['a@b.com', 'abc123', 'xyz.abc', 'snt_abc', 'u:p@h', '4111111111111111', 'password=1']) expect(m).not.toContain(leaked);
  });

  it('backs off exponentially with jitter and a cap', () => {
    expect(backoffMs(0, 1000, 30_000, () => 0)).toBe(500);
    expect(backoffMs(3, 1000, 30_000, () => 1)).toBe(8000);
    expect(backoffMs(20, 1000, 30_000, () => 1)).toBe(30_000);
  });
});
