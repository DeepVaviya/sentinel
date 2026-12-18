import type { HistogramData, LatencySummary } from '../types/index.js';

/**
 * Fixed exponential latency buckets shared by the SDK and the Sentinel server, so histograms
 * from different windows, instances and services merge exactly. Bucket i covers
 * (BOUNDS[i-1], BOUNDS[i]] milliseconds; each bound is 25% above the previous one. A percentile is reported
 * as its bucket's upper bound (clamped to the max), so it is at most 25% above the true value. Last bucket is open-ended.
 */
export const HISTOGRAM_BASE_MS = 0.25;
export const HISTOGRAM_GROWTH = 1.25;
export const HISTOGRAM_BUCKETS = 60;
export const HISTOGRAM_BOUNDS: readonly number[] = Array.from(
  { length: HISTOGRAM_BUCKETS },
  (_, i) => Math.round(HISTOGRAM_BASE_MS * HISTOGRAM_GROWTH ** i * 1000) / 1000,
);

export function bucketIndex(ms: number): number {
  if (!(ms > HISTOGRAM_BASE_MS)) return 0;
  const i = Math.ceil(Math.log(ms / HISTOGRAM_BASE_MS) / Math.log(HISTOGRAM_GROWTH) - 1e-9);
  return Math.min(HISTOGRAM_BUCKETS - 1, i);
}

/** Percentile from a merged histogram: the upper bound of the bucket holding the rank, clamped to the observed max. */
export function percentileFromHistogram(counts: ArrayLike<number>, p: number, maxMs = Infinity): number {
  let total = 0;
  for (let i = 0; i < counts.length; i++) total += counts[i] ?? 0;
  if (!total) return 0;
  const rank = Math.max(1, Math.ceil(p * total));
  let seen = 0;
  for (let i = 0; i < counts.length; i++) {
    seen += counts[i] ?? 0;
    if (seen >= rank) return round2(Math.min(HISTOGRAM_BOUNDS[i] ?? maxMs, maxMs));
  }
  return round2(Math.min(HISTOGRAM_BOUNDS[HISTOGRAM_BUCKETS - 1] ?? 0, maxMs));
}

export function round2(n: number): number {
  return Math.round(n * 100) / 100;
}

/** A bounded latency recorder: O(1) memory regardless of traffic. */
export class LatencyRecorder {
  count = 0;
  sum = 0;
  min = Infinity;
  max = 0;
  readonly counts = new Uint32Array(HISTOGRAM_BUCKETS);

  record(ms: number) {
    const v = ms < 0 || !Number.isFinite(ms) ? 0 : ms;
    this.count++;
    this.sum += v;
    if (v < this.min) this.min = v;
    if (v > this.max) this.max = v;
    this.counts[bucketIndex(v)]!++;
  }

  percentile(p: number): number {
    return percentileFromHistogram(this.counts, p, this.max);
  }

  sparse(): HistogramData {
    const out: HistogramData = [];
    for (let i = 0; i < this.counts.length; i++) if (this.counts[i]) out.push([i, this.counts[i]!]);
    return out;
  }

  summary(): LatencySummary {
    return {
      count: this.count,
      sumMs: round2(this.sum),
      minMs: this.count ? round2(this.min) : 0,
      maxMs: round2(this.max),
      p50: this.percentile(0.5),
      p95: this.percentile(0.95),
      p99: this.percentile(0.99),
      hist: this.sparse(),
    };
  }
}
