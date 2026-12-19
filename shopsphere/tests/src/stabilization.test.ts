import { beforeAll, afterAll, it, expect } from 'vitest';
import {
  startStack,
  newAdmin,
  newShopper,
  seedCatalog,
  productState,
  type Stack,
  type Shopper,
  type TestProduct,
} from './harness.js';
import { randomUUID } from 'node:crypto';
import { priceSnapshot, PRICE_CHANGED } from '@shopsphere/shared';
let stack: Stack, admin: Shopper, p: TestProduct;
beforeAll(async () => {
  stack = await startStack({ workers: false, redisOptional: true });
  admin = await newAdmin(stack);
  p = (await seedCatalog(stack, [{ name: 'Stable Headphones', price: 450, mrp: 1500 }]))[0]!;
});
afterAll(async () => {
  await stack?.close();
});
async function setup() {
  const s = await newShopper(stack);
  const addressId = await s.addAddress();
  const cart = await s.post('/api/cart/items', { productId: p.id }).expect(201);
  const pay = (quote: string, paymentMethod = 'upi', key = randomUUID()) =>
    s.post('/api/orders/checkout', { addressId, paymentMethod, quote }, { 'idempotency-key': key });
  return { s, addressId, quote: cart.body.quote, pay };
}
it('blocks both directions including shipping changes and never takes client prices', async () => {
  for (const [price, method] of [
    [1200, 'upi'],
    [420, 'card'],
    [1100, 'cod'],
  ] as const) {
    const { s, quote, pay } = await setup();
    const before = await productState(stack, p.id);
    await admin.patch('/api/admin/products/' + p.id, { price }).expect(200);
    const r = await pay(quote, method).expect(409);
    expect(r.body.error.message).toBe(PRICE_CHANGED);
    expect(await productState(stack, p.id)).toEqual(before);
    const next = (await s.get('/api/cart')).body;
    expect(next.quote).not.toEqual(quote);
    const key = randomUUID();
    const ok = await pay(next.quote, method, key).expect(201);
    expect(ok.body.order.totals.total).toBe(next.totals.total);
    expect((await pay(next.quote, method, key)).body.replayed).toBe(true);
    expect((await s.get('/api/cart')).body.items).toHaveLength(0);
  }
});
it('rechecks failed orders, preserves new units and rejects replayed cleanup', async () => {
  const { s, addressId } = await setup();
  const failed = (await s.checkout(addressId, 'card', 'decline')).body.order;
  const old = priceSnapshot(failed.items, failed.totals);
  const snapshot = (await stack.services.order.models.Order.findById(failed.id).lean())!.cartCleanup;
  await admin.patch('/api/admin/products/' + p.id, { mrp: 1600 }).expect(200);
  await s.post('/api/cart/items', { productId: p.id, quantity: 2 }).expect(201);
  const retry = (quote: string) =>
    s.post('/api/orders/' + failed.id + '/retry-payment', { paymentMethod: 'upi', quote });
  const r = await retry(old).expect(409);
  const confirmed = await retry(r.body.error.details.quote).expect(200);
  expect(confirmed.body.order.status).toBe('CONFIRMED');
  await stack.services.order
    .client('cart')
    .post('/internal/carts/' + s.user!.id + '/remove-ordered', { items: snapshot });
  expect((await s.get('/api/cart')).body.totals.itemCount).toBe(2);
});
it('enforces role boundaries and category archive, restore, duplicates and search', async () => {
  const s = await newShopper(stack);
  for (const url of ['cart', 'orders', 'wishlist', 'addresses', 'reviews/' + p.id])
    await admin.get('/api/' + url).expect(403);
  await admin.post('/api/orders/checkout').expect(403);
  await s.get('/api/admin/categories').expect(403);
  await admin.get('/api/products').expect(200);
  const data = { name: 'Acoustics', slug: 'sound' };
  await admin.post('/api/admin/categories', data).expect(201);
  await admin.post('/api/admin/categories', { ...data, name: 'ACOUSTICS', slug: 'other' }).expect(409);
  await admin.patch('/api/admin/products/' + p.id, { category: 'sound' }).expect(200);
  expect((await s.get('/api/products?q=acoustics')).body.items[0].id).toBe(p.id);
  await admin.patch('/api/admin/categories/sound', { slug: 'unsafe' }).expect(409);
  for (const archived of [true, false]) {
    await admin.patch('/api/admin/categories/sound', { archived }).expect(200);
    expect(
      (await s.get('/api/categories')).body.items.some((c: { slug: string }) => c.slug === 'sound'),
    ).toBe(!archived);
  }
});
it('accepts only the delivered buyer, one verified review, recalculates and allows moderation', async () => {
  const { s, pay, quote } = await setup();
  const other = await newShopper(stack);
  const path = '/api/reviews/' + p.id;
  const body = { stars: 4, text: 'Good sound' };
  const details = async () => (await s.get('/api/products/' + p.id + '/reviews')).body;
  expect((await details()).count).toBe(0);
  const order = (await pay(quote)).body.order;
  await s.post(path, body).expect(403);
  for (const status of ['SHIPPED', 'DELIVERED'])
    await admin.patch('/api/admin/orders/' + order.id + '/status', { status }).expect(200);
  for (const actor of [other, admin]) await actor.post(path, body).expect(403);
  await s.post(path, { ...body, stars: 6 }).expect(400);
  await s.post(path, body).expect(201);
  await s.post(path, body).expect(409);
  await other.delete(path).expect(404);
  await s.patch(path, { ...body, stars: 5 }).expect(200);
  expect(await details()).toMatchObject({ rating: 5, count: 1, distribution: [1, 0, 0, 0, 0] });
  await s.delete(path).expect(204);
  await s.post(path, body).expect(201);
  await admin.delete('/api/admin/reviews/' + p.id + '/' + (await details()).items[0].reviewId).expect(204);
  expect((await details()).count).toBe(0);
});

