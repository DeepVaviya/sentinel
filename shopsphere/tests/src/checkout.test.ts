import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createClient } from '@sentinel-ai/sdk';
import {
  newAdmin,
  newShopper,
  productState,
  seedCatalog,
  startStack,
  type Shopper,
  type Stack,
  type TestProduct,
} from './harness.js';

let stack: Stack;
let p: TestProduct[];

beforeAll(async () => {
  stack = await startStack({ workers: false });
  p = await seedCatalog(stack, [
    { name: 'Checkout Speaker', price: 2499, mrp: 4999, stock: 40 },
    { name: 'Checkout Cable', price: 399, mrp: 899, stock: 40 },
  ]);
});
afterAll(async () => stack?.close());

async function shopperWithCart(qty = 1, productIdx = 0) {
  const s = await newShopper(stack);
  const addressId = await s.addAddress();
  await s.post('/api/cart/items', { productId: p[productIdx]!.id, quantity: qty });
  return { s, addressId };
}

const payments = (s: Shopper, orderId: string) =>
  s.get(`/api/payments/order/${orderId}`).then((r) => r.body.items);

describe('checkout', () => {
  it('confirms a simulated UPI payment, deducts stock once and clears ordered items', async () => {
    const before = await productState(stack, p[0]!.id);
    const { s, addressId } = await shopperWithCart(2);
    const r = await s.checkout(addressId, 'upi', 'success');
    expect(r.status).toBe(201);
    const o = r.body.order;
    expect(o).toMatchObject({
      status: 'CONFIRMED',
      payment: { method: 'upi', status: 'captured', attempts: 1 },
    });
    expect(o.orderNumber).toMatch(/^SS-\d{6}$/);
    expect(o.totals).toMatchObject({ itemCount: 2, subtotal: 4998, total: 4998 });
    expect(o.items[0].unitPrice).toBe(2499);
    expect(o.statusHistory.map((h: { status: string }) => h.status)).toEqual([
      'PENDING',
      'PAYMENT_PROCESSING',
      'CONFIRMED',
    ]);

    expect(await productState(stack, p[0]!.id)).toEqual({
      stock: before.stock - 2,
      reserved: 0,
      soldCount: before.soldCount + 2,
    });
    expect((await s.get('/api/cart')).body.items).toHaveLength(0);
    const pays = await payments(s, o.id);
    expect(pays).toHaveLength(1);
    expect(pays[0]).toMatchObject({ status: 'captured', amount: 4998, simulated: true, currency: 'INR' });
  });

  it('confirms cash on delivery without capturing payment', async () => {
    const { s, addressId } = await shopperWithCart(1, 1);
    const r = await s.checkout(addressId, 'cod');
    expect(r.body.order).toMatchObject({
      status: 'CONFIRMED',
      payment: { method: 'cod', status: 'cod_pending' },
    });
    expect(r.body.order.totals.shipping).toBe(49);
  });

  it('marks a declined payment as failed and returns the reserved stock', async () => {
    const before = await productState(stack, p[0]!.id);
    const { s, addressId } = await shopperWithCart(1);
    const r = await s.checkout(addressId, 'card', 'decline');
    expect(r.status).toBe(201);
    expect(r.body.order).toMatchObject({ status: 'PAYMENT_FAILED', payment: { status: 'failed' } });
    expect(r.body.order.payment.lastFailureReason).toMatch(/declined/i);
    expect(await productState(stack, p[0]!.id)).toEqual(before);
    expect((await s.get('/api/cart')).body.items).toHaveLength(1);
  });

  it('emits one anonymous failure marker and tolerates a broken monitor without changing the payment', async () => {
    const metrics = stack.services.payment.metrics;
    const previous = metrics.sentinel;
    const client = createClient({ enabled: false, serviceName: 'shopsphere-payment-service' });
    const log = vi.spyOn(client, 'log').mockImplementation((_level, message) => {
      if (message.startsWith('ShopSphere simulated payment')) throw Error('Monitoring offline');
    });
    const before = await productState(stack, p[0]!.id);
    const { s, addressId } = await shopperWithCart(1);
    metrics.sentinel = client;
    try {
      const r = await s.checkout(addressId, 'card', 'decline');
      expect(r.status).toBe(201);
      expect(r.body.order.payment.status).toBe('failed');
      expect(
        log.mock.calls.filter(([, message]) => message.startsWith('ShopSphere simulated payment')),
      ).toEqual([['warn', 'ShopSphere simulated payment failed']]);
      expect(await productState(stack, p[0]!.id)).toEqual(before);
    } finally {
      metrics.sentinel = previous;
      log.mockRestore();
    }
  });

  it('handles a gateway timeout and lets the customer retry with another method', async () => {
    const before = await productState(stack, p[0]!.id);
    const { s, addressId } = await shopperWithCart(1);
    const failed = await s.checkout(addressId, 'upi', 'timeout');
    expect(failed.body.order).toMatchObject({ status: 'PAYMENT_FAILED', payment: { status: 'timeout' } });
    expect(await productState(stack, p[0]!.id)).toEqual(before);

    const retried = await s.post(`/api/orders/${failed.body.order.id}/retry-payment`, {
      quote: (await s.get('/api/cart')).body.quote,
      paymentMethod: 'card',
      simulatedOutcome: 'success',
    });
    expect(retried.status).toBe(200);
    expect(retried.body.order).toMatchObject({
      status: 'CONFIRMED',
      payment: { method: 'card', status: 'captured', attempts: 2 },
    });
    expect(await productState(stack, p[0]!.id)).toEqual({
      stock: before.stock - 1,
      reserved: 0,
      soldCount: before.soldCount + 1,
    });
    const pays = await payments(s, failed.body.order.id);
    expect(pays.map((x: { attempt: number; status: string }) => [x.attempt, x.status])).toEqual([
      [1, 'timeout'],
      [2, 'captured'],
    ]);
    const again = await s.post(`/api/orders/${failed.body.order.id}/retry-payment`, { paymentMethod: 'upi' });
    expect(again.body.error.code).toBe('NOT_RETRYABLE');
  });

  it('returns the same order for a repeated Idempotency-Key without charging twice', async () => {
    const before = await productState(stack, p[1]!.id);
    const { s, addressId } = await shopperWithCart(1, 1);
    const first = await s.checkout(addressId, 'upi', 'success', 'same-key-for-both-calls-123');
    const second = await s.checkout(addressId, 'upi', 'success', 'same-key-for-both-calls-123');
    expect(first.status).toBe(201);
    expect(second.status).toBe(200);
    expect(second.body.replayed).toBe(true);
    expect(second.body.order.id).toBe(first.body.order.id);
    expect((await productState(stack, p[1]!.id)).stock).toBe(before.stock - 1);
    expect(await payments(s, first.body.order.id)).toHaveLength(1);

    const missing = await s.post('/api/orders/checkout', { addressId, paymentMethod: 'upi' });
    expect(missing.body.error.code).toBe('IDEMPOTENCY_KEY_REQUIRED');
  });

  it('rejects empty carts and carts with unavailable items', async () => {
    const s = await newShopper(stack);
    const addressId = await s.addAddress();
    expect((await s.checkout(addressId)).body.error.code).toBe('CART_EMPTY');

    const [scarce] = await seedCatalog(stack, [{ name: 'Scarce Item', stock: 2 }]);
    await s.post('/api/cart/items', { productId: scarce!.id, quantity: 2 });
    const admin = await newAdmin(stack);
    await admin.patch(`/api/admin/products/${scarce!.id}/inventory`, { stock: 1 });
    const r = await s.checkout(addressId);
    expect(r.status).toBe(409);
    expect(r.body.error).toMatchObject({
      code: 'CART_INVALID',
      details: [{ issue: 'insufficient_stock', available: 1 }],
    });
  });

  it('cancels a confirmed order with a restock and a simulated refund', async () => {
    const before = await productState(stack, p[0]!.id);
    const { s, addressId } = await shopperWithCart(3);
    const o = (await s.checkout(addressId, 'upi')).body.order;
    expect((await productState(stack, p[0]!.id)).stock).toBe(before.stock - 3);

    const c = await s.post(`/api/orders/${o.id}/cancel`);
    expect(c.status).toBe(200);
    expect(c.body).toMatchObject({ status: 'CANCELLED', payment: { status: 'refunded' } });
    expect(await productState(stack, p[0]!.id)).toEqual(before);
    const [pay] = await payments(s, o.id);
    expect(pay).toMatchObject({ status: 'refunded', refundedAmount: o.totals.total });
    expect((await s.post(`/api/orders/${o.id}/cancel`)).body.error.code).toBe('NOT_CANCELLABLE');
  });

  it('lets admins ship and deliver, collects COD on delivery, and blocks cancelling shipped orders', async () => {
    const admin = await newAdmin(stack);
    const { s, addressId } = await shopperWithCart(1, 1);
    const o = (await s.checkout(addressId, 'cod')).body.order;
    expect(
      (await admin.patch(`/api/admin/orders/${o.id}/status`, { status: 'DELIVERED' })).body.error.code,
    ).toBe('INVALID_TRANSITION');
    expect((await admin.patch(`/api/admin/orders/${o.id}/status`, { status: 'SHIPPED' })).body.status).toBe(
      'SHIPPED',
    );
    expect((await s.post(`/api/orders/${o.id}/cancel`)).body.error.code).toBe('NOT_CANCELLABLE');
    const delivered = await admin.patch(`/api/admin/orders/${o.id}/status`, { status: 'DELIVERED' });
    expect(delivered.body).toMatchObject({ status: 'DELIVERED', payment: { status: 'cod_collected' } });
  });
});

