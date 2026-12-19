import { z } from 'zod';
import {
  addressSchema,
  adminOrderQuerySchema,
  adminOrderStatusSchema,
  checkoutSchema,
  idempotencyKeySchema,
  objectIdSchema,
  ORDER_STATUSES,
  orderQuerySchema,
  paymentChoiceSchema,
  REVENUE_STATUSES,
  statsQuerySchema,
  type CustomerOrderSummary,
  type OrderStats,
  type OrderStatus,
} from '@shopsphere/shared';
import {
  authUser,
  badRequest,
  closeQueues,
  conflict,
  createQueues,
  createServiceApp,
  createServiceBase,
  dayKeys,
  escapeRegex,
  iso,
  notFound,
  paginate,
  parse,
  requireAdmin,
  requireCustomer,
  timedCheck,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createOrderEngine } from './engine.js';
import { toAddress, toOrder, type AddressLean, type OrderLean } from './mappers.js';
import { createOrderModels } from './models.js';

const MAX_ADDRESSES = 10;

export function createOrderService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'order', { logger: opts.logger, db: 'orders' });
  const { logger, mongo, metrics } = base;
  const models = createOrderModels(mongo.conn, (s) => mongo.instrument(s));
  const { Address, Order } = models;
  const queues = createQueues(config.redis.url, config.redis.prefix);
  const engine = createOrderEngine({
    redisReady: () => base.redis.status === 'ready',
    config,
    models,
    logger,
    metrics,
    queues,
    products: base.client('product', 8000),
    carts: base.client('cart', 5000),
    payments: base.client('payment', config.payment.clientTimeoutMs),
  });

  const findOwnOrder = async (id: string, userId: string) => {
    const o = await Order.findOne({ _id: parse(objectIdSchema, id), userId }).lean<OrderLean>();
    if (!o) throw notFound('Order');
    return o;
  };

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
        queue: checks.redis?.ok
          ? await timedCheck(() => queues['order-confirmation'].getJobCounts('waiting'), 650)
          : { ok: false, detail: 'Redis unavailable, queue check skipped' },
      };
    },
    routes: (app) => {
      // ---- Addresses --------------------------------------------------------------------
      app.get('/addresses', requireCustomer, async (req, res) => {
        const docs = await Address.find({ userId: authUser(req).id })
          .sort({ isDefault: -1, createdAt: 1 })
          .lean<AddressLean[]>();
        res.json({ items: docs.map(toAddress) });
      });

      app.post('/addresses', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const input = parse(addressSchema, req.body);
        const count = await Address.countDocuments({ userId });
        if (count >= MAX_ADDRESSES)
          throw conflict(`You can save up to ${MAX_ADDRESSES} addresses`, 'ADDRESS_LIMIT');
        const isDefault = input.isDefault || count === 0;
        if (isDefault) await Address.updateMany({ userId }, { $set: { isDefault: false } });
        const doc = await Address.create({ ...input, userId, isDefault });
        res.status(201).json(toAddress(doc.toObject() as unknown as AddressLean));
      });

      app.patch('/addresses/:id', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const id = parse(objectIdSchema, req.params.id);
        const input = parse(addressSchema.partial(), req.body);
        if (input.isDefault) await Address.updateMany({ userId }, { $set: { isDefault: false } });
        const doc = await Address.findOneAndUpdate(
          { _id: id, userId },
          { $set: input },
          { returnDocument: 'after' },
        ).lean<AddressLean>();
        if (!doc) throw notFound('Address');
        res.json(toAddress(doc));
      });

      app.post('/addresses/:id/default', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const id = parse(objectIdSchema, req.params.id);
        if (!(await Address.exists({ _id: id, userId }))) throw notFound('Address');
        await Address.updateMany({ userId }, { $set: { isDefault: false } });
        const doc = await Address.findOneAndUpdate(
          { _id: id, userId },
          { $set: { isDefault: true } },
          { returnDocument: 'after' },
        ).lean<AddressLean>();
        res.json(toAddress(doc!));
      });

      app.delete('/addresses/:id', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const id = parse(objectIdSchema, req.params.id);
        const doc = await Address.findOneAndDelete({ _id: id, userId }).lean<AddressLean>();
        if (!doc) throw notFound('Address');
        if (doc.isDefault) {
          const next = await Address.findOne({ userId }).sort({ createdAt: 1 });
          if (next) await Address.updateOne({ _id: next._id }, { $set: { isDefault: true } });
        }
        res.status(204).end();
      });

      // ---- Checkout and orders -------------------------------------------------------------
      app.get('/internal/delivered/:userId/:productId', async (req, res) => {
        const userId = parse(objectIdSchema, req.params.userId);
        const productId = parse(objectIdSchema, req.params.productId);
        const match = await Order.exists({
          userId,
          source: 'checkout',
          status: 'DELIVERED',
          'items.productId': productId,
          'payment.status': { $in: ['captured', 'cod_collected'] },
        });
        res.json({ eligible: !!match });
      });
      app.post('/orders/checkout', requireCustomer, async (req, res) => {
        const user = authUser(req);
        const key = req.get('idempotency-key');
        if (!key)
          throw badRequest(
            'An Idempotency-Key header is required for checkout',
            undefined,
            'IDEMPOTENCY_KEY_REQUIRED',
          );
        const idempotencyKey = parse(idempotencyKeySchema, key);
        const input = parse(checkoutSchema, req.body);
        const { order, replayed } = await engine.checkout(user, idempotencyKey, input);
        res.status(replayed ? 200 : 201).json({ order: toOrder(order), replayed });
      });

      app.get('/orders', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const q = parse(orderQuerySchema, req.query);
        const filter: Record<string, unknown> = { userId, ...(q.status ? { status: q.status } : {}) };
        const [docs, total] = await Promise.all([
          Order.find(filter)
            .sort({ createdAt: -1 })
            .skip((q.page - 1) * q.limit)
            .limit(q.limit)
            .lean<OrderLean[]>(),
          Order.countDocuments(filter),
        ]);
        res.json(paginate(docs.map(toOrder), total, q.page, q.limit));
      });

      app.get('/orders/:id', requireCustomer, async (req, res) => {
        res.json(toOrder(await findOwnOrder(String(req.params.id), authUser(req).id)));
      });

      app.post('/orders/:id/cancel', requireCustomer, async (req, res) => {
        const user = authUser(req);
        const id = parse(objectIdSchema, req.params.id);
        const order = await engine.cancel(id, 'customer', 'Cancelled by customer', user.id);
        res.json(toOrder(order));
      });

      app.post('/orders/:id/retry-payment', requireCustomer, async (req, res) => {
        const user = authUser(req);
        const id = parse(objectIdSchema, req.params.id);
        const choice = parse(paymentChoiceSchema, req.body);
        res.json({ order: toOrder(await engine.retryPayment(user, id, choice)), replayed: false });
      });

      // ---- Admin -------------------------------------------------------------------------------
      app.get('/admin/orders', requireAdmin, async (req, res) => {
        const q = parse(adminOrderQuerySchema, req.query);
        const filter: Record<string, unknown> = {};
        if (q.status) filter.status = q.status;
        if (q.q) {
          const rx = new RegExp(escapeRegex(q.q), 'i');
          filter.$or = [{ orderNumber: rx }, { 'customer.name': rx }];
        }
        const [docs, total] = await Promise.all([
          Order.find(filter)
            .sort({ createdAt: -1 })
            .skip((q.page - 1) * q.limit)
            .limit(q.limit)
            .lean<OrderLean[]>(),
          Order.countDocuments(filter),
        ]);
        res.json(paginate(docs.map(toOrder), total, q.page, q.limit));
      });

      app.get('/admin/orders/stats', requireAdmin, async (req, res) => {
        const { days } = parse(statsQuerySchema, req.query);
        const keys = dayKeys(days);
        const since = new Date(`${keys[0]}T00:00:00.000Z`);
        const revenueMatch = { createdAt: { $gte: since }, status: { $in: [...REVENUE_STATUSES] } };
        const [statusRows, daily, totals, top, recent] = await Promise.all([
          Order.aggregate<{ _id: OrderStatus; n: number }>([
            { $match: { createdAt: { $gte: since } } },
            { $group: { _id: '$status', n: { $sum: 1 } } },
          ]),
          Order.aggregate<{ _id: string; orders: number; revenue: number }>([
            { $match: revenueMatch },
            {
              $group: {
                _id: { $dateToString: { format: '%Y-%m-%d', date: '$createdAt' } },
                orders: { $sum: 1 },
                revenue: { $sum: '$totals.total' },
              },
            },
          ]),
          Order.aggregate<{ orders: number; revenue: number; items: number }>([
            { $match: revenueMatch },
            {
              $group: {
                _id: null,
                orders: { $sum: 1 },
                revenue: { $sum: '$totals.total' },
                items: { $sum: '$totals.itemCount' },
              },
            },
          ]),
          Order.aggregate<{ _id: string; name: string; quantity: number; revenue: number }>([
            { $match: revenueMatch },
            { $unwind: '$items' },
            {
              $group: {
                _id: '$items.productId',
                name: { $first: '$items.name' },
                quantity: { $sum: '$items.quantity' },
                revenue: { $sum: '$items.lineTotal' },
              },
            },
            { $sort: { quantity: -1, revenue: -1 } },
            { $limit: 5 },
          ]),
          Order.find().sort({ createdAt: -1 }).limit(6).lean<OrderLean[]>(),
        ]);
        const byStatus = Object.fromEntries(ORDER_STATUSES.map((s) => [s, 0])) as Record<OrderStatus, number>;
        for (const r of statusRows) byStatus[r._id] = r.n;
        const byDay = new Map(daily.map((d) => [d._id, d]));
        const t = totals[0];
        const body: OrderStats = {
          days,
          totals: {
            orders: statusRows.reduce((n, r) => n + r.n, 0),
            revenue: t?.revenue ?? 0,
            avgOrderValue: t && t.orders ? Math.round(t.revenue / t.orders) : 0,
            itemsSold: t?.items ?? 0,
          },
          byStatus,
          daily: keys.map((date) => ({
            date,
            orders: byDay.get(date)?.orders ?? 0,
            revenue: byDay.get(date)?.revenue ?? 0,
          })),
          topProducts: top.map((p) => ({
            productId: p._id,
            name: p.name,
            quantity: p.quantity,
            revenue: p.revenue,
          })),
          recent: recent.map(toOrder),
        };
        res.json(body);
      });

      app.get('/admin/orders/:id', requireAdmin, async (req, res) => {
        const o = await Order.findById(parse(objectIdSchema, req.params.id)).lean<OrderLean>();
        if (!o) throw notFound('Order');
        res.json(toOrder(o));
      });

      app.patch('/admin/orders/:id/status', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const input = parse(adminOrderStatusSchema, req.body);
        if (input.status === 'CANCELLED') {
          res.json(toOrder(await engine.cancel(id, 'admin', input.note || 'Cancelled by ShopSphere')));
          return;
        }
        const { order } = await engine.advance(id, input.status, 'admin', input.note);
        res.json(toOrder(order));
      });

      app.post('/admin/customers/summary', requireAdmin, async (req, res) => {
        const { userIds } = parse(z.object({ userIds: z.array(objectIdSchema).max(100) }), req.body);
        const rows = await Order.aggregate<{ _id: string; orders: number; spent: number; last: Date }>([
          { $match: { userId: { $in: userIds } } },
          {
            $group: {
              _id: '$userId',
              orders: { $sum: 1 },
              spent: { $sum: { $cond: [{ $in: ['$status', [...REVENUE_STATUSES]] }, '$totals.total', 0] } },
              last: { $max: '$createdAt' },
            },
          },
        ]);
        const byUser = new Map(rows.map((r) => [r._id, r]));
        const items: CustomerOrderSummary[] = userIds.map((u) => ({
          userId: u,
          orders: byUser.get(u)?.orders ?? 0,
          spent: byUser.get(u)?.spent ?? 0,
          lastOrderAt: iso(byUser.get(u)?.last),
        }));
        res.json({ items });
      });

      // ---- Internal (workers) ----------------------------------------------------------------
      app.get('/internal/orders/:id', async (req, res) => {
        const o = await Order.findById(parse(objectIdSchema, req.params.id)).lean<OrderLean>();
        if (!o) throw notFound('Order');
        res.json(toOrder(o));
      });

      app.post('/internal/orders/:id/advance', async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const { to } = parse(z.object({ to: z.enum(['SHIPPED', 'DELIVERED']) }), req.body);
        const out = await engine.advance(id, to, 'system');
        res.json({ order: toOrder(out.order), skipped: out.skipped });
      });

      app.post('/internal/orders/:id/confirmation-sent', async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const r = await Order.updateOne(
          { _id: id, 'followUps.confirmationSentAt': null },
          { $set: { 'followUps.confirmationSentAt': new Date() } },
        );
        res.json({ updated: r.modifiedCount === 1 });
      });

      app.post('/internal/reconcile', async (_req, res) => {
        res.json(await engine.reconcile());
      });
    },
  });

  return {
    ...base,
    app,
    models,
    engine,
    queues,
    start: () => mongo.connect(),
    stop: async () => {
      await closeQueues(queues);
      await base.close();
    },
  };
}

export type OrderService = ReturnType<typeof createOrderService>;