it('reports Redis explicitly and persists failed work without blocking storefront access', async () => {
  const { services } = stack;
  services.order.redis.disconnect();
  const ready = (await (await fetch(stack.gatewayUrl + '/ready')).json()) as {
    checks: { order: { ok: boolean; detail: string } };
  };
  expect(ready.checks.order.ok).toBe(false);
  expect(ready.checks.order.detail).toMatch(/redis/i);
  const { pay, quote } = await setup();
  const order = (await pay(quote)).body.order;
  expect(order.status).toBe('CONFIRMED');
  const record = await services.order.models.Order.findById(order.id).lean();
  expect(record?.followUps?.queued).not.toBe(true);
  if (!process.env.SHOP_TEST_WITHOUT_REDIS && services.product.redis.status === 'ready') {
    await services.order.redis.connect();
    await services.order.models.Order.updateOne(
      { _id: order.id },
      { $set: { updatedAt: new Date(Date.now() - 120000) } },
      { timestamps: false },
    );
    await services.order.engine.reconcile();
    await services.order.engine.reconcile();
    expect(await services.order.queues['order-confirmation'].getJob('confirm-' + order.id)).toBeTruthy();
    expect((await services.order.models.Order.findById(order.id).lean())?.followUps?.queued).toBe(true);
  }
});
it('blocks a stale price at reservation and holds a valid price during payment', async () => {
  const { inventory } = stack.services.product;
  const item = (await seedCatalog(stack, [{ name: 'Reserved', price: 500 }]))[0]!;
  const hold = (unitPrice: number) =>
    inventory.reserve({
      reservationId: 'hold-' + unitPrice,
      orderId: randomUUID(),
      items: [{ productId: item.id, quantity: 1, unitPrice, mrp: 1500 }],
    });
  await expect(hold(400)).rejects.toMatchObject({ code: 'PRICE_CHANGED' });
  await hold(500);
  await admin.patch('/api/admin/products/' + item.id, { price: 600 }).expect(409);
  await inventory.release('hold-500', 'test');
  await admin.patch('/api/admin/products/' + item.id, { price: 600 }).expect(200);
});
it('does not remove a replacement line or accept a tampered quote', async () => {
  const { s, quote, addressId, pay } = await setup();
  await pay(quote + 'x').expect(409);
  const order = (await s.checkout(addressId, 'upi', 'decline')).body.order;
  await s.delete('/api/cart/items/' + p.id).expect(200);
  await s.post('/api/cart/items', { productId: p.id }).expect(201);
  await s.post('/api/orders/' + order.id + '/retry-payment', { paymentMethod: 'upi', quote }).expect(200);
  expect((await s.get('/api/cart')).body.totals.itemCount).toBe(1);
});

it('cannot review another product, a cancelled or failed purchase, or assign ratings as an admin', async () => {
  const { s, addressId } = await setup();
  const write = () => s.post('/api/reviews/' + p.id, { stars: 5, text: 'Test' });
  const order = (await s.checkout(addressId, 'upi', 'decline')).body.order;
  await write().expect(403);
  await s.post('/api/orders/' + order.id + '/cancel').expect(200);
  await write().expect(403);
  const invalid = await admin.patch('/api/admin/products/' + p.id, {
    rating: 5,
    ratingCount: 999,
    verifiedRating: 5,
  });
  expect(invalid.status).toBe(400);
  const item = (await seedCatalog(stack, [{ name: 'Another product' }]))[0]!;
  await s.delete('/api/cart');
  await s.post('/api/cart/items', { productId: item.id });
  const other = (await s.checkout(addressId, 'cod')).body.order;
  for (const status of ['SHIPPED', 'DELIVERED'])
    await admin.patch('/api/admin/orders/' + other.id + '/status', { status }).expect(200);
  await write().expect(403);
  await s.post('/api/reviews/' + item.id, { stars: 5, text: 'Delivered' }).expect(201);
});

it('reconciles a missed cart cleanup once when the cart service returns', async () => {
  const { s, quote, pay } = await setup();
  const carts = stack.services.cart;

  const client = stack.services.order.client('cart');
  // Exercise the same recovery contract with the persisted order snapshot.
  const snapshot = (
    await client.get<{ items: { productId: string; lineKey: string; through: number }[] }>(
      '/internal/carts/' + s.user!.id,
    )
  ).items;
  const confirmed = (await pay(quote)).body.order;
  expect(confirmed.status).toBe('CONFIRMED');
  await s.post('/api/cart/items', { productId: p.id }).expect(201);
  const key = snapshot[0]!.lineKey;
  await carts.models.Cart.updateOne(
    { userId: s.user!.id },
    { $set: { 'items.0.lineKey': key, 'items.0.quantity': 2 } },
  );
  await stack.services.order.models.Order.updateOne(
    { _id: confirmed.id },
    { $set: { cartCleanup: snapshot } },
  );
  await stack.services.order.engine.reconcile();
  await stack.services.order.engine.reconcile();
  expect((await s.get('/api/cart')).body.totals.itemCount).toBe(1);
  expect(
    (await stack.services.order.models.Order.findById(confirmed.id).lean())?.cartCleanup,
  ).toBeUndefined();
});
