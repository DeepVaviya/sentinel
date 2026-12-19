import { observer } from '@shopsphere/shared/server';
import { performance } from 'node:perf_hooks';
import { Worker, type Job, type Processor } from 'bullmq';
import { z } from 'zod';
import {
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  QUEUE_NAMES,
  QUEUES,
  type FailedJob,
  type Notification,
  type Order,
  type QueueCounts,
  type QueueName,
  type QueueOverview,
} from '@shopsphere/shared';
import {
  authUser,
  bullConnection,
  bullPrefix,
  classifyError,
  closeQueues,
  createQueues,
  createServiceApp,
  createServiceBase,
  enqueue,
  HttpError,
  iso,
  maskEmail,
  newContext,
  notFound,
  objectIdLike,
  parse,
  requireAdmin,
  requireCustomer,
  round1,
  runWithContext,
  timedCheck,
  type JobDataMap,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createWorkerModels } from './models.js';
import { renderEmail } from './templates.js';

const CONCURRENCY: Record<QueueName, number> = {
  [QUEUES.orderConfirmation]: 4,
  [QUEUES.notifications]: 8,
  [QUEUES.orderStatus]: 4,
  [QUEUES.inventoryReconciliation]: 1,
};
const QUEUE_STATES = [
  'waiting',
  'active',
  'delayed',
  'failed',
  'completed',
  'paused',
  'prioritized',
] as const;

interface NotificationLean {
  _id: { toString(): string };
  template: Notification['template'];
  subject: string;
  body: string;
  orderId?: string | null;
  read?: boolean;
  deliveredAt: Date;
}

const toNotification = (n: NotificationLean): Notification => ({
  id: n._id.toString(),
  template: n.template,
  subject: n.subject,
  body: n.body,
  orderId: n.orderId ?? null,
  read: n.read ?? false,
  deliveredAt: iso(n.deliveredAt) ?? '',
  channel: 'simulated-email',
});

