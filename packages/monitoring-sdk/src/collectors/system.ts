import { monitorEventLoopDelay, type IntervalHistogram } from 'node:perf_hooks';
import { round2 } from '../metrics/histogram.js';
import type { SystemEvent } from '../types/index.js';
import { newId } from '../utils/index.js';

/**
 * Process-level metrics from native Node.js APIs. These describe THIS process only, never the host:
 * CPU is process.cpuUsage() delta / wall-clock delta (100 = one full core), memory is process.memoryUsage().
 */
export class SystemCollector {
  private lastCpu = process.cpuUsage();
  private lastAt = process.hrtime.bigint();
  private loop: IntervalHistogram;

  constructor() {
    this.loop = monitorEventLoopDelay({ resolution: 20 });
    this.loop.enable();
  }

  sample(activeRequests: number): SystemEvent {
    const now = process.hrtime.bigint();
    const cpu = process.cpuUsage(this.lastCpu);
    const elapsedUs = Number(now - this.lastAt) / 1000;
    this.lastCpu = process.cpuUsage();
    this.lastAt = now;
    const cpuPercent = elapsedUs > 0 ? ((cpu.user + cpu.system) / elapsedUs) * 100 : 0;
    const mem = process.memoryUsage();
    const ns = (v: number) => (Number.isFinite(v) ? round2(v / 1e6) : 0);
    const loop = { p50: ns(this.loop.percentile(50)), p99: ns(this.loop.percentile(99)), max: ns(this.loop.max) };
    this.loop.reset();
    return {
      type: 'system',
      id: newId(),
      ts: new Date().toISOString(),
      cpuPercent: round2(Math.max(0, cpuPercent)),
      rssBytes: mem.rss,
      heapUsedBytes: mem.heapUsed,
      heapTotalBytes: mem.heapTotal,
      externalBytes: mem.external,
      eventLoopDelayMs: loop,
      uptimeSec: Math.round(process.uptime()),
      activeRequests,
    };
  }

  stop() {
    this.loop.disable();
  }
}
