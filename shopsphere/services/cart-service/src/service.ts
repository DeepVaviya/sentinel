import { randomUUID } from 'node:crypto';
import { z } from 'zod';
import {
  cartAddSchema,
  cartQuantitySchema,
  computeTotals,
  priceSnapshot,
  MAX_CART_LINES,
  MAX_QTY_PER_ITEM,
  objectIdSchema,
  wishlistAddSchema,
  type CartLine,
  type CartView,
  type ProductSummary,
} from '@shopsphere/shared';
import {
  authUser,
  conflict,
  createServiceApp,
  createServiceBase,
  notFound,
  parse,
  requireCustomer,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createCartModels } from './models.js';

const CART_CACHE_TTL = 900;

interface RawItem {
  productId: string;
  quantity: number;
}

export function createCartService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'cart', { logger: opts.logger, db: 'carts' });
  const { logger, mongo, cache, metrics } = base;
  const { Cart, Wishlist } = createCartModels(mongo.conn, (s) => mongo.instrument(s));
  const products = base.client('product', 5000);

  async function fetchProducts(ids: string[]): Promise<Map<string, ProductSummary>> {
    if (!ids.length) return new Map();
    const { items } = await products.post<{ items: ProductSummary[] }>('/internal/products/batch', { ids });
    return new Map(items.map((p) => [p.id, p]));
  }

  /** Raw cart lines (ids and quantities only), cached per user and invalidated on every write. */
  async function rawCart(userId: string, fresh = false): Promise<RawItem[]> {
    const cached = fresh ? undefined : await cache.get<RawItem[]>('cart', userId);
    if (cached && !fresh) return cached;
    const doc = await Cart.findOne({ userId }).lean();
    const items = (doc?.items ?? []).map((i) => ({ productId: i.productId, quantity: i.quantity }));
    await cache.set('cart', userId, items, CART_CACHE_TTL);
    return items;
  }

  const invalidate = (userId: string) => cache.del('cart', userId);

  /** Prices every line from the product service. Client-sent prices are never read. */
  async function view(userId: string): Promise<CartView> {
    const items = await rawCart(userId, true);
    const byId = await fetchProducts(items.map((i) => i.productId));
    const lines: CartLine[] = items.map((i) => {
      const product = byId.get(i.productId) ?? null;
      const issue: CartLine['issue'] =
        !product || !product.active
          ? 'unavailable'
          : product.stock < i.quantity
            ? 'insufficient_stock'
            : null;
      return {
        productId: i.productId,
        quantity: i.quantity,
        product,
        lineTotal: product ? product.price * i.quantity : 0,
        issue,
      };
    });
    const valid = lines.filter((l) => !l.issue && l.product);
    const totals = computeTotals(
      valid.map((l) => ({ unitPrice: l.product!.price, mrp: l.product!.mrp, quantity: l.quantity })),
    );
    return {
      quote: priceSnapshot(
        valid.map((l) => ({
          productId: l.productId,
          unitPrice: l.product!.price,
          mrp: l.product!.mrp,
          quantity: l.quantity,
        })),
        totals,
      ),
      items: lines,
      totals,
      hasIssues: lines.some((l) => l.issue),
    };
  }

  async function requireSellable(productId: string, quantity: number) {
    const product = (await fetchProducts([productId])).get(productId);
    if (!product || !product.active)
      throw conflict('This product is no longer available', 'PRODUCT_UNAVAILABLE');
    if (product.stock < quantity) {
      throw conflict(
        product.stock === 0
          ? `${product.name} is out of stock`
          : `Only ${product.stock} left of ${product.name}`,
        'INSUFFICIENT_STOCK',
        { productId, available: product.stock, requested: quantity },
      );
    }
    return product;
  }

  async function setQuantity(userId: string, productId: string, quantity: number) {
    const line = (await Cart.findOne({ userId }).lean())?.items.find((item) => item.productId === productId);
    if (!line) throw notFound('Cart item');
    const updated = await Cart.updateOne(
      {
        userId,
        items: { $elemMatch: { productId, quantity: line.quantity, lineKey: line.lineKey ?? null } },
      },
      {
        $set: { 'items.$.quantity': quantity },
        $inc: { 'items.$.removed': Math.max(0, line.quantity - quantity) },
      },
    );
    if (!updated.matchedCount) throw notFound('Cart item');
  }

  async function addItem(userId: string, productId: string, quantity: number) {
    const current = (await rawCart(userId, true)).find((i) => i.productId === productId)?.quantity ?? 0;
    const target = current + quantity;
    if (target > MAX_QTY_PER_ITEM) {
      throw conflict(`You can buy at most ${MAX_QTY_PER_ITEM} of one product`, 'INSUFFICIENT_STOCK', {
        max: MAX_QTY_PER_ITEM,
      });
    }
    await requireSellable(productId, target);
    if (current > 0) {
      const changed = await Cart.updateOne(
        { userId, items: { $elemMatch: { productId, quantity: current } } },
        { $inc: { 'items.$.quantity': quantity } },
      );
      if (!changed.matchedCount) throw conflict('Cart changed, please retry', 'CART_CHANGED');
      return;
    }
    const lines = (await rawCart(userId)).length;
    if (lines >= MAX_CART_LINES)
      throw conflict(`Your cart can hold up to ${MAX_CART_LINES} different products`, 'CART_FULL');
    const push = () =>
      Cart.updateOne(
        { userId, 'items.productId': { $ne: productId } },
        { $push: { items: { productId, quantity, lineKey: randomUUID(), addedAt: new Date() } } },
        { upsert: true },
      );
    try {
      await push();
    } catch (err) {
      // Two first-time adds raced on the upsert; the cart exists now, so retry once.
      if ((err as { code?: number }).code !== 11000) throw err;
      await push().catch((e: { code?: number }) => {
        if (e.code !== 11000) throw e;
      });
    }
  }

  const app = createServiceApp({
    name: base.name,
    version: base.version,
    logger,
    metrics,
    internalToken: base.internalToken,
    readiness: () => base.readiness(),
    routes: (app) => {
      app.get('/cart', requireCustomer, async (req, res) => {
        res.json(await view(authUser(req).id));
      });

      app.post('/cart/items', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const input = parse(cartAddSchema, req.body);
        await addItem(userId, input.productId, input.quantity);
        await invalidate(userId);
        metrics.inc('cart_operations_total', { op: 'add' });
        res.status(201).json(await view(userId));
      });

      app.patch('/cart/items/:productId', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const productId = parse(objectIdSchema, req.params.productId);
        const { quantity } = parse(cartQuantitySchema, req.body);
        await requireSellable(productId, quantity);
        await setQuantity(userId, productId, quantity);
        await invalidate(userId);
        metrics.inc('cart_operations_total', { op: 'update' });
        res.json(await view(userId));
      });

      app.delete('/cart/items/:productId', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const productId = parse(objectIdSchema, req.params.productId);
        await Cart.updateOne({ userId }, { $pull: { items: { productId } } });
        await invalidate(userId);
        metrics.inc('cart_operations_total', { op: 'remove' });
        res.json(await view(userId));
      });

      app.delete('/cart', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        await Cart.updateOne({ userId }, { $set: { items: [] } });
        await invalidate(userId);
        metrics.inc('cart_operations_total', { op: 'clear' });
        res.json(await view(userId));
      });

      app.get('/wishlist', requireCustomer, async (req, res) => {
        const doc = await Wishlist.findOne({ userId: authUser(req).id }).lean();
        const ids = doc?.productIds ?? [];
        const byId = await fetchProducts(ids);
        res.json({ items: ids.map((id) => byId.get(id)).filter((p): p is ProductSummary => !!p) });
      });

      app.post('/wishlist', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const { productId } = parse(wishlistAddSchema, req.body);
        const product = (await fetchProducts([productId])).get(productId);
        if (!product || !product.active) throw notFound('Product');
        await Wishlist.updateOne({ userId }, { $addToSet: { productIds: productId } }, { upsert: true });
        metrics.inc('wishlist_operations_total', { op: 'add' });
        res.status(201).json({ productId, saved: true });
      });

      app.delete('/wishlist/:productId', requireCustomer, async (req, res) => {
        const productId = parse(objectIdSchema, req.params.productId);
        await Wishlist.updateOne({ userId: authUser(req).id }, { $pull: { productIds: productId } });
        metrics.inc('wishlist_operations_total', { op: 'remove' });
        res.json({ productId, saved: false });
      });

      app.post('/wishlist/:productId/move-to-cart', requireCustomer, async (req, res) => {
        const userId = authUser(req).id;
        const productId = parse(objectIdSchema, req.params.productId);
        const inCart = (await rawCart(userId)).some((i) => i.productId === productId);
        if (!inCart) await addItem(userId, productId, 1);
        await Wishlist.updateOne({ userId }, { $pull: { productIds: productId } });
        await invalidate(userId);
        res.json(await view(userId));
      });

      // ---- Internal (order service) ----------------------------------------------------
      app.get('/internal/carts/:userId', async (req, res) => {
        const userId = parse(objectIdSchema, req.params.userId);
        const doc = await Cart.findOne({ userId }).lean();
        res.json({
          items: (doc?.items ?? []).map((i) => ({
            productId: i.productId,
            quantity: i.quantity,
            lineKey: i.lineKey ?? null,
            through: (i.removed ?? 0) + i.quantity,
          })),
        });
      });

      /** Removes the ordered lines after a successful checkout (lines added meanwhile stay). */
      app.post('/internal/carts/:userId/remove-ordered', async (req, res) => {
        const userId = parse(objectIdSchema, req.params.userId);
        const { items } = parse(
          z.object({
            items: z
              .array(
                z.object({
                  productId: objectIdSchema,
                  lineKey: z.string().nullable(),
                  through: z.number().int().positive(),
                }),
              )
              .max(100),
          }),
          req.body,
        );
        // A line's monotonically increasing removal count makes cleanup replay-safe, even after a later add.
        for (const i of items) {
          const match = {
            $and: [
              { $eq: ['$$l.productId', i.productId] },
              { $eq: [{ $ifNull: ['$$l.lineKey', null] }, i.lineKey] },
            ],
          };
          const removed = { $ifNull: ['$$l.removed', 0] };
          const take = { $min: ['$$l.quantity', { $max: [0, { $subtract: [i.through, removed] }] }] };
          await Cart.collection.updateOne({ userId }, [
            {
              $set: {
                items: {
                  $map: {
                    input: '$items',
                    as: 'l',
                    in: {
                      $cond: [
                        match,
                        {
                          $mergeObjects: [
                            '$$l',
                            {
                              quantity: { $subtract: ['$$l.quantity', take] },
                              removed: { $add: [removed, take] },
                            },
                          ],
                        },
                        '$$l',
                      ],
                    },
                  },
                },
                updatedAt: '$$NOW',
              },
            },
            {
              $set: { items: { $filter: { input: '$items', as: 'l', cond: { $gt: ['$$l.quantity', 0] } } } },
            },
          ]);
        }
        await invalidate(userId);
        res.json({ ok: true });
      });
    },
  });

  return { ...base, app, models: { Cart, Wishlist }, start: () => mongo.connect(), stop: () => base.close() };
}

export type CartService = ReturnType<typeof createCartService>;
