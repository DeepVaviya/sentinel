import type { SentinelClient } from '../core/client.js';
import type { TelemetryContext } from '../types/index.js';

const INSTRUMENTED = Symbol.for('sentinel.instrumented');

interface QueueLike {
  name: string;
  getJobCounts(...types: string[]): Promise<Record<string, number>>;
  getJobs(types: string[], start?: number, end?: number, asc?: boolean): Promise<Array<{ timestamp?: number } | undefined>>;
}
interface JobLike {
  timestamp?: number;
  processedOn?: number;
  finishedOn?: number;
  attemptsMade?: number;
  data?: unknown;
}
interface WorkerLike {
  name: string;
  on(event: 'completed' | 'failed', fn: (job: JobLike | undefined, ...rest: unknown[]) => void): unknown;
}

/**
 * Polls queue depth: waiting/active/delayed/failed/completed counts and the age of the oldest waiting job.
 * Two cheap Redis calls per queue per interval (not per request). Job payloads are never read.
 */
export function monitorQueues(client: SentinelClient, queues: QueueLike[], opts: { intervalMs?: number } = {}) {
  const intervalMs = opts.intervalMs ?? client.config.flushIntervalMs;
  const poll = async () => {
    if (!client.enabled) return;
    for (const q of queues) {
      try {
        const c = await q.getJobCounts('waiting', 'active', 'delayed', 'failed', 'completed');
        let oldest: number | null = null;
        if ((c.waiting ?? 0) > 0) {
          const [job] = await q.getJobs(['waiting'], 0, 0, true);
          if (job?.timestamp) oldest = Math.max(0, Date.now() - job.timestamp);
        }
        client.recordQueueSnapshot({
          name: q.name,
          waiting: c.waiting ?? 0,
          active: c.active ?? 0,
          delayed: c.delayed ?? 0,
          failed: c.failed ?? 0,
          completed: c.completed ?? 0,
          oldestWaitingAgeMs: oldest,
        });
      } catch {
        // Redis unavailable: skip this poll; the cache connection state already reflects it.
      }
    }
  };
  const timer = setInterval(() => void poll(), intervalMs);
  timer.unref();
  void poll();
  return { stop: () => clearInterval(timer), poll };
}

/** Reads only correlation ids that the producer stored with jobMetadata() under data.meta / data._sentinel. */
function jobContext(job: JobLike | undefined): TelemetryContext | undefined {
  const d = job?.data as { meta?: TelemetryContext; _sentinel?: TelemetryContext } | undefined;
  const m = d?._sentinel ?? d?.meta;
  return m && typeof m.correlationId === 'string' ? { correlationId: m.correlationId, parentRequestId: m.parentRequestId } : undefined;
}

/** Records job duration and outcome (completed / failed / retried) from BullMQ worker events. */
export function instrumentWorker(client: SentinelClient, worker: WorkerLike, opts: { contextOf?: (job: JobLike) => TelemetryContext | undefined } = {}) {
  const tagged = worker as unknown as Record<symbol, unknown>;
  if (tagged[INSTRUMENTED]) return;
  tagged[INSTRUMENTED] = true;
  const handle = (job: JobLike | undefined, outcome: 'completed' | 'failed') => {
    if (!job) return;
    const duration = job.processedOn && job.finishedOn ? job.finishedOn - job.processedOn : 0;
    client.recordJob(worker.name, duration, outcome, job.attemptsMade ?? 1, opts.contextOf?.(job) ?? jobContext(job));
  };
  worker.on('completed', (job) => handle(job, 'completed'));
  worker.on('failed', (job) => handle(job, 'failed'));
}
