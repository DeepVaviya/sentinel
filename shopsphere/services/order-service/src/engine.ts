import { Types } from 'mongoose';
import {
  canTransition,
  computeTotals,
  priceSnapshot,
  PRICE_CHANGED,
  CUSTOMER_CANCELLABLE,
  PAYMENT_SUCCESS_STATUSES,
  QUEUES,
  type CheckoutInput,
  type NotificationTemplate,
  type OrderStatus,
  type Payment,
  type PaymentChoice,
  type ProductSummary,
  type StatusEvent,
} from '@shopsphere/shared';
import {
  badRequest,
  conflict,
  enqueue,
  HttpError,
  notFound,
  type AuthUser,
  type Logger,
  type Metrics,
  type Queues,
  type ServiceClient,
  type ShopConfig,
} from '@shopsphere/shared/server';
import type { OrderLean } from './mappers.js';
import type { OrderModels } from './models.js';

type Actor = StatusEvent['actor'];
type Compensation = NonNullable<OrderLean['pendingCompensation']>[number]['action'];

/** Orders still PENDING or PAYMENT_PROCESSING after this long were abandoned (crash, lost response). */
export const STALE_ORDER_MS = 10 * 60_000;

export function createOrderEngine(deps: {
  config: ShopConfig;
  models: OrderModels;
  logger: Logger;
  metrics: Metrics;
  queues: Queues;
  redisReady: () => boolean;
  products: ServiceClient;
  carts: ServiceClient;
  payments: ServiceClient;
}) {
  const { models, logger, metrics, queues, products, carts, payments, config } = deps;
  function requireQueue() {
    if (!deps.redisReady()) throw new Error('Redis unavailable');
  }
  const { Order, Address, Counter } = models;

  async function nextOrderNumber(): Promise<string> {
    const c = await Counter.findOneAndUpdate(
      { _id: 'order' },
      { $inc: { seq: 1 } },
      { upsert: true, returnDocument: 'after' },
    ).lean();
    return `SS-${100000 + (c?.seq ?? 0)}`;
  }

  /** The only way order statuses change: conditional on the current status and checked against the lifecycle table. */
  async function transition(
    id: string,
    from: OrderStatus[],
    to: OrderStatus,
    note: string,
    actor: Actor,
    extra: { set?: Record<string, unknown>; inc?: Record<string, number> } = {},
  ): Promise<OrderLean | null> {
    const allowed = from.filter((f) => canTransition(f, to));
    if (!allowed.length) throw new Error(`Invalid order transition ${from.join('|')} -> ${to}`);
    const out = await Order.findOneAndUpdate(
      { _id: id, status: { $in: allowed } },
      {
        $set: { status: to, ...extra.set },
        ...(extra.inc ? { $inc: extra.inc } : {}),
        $push: { statusHistory: { status: to, at: new Date(), note, actor } },
      },
      { returnDocument: 'after' },
    ).lean<OrderLean>();
    if (out) {
      metrics.inc('order_transitions_total', { to });
      logger.info(
        { event: 'order_status_changed', orderId: id, orderNumber: out.orderNumber, to, actor },
        `Order ${out.orderNumber} -> ${to}`,
      );
    }
    return out;
  }

  async function addCompensation(id: string, action: Compensation, ref: string, err: unknown) {
    await Order.updateOne({ _id: id }, { $push: { pendingCompensation: { action, ref, at: new Date() } } });
    logger.warn(
      { event: 'compensation_deferred', orderId: id, action, err: (err as Error).message },
      `Could not ${action} now; reconciliation will retry`,
    );
  }

  async function notify(
    order: OrderLean,
    template: NotificationTemplate,
    dedupe: string,
    vars: Record<string, string | number> = {},
  ) {
    await Order.updateOne(
      { _id: order._id },
      { $addToSet: { pendingNotifications: { template, dedupe, vars } } },
    );
    const dedupeKey = `${template}-${order._id.toString()}-${dedupe}`;
    try {
      requireQueue();
      await enqueue(queues, QUEUES.notifications, dedupeKey, {
        dedupeKey,
        userId: order.userId,
        to: order.customer.email,
        template,
        orderId: order._id.toString(),
        vars: {
          orderNumber: order.orderNumber,
          total: order.totals.total,
          customerName: order.customer.name,
          ...vars,
        },
      });
      await Order.updateOne({ _id: order._id }, { $pull: { pendingNotifications: { template, dedupe } } });
    } catch (err) {
      logger.warn(
        {
          event: 'enqueue_failed',
          queue: QUEUES.notifications,
          orderId: order._id.toString(),
          err: (err as Error).message,
        },
        'Notification not queued',
      );
    }
  }

  /** Confirmation email and simulated fulfilment. Deterministic job ids make re-queuing harmless. */
  async function queueFollowUps(order: OrderLean) {
    const orderId = order._id.toString();
    try {
      requireQueue();
      await enqueue(queues, QUEUES.orderConfirmation, `confirm-${orderId}`, { orderId });
      requireQueue();
      await enqueue(
        queues,
        QUEUES.orderStatus,
        `ship-${orderId}`,
        { orderId, to: 'SHIPPED' },
        { delay: config.fulfilment.shipDelayMs },
      );
      await Order.updateOne({ _id: orderId }, { $set: { 'followUps.queued': true } });
    } catch (err) {
      logger.warn(
        { event: 'enqueue_failed', orderId, err: (err as Error).message },
        'Follow-up jobs not queued; reconciliation will retry',
      );
    }
  }

  async function reserve(order: OrderLean) {
    await products.post('/internal/reservations', {
      reservationId: order.reservationId,
      orderId: order._id.toString(),
      items: order.items.map((i) => ({
        productId: i.productId,
        quantity: i.quantity,
        unitPrice: i.unitPrice,
        mrp: i.mrp,
      })),
    });
  }

  async function releaseReservation(order: OrderLean, reason: string) {
    try {
      await products.post(`/internal/reservations/${order.reservationId}/release`, { reason });
    } catch (err) {
      await addCompensation(order._id.toString(), 'release', order.reservationId, err);
    }
  }

  async function clearPurchased(order: OrderLean) {
    if (!order.cartCleanup?.length) return;
    try {
      await carts.post('/internal/carts/' + order.userId + '/remove-ordered', { items: order.cartCleanup });
      await Order.updateOne({ _id: order._id }, { $unset: { cartCleanup: 1 } });
      order.cartCleanup = undefined;
    } catch {
      logger.warn({ event: 'cart_cleanup_deferred', orderId: order._id }, 'Cart cleanup will retry');
    }
  }
  async function completeSuccess(order: OrderLean, payment: Payment): Promise<OrderLean> {
    const id = order._id.toString();
    try {
      await products.post(`/internal/reservations/${order.reservationId}/commit`);
    } catch (err) {
      // Stock could not be secured after payment: give the money back rather than risk overselling.
      logger.error(
        { event: 'commit_failed', orderId: id, err: (err as Error).message },
        'Reserved stock could not be committed; refunding',
      );
      try {
        await payments.post(`/internal/payments/${payment.paymentRef}/refund`, {
          reason: 'Stock could not be confirmed',
        });
      } catch (refundErr) {
        await addCompensation(id, 'refund', payment.paymentRef, refundErr);
      }
      await releaseReservation(order, 'commit_failed');
      return (
        (await transition(
          id,
          ['PAYMENT_PROCESSING'],
          'PAYMENT_FAILED',
          'Stock could not be confirmed; payment refunded',
          'system',
          {
            set: {
              'payment.status': 'refunded',
              'payment.paymentRef': payment.paymentRef,
              'payment.lastFailureReason': 'Stock could not be confirmed',
            },
          },
        )) ?? order
      );
    }
    const confirmed = await transition(
      id,
      ['PAYMENT_PROCESSING'],
      'CONFIRMED',
      payment.method === 'cod' ? 'Order confirmed. Pay on delivery.' : 'Payment received (simulated)',
      'system',
      {
        set: {
          'payment.status': payment.status,
          'payment.paymentRef': payment.paymentRef,
          'payment.lastFailureReason': null,
        },
      },
    );
    if (!confirmed) return (await Order.findById(id).lean<OrderLean>()) ?? order;
    await clearPurchased(confirmed);
    await queueFollowUps(confirmed);
    metrics.inc('orders_total', { outcome: 'confirmed', method: payment.method });
    metrics.inc('order_revenue_inr_total', { method: payment.method }, confirmed.totals.total);
    return confirmed;
  }

  async function completeFailure(
    order: OrderLean,
    payment: Payment | null,
    reason: string,
  ): Promise<OrderLean> {
    const id = order._id.toString();
    await releaseReservation(order, 'payment_failed');
    const failed = await transition(id, ['PAYMENT_PROCESSING'], 'PAYMENT_FAILED', reason, 'system', {
      set: {
        'payment.status': payment?.status ?? 'failed',
        'payment.paymentRef': payment?.paymentRef ?? null,
        'payment.lastFailureReason': reason,
      },
    });
    metrics.inc('orders_total', { outcome: 'payment_failed', method: order.payment.method });
    if (failed) await notify(failed, 'payment_failed', `a${failed.attempt}`, { reason });
    return failed ?? order;
  }

  async function pay(order: OrderLean, choice: PaymentChoice): Promise<OrderLean> {
    let payment: Payment | null = null;
    let reason: string | null = null;
    try {
      const res = await payments.post<{ payment: Payment }>(
        '/internal/payments',
        {
          idempotencyKey: order.reservationId,
          orderId: order._id.toString(),
          orderNumber: order.orderNumber,
          userId: order.userId,
          attempt: order.attempt,
          method: choice.paymentMethod,
          amount: order.totals.total,
          simulatedOutcome: choice.simulatedOutcome,
        },
        { timeoutMs: config.payment.clientTimeoutMs },
      );
      payment = res.payment;
    } catch (err) {
      reason =
        err instanceof HttpError && err.code === 'DEPENDENCY_TIMEOUT'
          ? 'The payment service did not respond in time'
          : 'The payment service is unavailable';
      // We do not know whether the charge went through: void it (refunding if it was captured).
      await payments
        .post('/internal/payments/void', {
          idempotencyKey: order.reservationId,
          reason: 'Order service lost the payment response',
        })
        .catch((e: Error) =>
          logger.warn(
            { event: 'payment_void_failed', orderId: order._id.toString(), err: e.message },
            'Void failed; reconciliation will retry',
          ),
        );
    }
    if (payment && PAYMENT_SUCCESS_STATUSES.includes(payment.status)) return completeSuccess(order, payment);
    return completeFailure(order, payment, reason ?? payment?.failureReason ?? 'Payment failed');
  }

  async function checkout(user: AuthUser, idempotencyKey: string, input: CheckoutInput) {
    const existing = await Order.findOne({ userId: user.id, idempotencyKey }).lean<OrderLean>();
    if (existing) {
      if (existing.cartCleanup?.length && existing.statusHistory.some((e) => e.status === 'CONFIRMED'))
        await clearPurchased(existing);
      return { order: existing, replayed: true };
    }

    const address = await Address.findOne({ _id: input.addressId, userId: user.id }).lean();
    if (!address) throw notFound('Address');
    const { items: cartItems } = await carts.get<{
      items: { productId: string; quantity: number; lineKey: string | null; through: number }[];
    }>(`/internal/carts/${user.id}`);
    if (!cartItems.length) throw badRequest('Your cart is empty', undefined, 'CART_EMPTY');

    const { items: found } = await products.post<{ items: ProductSummary[] }>('/internal/products/batch', {
      ids: cartItems.map((i) => i.productId),
    });
    const byId = new Map(found.map((p) => [p.id, p]));
    const problems = cartItems.flatMap((i) => {
      const p = byId.get(i.productId);
      if (!p || !p.active)
        return [
          {
            productId: i.productId,
            name: p?.name ?? 'Unavailable product',
            issue: 'unavailable',
            available: 0,
          },
        ];
      if (p.stock < i.quantity)
        return [{ productId: i.productId, name: p.name, issue: 'insufficient_stock', available: p.stock }];
      return [];
    });
    if (problems.length) throw conflict('Some items in your cart need attention', 'CART_INVALID', problems);

    // Prices come from the product service only.
    const items = cartItems.map((i) => {
      const p = byId.get(i.productId)!;
      return {
        productId: p.id,
        slug: p.slug,
        name: p.name,
        brand: p.brand,
        image: p.image ? { url: p.image.url, alt: p.image.alt } : null,
        unitPrice: p.price,
        mrp: p.mrp,
        quantity: i.quantity,
        lineTotal: p.price * i.quantity,
      };
    });
    const totals = computeTotals(items);
    if (input.quote !== priceSnapshot(items, totals))
      throw conflict(PRICE_CHANGED, 'PRICE_CHANGED', { totals, quote: priceSnapshot(items, totals) });
    const _id = new Types.ObjectId();
    const {
      _id: _addrId,
      userId: _u,
      isDefault: _d,
      createdAt: _c,
      updatedAt: _up,
      __v: _v,
      ...shippingAddress
    } = address as typeof address & { __v?: number };

    let order: OrderLean;
    try {
      const doc = await Order.create({
        _id,
        orderNumber: await nextOrderNumber(),
        userId: user.id,
        customer: { name: user.name, email: user.email },
        idempotencyKey,
        cartCleanup: cartItems,
        items,
        totals,
        shippingAddress,
        status: 'PENDING',
        statusHistory: [{ status: 'PENDING', at: new Date(), note: 'Order placed', actor: 'customer' }],
        payment: {
          method: input.paymentMethod,
          status: null,
          paymentRef: null,
          attempts: 1,
          lastFailureReason: null,
        },
        attempt: 1,
        reservationId: `${_id.toString()}-a1`,
      });
      order = doc.toObject() as unknown as OrderLean;
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const dup = await Order.findOne({ userId: user.id, idempotencyKey }).lean<OrderLean>();
      if (!dup) throw err;
      return { order: dup, replayed: true };
    }
    metrics.inc('checkouts_total', { method: input.paymentMethod });
    logger.info(
      {
        event: 'order_created',
        orderId: _id.toString(),
        orderNumber: order.orderNumber,
        total: totals.total,
        items: totals.itemCount,
      },
      'Order created',
    );

    try {
      await reserve(order);
    } catch (err) {
      const outOfStock = err instanceof HttpError && err.code === 'OUT_OF_STOCK';
      await transition(
        _id.toString(),
        ['PENDING'],
        'CANCELLED',
        outOfStock ? 'Items went out of stock' : 'Inventory could not be reserved',
        'system',
        {
          set: { cancelReason: outOfStock ? 'OUT_OF_STOCK' : 'INVENTORY_UNAVAILABLE' },
        },
      );
      if (!outOfStock) await releaseReservation(order, 'reserve_failed');
      metrics.inc('orders_total', {
        outcome: outOfStock ? 'out_of_stock' : 'reserve_failed',
        method: input.paymentMethod,
      });
      throw err;
    }

    const processing = await transition(
      _id.toString(),
      ['PENDING'],
      'PAYMENT_PROCESSING',
      'Stock reserved; payment started',
      'system',
      {
        set: { 'payment.status': 'processing' },
      },
    );
    if (!processing) throw conflict('This order changed while it was being placed', 'ORDER_IN_PROGRESS');
    return { order: await pay(processing, input), replayed: false };
  }

  async function reprice(previous: OrderLean) {
    const { items: catalog } = await products.post<{ items: ProductSummary[] }>('/internal/products/batch', {
      ids: previous.items.map((i) => i.productId),
    });
    const items = previous.items.map((i) => {
      const p = catalog.find((p) => p.id === i.productId);
      if (!p?.active) throw conflict('Product unavailable', 'CART_INVALID');
      return { ...i, unitPrice: p.price, mrp: p.mrp, lineTotal: i.quantity * p.price };
    });
    const totals = computeTotals(items);
    return { items, totals, quote: priceSnapshot(items, totals) };
  }
  async function retryPayment(user: AuthUser, orderId: string, choice: PaymentChoice) {
    const previous = await Order.findOne({ _id: orderId, userId: user.id }).lean<OrderLean>();
    if (!previous) throw notFound('Order');
    if (previous.status !== 'PAYMENT_FAILED') throw conflict('Order cannot be paid again', 'NOT_RETRYABLE');
    const { items, totals, quote } = await reprice(previous);
    if (choice.quote !== quote) throw conflict(PRICE_CHANGED, 'PRICE_CHANGED', { items, totals, quote });
    const claimed = await Order.findOneAndUpdate(
      { _id: orderId, userId: user.id, attempt: previous.attempt, status: 'PAYMENT_FAILED' },
      {
        $set: {
          items,
          totals,
          reservationId: orderId + '-a' + (previous.attempt + 1),
          status: 'PAYMENT_PROCESSING',
          'payment.method': choice.paymentMethod,
          'payment.status': 'processing',
          'payment.lastFailureReason': null,
        },
        $inc: { attempt: 1, 'payment.attempts': 1 },
        $push: {
          statusHistory: {
            status: 'PAYMENT_PROCESSING',
            at: new Date(),
            note: 'Payment retried',
            actor: 'customer',
          },
        },
      },
      { returnDocument: 'after' },
    ).lean<OrderLean>();
    if (!claimed) {
      const exists = await Order.findOne({ _id: orderId, userId: user.id }, { status: 1 }).lean();
      if (!exists) throw notFound('Order');
      throw conflict(
        `A ${exists.status.toLowerCase().replace('_', ' ')} order cannot be paid again`,
        'NOT_RETRYABLE',
      );
    }
    const order = claimed;
    try {
      await reserve(order);
    } catch (err) {
      const reason =
        err instanceof HttpError && err.code === 'OUT_OF_STOCK'
          ? 'Items went out of stock'
          : 'Inventory could not be reserved';
      await transition(orderId, ['PAYMENT_PROCESSING'], 'PAYMENT_FAILED', reason, 'system', {
        set: { 'payment.status': null, 'payment.lastFailureReason': reason },
      });
      if (!(err instanceof HttpError && err.status === 409)) await releaseReservation(order, 'reserve_failed');
      if (err instanceof HttpError && err.code === 'PRICE_CHANGED')
        throw conflict(PRICE_CHANGED, 'PRICE_CHANGED', await reprice(order));
      throw err;
    }
    return pay(order, choice);
  }

  async function cancel(orderId: string, actor: 'customer' | 'admin', reason: string, userId?: string) {
    const order = await Order.findOne({ _id: orderId, ...(userId ? { userId } : {}) }).lean<OrderLean>();
    if (!order) throw notFound('Order');
    if (order.status === 'PENDING' || order.status === 'PAYMENT_PROCESSING')
      throw conflict('This order is still being processed. Try again in a moment.', 'ORDER_IN_PROGRESS');
    if (!CUSTOMER_CANCELLABLE.includes(order.status))
      throw conflict(
        `A ${order.status.toLowerCase().replace('_', ' ')} order cannot be cancelled`,
        'NOT_CANCELLABLE',
      );

    const cancelled = await transition(orderId, [order.status], 'CANCELLED', reason, actor, {
      set: { cancelReason: reason },
    });
    if (!cancelled) throw conflict('This order changed while it was being cancelled', 'ORDER_IN_PROGRESS');
    let final = cancelled;
    if (order.status === 'CONFIRMED') {
      try {
        await products.post(`/internal/reservations/${order.reservationId}/restock`);
      } catch (err) {
        await addCompensation(orderId, 'restock', order.reservationId, err);
      }
      const ref = order.payment.paymentRef;
      if (ref) {
        try {
          const { payment } = await payments.post<{ payment: Payment }>(`/internal/payments/${ref}/refund`, {
            reason: 'Order cancelled',
          });
          final =
            (await Order.findOneAndUpdate(
              { _id: orderId },
              { $set: { 'payment.status': payment.status } },
              { returnDocument: 'after' },
            ).lean<OrderLean>()) ?? final;
        } catch (err) {
          await addCompensation(orderId, 'refund', ref, err);
        }
      }
    }
    metrics.inc('orders_total', { outcome: 'cancelled', method: order.payment.method });
    await notify(final, 'order_cancelled', 'once', { reason });
    return final;
  }

  /** Fulfilment step (workers or an administrator). Re-applying a reached status is a no-op. */
  async function advance(
    orderId: string,
    to: 'SHIPPED' | 'DELIVERED',
    actor: 'admin' | 'system',
    note?: string,
  ) {
    const from: OrderStatus[] = to === 'SHIPPED' ? ['CONFIRMED'] : ['SHIPPED'];
    const updated = await transition(
      orderId,
      from,
      to,
      note ?? (to === 'SHIPPED' ? 'Shipped (simulated courier)' : 'Delivered (simulated courier)'),
      actor,
      to === 'SHIPPED' ? { set: { deliveryPending: true } } : {},
    );
    if (!updated) {
      const current = await Order.findById(orderId).lean<OrderLean>();
      if (!current) throw notFound('Order');
      if (current.status === to) return { order: current, skipped: true };
      throw conflict(
        `A ${current.status.toLowerCase().replace('_', ' ')} order cannot be marked ${to.toLowerCase()}`,
        'INVALID_TRANSITION',
      );
    }
    let final = updated;
    if (to === 'SHIPPED') {
      try {
        requireQueue();
        await enqueue(
          queues,
          QUEUES.orderStatus,
          `deliver-${orderId}`,
          { orderId, to: 'DELIVERED' },
          { delay: config.fulfilment.deliverDelayMs },
        );
        await Order.updateOne({ _id: orderId }, { $unset: { deliveryPending: 1 } });
      } catch (err) {
        logger.warn(
          { event: 'enqueue_failed', orderId, err: (err as Error).message },
          'Delivery job not queued',
        );
      }
      await notify(final, 'order_shipped', 'once');
    } else {
      const codRef = final.payment.paymentRef;
      if (final.payment.method === 'cod' && codRef) {
        try {
          const { payment } = await payments.post<{ payment: Payment }>(
            `/internal/payments/${codRef}/collect`,
          );
          final =
            (await Order.findOneAndUpdate(
              { _id: orderId },
              { $set: { 'payment.status': payment.status } },
              { returnDocument: 'after' },
            ).lean<OrderLean>()) ?? final;
        } catch (err) {
          await addCompensation(orderId, 'collect', codRef, err);
        }
      }
      await notify(final, 'order_delivered', 'once');
    }
    return { order: final, skipped: false };
  }

  /** Repairs what crashes and outages leave behind. Safe to run at any time and repeatedly. */
  async function reconcile() {
    const cutoff = new Date(Date.now() - STALE_ORDER_MS);
    const summary = { stalePending: 0, staleProcessing: 0, compensationsRetried: 0, followUpsQueued: 0 };

    for (const o of await Order.find({ status: 'PENDING', updatedAt: { $lt: cutoff } }).lean<OrderLean[]>()) {
      const done = await transition(
        o._id.toString(),
        ['PENDING'],
        'CANCELLED',
        'Checkout did not complete',
        'system',
        {
          set: { cancelReason: 'CHECKOUT_ABANDONED' },
        },
      );
      if (done) {
        await releaseReservation(o, 'abandoned');
        summary.stalePending++;
      }
    }

    for (const o of await Order.find({ status: 'PAYMENT_PROCESSING', updatedAt: { $lt: cutoff } }).lean<
      OrderLean[]
    >()) {
      let payment: Payment | null = null;
      try {
        payment = (await payments.get<{ payment: Payment }>(`/internal/payments/by-key/${o.reservationId}`))
          .payment;
      } catch (err) {
        if (!(err instanceof HttpError && err.status === 404)) continue; // payment service down: try next run
      }
      if (payment && PAYMENT_SUCCESS_STATUSES.includes(payment.status)) await completeSuccess(o, payment);
      else {
        await payments
          .post('/internal/payments/void', { idempotencyKey: o.reservationId, reason: 'Abandoned checkout' })
          .catch(() => undefined);
        await completeFailure(o, payment, 'Payment did not complete');
      }
      summary.staleProcessing++;
    }

    for (const o of await Order.find({ 'pendingCompensation.0': { $exists: true } }).lean<OrderLean[]>()) {
      for (const c of o.pendingCompensation ?? []) {
        try {
          if (c.action === 'release')
            await products.post(`/internal/reservations/${c.ref}/release`, { reason: 'reconciliation' });
          else if (c.action === 'restock') await products.post(`/internal/reservations/${c.ref}/restock`);
          else if (c.action === 'refund') {
            const { payment } = await payments.post<{ payment: Payment }>(
              `/internal/payments/${c.ref}/refund`,
              { reason: 'Order cancelled' },
            );
            await Order.updateOne({ _id: o._id }, { $set: { 'payment.status': payment.status } });
          } else {
            const { payment } = await payments.post<{ payment: Payment }>(
              `/internal/payments/${c.ref}/collect`,
            );
            await Order.updateOne({ _id: o._id }, { $set: { 'payment.status': payment.status } });
          }
          await Order.updateOne(
            { _id: o._id },
            { $pull: { pendingCompensation: { action: c.action, ref: c.ref } } },
          );
          summary.compensationsRetried++;
        } catch (err) {
          logger.warn(
            {
              event: 'compensation_retry_failed',
              orderId: o._id.toString(),
              action: c.action,
              err: (err as Error).message,
            },
            'Compensation still failing',
          );
        }
      }
    }

    for (const o of await Order.find({
      'cartCleanup.0': { $exists: true },
      'statusHistory.status': 'CONFIRMED',
    }).lean<OrderLean[]>())
      await clearPurchased(o);
    for (const o of await Order.find({ 'pendingNotifications.0': { $exists: true } }).lean<OrderLean[]>()) {
      for (const n of o.pendingNotifications ?? []) await notify(o, n.template, n.dedupe, n.vars);
    }
    for (const o of await Order.find({ status: 'SHIPPED', deliveryPending: true }).lean<OrderLean[]>()) {
      const orderId = o._id.toString();
      try {
        requireQueue();
        await enqueue(
          queues,
          QUEUES.orderStatus,
          'deliver-' + orderId,
          { orderId, to: 'DELIVERED' },
          { delay: config.fulfilment.deliverDelayMs },
        );
        await Order.updateOne({ _id: o._id }, { $unset: { deliveryPending: 1 } });
      } catch {
        logger.warn({ orderId }, 'Delivery job pending Redis recovery');
      }
    }
    const missing = await Order.find({
      status: { $in: ['CONFIRMED', 'SHIPPED'] },
      source: 'checkout',
      'followUps.queued': { $ne: true },
      updatedAt: { $lt: new Date(Date.now() - 60_000) },
    }).lean<OrderLean[]>();
    for (const o of missing) {
      await queueFollowUps(o);
      summary.followUpsQueued++;
    }
    return summary;
  }

  return { checkout, retryPayment, cancel, advance, reconcile, transition };
}

export type OrderEngine = ReturnType<typeof createOrderEngine>;
