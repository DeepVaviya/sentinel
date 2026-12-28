import { randomBytes } from 'node:crypto';
import { performance } from 'node:perf_hooks';
import { z } from 'zod';
import {
  adminPaymentQuerySchema,
  objectIdSchema,
  PAYMENT_METHODS,
  SIMULATED_OUTCOMES,
  statsQuerySchema,
  type Payment,
  type PaymentStats,
  type PaymentStatus,
} from '@shopsphere/shared';
import {
  authUser,
  conflict,
  createServiceApp,
  createServiceBase,
  iso,
  notFound,
  paginate,
  parse,
  requireAdmin,
  requireCustomer,
  sleep,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createPaymentModels } from './models.js';

const createPaymentSchema = z.object({
  idempotencyKey: z.string().regex(/^[\w-]{8,100}$/),
  orderId: z.string().min(1).max(64),
  orderNumber: z.string().min(1).max(40),
  userId: objectIdSchema,
  attempt: z.number().int().min(1).max(100),
  method: z.enum(PAYMENT_METHODS),
  amount: z.number().int().min(0).max(100_000_000),
  simulatedOutcome: z.enum(SIMULATED_OUTCOMES).default('success'),
});
const refParam = z.object({ paymentRef: z.string().regex(/^PAY-[A-Z0-9]{12}$/) });

/** Human-readable reasons. Every one of them is simulated. */
const FAILURE_REASONS = {
  decline: {
    upi: 'Declined by the payer’s bank (simulated)',
    card: 'Card declined by the issuer (simulated)',
  },
  timeout: 'The payment gateway did not respond in time (simulated)',
} as const;

interface PaymentLean {
  _id: { toString(): string };
  paymentRef: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  attempt: number;
  method: Payment['method'];
  amount: number;
  status: PaymentStatus;
  simulatedOutcome?: Payment['simulatedOutcome'];
  failureReason?: string | null;
  processingMs?: number | null;
  refundedAmount?: number;
  createdAt?: Date;
  updatedAt?: Date;
}

export function toPayment(p: PaymentLean): Payment {
  return {
    id: p._id.toString(),
    paymentRef: p.paymentRef,
    orderId: p.orderId,
    orderNumber: p.orderNumber,
    userId: p.userId,
    attempt: p.attempt,
    method: p.method,
    amount: p.amount,
    currency: 'INR',
    status: p.status,
    simulatedOutcome: p.simulatedOutcome ?? null,
    failureReason: p.failureReason ?? null,
    processingMs: p.processingMs ?? null,
    refundedAmount: p.refundedAmount ?? 0,
    simulated: true,
    createdAt: iso(p.createdAt) ?? '',
    updatedAt: iso(p.updatedAt) ?? '',
  };
}

const newRef = (prefix: string) =>
  `${prefix}-${randomBytes(9)
    .toString('base64url')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, 'X')
    .slice(0, 12)}`;

