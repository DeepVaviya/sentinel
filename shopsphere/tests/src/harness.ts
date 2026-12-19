import { randomBytes } from 'node:crypto';
import net from 'node:net';
import bcrypt from 'bcryptjs';
import { Redis } from 'ioredis';
import mongoose from 'mongoose';
import request from 'supertest';
import { createAuthService } from '@shopsphere/auth-service';
import { createCartService } from '@shopsphere/cart-service';
import { createGateway } from '@shopsphere/gateway';
import { createOrderService } from '@shopsphere/order-service';
import { createPaymentService } from '@shopsphere/payment-service';
import { createProductService } from '@shopsphere/product-service';
import { createWorkersService } from '@shopsphere/workers';
import {
  createLogger,
  databaseName,
  listen,
  parseShopConfig,
  type Logger,
  type RunningServer,
  type ShopConfig,
} from '@shopsphere/shared/server';

const MONGO = process.env.SHOP_TEST_MONGO_URI ?? 'mongodb://127.0.0.1:27019';
const REDIS = process.env.SHOP_TEST_REDIS_URL ?? 'redis://127.0.0.1:6380';

async function freePort(): Promise<number> {
  return new Promise((resolve, reject) => {
    const s = net.createServer();
    s.once('error', reject);
    s.listen(0, '127.0.0.1', () => {
      const { port } = s.address() as net.AddressInfo;
      s.close(() => resolve(port));
    });
  });
}

export type ServiceName = 'auth' | 'product' | 'cart' | 'order' | 'payment' | 'workers';

export interface StartOptions {
  env?: Record<string, string>;
  loggers?: Partial<Record<ServiceName | 'gateway', Logger>>;
  /** Start the BullMQ workers (default true). */
  workers?: boolean;
  redisOptional?: boolean;
}