export function createWorkersService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'workers', { logger: opts.logger, db: 'notifications' });
  const { logger, mongo, metrics } = base;
  const { Notification: NotificationModel } = createWorkerModels(mongo.conn, (s) => mongo.instrument(s));
  const queues = createQueues(config.redis.url, config.redis.prefix);
  const orders = base.client('order', 10_000);
  const products = base.client('product', 30_000);
  const workers: Worker[] = [];
  let sampler: NodeJS.Timeout | undefined;

  // ---- Processors: every one is idempotent, so BullMQ retries are always safe -----------------
  const processors: { [Q in QueueName]: (job: Job<JobDataMap[Q]>) => Promise<unknown> } = {
    [QUEUES.orderConfirmation]: async (job) => {
      const order = await orders.get<Order>(`/internal/orders/${job.data.orderId}`);
      if (!['CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(order.status))
        return { skipped: true, status: order.status };
      const dedupeKey = `order_confirmed-${order.id}-once`;
      await enqueue(queues, QUEUES.notifications, dedupeKey, {
        dedupeKey,
        userId: order.userId,
        to: order.customer.email,
        template: 'order_confirmed',
        orderId: order.id,
        vars: {
          orderNumber: order.orderNumber,
          customerName: order.customer.name,
          total: order.totals.total,
          itemCount: order.totals.itemCount,
          paymentLabel: PAYMENT_METHOD_LABELS[order.payment.method],
        },
      });
      await orders.post(`/internal/orders/${order.id}/confirmation-sent`);
      return { emailQueued: true };
    },

    [QUEUES.notifications]: async (job) => {
      const d = job.data;
      const { subject, body } = renderEmail(d.template, d.vars);
      const res = await NotificationModel.updateOne(
        { dedupeKey: d.dedupeKey },
        {
          $setOnInsert: {
            userId: d.userId,
            to: d.to,
            template: d.template,
            subject,
            body,
            orderId: d.orderId,
            correlationId: d.correlationId ?? null,
            deliveredAt: new Date(),
          },
        },
        { upsert: true },
      );
      const delivered = res.upsertedCount === 1;
      metrics.inc('notifications_total', {
        template: d.template,
        outcome: delivered ? 'delivered' : 'duplicate',
      });
      logger.info(
        {
          event: delivered ? 'email_simulated' : 'email_duplicate_suppressed',
          template: d.template,
          to: maskEmail(d.to),
          orderId: d.orderId,
        },
        delivered ? `Simulated email delivered: ${subject}` : 'Duplicate email suppressed',
      );
      return { delivered };
    },

    [QUEUES.orderStatus]: async (job) => {
      try {
        return await orders.post<{ skipped: boolean }>(`/internal/orders/${job.data.orderId}/advance`, {
          to: job.data.to,
        });
      } catch (err) {
        // A cancelled order is not an error to retry: there is nothing left to ship.
        if (err instanceof HttpError && err.code === 'INVALID_TRANSITION')
          return { skipped: true, reason: err.message };
        throw err;
      }
    },

    [QUEUES.inventoryReconciliation]: async () => {
      const inventory = await products.post('/internal/reconcile');
      const ordersSummary = await orders.post('/internal/reconcile');
      logger.info(
        { event: 'reconciliation_completed', inventory, orders: ordersSummary },
        'Reconciliation completed',
      );
      return { inventory, orders: ordersSummary };
    },
  };

  /** Runs a job inside an async context carrying its correlation id, and measures it. */
  function instrumented<Q extends QueueName>(queue: Q): Processor<JobDataMap[Q]> {
    return async (job) => {
      const ctx = newContext({
        correlationId: job.data.correlationId,
        parentRequestId: job.data.parentRequestId,
      });
      const journey = {
        correlationId: ctx.correlationId,
        requestId: ctx.requestId,
        parentRequestId: ctx.parentRequestId,
      };
      return runWithContext(ctx, () =>
        observer.job(queue, job.data.traceparent, ctx.correlationId, job.attemptsMade + 1, async () => {
          const start = performance.now();
          if (job.attemptsMade > 0) metrics.inc('job_retries_total', { queue });
          try {
            const result = await processors[queue](job as never);
            const ms = performance.now() - start;
            metrics.observe('job_duration_ms', { queue, outcome: 'completed' }, ms);
            metrics.sentinel?.recordJob(queue, ms, 'completed', job.attemptsMade + 1, journey);
            metrics.inc('jobs_total', { queue, outcome: 'completed' });
            logger.info(
              {
                event: 'job_completed',
                queue,
                jobId: job.id,
                attempt: job.attemptsMade + 1,
                durationMs: round1(ms),
                correlationId: ctx.correlationId,
                db: ctx.db,
                deps: ctx.deps,
              },
              `${queue} job ${job.id} completed in ${round1(ms)} ms`,
            );
            return result;
          } catch (err) {
            const ms = performance.now() - start;
            const e = err instanceof HttpError ? err : null;
            const maxAttempts = job.opts.attempts ?? 1;
            const final = job.attemptsMade + 1 >= maxAttempts;
            metrics.observe('job_duration_ms', { queue, outcome: 'failed' }, ms);
            metrics.sentinel?.recordJob(queue, ms, 'failed', job.attemptsMade + 1, journey);
            metrics.sentinel?.log(
              final ? 'error' : 'warn',
              final ? `${queue} job failed permanently` : `${queue} job failed; will retry`,
              {
                queue,
                attempt: job.attemptsMade + 1,
                maxAttempts,
                errorClass: e ? classifyError(e.status, e.code) : 'internal',
              },
            );
            metrics.inc('jobs_total', { queue, outcome: final ? 'failed' : 'retrying' });
            logger[final ? 'error' : 'warn'](
              {
                event: final ? 'job_failed' : 'job_attempt_failed',
                queue,
                jobId: job.id,
                attempt: job.attemptsMade + 1,
                maxAttempts,
                durationMs: round1(ms),
                errorClass: e ? classifyError(e.status, e.code) : 'internal',
                err: (err as Error).message,
                correlationId: ctx.correlationId,
              },
              final
                ? `${queue} job ${job.id} failed permanently`
                : `${queue} job ${job.id} failed; will retry`,
            );
            throw err;
          }
        }),
      );
    };
  }

  async function counts(queue: QueueName): Promise<QueueCounts> {
    const c = await queues[queue].getJobCounts(...QUEUE_STATES);
    return Object.fromEntries(QUEUE_STATES.map((s) => [s, c[s] ?? 0])) as unknown as QueueCounts;
  }

  async function sampleDepth() {
    if (base.redis.status !== 'ready') return;
    for (const q of QUEUE_NAMES) {
      try {
        const c = await counts(q);
        for (const s of QUEUE_STATES) metrics.setGauge('queue_depth', { queue: q, state: s }, c[s]);
        if (metrics.sentinel) {
          // Age of the oldest waiting job: one extra cheap call, only when something is waiting.
          let oldest: number | null = null;
          if (c.waiting > 0) {
            const [job] = await queues[q].getJobs(['waiting'], 0, 0, true);
            if (job?.timestamp) oldest = Math.max(0, Date.now() - job.timestamp);
          }
          metrics.sentinel.recordQueueSnapshot({
            name: q,
            waiting: c.waiting + c.prioritized,
            active: c.active,
            delayed: c.delayed,
            failed: c.failed,
            completed: c.completed,
            oldestWaitingAgeMs: oldest,
          });
        }
      } catch (err) {
        logger.debug({ err: (err as Error).message, queue: q }, 'Queue depth sample failed');
      }
    }
  }

  const app = createServiceApp({
    name: base.name,
    version: base.version,
    logger,
    metrics,
    internalToken: base.internalToken,
    readiness: async () => {
      const checks = await base.readiness({ redisRequired: true });
      return {
        ...checks,
        queues: checks.redis?.ok
          ? await timedCheck(() => queues[QUEUES.notifications].getJobCounts('waiting'), 650)
          : { ok: false, detail: 'Redis unavailable, queue check skipped' },
        workers: {
          ok: workers.length === QUEUE_NAMES.length && workers.every((w) => w.isRunning()),
          detail: `${workers.filter((w) => w.isRunning()).length}/${QUEUE_NAMES.length} running`,
        },
      };
    },
    routes: (app) => {
      app.get('/notifications', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const [docs, unread] = await Promise.all([
          NotificationModel.find({ userId }).sort({ deliveredAt: -1 }).limit(50).lean<NotificationLean[]>(),
          NotificationModel.countDocuments({ userId, read: false }),
        ]);
        res.json({ items: docs.map(toNotification), unread });
      });

      app.post('/notifications/read-all', requireCustomer, async (req, res) => {
        const r = await NotificationModel.updateMany(
          { userId: authUser(req).id, read: false },
          { $set: { read: true } },
        );
        res.json({ updated: r.modifiedCount });
      });

      app.post('/notifications/:id/read', requireCustomer, async (req, res) => {
        const id = parse(objectIdLike, req.params.id);
        const r = await NotificationModel.updateOne(
          { _id: id, userId: authUser(req).id },
          { $set: { read: true } },
        );
        if (!r.matchedCount) throw notFound('Notification');
        res.json({ updated: r.modifiedCount });
      });

      app.get('/admin/queues', requireAdmin, async (_req, res) => {
        const out: QueueOverview[] = [];
        for (const queue of QUEUE_NAMES) {
          const failed = await queues[queue].getFailed(0, 19);
          out.push({
            queue,
            counts: await counts(queue),
            failed: failed.map((j): FailedJob => ({
              id: String(j.id),
              name: j.name,
              failedReason: (j.failedReason ?? '').slice(0, 300),
              attemptsMade: j.attemptsMade,
              maxAttempts: j.opts.attempts ?? 1,
              timestamp: new Date(j.timestamp).toISOString(),
              finishedOn: j.finishedOn ? new Date(j.finishedOn).toISOString() : null,
            })),
          });
        }
        res.json({ items: out, statusLabels: ORDER_STATUS_LABELS });
      });

      app.post('/admin/queues/:queue/jobs/:jobId/retry', requireAdmin, async (req, res) => {
        const { queue, jobId } = parse(
          z.object({
            queue: z.enum(QUEUE_NAMES as [QueueName, ...QueueName[]]),
            jobId: z.string().min(1).max(200),
          }),
          req.params,
        );
        const job = await queues[queue].getJob(jobId);
        if (!job) throw notFound('Job');
        if (!(await job.isFailed()))
          throw new HttpError(409, 'JOB_NOT_FAILED', 'Only failed jobs can be retried');
        await job.retry();
        logger.info(
          { event: 'job_manual_retry', queue, jobId, adminId: req.user?.id },
          'Failed job retried by admin',
        );
        res.json({ retried: true });
      });

      app.post('/admin/queues/reconcile', requireAdmin, async (_req, res) => {
        const jobId = `manual-${Date.now()}`;
        await enqueue(queues, QUEUES.inventoryReconciliation, jobId, { trigger: 'manual' });
        res.status(202).json({ queued: true, jobId });
      });
    },
  });

  let schedulerRetry: NodeJS.Timeout | undefined;
  let scheduling = false,
    closing = false;
  async function schedule() {
    if (closing || scheduling || base.redis.status !== 'ready' || config.reconcileIntervalMs <= 0) return;
    scheduling = true;
    try {
      await queues[QUEUES.inventoryReconciliation].upsertJobScheduler(
        'inventory-reconciliation-schedule',
        { every: config.reconcileIntervalMs },
        { name: QUEUES.inventoryReconciliation, data: { trigger: 'schedule' } },
      );
    } catch {
      logger.warn('Redis reconciliation schedule pending. Retrying in five seconds.');
      if (!closing) schedulerRetry = setTimeout(() => void schedule(), 5000);
    } finally {
      scheduling = false;
    }
  }
  function onReady() {
    clearTimeout(schedulerRetry);
    void schedule();
    void sampleDepth();
  }
  async function start() {
    await mongo.connect();
    const connection = bullConnection(config.redis.url);
    const prefix = bullPrefix(config.redis.prefix);
    for (const q of QUEUE_NAMES) {
      const w = new Worker(q, instrumented(q), { connection, prefix, concurrency: CONCURRENCY[q] });
      w.on('error', (err) => logger.warn({ queue: q, err: err.message }, 'Worker connection error'));
      workers.push(w);
    }
    base.redis.on('ready', onReady);
    if (base.redis.status === 'ready') onReady();
    if (config.queueDepthSampleMs > 0)
      sampler = setInterval(() => void sampleDepth(), config.queueDepthSampleMs);
    logger.info({ queues: QUEUE_NAMES }, 'Workers started');
  }

  async function stop() {
    closing = true;
    clearTimeout(schedulerRetry);
    base.redis.off('ready', onReady);
    if (sampler) clearInterval(sampler);
    // close() waits for active jobs to finish.
    await Promise.all(workers.map((w) => w.close()));
    await closeQueues(queues);
    await base.close();
  }

  return { ...base, app, queues, models: { Notification: NotificationModel }, start, stop, sampleDepth };
}

export type WorkersService = ReturnType<typeof createWorkersService>;
