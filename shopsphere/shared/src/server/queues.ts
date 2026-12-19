import { jobTrace } from './observability.js';
import { Queue, type ConnectionOptions, type JobsOptions } from 'bullmq';
import { QUEUES, type NotificationTemplate, type QueueName } from '../index.js';
import { currentContext } from './context.js';
import { parseRedisUrl } from './redis.js';

export interface BaseJob {
  traceparent?: string;
  correlationId?: string;
  /** Request that enqueued the job (request journey). Ids only, never payload. */
  parentRequestId?: string;
}
export interface OrderConfirmationJob extends BaseJob {
  orderId: string;
}
export interface NotificationJob extends BaseJob {
  dedupeKey: string;
  userId: string;
  to: string;
  template: NotificationTemplate;
  orderId: string | null;
  vars: Record<string, string | number>;
}
export interface OrderStatusJob extends BaseJob {
  orderId: string;
  to: 'SHIPPED' | 'DELIVERED';
}
export interface ReconciliationJob extends BaseJob {
  trigger: 'schedule' | 'manual';
}

export interface JobDataMap {
  [QUEUES.orderConfirmation]: OrderConfirmationJob;
  [QUEUES.notifications]: NotificationJob;
  [QUEUES.orderStatus]: OrderStatusJob;
  [QUEUES.inventoryReconciliation]: ReconciliationJob;
}

/** BullMQ needs maxRetriesPerRequest: null on its connections. */
export function bullConnection(url: string): ConnectionOptions {
  const r = parseRedisUrl(url);
  return { ...r, maxRetriesPerRequest: null };
}

export function bullPrefix(redisPrefix: string) {
  return `${redisPrefix}:bull`;
}

export const DEFAULT_JOB_OPTIONS: JobsOptions = {
  attempts: 5,
  backoff: { type: 'exponential', delay: 2000 },
  removeOnComplete: { count: 2000, age: 7 * 24 * 3600 },
  removeOnFail: { count: 5000 },
};

export type Queues = { [K in QueueName]: Queue };

export function createQueues(redisUrl: string, redisPrefix: string): Queues {
  const connection = parseRedisUrl(redisUrl);
  const prefix = bullPrefix(redisPrefix);
  const make = (name: QueueName) => {
    const queue = new Queue(name, {
      connection: { ...connection, maxRetriesPerRequest: 1 },
      prefix,
      defaultJobOptions: DEFAULT_JOB_OPTIONS,
    });
    // Queue errors are also surfaced by readiness and failed producer calls.
    queue.on('error', () => {
      /* reconnect handled by ioredis */
    });
    return queue;
  };
  return {
    [QUEUES.orderConfirmation]: make(QUEUES.orderConfirmation),
    [QUEUES.notifications]: make(QUEUES.notifications),
    [QUEUES.orderStatus]: make(QUEUES.orderStatus),
    [QUEUES.inventoryReconciliation]: make(QUEUES.inventoryReconciliation),
  } as Queues;
}

export async function closeQueues(queues: Queues) {
  await Promise.all(Object.values(queues).map((q) => q.close().catch(() => undefined)));
}

/**
 * Adds a job with a deterministic id (so retries of the same business event never enqueue twice) and
 * the current correlation id. Times out instead of hanging when Redis is down.
 */
export async function enqueue<Q extends QueueName>(
  queues: Queues,
  queue: Q,
  jobId: string,
  data: JobDataMap[Q],
  opts: { delay?: number; timeoutMs?: number } = {},
): Promise<void> {
  const ctx = currentContext();
  const correlationId = data.correlationId ?? ctx?.correlationId;
  const parentRequestId = data.parentRequestId ?? ctx?.requestId;
  const add = queues[queue].add(
    queue,
    { ...data, ...jobTrace(), correlationId, parentRequestId },
    { jobId, delay: opts.delay },
  );
  let timer: NodeJS.Timeout | undefined;
  try {
    await Promise.race([
      add,
      new Promise((_, reject) => {
        timer = setTimeout(
          () => reject(new Error(`Timed out adding job to ${queue}`)),
          opts.timeoutMs ?? 3000,
        );
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