describe('order access and history', () => {
  it('shows customers only their own orders', async () => {
    const { s, addressId } = await shopperWithCart(1, 1);
    const o = (await s.checkout(addressId)).body.order;
    const other = await newShopper(stack);
    expect((await other.get(`/api/orders/${o.id}`)).status).toBe(404);
    expect((await other.post(`/api/orders/${o.id}/cancel`)).status).toBe(404);
    expect((await other.get(`/api/payments/order/${o.id}`)).body.items).toHaveLength(0);
    const mine = await s.get('/api/orders?status=CONFIRMED');
    expect(mine.body.items.map((x: { id: string }) => x.id)).toEqual([o.id]);
    expect((await s.get(`/api/orders/${o.id}`)).body.shippingAddress.city).toBe('Bengaluru');
  });

  it('manages addresses with exactly one default', async () => {
    const s = await newShopper(stack);
    const a = await s.addAddress();
    const b = await s.addAddress({ label: 'Work', isDefault: true });
    let list = (await s.get('/api/addresses')).body.items;
    expect(list.filter((x: { isDefault: boolean }) => x.isDefault).map((x: { id: string }) => x.id)).toEqual([
      b,
    ]);
    await s.post(`/api/addresses/${a}/default`);
    list = (await s.get('/api/addresses')).body.items;
    expect(list.find((x: { id: string; isDefault: boolean }) => x.isDefault).id).toBe(a);
    const bad = await s.post('/api/addresses', {
      fullName: 'X Y',
      phone: '123',
      line1: 'a',
      city: 'c',
      state: 'Nowhere',
      pincode: '0',
    });
    expect(bad.status).toBe(400);
    expect((await s.delete(`/api/addresses/${a}`)).status).toBe(204);
    expect((await s.get('/api/addresses')).body.items[0]).toMatchObject({ id: b, isDefault: true });
  });

  it('builds admin statistics from stored orders and payments', async () => {
    const admin = await newAdmin(stack);
    const stats = (await admin.get('/api/admin/orders/stats?days=30')).body;
    const all = await stack.services.order.models.Order.find().lean();
    const revenue = all
      .filter((o) => ['CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(o.status))
      .reduce((n, o) => n + o.totals!.total!, 0);
    expect(stats.totals.orders).toBe(all.length);
    expect(stats.totals.revenue).toBe(revenue);
    expect(stats.daily).toHaveLength(30);
    expect(stats.daily.reduce((n: number, d: { revenue: number }) => n + d.revenue, 0)).toBe(revenue);
    expect(stats.topProducts.length).toBeGreaterThan(0);

    const pay = (await admin.get('/api/admin/payments/stats')).body;
    expect(pay.attempts).toBe(await stack.services.payment.models.Payment.countDocuments());
    expect(pay.byStatus.refunded).toBeGreaterThanOrEqual(1);

    const customers = (await admin.get('/api/admin/customers?limit=100')).body.items.map(
      (c: { id: string }) => c.id,
    );
    const summary = (await admin.post('/api/admin/customers/summary', { userIds: customers })).body.items;
    expect(summary.reduce((n: number, c: { orders: number }) => n + c.orders, 0)).toBe(all.length);
  });
});
