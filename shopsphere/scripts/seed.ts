/**
 * ShopSphere development seed (npm run shop:seed [-- --reset]).
 *
 * Reproducible: a fixed PRNG seed produces the same catalogue, stock levels, customers and order history
 * every run (timestamps are relative to "now"). Writes into each service's own database, the way the
 * services would. Demo passwords come from SHOP_SEED_* variables or are generated and printed once;
 * nothing reusable is hardcoded.
 */
import { randomBytes } from 'node:crypto';
import { writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import bcrypt from 'bcryptjs';
import { Redis } from 'ioredis';
import mongoose, { type Connection } from 'mongoose';
import { createAuthModels } from '@shopsphere/auth-service/models';
import { createOrderModels } from '@shopsphere/order-service/models';
import { createPaymentModels } from '@shopsphere/payment-service/models';
import { buildProducts, CATEGORIES, categoryImage } from '@shopsphere/product-service/catalog';
import { createProductModels } from '@shopsphere/product-service/models';
import {
  computeTotals,
  type INDIAN_STATES,
  REVENUE_STATUSES,
  type OrderStatus,
  type PaymentMethod,
  type PaymentStatus,
} from '@shopsphere/shared';
import { databaseName, loadShopConfig } from '@shopsphere/shared/server';

const SEED = 20251217;
const ORDER_COUNT = 320;
const HISTORY_DAYS = 45;
const CUSTOMER_COUNT = 24;

function mulberry32(a: number) {
  return () => {
    a |= 0;
    a = (a + 0x6d2b79f5) | 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}
const rnd = mulberry32(SEED);
const int = (min: number, max: number) => Math.floor(rnd() * (max - min + 1)) + min;
const pick = <T>(arr: readonly T[]): T => arr[Math.floor(rnd() * arr.length)]!;
const DAY = 86_400_000;

const FIRST = ['Aarav', 'Diya', 'Vihaan', 'Ananya', 'Arjun', 'Ishita', 'Kabir', 'Meera', 'Rohan', 'Saanvi', 'Aditya', 'Kavya', 'Nikhil', 'Pooja', 'Rahul', 'Sneha', 'Varun', 'Tara', 'Siddharth', 'Neha', 'Karan', 'Riya', 'Dev', 'Asha'];
const LAST = ['Sharma', 'Iyer', 'Patel', 'Reddy', 'Nair', 'Gupta', 'Banerjee', 'Kulkarni', 'Singh', 'Menon', 'Joshi', 'Das'];
const CITIES: [string, (typeof INDIAN_STATES)[number], string][] = [
  ['Bengaluru', 'Karnataka', '560034'],
  ['Mumbai', 'Maharashtra', '400050'],
  ['Pune', 'Maharashtra', '411014'],
  ['Hyderabad', 'Telangana', '500081'],
  ['Chennai', 'Tamil Nadu', '600041'],
  ['New Delhi', 'Delhi', '110017'],
  ['Kolkata', 'West Bengal', '700091'],
  ['Ahmedabad', 'Gujarat', '380015'],
  ['Kochi', 'Kerala', '682024'],
  ['Jaipur', 'Rajasthan', '302017'],
];

const here = dirname(fileURLToPath(import.meta.url));

async function main() {
  const config = loadShopConfig();
  const reset = process.argv.includes('--reset');
  const uri = config.mongo.uri;
  const open = (db: string) => mongoose.createConnection(uri, { dbName: databaseName(config, db), serverSelectionTimeoutMS: 5000 }).asPromise();

  let conns: Record<'auth' | 'products' | 'carts' | 'orders' | 'payments' | 'notifications', Connection>;
  try {
    conns = {
      auth: await open('auth'),
      products: await open('products'),
      carts: await open('carts'),
      orders: await open('orders'),
      payments: await open('payments'),
      notifications: await open('notifications'),
    };
  } catch (err) {
    console.error(`MongoDB is not reachable at ${uri} (${(err as Error).message}).\nRun \`npm run shop:db:up\` first.`);
    process.exit(1);
  }
  const closeAll = () => Promise.all(Object.values(conns).map((c) => c.close()));

  const auth = createAuthModels(conns.auth);
  const products = createProductModels(conns.products);
  const orders = createOrderModels(conns.orders);
  const payments = createPaymentModels(conns.payments);

  if (reset) {
    for (const c of Object.values(conns)) await c.dropDatabase();
    const redis = new Redis(config.redis.url, { maxRetriesPerRequest: 1, lazyConnect: true });
    try {
      await redis.connect();
      let cursor = '0';
      let removed = 0;
      do {
        const [next, keys] = await redis.scan(cursor, 'MATCH', `${config.redis.prefix}:*`, 'COUNT', 500);
        cursor = next;
        if (keys.length) removed += await redis.del(...keys);
      } while (cursor !== '0');
      console.log(`Reset: dropped the ShopSphere databases and ${removed} Redis keys under "${config.redis.prefix}:".`);
    } catch {
      console.warn('Reset: Redis not reachable, cached data was not cleared (it expires on its own).');
    } finally {
      redis.disconnect();
    }
  } else if (await products.Product.estimatedDocumentCount()) {
    console.log('ShopSphere data already exists. Nothing changed. Run `npm run shop:seed -- --reset` to start over.');
    await closeAll();
    return;
  }

  for (const m of [...Object.values(auth), ...Object.values(products), ...Object.values(orders), ...Object.values(payments)]) {
    await m.createIndexes();
  }

  // ---- Catalogue ------------------------------------------------------------------------------------
  await products.Category.insertMany(
    CATEGORIES.map((c, i) => ({ slug: c.slug, name: c.name, description: c.description, image: categoryImage(c.imageType, c.name), sortOrder: i })),
  );
  const now = Date.now();
  const seeds = buildProducts();
  const productDocs = await products.Product.insertMany(
    seeds.map((p, i) => {
      const roll = rnd();
      const stock = roll < 0.06 ? 0 : roll < 0.14 ? int(1, 5) : int(12, 140);
      const slug = `${p.brand} ${p.name}`
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-|-$/g, '');
      const created = new Date(now - int(2, 150) * DAY);
      return {
        ...p,
        slug,
        stock,
        reserved: 0,
        soldCount: 0,
        rating: Math.round((3.6 + rnd() * 1.2) * 10) / 10,
        ratingCount: int(12, 4800),
        featured: i % 9 === 0 || i % 9 === 4,
        active: true,
        createdAt: created,
        updatedAt: created,
      };
    }),
  );

  // ---- Accounts ---------------------------------------------------------------------------------------
  const generated: string[] = [];
  const secret = (envName: string) => {
    const v = process.env[envName];
    if (v) return v;
    const p = `${randomBytes(6).toString('base64url')}-${randomBytes(3).toString('hex')}7a`;
    generated.push(envName);
    return p;
  };
  const adminEmail = process.env.SHOP_SEED_ADMIN_EMAIL ?? 'admin@shopsphere.local';
  const customerEmail = process.env.SHOP_SEED_CUSTOMER_EMAIL ?? 'customer@shopsphere.local';
  const adminPassword = secret('SHOP_SEED_ADMIN_PASSWORD');
  const customerPassword = secret('SHOP_SEED_CUSTOMER_PASSWORD');
  const rounds = config.bcryptRounds;

  await auth.User.create({ name: 'ShopSphere Admin', email: adminEmail, passwordHash: await bcrypt.hash(adminPassword, rounds), role: 'admin', createdAt: new Date(now - 60 * DAY) });
  const demo = await auth.User.create({ name: 'Priya Raman', email: customerEmail, passwordHash: await bcrypt.hash(customerPassword, rounds), role: 'customer', phone: '9876543210', createdAt: new Date(now - 50 * DAY) });
  // Synthetic shoppers for order history. Their passwords are random and never printed: they cannot sign in.
  const unusable = await bcrypt.hash(randomBytes(24).toString('hex'), 4);
  const shoppers = await auth.User.insertMany(
    Array.from({ length: CUSTOMER_COUNT }, (_, i) => {
      const first = FIRST[i % FIRST.length]!;
      const last = LAST[(i * 5) % LAST.length]!;
      return {
        name: `${first} ${last}`,
        email: `${first}.${last}.${i + 1}@example.com`.toLowerCase(),
        passwordHash: unusable,
        role: 'customer',
        phone: `9${String(800000000 + i * 7919).slice(0, 9)}`,
        createdAt: new Date(now - int(1, 58) * DAY),
      };
    }),
  );
  const customers = [{ doc: demo, weight: 3 }, ...shoppers.map((doc) => ({ doc, weight: 1 }))];

  const addressFor = (name: string, phone: string) => {
    const [city, state, pincode] = pick(CITIES);
    return { label: 'Home', fullName: name, phone: phone || '9876543210', line1: `${int(2, 220)}, ${pick(['MG Road', 'Park Street', 'Lake View Road', 'Temple Street', '5th Cross'])}`, line2: pick(['Near City Mall', 'Opposite Metro Station', '']), city, state, pincode };
  };
  await orders.Address.insertMany(
    customers.map(({ doc }) => ({ userId: doc.id, ...addressFor(doc.name, doc.phone ?? ''), isDefault: true })),
  );

  // ---- Order and payment history ------------------------------------------------------------------
  const pool = customers.flatMap((c) => Array.from({ length: c.weight }, () => c.doc));
  const sellable = productDocs.filter((p) => p.price < 60000 || rnd() < 0.3);
  const sold = new Map<string, number>();
  const orderDocs: Record<string, unknown>[] = [];
  const paymentDocs: Record<string, unknown>[] = [];

  for (let n = 0; n < ORDER_COUNT; n++) {
    const user = pick(pool);
    // More orders in recent days, like a growing shop.
    const ageDays = Math.floor(Math.pow(rnd(), 1.4) * HISTORY_DAYS);
    const placed = new Date(now - ageDays * DAY - int(0, 20) * 3600_000 - int(0, 59) * 60_000);
    const lineCount = rnd() < 0.6 ? 1 : rnd() < 0.8 ? 2 : 3;
    const chosen = new Map<string, (typeof productDocs)[number]>();
    while (chosen.size < lineCount) {
      const p = pick(sellable);
      chosen.set(p.id, p);
    }
    const items = [...chosen.values()].map((p) => {
      const quantity = p.price > 5000 ? 1 : rnd() < 0.8 ? 1 : 2;
      return { productId: p.id, slug: p.slug, name: p.name, brand: p.brand, image: { url: p.images[0]?.url, alt: p.name }, unitPrice: p.price, mrp: p.mrp, quantity, lineTotal: p.price * quantity };
    });
    const totals = computeTotals(items);
    const method: PaymentMethod = pick(['upi', 'upi', 'upi', 'card', 'card', 'cod']);

    let status: OrderStatus;
    const r = rnd();
    if (ageDays >= 4) status = r < 0.8 ? 'DELIVERED' : r < 0.88 ? 'CANCELLED' : r < 0.96 ? 'PAYMENT_FAILED' : 'SHIPPED';
    else if (ageDays >= 1) status = r < 0.45 ? 'SHIPPED' : r < 0.75 ? 'DELIVERED' : r < 0.9 ? 'CONFIRMED' : 'PAYMENT_FAILED';
    else status = r < 0.7 ? 'CONFIRMED' : r < 0.85 ? 'SHIPPED' : 'PAYMENT_FAILED';
    if (status === 'PAYMENT_FAILED' && method === 'cod') status = 'CONFIRMED';

    const t = (minutes: number) => new Date(placed.getTime() + minutes * 60_000);
    const history: { status: OrderStatus; at: Date; note: string; actor: string }[] = [
      { status: 'PENDING', at: placed, note: 'Order placed', actor: 'customer' },
      { status: 'PAYMENT_PROCESSING', at: t(0.1), note: 'Stock reserved; payment started', actor: 'system' },
    ];
    let paymentStatus: PaymentStatus;
    let failureReason: string | null = null;
    if (status === 'PAYMENT_FAILED') {
      const timedOut = rnd() < 0.3;
      paymentStatus = timedOut ? 'timeout' : 'failed';
      failureReason = timedOut ? 'The payment gateway did not respond in time (simulated)' : method === 'card' ? 'Card declined by the issuer (simulated)' : 'Declined by the payer’s bank (simulated)';
      history.push({ status: 'PAYMENT_FAILED', at: t(0.3), note: failureReason, actor: 'system' });
    } else {
      history.push({ status: 'CONFIRMED', at: t(0.3), note: method === 'cod' ? 'Order confirmed. Pay on delivery.' : 'Payment received (simulated)', actor: 'system' });
      paymentStatus = method === 'cod' ? 'cod_pending' : 'captured';
      if (status === 'SHIPPED' || status === 'DELIVERED') history.push({ status: 'SHIPPED', at: t(int(600, 1800)), note: 'Shipped (simulated courier)', actor: 'system' });
      if (status === 'DELIVERED') {
        history.push({ status: 'DELIVERED', at: t(int(2400, 5000)), note: 'Delivered (simulated courier)', actor: 'system' });
        if (method === 'cod') paymentStatus = 'cod_collected';
      }
      if (status === 'CANCELLED') {
        history.push({ status: 'CANCELLED', at: t(int(30, 600)), note: 'Cancelled by customer', actor: 'customer' });
        paymentStatus = method === 'cod' ? 'voided' : 'refunded';
      }
    }
    const lastAt = history[history.length - 1]!.at;
    const id = new mongoose.Types.ObjectId();
    const paymentRef = `PAY-${randomBytes(9).toString('hex').toUpperCase().slice(0, 12)}`;
    const address = addressFor(user.name, user.phone ?? '');
    orderDocs.push({
      _id: id,
      orderNumber: `SS-${100001 + n}`,
      userId: user.id,
      customer: { name: user.name, email: user.email },
      idempotencyKey: null,
      items,
      totals,
      shippingAddress: address,
      status,
      statusHistory: history,
      payment: { method, status: paymentStatus, paymentRef, attempts: 1, lastFailureReason: failureReason },
      attempt: 1,
      reservationId: `${id.toString()}-a1`,
      cancelReason: status === 'CANCELLED' ? 'Cancelled by customer' : null,
      followUps: { queued: true, confirmationSentAt: status === 'PAYMENT_FAILED' ? null : t(1) },
      source: 'seed',
      createdAt: placed,
      updatedAt: lastAt,
    });
    paymentDocs.push({
      paymentRef,
      idempotencyKey: `${id.toString()}-a1`,
      orderId: id.toString(),
      orderNumber: `SS-${100001 + n}`,
      userId: user.id,
      attempt: 1,
      method,
      amount: totals.total,
      status: paymentStatus,
      simulatedOutcome: method === 'cod' ? null : paymentStatus === 'timeout' ? 'timeout' : paymentStatus === 'failed' ? 'decline' : 'success',
      failureReason,
      processingMs: method === 'cod' ? 3 : paymentStatus === 'timeout' ? int(4000, 4300) : int(380, 900),
      refundedAmount: paymentStatus === 'refunded' ? totals.total : 0,
      refunds: paymentStatus === 'refunded' ? [{ refundRef: `RFD-${randomBytes(6).toString('hex').toUpperCase()}`, amount: totals.total, reason: 'Order cancelled', at: lastAt }] : [],
      timeline: [{ status: paymentStatus, at: t(0.3), note: 'Seeded history (simulated payment)' }],
      createdAt: t(0.1),
      updatedAt: lastAt,
    });
    if (REVENUE_STATUSES.includes(status)) for (const i of items) sold.set(i.productId, (sold.get(i.productId) ?? 0) + i.quantity);
  }
  await orders.Order.insertMany(orderDocs, { timestamps: false } as never);
  await payments.Payment.insertMany(paymentDocs, { timestamps: false } as never);
  await orders.Counter.create({ _id: 'order', seq: ORDER_COUNT });
  await products.Product.bulkWrite([...sold].map(([id, qty]) => ({ updateOne: { filter: { _id: id }, update: { $set: { soldCount: qty } } } })));

  const lines = [
    'ShopSphere demo accounts (generated by npm run shop:seed). Do not reuse these anywhere else.',
    `  Admin     ${adminEmail}  /  ${adminPassword}`,
    `  Customer  ${customerEmail}  /  ${customerPassword}`,
  ];
  const credFile = join(here, '..', '.demo-credentials');
  writeFileSync(credFile, `${lines.join('\n')}\n`, { mode: 0o600 });

  console.log(`\nSeeded ${CATEGORIES.length} categories, ${productDocs.length} products, ${customers.length + 1} accounts, ${orderDocs.length} orders and ${paymentDocs.length} simulated payments.`);
  console.log('Order history is seeded demo data (source: "seed"); new orders come from real checkouts.\n');
  console.log(lines.join('\n'));
  if (generated.length) console.log(`\nPasswords were generated because ${generated.join(' and ')} ${generated.length > 1 ? 'are' : 'is'} not set. Saved to shopsphere/.demo-credentials (git-ignored).`);
  await closeAll();
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
