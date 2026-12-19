import type { Types } from 'mongoose';
import {
  conflict,
  HttpError,
  notFound,
  type Cache,
  type Logger,
  type Metrics,
} from '@shopsphere/shared/server';
import type { ProductModels, ReservationStatus } from './models.js';

export interface ReserveItem {
  unitPrice?: number;
  mrp?: number;
  productId: string;
  quantity: number;
}

export interface Shortage {
  productId: string;
  name: string;
  requested: number;
  available: number;
}

interface ReservationLean {
  reservationId: string;
  status: ReservationStatus;
  expiresAt: Date;
  items: { productId: Types.ObjectId; quantity: number }[];
  failure?: { code?: string; items?: Shortage[] } | null;
}

const STALE_PENDING_MS = 5 * 60_000;

/**
 * Stock reservations for checkout. Each unit moves stock -> reserved (reserve), then reserved -> sold (commit)
 * or back to stock (release, restock). Every step is a conditional atomic update, so concurrent checkouts can
 * never oversell, and every step is idempotent on the reservation id, so retries never deduct twice.
 */
export function createInventory(deps: {
  models: ProductModels;
  cache: Cache;
  logger: Logger;
  metrics: Metrics;
  reservationTtlMinutes: number;
}) {
  const { Product, Reservation } = deps.models;
  const { logger, metrics, cache } = deps;

  const invalidate = (slugs: string[]) => cache.del('detail', ...slugs);

  function merge(items: ReserveItem[]): ReserveItem[] {
    const m = new Map<string, number>();
    for (const i of items) m.set(i.productId, (m.get(i.productId) ?? 0) + i.quantity);
    return [...m].map(([productId, quantity]) => ({
      ...items.find((i) => i.productId === productId),
      productId,
      quantity,
    }));
  }

  function replay(r: ReservationLean) {
    switch (r.status) {
      case 'held':
      case 'committed':
        return {
          reservationId: r.reservationId,
          status: r.status,
          expiresAt: r.expiresAt.toISOString(),
          replayed: true,
        };
      case 'failed':
        throw conflict(
          'Some items are no longer available in the requested quantity',
          'OUT_OF_STOCK',
          r.failure?.items ?? [],
        );
      case 'pending':
        throw conflict('This reservation is still being processed', 'RESERVATION_IN_PROGRESS');
      default:
        throw conflict('This reservation was already released', 'RESERVATION_RELEASED');
    }
  }

  async function shortagesFor(items: ReserveItem[]): Promise<Shortage[]> {
    const docs = await Product.find(
      { _id: { $in: items.map((i) => i.productId) } },
      { name: 1, stock: 1, active: 1 },
    ).lean();
    const byId = new Map(docs.map((d) => [d._id.toString(), d]));
    return items.flatMap((i) => {
      const p = byId.get(i.productId);
      const available = p?.active ? p.stock : 0;
      return available < i.quantity
        ? [
            {
              productId: i.productId,
              name: p?.name ?? 'Unavailable product',
              requested: i.quantity,
              available,
            },
          ]
        : [];
    });
  }

  async function reserve(input: { reservationId: string; orderId: string; items: ReserveItem[] }) {
    const items = merge(input.items);
    const expiresAt = new Date(Date.now() + deps.reservationTtlMinutes * 60_000);
    try {
      await Reservation.create({
        reservationId: input.reservationId,
        orderId: input.orderId,
        items,
        status: 'pending',
        expiresAt,
      });
    } catch (err) {
      if ((err as { code?: number }).code !== 11000) throw err;
      const existing = await Reservation.findOne({
        reservationId: input.reservationId,
      }).lean<ReservationLean>();
      if (!existing) throw err;
      metrics.inc('inventory_reservations_total', { outcome: 'replayed' });
      return replay(existing);
    }

    const applied: (ReserveItem & { slug: string })[] = [];
    let failedAt = -1;
    for (const [idx, item] of items.entries()) {
      const doc = await Product.findOneAndUpdate(
        {
          _id: item.productId,
          ...(item.unitPrice !== undefined ? { price: item.unitPrice, mrp: item.mrp } : {}),
          active: true,
          stock: { $gte: item.quantity },
        },
        { $inc: { stock: -item.quantity, reserved: item.quantity } },
        { returnDocument: 'after', projection: { slug: 1 } },
      ).lean();
      if (!doc) {
        failedAt = idx;
        break;
      }
      applied.push({ ...item, slug: doc.slug });
    }

    if (failedAt >= 0) {
      // Compensate: put back what this reservation already took, then report every short item.
      for (const a of applied) {
        await Product.updateOne({ _id: a.productId }, { $inc: { stock: a.quantity, reserved: -a.quantity } });
      }
      const shortages = await shortagesFor(items.slice(failedAt));
      await Reservation.updateOne(
        { reservationId: input.reservationId },
        { $set: { status: 'failed', failure: { code: 'OUT_OF_STOCK', items: shortages } } },
      );
      await invalidate(applied.map((a) => a.slug));
      metrics.inc('inventory_reservations_total', { outcome: 'out_of_stock' });
      logger.info(
        {
          event: 'reservation_failed',
          reservationId: input.reservationId,
          orderId: input.orderId,
          shortages: shortages.length,
        },
        'Reservation failed: insufficient stock',
      );
      if (!shortages.length)
        throw conflict(
          'Product prices have changed. Please review your updated total before proceeding.',
          'PRICE_CHANGED',
        );
      throw conflict(
        'Some items are no longer available in the requested quantity',
        'OUT_OF_STOCK',
        shortages,
      );
    }

    await Reservation.updateOne(
      { reservationId: input.reservationId, status: 'pending' },
      { $set: { status: 'held' } },
    );
    await invalidate(applied.map((a) => a.slug));
    metrics.inc('inventory_reservations_total', { outcome: 'held' });
    logger.info(
      {
        event: 'reservation_held',
        reservationId: input.reservationId,
        orderId: input.orderId,
        units: items.reduce((n, i) => n + i.quantity, 0),
      },
      'Stock reserved',
    );
    return {
      reservationId: input.reservationId,
      status: 'held' as const,
      expiresAt: expiresAt.toISOString(),
      replayed: false,
    };
  }

  async function transition(reservationId: string, from: ReservationStatus, to: ReservationStatus) {
    return Reservation.findOneAndUpdate(
      { reservationId, status: from },
      { $set: { status: to } },
      { returnDocument: 'after' },
    ).lean<ReservationLean>();
  }

  async function commit(reservationId: string) {
    const r = await transition(reservationId, 'held', 'committed');
    if (!r) {
      const existing = await Reservation.findOne({ reservationId }).lean<ReservationLean>();
      if (!existing) throw notFound('Reservation');
      if (existing.status === 'committed' || existing.status === 'restocked')
        return { reservationId, status: existing.status };
      if (existing.status === 'released')
        throw conflict('The reservation expired before payment completed', 'RESERVATION_EXPIRED');
      throw conflict(`Reservation is ${existing.status}`, 'RESERVATION_INVALID_STATE');
    }
    for (const i of r.items) {
      await Product.updateOne(
        { _id: i.productId },
        { $inc: { reserved: -i.quantity, soldCount: i.quantity } },
      );
    }
    metrics.inc('inventory_reservations_total', { outcome: 'committed' });
    logger.info({ event: 'reservation_committed', reservationId }, 'Reserved stock committed as sold');
    return { reservationId, status: 'committed' as const };
  }

  async function release(reservationId: string, reason: string) {
    const r = await transition(reservationId, 'held', 'released');
    if (!r) {
      const existing = await Reservation.findOne({ reservationId }).lean<ReservationLean>();
      // Releasing something that never got reserved is a no-op, so compensation can always be retried safely.
      if (!existing) return { reservationId, status: 'not_found' as const };
      if (['failed', 'released', 'restocked'].includes(existing.status))
        return { reservationId, status: existing.status };
      if (existing.status === 'pending')
        throw conflict('This reservation is still being processed', 'RESERVATION_IN_PROGRESS');
      throw conflict('Committed stock must be restocked, not released', 'RESERVATION_COMMITTED');
    }
    const slugs: string[] = [];
    for (const i of r.items) {
      const doc = await Product.findOneAndUpdate(
        { _id: i.productId },
        { $inc: { stock: i.quantity, reserved: -i.quantity } },
        { returnDocument: 'after', projection: { slug: 1 } },
      ).lean();
      if (doc) slugs.push(doc.slug);
    }
    await invalidate(slugs);
    metrics.inc('inventory_reservations_total', { outcome: 'released' });
    logger.info({ event: 'reservation_released', reservationId, reason }, 'Reserved stock returned');
    return { reservationId, status: 'released' as const };
  }

  async function restock(reservationId: string) {
    const r = await transition(reservationId, 'committed', 'restocked');
    if (!r) {
      const existing = await Reservation.findOne({ reservationId }).lean<ReservationLean>();
      if (!existing) throw notFound('Reservation');
      if (existing.status === 'restocked') return { reservationId, status: 'restocked' as const };
      throw new HttpError(409, 'RESERVATION_INVALID_STATE', `Reservation is ${existing.status}`);
    }
    const slugs: string[] = [];
    for (const i of r.items) {
      const doc = await Product.findOneAndUpdate(
        { _id: i.productId },
        { $inc: { stock: i.quantity, soldCount: -i.quantity } },
        { returnDocument: 'after', projection: { slug: 1 } },
      ).lean();
      if (doc) slugs.push(doc.slug);
    }
    await invalidate(slugs);
    metrics.inc('inventory_reservations_total', { outcome: 'restocked' });
    logger.info({ event: 'reservation_restocked', reservationId }, 'Cancelled order stock returned');
    return { reservationId, status: 'restocked' as const };
  }

  /**
   * Inventory reconciliation: releases expired holds, fails reservations abandoned mid-way by a crash, and
   * makes every product's `reserved` counter match its outstanding reservations (returning any excess to stock).
   */
  async function reconcile() {
    const now = new Date();
    const expired = await Reservation.find(
      { status: 'held', expiresAt: { $lt: now } },
      { reservationId: 1 },
    ).lean();
    let expiredReleased = 0;
    for (const r of expired) {
      const out = await release(r.reservationId, 'expired');
      if (out.status === 'released') expiredReleased++;
    }
    const stale = await Reservation.updateMany(
      { status: 'pending', createdAt: { $lt: new Date(now.getTime() - STALE_PENDING_MS) } },
      { $set: { status: 'failed', failure: { code: 'STALE' } } },
    );

    const outstanding = await Reservation.aggregate<{ _id: Types.ObjectId; qty: number }>([
      { $match: { status: { $in: ['held', 'pending'] } } },
      { $unwind: '$items' },
      { $group: { _id: '$items.productId', qty: { $sum: '$items.quantity' } } },
    ]);
    const expected = new Map(outstanding.map((o) => [o._id.toString(), o.qty]));
    const candidates = await Product.find(
      { $or: [{ reserved: { $gt: 0 } }, { _id: { $in: outstanding.map((o) => o._id) } }] },
      { reserved: 1, slug: 1 },
    ).lean();

    const corrections: { productId: string; slug: string; from: number; to: number }[] = [];
    for (const p of candidates) {
      const want = expected.get(p._id.toString()) ?? 0;
      if (p.reserved > want) {
        const diff = p.reserved - want;
        const res = await Product.updateOne(
          { _id: p._id, reserved: p.reserved },
          { $inc: { stock: diff, reserved: -diff } },
        );
        if (res.modifiedCount) {
          corrections.push({ productId: p._id.toString(), slug: p.slug, from: p.reserved, to: want });
          logger.warn(
            { event: 'inventory_drift_corrected', productId: p._id.toString(), from: p.reserved, to: want },
            'Reserved counter corrected',
          );
        }
      } else if (p.reserved < want) {
        logger.warn(
          {
            event: 'inventory_drift_detected',
            productId: p._id.toString(),
            reserved: p.reserved,
            expected: want,
          },
          'Reserved counter lower than outstanding reservations',
        );
      }
    }
    await invalidate(corrections.map((c) => c.slug));
    metrics.inc('inventory_reconciliations_total', {});
    return { expiredReleased, staleFailed: stale.modifiedCount, corrections };
  }

  return { reserve, commit, release, restock, reconcile };
}
