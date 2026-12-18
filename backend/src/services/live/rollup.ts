import { HISTOGRAM_BUCKETS, histogramPercentile, LIVE_RANGE_MS, type LiveRange } from '@sentinel/shared';

export const RES_MS = { '10s': 10_000, '1m': 60_000 } as const;
export type Resolution = keyof typeof RES_MS;

export const floorTo = (ms: number, step: number) => Math.floor(ms / step) * step;
export const round = (n: number, d = 2) => {
  const f = 10 ** d;
  return Math.round(n * f) / f;
};

/** Range -> rollup resolution and chart step (at most ~90 points per series). */
export function rangeWindow(range: LiveRange, now: number) {
  const rangeMs = LIVE_RANGE_MS[range];
  const res: Resolution = rangeMs <= 3_600_000 ? '10s' : '1m';
  const resMs = RES_MS[res];
  const stepMs = Math.max(resMs, Math.ceil(rangeMs / 90 / resMs) * resMs);
  const to = now;
  const from = floorTo(now - rangeMs, resMs);
  return { rangeMs, res, resMs, stepMs, from, to };
}

export interface RollupLike {
  bucket: Date;
  c?: number;
  sum?: number;
  min?: number;
  max?: number;
  h?: Record<string, number>;
  v?: Record<string, number>;
  g?: Record<string, number | null>;
  m?: Record<string, number>;
}

/** Merges rollup documents: counters add, histograms merge exactly, maxima take the max. */
export class Agg {
  c = 0;
  sum = 0;
  max = 0;
  min = Infinity;
  readonly h = new Array<number>(HISTOGRAM_BUCKETS).fill(0);
  readonly v: Record<string, number> = {};
  readonly m: Record<string, number> = {};
  g: Record<string, number | null> = {};
  gAt = 0;

  add(d: RollupLike) {
    this.c += d.c ?? 0;
    this.sum += d.sum ?? 0;
    if ((d.max ?? 0) > this.max) this.max = d.max ?? 0;
    if (d.min !== undefined && d.min !== null && d.min < this.min) this.min = d.min;
    if (d.h) for (const [k, n] of Object.entries(d.h)) {
      const i = Number(k.slice(1));
      if (i >= 0 && i < HISTOGRAM_BUCKETS) this.h[i]! += n;
    }
    if (d.v) for (const [k, n] of Object.entries(d.v)) this.v[k] = (this.v[k] ?? 0) + n;
    if (d.m) for (const [k, n] of Object.entries(d.m)) this.m[k] = Math.max(this.m[k] ?? -Infinity, n);
    const at = d.bucket.getTime();
    if (d.g && at >= this.gAt) {
      this.g = { ...d.g };
      this.gAt = at;
    }
    return this;
  }

  val(k: string) {
    return this.v[k] ?? 0;
  }

  latency() {
    if (!this.c) return { avgMs: 0, p50Ms: 0, p95Ms: 0, p99Ms: 0, maxMs: 0 };
    return {
      avgMs: round(this.sum / this.c),
      p50Ms: histogramPercentile(this.h, 0.5, this.max),
      p95Ms: histogramPercentile(this.h, 0.95, this.max),
      p99Ms: histogramPercentile(this.h, 0.99, this.max),
      maxMs: round(this.max),
    };
  }
}

/** Groups rollups into chart steps from `from` to `to`; empty steps are returned as null points. */
export function stepSeries<T extends RollupLike>(
  docs: T[],
  from: number,
  to: number,
  stepMs: number,
  value: (agg: Agg, stepMs: number) => number | null,
  /** Value for steps without any rollup (0 for counters, null = no data for ratios and latencies). */
  empty: number | null = null,
) {
  const start = floorTo(from, stepMs);
  const steps = new Map<number, Agg>();
  for (const d of docs) {
    const k = floorTo(d.bucket.getTime(), stepMs);
    let a = steps.get(k);
    if (!a) steps.set(k, (a = new Agg()));
    a.add(d);
  }
  const out: Array<{ ts: string; value: number | null }> = [];
  for (let t = start; t <= to; t += stepMs) {
    const a = steps.get(t);
    const v = a ? value(a, stepMs) : empty;
    out.push({ ts: new Date(t).toISOString(), value: v === null || !Number.isFinite(v) ? null : round(v) });
  }
  return out;
}