export function createPaymentService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'payment', { logger: opts.logger, db: 'payments' });
  const { logger, mongo, metrics } = base;
  const { Payment } = createPaymentModels(mongo.conn, (s) => mongo.instrument(s));

  const step = (status: PaymentStatus, note: string) => ({ status, at: new Date(), note });

  /** Moves a payment between statuses only if it is still in one of `from` (no lost updates). */
  async function move(
    filter: Record<string, unknown>,
    from: PaymentStatus[],
    to: PaymentStatus,
    note: string,
    extra: Record<string, unknown> = {},
  ) {
    return Payment.findOneAndUpdate(
      { ...filter, status: { $in: from } },
      { $set: { status: to, ...extra }, $push: { timeline: step(to, note) } },
      { returnDocument: 'after' },
    ).lean<PaymentLean>();
  }

  async function refund(p: PaymentLean, reason: string) {
    const refundRef = newRef('RFD');
    const out = await move(
      { _id: p._id },
      ['captured', 'cod_collected'],
      'refunded',
      `Refund ${refundRef}: ${reason}`,
      {
        refundedAmount: p.amount,
      },
    );
    if (out) {
      await Payment.updateOne(
        { _id: p._id },
        { $push: { refunds: { refundRef, amount: p.amount, reason, at: new Date() } } },
      );
      metrics.inc('payments_total', { method: p.method, outcome: 'refunded' });
      logger.info(
        {
          event: 'payment_refunded',
          paymentRef: p.paymentRef,
          orderId: p.orderId,
          amount: p.amount,
          simulated: true,
        },
        'Simulated refund issued',
      );
    }
    return out;
  }

  const app = createServiceApp({
    name: base.name,
    version: base.version,
    logger,
    metrics,
    internalToken: base.internalToken,
    readiness: () => base.readiness(),
    routes: (app) => {
      /** Charges an order attempt through the simulated gateway. Idempotent on idempotencyKey. */
      app.post('/internal/payments', async (req, res) => {
        const input = parse(createPaymentSchema, req.body);
        const isCod = input.method === 'cod';
        let created: PaymentLean;
        try {
          const doc = await Payment.create({
            ...input,
            paymentRef: newRef('PAY'),
            simulatedOutcome: isCod ? null : input.simulatedOutcome,
            status: 'processing',
            timeline: [step('processing', `Simulated ${input.method.toUpperCase()} payment started`)],
          });
          created = doc.toObject() as unknown as PaymentLean;
        } catch (err) {
          if ((err as { code?: number }).code !== 11000) throw err;
          const existing = await Payment.findOne({
            idempotencyKey: input.idempotencyKey,
          }).lean<PaymentLean>();
          if (!existing) throw err;
          if (existing.status === 'processing')
            throw conflict('This payment is still being processed', 'PAYMENT_IN_PROGRESS');
          metrics.inc('payments_total', { method: existing.method, outcome: 'replayed' });
          res.json({ payment: toPayment(existing), replayed: true });
          return;
        }

        const started = performance.now();
        let status: PaymentStatus;
        let failureReason: string | null = null;
        if (isCod) {
          status = 'cod_pending';
        } else {
          await sleep(config.payment.simLatencyMs);
          if (input.simulatedOutcome === 'success') status = 'captured';
          else if (input.simulatedOutcome === 'decline') {
            status = 'failed';
            failureReason = FAILURE_REASONS.decline[input.method as 'upi' | 'card'];
          } else {
            await sleep(config.payment.simTimeoutMs);
            status = 'timeout';
            failureReason = FAILURE_REASONS.timeout;
          }
        }
        const processingMs = Math.round(performance.now() - started);
        // Conditional: if the caller gave up and voided meanwhile, the void wins.
        const transitioned =
          await move({ _id: created._id }, ['processing'], status, failureReason ?? `Simulated ${status}`, {
            failureReason,
            processingMs,
          });
        const final = transitioned ?? (await Payment.findById(created._id).lean<PaymentLean>());
        if (!final) throw notFound('Payment');

        // Only the winning transition emits a marker. No order, amount or payment details.
        if (transitioned && (status === 'failed' || status === 'timeout')) {
          try {
            metrics.sentinel?.log('warn', 'ShopSphere simulated payment ' + status);
          } catch {
            // Monitoring must never change the payment response.
          }
        }
        metrics.inc('payments_total', { method: input.method, outcome: final.status });
        metrics.observe(
          'payment_processing_ms',
          { method: input.method, outcome: final.status },
          processingMs,
        );
        logger.info(
          {
            event: 'payment_processed',
            paymentRef: final.paymentRef,
            orderId: input.orderId,
            method: input.method,
            status: final.status,
            processingMs,
            simulated: true,
          },
          `Simulated payment ${final.status}`,
        );
        res.status(201).json({ payment: toPayment(final), replayed: false });
      });

      /** Caller lost track of an attempt (timeout or crash): cancel it, refunding if it was captured. */
      app.post('/internal/payments/void', async (req, res) => {
        const { idempotencyKey, reason } = parse(
          z.object({
            idempotencyKey: z.string().min(8).max(100),
            reason: z.string().max(100).default('voided'),
          }),
          req.body,
        );
        const p = await Payment.findOne({ idempotencyKey }).lean<PaymentLean>();
        if (!p) {
          res.json({ payment: null, action: 'none' });
          return;
        }
        if (p.status === 'captured') {
          const out = await refund(p, reason);
          res.json({ payment: out ? toPayment(out) : toPayment(p), action: 'refunded' });
          return;
        }
        const out = await move({ _id: p._id }, ['processing', 'cod_pending'], 'voided', reason);
        if (out)
          logger.info(
            { event: 'payment_voided', paymentRef: p.paymentRef, orderId: p.orderId },
            'Simulated payment voided',
          );
        res.json({ payment: toPayment(out ?? p), action: out ? 'voided' : 'none' });
      });

      app.post('/internal/payments/:paymentRef/refund', async (req, res) => {
        const { paymentRef } = parse(refParam, req.params);
        const { reason } = parse(
          z.object({ reason: z.string().max(100).default('Order cancelled') }),
          req.body ?? {},
        );
        const p = await Payment.findOne({ paymentRef }).lean<PaymentLean>();
        if (!p) throw notFound('Payment');
        if (p.status === 'refunded' || p.status === 'voided') {
          res.json({ payment: toPayment(p), action: 'none' });
          return;
        }
        if (p.status === 'cod_pending') {
          const out = await move({ _id: p._id }, ['cod_pending'], 'voided', reason);
          res.json({ payment: toPayment(out ?? p), action: 'voided' });
          return;
        }
        const out = await refund(p, reason);
        if (!out) throw conflict(`A ${p.status} payment cannot be refunded`, 'PAYMENT_NOT_REFUNDABLE');
        res.json({ payment: toPayment(out), action: 'refunded' });
      });

      app.post('/internal/payments/:paymentRef/collect', async (req, res) => {
        const { paymentRef } = parse(refParam, req.params);
        const out = await move(
          { paymentRef },
          ['cod_pending'],
          'cod_collected',
          'Cash collected on delivery (simulated)',
        );
        const p = out ?? (await Payment.findOne({ paymentRef }).lean<PaymentLean>());
        if (!p) throw notFound('Payment');
        if (out) metrics.inc('payments_total', { method: 'cod', outcome: 'cod_collected' });
        res.json({ payment: toPayment(p) });
      });

      app.get('/internal/payments/by-key/:key', async (req, res) => {
        const p = await Payment.findOne({ idempotencyKey: String(req.params.key) }).lean<PaymentLean>();
        if (!p) throw notFound('Payment');
        res.json({ payment: toPayment(p) });
      });

      // ---- Customer --------------------------------------------------------------------
      app.get('/payments/order/:orderId', requireCustomer, async (req, res) => {
        const me = authUser(req);
        const orderId = parse(objectIdSchema, req.params.orderId);
        const filter = me.role === 'admin' ? { orderId } : { orderId, userId: me.id };
        const docs = await Payment.find(filter).sort({ attempt: 1 }).lean<PaymentLean[]>();
        res.json({ items: docs.map(toPayment) });
      });

      // ---- Admin -------------------------------------------------------------------------
      app.get('/admin/payments', requireAdmin, async (req, res) => {
        const q = parse(adminPaymentQuerySchema, req.query);
        const filter: Record<string, unknown> = {};
        if (q.status) filter.status = q.status;
        if (q.method) filter.method = q.method;
        const [docs, total] = await Promise.all([
          Payment.find(filter)
            .sort({ createdAt: -1 })
            .skip((q.page - 1) * q.limit)
            .limit(q.limit)
            .lean<PaymentLean[]>(),
          Payment.countDocuments(filter),
        ]);
        res.json(paginate(docs.map(toPayment), total, q.page, q.limit));
      });

      app.get('/admin/payments/stats', requireAdmin, async (req, res) => {
        const { days } = parse(statsQuerySchema, req.query);
        const since = new Date(Date.now() - days * 86400_000);
        const rows = await Payment.aggregate<{
          _id: { status: string; method: string };
          count: number;
          amount: number;
          refunded: number;
        }>([
          { $match: { createdAt: { $gte: since } } },
          {
            $group: {
              _id: { status: '$status', method: '$method' },
              count: { $sum: 1 },
              amount: { $sum: '$amount' },
              refunded: { $sum: '$refundedAmount' },
            },
          },
        ]);
        const byStatus: Record<string, number> = {};
        const byMethod: Record<string, { count: number; amount: number }> = {};
        let captured = 0;
        let refunded = 0;
        let attempts = 0;
        let failed = 0;
        for (const r of rows) {
          attempts += r.count;
          byStatus[r._id.status] = (byStatus[r._id.status] ?? 0) + r.count;
          const m = (byMethod[r._id.method] ??= { count: 0, amount: 0 });
          m.count += r.count;
          if (['captured', 'cod_collected', 'refunded'].includes(r._id.status)) {
            captured += r.amount;
            m.amount += r.amount;
          }
          refunded += r.refunded;
          if (r._id.status === 'failed' || r._id.status === 'timeout') failed += r.count;
        }
        const body: PaymentStats = {
          days,
          byStatus,
          byMethod,
          capturedAmount: captured,
          refundedAmount: refunded,
          attempts,
          failureRate: attempts ? Math.round((failed / attempts) * 1000) / 1000 : 0,
        };
        res.json(body);
      });
    },
  });

  return { ...base, app, models: { Payment }, start: () => mongo.connect(), stop: () => base.close() };
}

export type PaymentService = ReturnType<typeof createPaymentService>;