/** Boots the whole ShopSphere backend in this process on free ports with throwaway databases. */
export async function startStack(opts: StartOptions = {}) {
  if (process.env.SHOP_TEST_WITHOUT_REDIS === '1' && opts.workers === false)
    opts = { ...opts, redisOptional: true };
  const id = randomBytes(4).toString('hex');
  const prefix = `sstest_${id}`;
  const names: (ServiceName | 'gateway')[] = [
    'gateway',
    'auth',
    'product',
    'cart',
    'order',
    'payment',
    'workers',
  ];
  const ports = Object.fromEntries(
    await Promise.all(names.map(async (n) => [n, await freePort()] as const)),
  ) as Record<ServiceName | 'gateway', number>;

  const config: ShopConfig = parseShopConfig({
    NODE_ENV: 'test',
    SHOP_LOG_LEVEL: process.env.TEST_LOG_LEVEL ?? 'silent',
    SHOP_MONGO_URI: MONGO,
    SHOP_REDIS_URL: REDIS,
    SHOP_DB_PREFIX: prefix,
    SHOP_REDIS_PREFIX: prefix,
    SHOP_INTERNAL_TOKEN: `test-internal-token-${'x'.repeat(24)}`,
    SHOP_CSRF_SECRET: `test-csrf-secret-${'y'.repeat(24)}`,
    SHOP_BCRYPT_ROUNDS: '4',
    SHOP_AUTH_RATE_LIMIT_MAX: '10000',
    SHOP_CLIENT_ORIGIN: 'http://localhost:5174',
    PAYMENT_SIM_LATENCY_MS: '0',
    PAYMENT_SIM_TIMEOUT_MS: '50',
    FULFILMENT_SHIP_DELAY_MS: '3600000',
    FULFILMENT_DELIVER_DELAY_MS: '3600000',
    RECONCILE_INTERVAL_MS: '0',
    QUEUE_DEPTH_SAMPLE_MS: '0',
    GATEWAY_PORT: String(ports.gateway),
    AUTH_SERVICE_PORT: String(ports.auth),
    PRODUCT_SERVICE_PORT: String(ports.product),
    CART_SERVICE_PORT: String(ports.cart),
    ORDER_SERVICE_PORT: String(ports.order),
    PAYMENT_SERVICE_PORT: String(ports.payment),
    WORKERS_PORT: String(ports.workers),
    ...opts.env,
  });

  const l = opts.loggers ?? {};
  const services = {
    auth: createAuthService(config, { logger: l.auth }),
    product: createProductService(config, { logger: l.product }),
    cart: createCartService(config, { logger: l.cart }),
    order: createOrderService(config, { logger: l.order }),
    payment: createPaymentService(config, { logger: l.payment }),
    workers: createWorkersService(config, { logger: l.workers }),
  };
  const gateway = createGateway(config, { logger: l.gateway });

  const startWorkers = opts.workers ?? true;
  await Promise.all(
    Object.entries(services).map(([name, s]) =>
      name === 'workers' && startWorkers ? services.workers.start() : s.mongo.connect(),
    ),
  );
  if (!opts.redisOptional) await Promise.all(Object.values(services).map((s) => s.redis.ping()));

  const servers: Partial<Record<ServiceName | 'gateway', RunningServer>> = {};
  for (const [name, s] of Object.entries(services) as [
    ServiceName,
    { app: Parameters<typeof listen>[0] },
  ][]) {
    servers[name] = await listen(s.app, ports[name]);
  }
  servers.gateway = await listen(gateway.app, ports.gateway);
  const gatewayUrl = `http://127.0.0.1:${ports.gateway}`;

  async function stopService(name: ServiceName) {
    await servers[name]?.close();
    delete servers[name];
  }
  async function restartService(name: ServiceName) {
    servers[name] = await listen(services[name].app, ports[name]);
  }

  async function close() {
    const redisAvailable = services.order.redis.status === 'ready';
    for (const s of Object.values(servers)) await s?.close();
    if (startWorkers) await services.workers.stop();
    for (const [name, s] of Object.entries(services)) if (name !== 'workers' || !startWorkers) await s.stop();
    await gateway.stop();
    // Drop the throwaway databases and Redis keys.
    const conn = await mongoose.createConnection(MONGO, { serverSelectionTimeoutMS: 3000 }).asPromise();
    for (const db of ['auth', 'products', 'carts', 'orders', 'payments', 'notifications']) {
      await conn
        .useDb(databaseName(config, db))
        .dropDatabase()
        .catch(() => undefined);
    }
    await conn.close();
    if (opts.redisOptional && !redisAvailable) return;
    const redis = new Redis(REDIS);
    let cursor = '0';
    do {
      const [next, keys] = await redis.scan(cursor, 'MATCH', `${prefix}:*`, 'COUNT', 500);
      cursor = next;
      if (keys.length) await redis.del(...keys);
    } while (cursor !== '0');
    redis.disconnect();
  }

  return { config, services, gateway, ports, gatewayUrl, prefix, stopService, restartService, close };
}

export type Stack = Awaited<ReturnType<typeof startStack>>;

let counter = 0;
export const uniqueEmail = (tag = 'shopper') => `${tag}.${Date.now().toString(36)}.${counter++}@example.com`;

/** A browser-like client: keeps cookies, sends the CSRF header on unsafe requests. */
export class Shopper {
  readonly agent: ReturnType<typeof request.agent>;
  csrf = '';
  user: { id: string; email: string; name: string; role: string } | null = null;

  constructor(readonly baseUrl: string) {
    this.agent = request.agent(baseUrl);
  }

  async init() {
    const r = await this.agent.get('/api/auth/csrf');
    this.csrf = r.body.csrfToken;
    return this;
  }

  get(path: string) {
    return this.agent.get(path);
  }
  post(path: string, body: object = {}, headers: Record<string, string> = {}) {
    return this.agent.post(path).set('x-csrf-token', this.csrf).set(headers).send(body);
  }
  patch(path: string, body: object = {}) {
    return this.agent.patch(path).set('x-csrf-token', this.csrf).send(body);
  }
  delete(path: string) {
    return this.agent.delete(path).set('x-csrf-token', this.csrf);
  }

  async register(name = 'Test Shopper', email = uniqueEmail(), password = 'secret123') {
    const r = await this.post('/api/auth/register', { name, email, password });
    if (r.status !== 201) throw new Error(`register failed: ${r.status} ${JSON.stringify(r.body)}`);
    this.user = r.body.user;
    return this;
  }

