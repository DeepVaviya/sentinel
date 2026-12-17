import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newAdmin, newShopper, seedCatalog, startStack, type Stack, type TestProduct } from './harness.js';

let stack: Stack;
let p: TestProduct[];

beforeAll(async () => {
  stack = await startStack({ workers: false });
  p = await seedCatalog(stack, [
    { name: 'Cart Headphones', price: 1499, mrp: 2999, stock: 20 },
    { name: 'Cart Notebook', category: 'books', price: 349, mrp: 480, stock: 3 },
    { name: 'Cart Archived', price: 500, stock: 10 },
  ]);
});
afterAll(async () => stack?.close());

describe('cart', () => {
  it('prices lines on the server and ignores client prices', async () => {
    const s = await newShopper(stack);
    const r = await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 2, price: 1, total: 1 });
    expect(r.status).toBe(201);
    expect(r.body.items[0]).toMatchObject({ productId: p[0]!.id, quantity: 2, lineTotal: 2998, issue: null });
    expect(r.body.totals).toEqual({ itemCount: 2, subtotal: 2998, mrpTotal: 5998, discount: 3000, shipping: 0, total: 2998 });
  });

  it('adds, increments, updates and removes items', async () => {
    const s = await newShopper(stack);
    await s.post('/api/cart/items', { productId: p[1]!.id, quantity: 1 });
    const inc = await s.post('/api/cart/items', { productId: p[1]!.id, quantity: 1 });
    expect(inc.body.items[0].quantity).toBe(2);
    expect(inc.body.totals.shipping).toBe(49);
    const upd = await s.patch(`/api/cart/items/${p[1]!.id}`, { quantity: 3 });
    expect(upd.body.items[0].quantity).toBe(3);
    const rm = await s.delete(`/api/cart/items/${p[1]!.id}`);
    expect(rm.body.items).toHaveLength(0);
    expect(rm.body.totals.total).toBe(0);
  });

  it('validates stock and per-item limits', async () => {
    const s = await newShopper(stack);
    const over = await s.post('/api/cart/items', { productId: p[1]!.id, quantity: 4 });
    expect(over.status).toBe(409);
    expect(over.body.error).toMatchObject({ code: 'INSUFFICIENT_STOCK', details: { available: 3, requested: 4 } });
    const tooMany = await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 11 });
    expect(tooMany.status).toBe(400);
    const unknown = await s.post('/api/cart/items', { productId: 'f'.repeat(24), quantity: 1 });
    expect(unknown.body.error.code).toBe('PRODUCT_UNAVAILABLE');
  });

  it('persists across sessions and reflects later price and availability changes', async () => {
    const s = await newShopper(stack);
    await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 1 });
    await s.post('/api/cart/items', { productId: p[2]!.id, quantity: 1 });
    await s.post('/api/auth/logout');
    await s.login(s.user!.email, 'secret123');

    const admin = await newAdmin(stack);
    await admin.patch(`/api/admin/products/${p[0]!.id}`, { price: 1299 });
    await admin.delete(`/api/admin/products/${p[2]!.id}`);

    const cart = await s.get('/api/cart');
    expect(cart.body.items).toHaveLength(2);
    expect(cart.body.items.find((i: { productId: string }) => i.productId === p[0]!.id).lineTotal).toBe(1299);
    expect(cart.body.items.find((i: { productId: string }) => i.productId === p[2]!.id).issue).toBe('unavailable');
    expect(cart.body.hasIssues).toBe(true);
    expect(cart.body.totals.subtotal).toBe(1299);
  });

  it('caches the raw cart in Redis and invalidates it on change', async () => {
    const s = await newShopper(stack);
    await s.post('/api/cart/items', { productId: p[0]!.id, quantity: 1 });
    await s.get('/api/cart');
    const key = `${stack.prefix}:cart:cart:${s.user!.id}`;
    expect(JSON.parse((await stack.services.cart.redis.get(key))!)).toEqual([{ productId: p[0]!.id, quantity: 1 }]);
    await s.patch(`/api/cart/items/${p[0]!.id}`, { quantity: 2 });
    const after = await stack.services.cart.redis.get(key);
    expect(after === null || JSON.parse(after)[0].quantity === 2).toBe(true);
  });
});

describe('wishlist', () => {
  it('saves, lists, removes and moves items to the cart', async () => {
    const s = await newShopper(stack);
    expect((await s.post('/api/wishlist', { productId: p[0]!.id })).status).toBe(201);
    await s.post('/api/wishlist', { productId: p[0]!.id });
    await s.post('/api/wishlist', { productId: p[1]!.id });
    const list = await s.get('/api/wishlist');
    expect(list.body.items.map((i: { id: string }) => i.id).sort()).toEqual([p[0]!.id, p[1]!.id].sort());

    await s.delete(`/api/wishlist/${p[1]!.id}`);
    const moved = await s.post(`/api/wishlist/${p[0]!.id}/move-to-cart`);
    expect(moved.body.items[0].productId).toBe(p[0]!.id);
    expect((await s.get('/api/wishlist')).body.items).toHaveLength(0);
  });
});
