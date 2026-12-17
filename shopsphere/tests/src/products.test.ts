import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { newAdmin, seedCatalog, startStack, type Stack, type TestProduct } from './harness.js';

let stack: Stack;
let items: TestProduct[];
const api = () => request(stack.gatewayUrl);

beforeAll(async () => {
  stack = await startStack({ workers: false });
  items = await seedCatalog(stack, [
    { name: 'Rockwave Wireless Headphones', brand: 'Auralis', category: 'audio', price: 1499, tags: ['headphones', 'wireless'] },
    { name: 'Studio ANC Headphones', brand: 'Nordtone', category: 'audio', price: 7999, tags: ['headphones', 'anc'] },
    { name: 'Pocket Speaker', brand: 'Auralis', category: 'audio', price: 2499, tags: ['speaker', 'wireless'] },
    { name: 'Monsoon Novel', brand: 'Kahani Press', category: 'books', price: 399, tags: ['book', 'fiction'] },
    { name: 'Gold Nib Pen', brand: 'Inkwell', category: 'books', price: 4999, tags: ['pen'] },
    { name: 'Sold Out Earbuds', brand: 'Auralis', category: 'audio', price: 999, stock: 0, tags: ['earbuds', 'wireless'] },
  ]);
});
afterAll(async () => stack?.close());

describe('catalogue queries', () => {
  it('paginates', async () => {
    const r = await api().get('/api/products?limit=2&page=2&sort=price_asc');
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ page: 2, limit: 2, total: 6, totalPages: 3 });
    expect(r.body.items.map((p: { price: number }) => p.price)).toEqual([1499, 2499]);
  });

  it('filters by category, brand, price range and stock', async () => {
    const audio = await api().get('/api/products?category=audio');
    expect(audio.body.total).toBe(4);
    expect(audio.body.facets.brands).toEqual(expect.arrayContaining([{ name: 'Auralis', count: 3 }]));
    expect(audio.body.facets.priceRange).toEqual({ min: 999, max: 7999 });

    const brand = await api().get('/api/products?category=audio&brand=Auralis,Nordtone&minPrice=1000&maxPrice=5000');
    expect(brand.body.items.map((p: { name: string }) => p.name).sort()).toEqual(['Pocket Speaker', 'Rockwave Wireless Headphones']);

    const inStock = await api().get('/api/products?category=audio&inStock=true');
    expect(inStock.body.total).toBe(3);
    const bad = await api().get('/api/products?minPrice=500&maxPrice=100');
    expect(bad.status).toBe(400);
  });

  it('sorts by price both ways', async () => {
    const desc = await api().get('/api/products?sort=price_desc&limit=3');
    expect(desc.body.items.map((p: { price: number }) => p.price)).toEqual([7999, 4999, 2499]);
  });

  it('searches with the text index and falls back to partial matches', async () => {
    const text = await api().get('/api/products?q=headphones');
    expect(text.body.searchMode).toBe('text');
    expect(text.body.items.map((p: { name: string }) => p.name).sort()).toEqual(['Rockwave Wireless Headphones', 'Studio ANC Headphones']);

    const partial = await api().get('/api/products?q=headph');
    expect(partial.body.searchMode).toBe('partial');
    expect(partial.body.total).toBe(2);

    const none = await api().get('/api/products?q=zzzzqqq');
    expect(none.body.total).toBe(0);
  });

  it('returns details by slug and 404 for unknown products', async () => {
    const r = await api().get(`/api/products/${items[0]!.slug}`);
    expect(r.status).toBe(200);
    expect(r.body).toMatchObject({ name: 'Rockwave Wireless Headphones', price: 1499, stock: 50 });
    expect((await api().get('/api/products/does-not-exist')).status).toBe(404);
  });

  it('recommends similar products first', async () => {
    const r = await api().get(`/api/products/${items[0]!.slug}/recommendations`);
    expect(r.status).toBe(200);
    const names = r.body.items.map((p: { name: string }) => p.name);
    expect(names).not.toContain('Rockwave Wireless Headphones');
    expect(names.indexOf('Pocket Speaker')).toBeLessThan(names.indexOf('Monsoon Novel') === -1 ? 99 : names.indexOf('Monsoon Novel'));
    expect(names[0]).toMatch(/Speaker|Earbuds|Headphones/);
  });

  it('lists categories with live product counts', async () => {
    const r = await api().get('/api/categories');
    const audio = r.body.items.find((c: { slug: string }) => c.slug === 'audio');
    expect(audio.productCount).toBe(4);
  });
});

