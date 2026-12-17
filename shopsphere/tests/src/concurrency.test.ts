import { randomBytes } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newShopper, productState, seedCatalog, startStack, type Stack } from './harness.js';

let stack: Stack;
beforeAll(async () => {
  stack = await startStack({ workers: false });
});
afterAll(async () => stack?.close());

describe('concurrent checkout', () => {
  it('never oversells: 8 shoppers race for 3 units', async () => {
    const [item] = await seedCatalog(stack, [{ name: 'Limited Edition Watch', price: 4999, stock: 3 }]);
    const shoppers = await Promise.all(
      Array.from({ length: 8 }, async () => {
        const s = await newShopper(stack);
        const addressId = await s.addAddress();
        const add = await s.post('/api/cart/items', { productId: item!.id, quantity: 1 });
        expect(add.status).toBe(201);
        return { s, addressId };
      }),
    );
    const results = await Promise.all(shoppers.map(({ s, addressId }) => s.checkout(addressId, 'upi', 'success')));
    const confirmed = results.filter((r) => r.status === 201 && r.body.order.status === 'CONFIRMED');
    const rejected = results.filter((r) => r.status === 409);
    expect(confirmed).toHaveLength(3);
    expect(rejected).toHaveLength(5);
    for (const r of rejected) expect(['OUT_OF_STOCK', 'CART_INVALID']).toContain(r.body.error.code);

    expect(await productState(stack, item!.id)).toEqual({ stock: 0, reserved: 0, soldCount: 3 });
    const captured = await stack.services.payment.models.Payment.countDocuments({ status: 'captured' });
    expect(captured).toBe(3);
  });

  it('creates one order when the same checkout is submitted concurrently', async () => {
    const [item] = await seedCatalog(stack, [{ name: 'Double Click Item', stock: 10 }]);
    const s = await newShopper(stack);
    const addressId = await s.addAddress();
    await s.post('/api/cart/items', { productId: item!.id, quantity: 2 });
    const key = randomBytes(12).toString('hex');
    const results = await Promise.all(Array.from({ length: 5 }, () => s.checkout(addressId, 'upi', 'success', key)));
    const ids = new Set(results.map((r) => r.body.order?.id).filter(Boolean));
    expect(ids.size).toBe(1);
    expect(results.filter((r) => r.status === 201)).toHaveLength(1);
    const orders = await stack.services.order.models.Order.countDocuments({ userId: s.user!.id });
    expect(orders).toBe(1);
    // Replays may answer while the first request is still paying; the final state is one deduction.
    const final = await stack.services.order.models.Order.findOne({ userId: s.user!.id }).lean();
    expect(final!.status).toBe('CONFIRMED');
    expect((await productState(stack, item!.id)).stock).toBe(8);
  });

  it('keeps inventory consistent: reconciliation finds no drift after concurrent mixed outcomes', async () => {
    const [item] = await seedCatalog(stack, [{ name: 'Mixed Outcome Item', stock: 20 }]);
    const outcomes = ['success', 'decline', 'timeout', 'success', 'decline', 'success'];
    const runs = await Promise.all(
      outcomes.map(async (outcome) => {
        const s = await newShopper(stack);
        const addressId = await s.addAddress();
        await s.post('/api/cart/items', { productId: item!.id, quantity: 2 });
        return s.checkout(addressId, 'card', outcome);
      }),
    );
    const ok = runs.filter((r) => r.body.order?.status === 'CONFIRMED').length;
    expect(ok).toBe(3);
    const state = await productState(stack, item!.id);
    expect(state).toEqual({ stock: 20 - 2 * ok, reserved: 0, soldCount: 2 * ok });
    expect(state.stock + state.reserved + state.soldCount).toBe(20);

    const rec = await stack.services.product.inventory.reconcile();
    expect(rec.corrections).toEqual([]);
  });

  it('reconciliation returns stock stuck in an expired reservation', async () => {
    const [item] = await seedCatalog(stack, [{ name: 'Abandoned Item', stock: 5 }]);
    const inv = stack.services.product.inventory;
    await inv.reserve({ reservationId: 'abandoned-reservation-1', orderId: 'x', items: [{ productId: item!.id, quantity: 2 }] });
    expect(await productState(stack, item!.id)).toMatchObject({ stock: 3, reserved: 2 });
    await stack.services.product.models.Reservation.updateOne({ reservationId: 'abandoned-reservation-1' }, { $set: { expiresAt: new Date(Date.now() - 1000) } });
    const rec = await inv.reconcile();
    expect(rec.expiredReleased).toBe(1);
    expect(await productState(stack, item!.id)).toMatchObject({ stock: 5, reserved: 0 });
    // Idempotent: releasing again changes nothing.
    expect((await inv.release('abandoned-reservation-1', 'again')).status).toBe('released');
    expect((await productState(stack, item!.id)).stock).toBe(5);
  });

  it('corrects reserved-counter drift left by a crash', async () => {
    const [item] = await seedCatalog(stack, [{ name: 'Drift Item', stock: 10 }]);
    const { Product } = stack.services.product.models;
    // Simulate a crash after stock was moved to reserved but before the reservation was recorded.
    await Product.updateOne({ _id: item!.id }, { $inc: { stock: -4, reserved: 4 } });
    const rec = await stack.services.product.inventory.reconcile();
    expect(rec.corrections).toEqual([expect.objectContaining({ productId: item!.id, from: 4, to: 0 })]);
    expect(await productState(stack, item!.id)).toMatchObject({ stock: 10, reserved: 0 });
  });
});
