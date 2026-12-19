import { observer } from './observability.js';
import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import type { SentinelClient } from '@sentinel-ai/sdk';
import { round1 } from './context.js';

export type Labels = Record<string, string | number>;

const RESERVOIR = 1024;

class Summary {
  count = 0;
  sum = 0;
  max = 0;
  private samples: number[] = [];
  private next = 0;

  observe(v: number) {
    this.count++;
    this.sum += v;
    if (v > this.max) this.max = v;
    if (this.samples.length < RESERVOIR) this.samples.push(v);
    else {
      this.samples[this.next] = v;
      this.next = (this.next + 1) % RESERVOIR;
    }
  }

  quantiles() {
    const sorted = [...this.samples].sort((a, b) => a - b);
    const q = (p: number) =>
      sorted.length ? (sorted[Math.min(sorted.length - 1, Math.floor(p * sorted.length))] ?? 0) : 0;
    return { p50: round1(q(0.5)), p95: round1(q(0.95)), p99: round1(q(0.99)) };
  }
}

function keyOf(name: string, labels: Labels) {
  const parts = Object.keys(labels)
    .sort()
    .map((k) => `${k}=${labels[k]}`);
  return `${name}{${parts.join(',')}}`;
}

/**
 * In-process measurements of real work (requests, database operations, cache lookups, dependency calls,
 * jobs, queue depth). Exposed as JSON on GET /metrics. Phase 3 replaces the transport, not the data.
 */
export class Metrics {
  readonly startedAt = new Date();
  /** Sentinel SDK client when live monitoring is enabled (Phase 3); null otherwise. */
  sentinel: SentinelClient | null = null;
  private counters = new Map<string, { name: string; labels: Labels; value: number }>();
  private summaries = new Map<string, { name: string; labels: Labels; s: Summary }>();
  private gauges = new Map<string, { name: string; labels: Labels; value: number; updatedAt: string }>();
  private loop: IntervalHistogram;

  constructor(
    readonly service: string,
    readonly version: string,
  ) {
    this.loop = monitorEventLoopDelay({ resolution: 20 });
    this.loop.enable();
  }

  inc(name: string, labels: Labels = {}, by = 1) {
    const k = keyOf(name, labels);
    observer.metric('count', name, labels, by);
    const c = this.counters.get(k);
    if (c) c.value += by;
    else this.counters.set(k, { name, labels, value: by });
  }

  observe(name: string, labels: Labels, value: number, status?: number) {
    const k = keyOf(name, labels);
    if (observer.enabled) observer.metric('duration', name, status ? { ...labels, status } : labels, value);
    let entry = this.summaries.get(k);
    if (!entry) {
      entry = { name, labels, s: new Summary() };
      this.summaries.set(k, entry);
    }
    entry.s.observe(value);
  }

  setGauge(name: string, labels: Labels, value: number) {
    observer.metric('gauge', name, labels, value);
    this.gauges.set(keyOf(name, labels), { name, labels, value, updatedAt: new Date().toISOString() });
  }

  /** Sum of a counter across all label sets matching `match`. */
  counter(name: string, match: Labels = {}): number {
    let total = 0;
    for (const c of this.counters.values()) {
      if (c.name !== name) continue;
      if (Object.entries(match).every(([k, v]) => String(c.labels[k]) === String(v))) total += c.value;
    }
    return total;
  }

  snapshot() {
    const mem = process.memoryUsage();
    return {
      service: this.service,
      version: this.version,
      startedAt: this.startedAt.toISOString(),
      uptimeSec: Math.round(process.uptime()),
      timestamp: new Date().toISOString(),
      process: {
        pid: process.pid,
        rssMb: round1(mem.rss / 1048576),
        heapUsedMb: round1(mem.heapUsed / 1048576),
        eventLoopDelayMs: {
          p50: round1(this.loop.percentile(50) / 1e6),
          p99: round1(this.loop.percentile(99) / 1e6),
          max: round1(this.loop.max / 1e6),
        },
      },
      counters: [...this.counters.values()],
      durations: [...this.summaries.values()].map(({ name, labels, s }) => ({
        name,
        labels,
        count: s.count,
        avgMs: round1(s.sum / Math.max(1, s.count)),
        maxMs: round1(s.max),
        ...s.quantiles(),
      })),
      gauges: [...this.gauges.values()],
    };
  }

  stop() {
    this.loop.disable();
  }
}
