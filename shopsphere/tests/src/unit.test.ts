import { describe, expect, it } from 'vitest';
import { canTransition, computeTotals, FREE_SHIPPING_THRESHOLD, ORDER_STATUSES, SHIPPING_FEE } from '@shopsphere/shared';
import { classifyError, Metrics, parseShopConfig } from '@shopsphere/shared/server';
import { createCsrf } from '../../gateway/src/csrf.js';
import { matchRoute } from '../../gateway/src/routes.js';
import { similarity } from '../../services/product-service/src/mappers.js';
import { renderEmail } from '../../workers/src/templates.js';

describe('pricing', () => {
  it('computes totals from unit prices, with free shipping above the threshold', () => {
    const t = computeTotals([
      { unitPrice: 400, mrp: 500, quantity: 2 },
      { unitPrice: 199, mrp: 199, quantity: 1 },
    ]);
    expect(t).toEqual({ itemCount: 3, subtotal: 999, mrpTotal: 1199, discount: 200, shipping: 0, total: 999 });
    expect(FREE_SHIPPING_THRESHOLD).toBe(999);
  });

  it('charges shipping below the threshold and nothing for an empty cart', () => {
    expect(computeTotals([{ unitPrice: 300, mrp: 300, quantity: 1 }]).total).toBe(300 + SHIPPING_FEE);
    expect(computeTotals([]).total).toBe(0);
  });
});

describe('order lifecycle table', () => {
  it('allows the documented path and forbids skipping or reviving', () => {
    expect(canTransition('PENDING', 'PAYMENT_PROCESSING')).toBe(true);
    expect(canTransition('PAYMENT_PROCESSING', 'CONFIRMED')).toBe(true);
    expect(canTransition('CONFIRMED', 'SHIPPED')).toBe(true);
    expect(canTransition('SHIPPED', 'DELIVERED')).toBe(true);
    expect(canTransition('PAYMENT_FAILED', 'PAYMENT_PROCESSING')).toBe(true);
    expect(canTransition('PENDING', 'CONFIRMED')).toBe(false);
    expect(canTransition('SHIPPED', 'CANCELLED')).toBe(false);
    for (const s of ORDER_STATUSES) {
      expect(canTransition('DELIVERED', s)).toBe(false);
      expect(canTransition('CANCELLED', s)).toBe(false);
    }
  });
});

describe('configuration', () => {
  it('uses the documented ports and stores by default', () => {
    const c = parseShopConfig({});
    expect(c.ports).toEqual({ gateway: 5000, auth: 5001, product: 5002, cart: 5003, order: 5004, payment: 5005, workers: 5006 });
    expect(c.mongo.uri).toBe('mongodb://127.0.0.1:27019');
    expect(c.redis.url).toBe('redis://127.0.0.1:6380');
    expect(c.internalToken).toBeNull();
  });

  it('treats empty values as unset and rejects invalid ones', () => {
    expect(parseShopConfig({ SHOP_INTERNAL_TOKEN: '' }).internalToken).toBeNull();
    expect(() => parseShopConfig({ SHOP_INTERNAL_TOKEN: 'short' })).toThrow(/at least 32/);
    expect(() => parseShopConfig({ SHOP_MONGO_URI: 'http://x' })).toThrow(/SHOP_MONGO_URI/);
  });
});

describe('metrics', () => {
  it('computes quantiles from real observations', () => {
    const m = new Metrics('t', '1');
    for (let i = 1; i <= 100; i++) m.observe('d', { route: '/x' }, i);
    m.inc('c', { a: 1 });
    m.inc('c', { a: 2 }, 2);
    const snap = m.snapshot();
    const d = snap.durations[0]!;
    expect(d.count).toBe(100);
    expect(d.p50).toBe(51);
    expect(d.p95).toBe(96);
    expect(d.maxMs).toBe(100);
    expect(m.counter('c')).toBe(3);
    expect(m.counter('c', { a: 2 })).toBe(2);
    m.stop();
  });

  it('classifies errors into stable classes', () => {
    expect(classifyError(409, 'OUT_OF_STOCK')).toBe('business_rule');
    expect(classifyError(503, 'DEPENDENCY_UNAVAILABLE')).toBe('dependency_unavailable');
    expect(classifyError(504, 'DEPENDENCY_TIMEOUT')).toBe('dependency_timeout');
    expect(classifyError(401, 'UNAUTHORIZED')).toBe('authentication');
    expect(classifyError(500, 'INTERNAL_ERROR')).toBe('internal');
  });
});

describe('gateway helpers', () => {
  it('signs and verifies CSRF tokens', () => {
    const a = createCsrf('a'.repeat(40));
    const b = createCsrf('b'.repeat(40));
    const t = a.issue();
    expect(a.isValid(t)).toBe(true);
    expect(b.isValid(t)).toBe(false);
    expect(a.matches(t, t)).toBe(true);
    expect(a.matches(t, a.issue())).toBe(false);
    expect(a.matches(undefined, t)).toBe(false);
  });

  it('routes by most specific prefix', () => {
    expect(matchRoute('/api/admin/customers/summary')?.target).toBe('order');
    expect(matchRoute('/api/admin/customers')?.target).toBe('auth');
    expect(matchRoute('/api/products/abc/recommendations')?.target).toBe('product');
    expect(matchRoute('/api/productsx')).toBeUndefined();
  });
});

describe('recommendations and emails', () => {
  const base = { _id: '1', slug: 'a', name: 'A', brand: 'X', description: '', category: 'audio', price: 1000, mrp: 1000, stock: 1 };
  it('scores same-category, tag-sharing, similar-price products higher', () => {
    const target = { ...base, tags: ['headphones', 'wireless'] };
    const close = { ...base, tags: ['headphones', 'wireless'], price: 1200 };
    const far = { ...base, category: 'books', tags: ['book'], brand: 'Y', price: 9000 };
    expect(similarity(target, close)).toBeGreaterThan(similarity(target, far));
  });

  it('renders simulated emails with order details', () => {
    const e = renderEmail('order_confirmed', { orderNumber: 'SS-100001', customerName: 'Priya Raman', total: 1499, itemCount: 2, paymentLabel: 'UPI (simulated)' });
    expect(e.subject).toBe('Order SS-100001 confirmed');
    expect(e.body).toContain('Hi Priya');
    expect(e.body).toContain('₹1,499');
  });
});