describe('Redis caching', () => {
  it('serves repeat requests from the cache', async () => {
    const path = `/api/products?category=books&sort=price_asc`;
    const first = await api().get(path);
    const second = await api().get(path);
    expect(first.headers['x-cache']).toBe('MISS');
    expect(second.headers['x-cache']).toBe('HIT');
    expect(second.body).toEqual(first.body);

    const d1 = await api().get(`/api/products/${items[3]!.slug}`);
    const d2 = await api().get(`/api/products/${items[3]!.slug}`);
    expect([d1.headers['x-cache'], d2.headers['x-cache']]).toEqual(['MISS', 'HIT']);
    const key = `${stack.prefix}:product:detail:${items[3]!.slug}`;
    expect(await stack.services.product.redis.ttl(key)).toBeGreaterThan(200);
  });

  it('invalidates details and lists when an admin changes a product', async () => {
    const admin = await newAdmin(stack);
    const p = items[4]!;
    await api().get(`/api/products/${p.slug}`);
    await api().get('/api/products?category=books&sort=price_asc');

    const upd = await admin.patch(`/api/admin/products/${p.id}`, { price: 4499 });
    expect(upd.status).toBe(200);

    const detail = await api().get(`/api/products/${p.slug}`);
    expect(detail.headers['x-cache']).toBe('MISS');
    expect(detail.body.price).toBe(4499);
    const list = await api().get('/api/products?category=books&sort=price_asc');
    expect(list.headers['x-cache']).toBe('MISS');
    expect(list.body.items.find((i: { id: string }) => i.id === p.id).price).toBe(4499);
  });

  it('keeps serving from MongoDB when Redis is unavailable', async () => {
    const svc = stack.services.product;
    svc.redis.disconnect();
    const r = await api().get('/api/products?category=audio');
    expect(r.status).toBe(200);
    expect(r.headers['x-cache']).toBe('MISS');
    await svc.redis.connect();
  });
});

describe('admin catalogue and inventory', () => {
  it('creates, validates and archives products', async () => {
    const admin = await newAdmin(stack);
    const created = await admin.post('/api/admin/products', {
      name: 'Admin Made Lamp',
      brand: 'Haveli Home',
      description: 'A lamp created by an administrator in a test.',
      category: 'audio',
      price: 1200,
      mrp: 1500,
      stock: 7,
    });
    expect(created.status).toBe(201);
    expect(created.body).toMatchObject({ slug: 'haveli-home-admin-made-lamp', stock: 7, reserved: 0 });

    const invalid = await admin.post('/api/admin/products', { name: 'X', brand: 'Y', description: 'short', category: 'audio', price: 10, mrp: 5 });
    expect(invalid.status).toBe(400);
    const unknownCat = await admin.post('/api/admin/products', { name: 'Thing', brand: 'B', description: 'Long enough text', category: 'nope', price: 10, mrp: 10 });
    expect(unknownCat.body.error.code).toBe('UNKNOWN_CATEGORY');

    expect((await api().get(`/api/products/${created.body.slug}`)).status).toBe(200);
    expect((await admin.delete(`/api/admin/products/${created.body.id}`)).body.active).toBe(false);
    expect((await api().get(`/api/products/${created.body.slug}`)).status).toBe(404);
  });

  it('adjusts inventory without going negative and summarises stock', async () => {
    const admin = await newAdmin(stack);
    const p = items[2]!;
    expect((await admin.patch(`/api/admin/products/${p.id}/inventory`, { delta: -5 })).body.stock).toBe(45);
    const tooMuch = await admin.patch(`/api/admin/products/${p.id}/inventory`, { delta: -1000 });
    expect(tooMuch.status).toBe(409);
    expect((await admin.patch(`/api/admin/products/${p.id}/inventory`, { stock: 3 })).body.stock).toBe(3);

    const summary = await admin.get('/api/admin/inventory/summary');
    expect(summary.status).toBe(200);
    expect(summary.body.outOfStock).toBeGreaterThanOrEqual(1);
    expect(summary.body.lowStock).toBeGreaterThanOrEqual(1);
    const low = await admin.get('/api/admin/products?stock=low');
    expect(low.body.items.some((i: { id: string }) => i.id === p.id)).toBe(true);
  });
});