  async login(email: string, password: string) {
    const r = await this.post('/api/auth/login', { email, password });
    if (r.status !== 200) throw new Error(`login failed: ${r.status} ${JSON.stringify(r.body)}`);
    this.user = r.body.user;
    return this;
  }

  async addAddress(extra: object = {}) {
    const r = await this.post('/api/addresses', {
      fullName: 'Test Shopper',
      phone: '9876543210',
      line1: '12, MG Road',
      city: 'Bengaluru',
      state: 'Karnataka',
      pincode: '560001',
      ...extra,
    });
    if (r.status !== 201) throw new Error(`address failed: ${r.status} ${JSON.stringify(r.body)}`);
    return r.body.id as string;
  }

  async checkout(
    addressId: string,
    paymentMethod = 'upi',
    simulatedOutcome = 'success',
    key = randomBytes(12).toString('hex'),
  ) {
    const quote = (await this.get('/api/cart')).body.quote;
    return this.post(
      '/api/orders/checkout',
      { quote, addressId, paymentMethod, simulatedOutcome },
      { 'idempotency-key': key },
    );
  }
}

export async function newShopper(stack: Stack) {
  const s = await new Shopper(stack.gatewayUrl).init();
  return s.register();
}

/** Creates an administrator directly in the auth database (registration only creates customers). */
export async function newAdmin(stack: Stack) {
  const email = uniqueEmail('admin');
  await stack.services.auth.models.User.create({
    name: 'Test Admin',
    email,
    passwordHash: await bcrypt.hash('admin-pass-123', 4),
    role: 'admin',
  });
  const s = await new Shopper(stack.gatewayUrl).init();
  return s.login(email, 'admin-pass-123');
}

export interface TestProduct {
  id: string;
  slug: string;
  price: number;
  stock: number;
}

/** Inserts categories and products straight into the product service's database. */
export async function seedCatalog(
  stack: Stack,
  items: Partial<{
    name: string;
    brand: string;
    category: string;
    price: number;
    mrp: number;
    stock: number;
    tags: string[];
  }>[],
) {
  const { Category, Product } = stack.services.product.models;
  const cats = [...new Set(items.map((i) => i.category ?? 'audio'))];
  for (const c of cats)
    await Category.updateOne(
      { slug: c },
      { $setOnInsert: { slug: c, name: c.toUpperCase() } },
      { upsert: true },
    );
  const docs = await Product.insertMany(
    items.map((i, n) => {
      const name = i.name ?? `Test Product ${n}`;
      return {
        slug: `${name.toLowerCase().replace(/[^a-z0-9]+/g, '-')}-${randomBytes(3).toString('hex')}`,
        name,
        brand: i.brand ?? 'Testbrand',
        description: `${name} description for tests`,
        category: i.category ?? 'audio',
        price: i.price ?? 1000,
        mrp: i.mrp ?? Math.max(i.price ?? 1000, 1500),
        stock: i.stock ?? 50,
        tags: i.tags ?? ['test'],
        images: [{ url: 'https://images.unsplash.com/photo-test', alt: name }],
        rating: 4.2,
        ratingCount: 10,
      };
    }),
  );
  return docs.map((d): TestProduct => ({ id: d.id, slug: d.slug, price: d.price, stock: d.stock }));
}

export async function productState(stack: Stack, id: string) {
  const p = await stack.services.product.models.Product.findById(id).lean();
  return { stock: p!.stock, reserved: p!.reserved, soldCount: p!.soldCount };
}

export async function waitFor<T>(
  fn: () => Promise<T | undefined | null | false>,
  timeoutMs = 15_000,
  intervalMs = 100,
): Promise<T> {
  const deadline = Date.now() + timeoutMs;
  for (;;) {
    const v = await fn();
    if (v) return v;
    if (Date.now() > deadline) throw new Error('waitFor timed out');
    await new Promise((r) => setTimeout(r, intervalMs));
  }
}

/** A pino logger that keeps JSON lines in memory, for asserting on structured logs. */
export function memoryLogger(service: string) {
  const lines: Record<string, unknown>[] = [];
  const logger = createLogger({
    service,
    version: 'test',
    level: 'debug',
    destination: { write: (s: string) => void lines.push(JSON.parse(s) as Record<string, unknown>) },
  });
  return { logger, lines };
}
