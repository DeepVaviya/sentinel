import type { Response } from 'express';
import { z } from 'zod';
import {
  adminProductQuerySchema,
  inventoryUpdateSchema,
  LOW_STOCK_THRESHOLD,
  objectIdSchema,
  productInputSchema,
  productQuerySchema,
  productUpdateSchema,
  type Category,
  type InventorySummary,
  type ProductListResponse,
  type ProductQuery,
} from '@shopsphere/shared';
import {
  badRequest,
  conflict,
  createServiceApp,
  createServiceBase,
  escapeRegex,
  hashKey,
  notFound,
  paginate,
  parse,
  requireAdmin,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createInventory } from './inventory.js';
import { similarity, slugify, toAdminProduct, toProduct, toSummary, type ProductLean } from './mappers.js';
import { createProductModels } from './models.js';

export const CACHE_TTL = { list: 60, detail: 300, categories: 600, recommendations: 600 } as const;

const SORTS: Record<string, Record<string, 1 | -1>> = {
  popular: { soldCount: -1, rating: -1, _id: 1 },
  price_asc: { price: 1, _id: 1 },
  price_desc: { price: -1, _id: 1 },
  rating: { rating: -1, ratingCount: -1, _id: 1 },
  newest: { createdAt: -1, _id: 1 },
};

const reserveSchema = z.object({
  reservationId: z.string().regex(/^[\w-]{8,80}$/),
  orderId: z.string().min(1).max(64),
  items: z
    .array(z.object({ productId: objectIdSchema, quantity: z.number().int().min(1).max(1000) }))
    .min(1)
    .max(100),
});
const reservationIdParam = z.object({ reservationId: z.string().regex(/^[\w-]{8,80}$/) });

function setCacheHeader(res: Response, hit: boolean) {
  res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
}

export function createProductService(config: ShopConfig, opts: { logger?: Logger } = {}) {
  const base = createServiceBase(config, 'product', { logger: opts.logger, db: 'products' });
  const { logger, mongo, cache, metrics } = base;
  const models = createProductModels(mongo.conn, (s) => mongo.instrument(s));
  const { Product, Category: CategoryModel } = models;
  const inventory = createInventory({ models, cache, logger, metrics, reservationTtlMinutes: config.reservationTtlMinutes });

  const catalogVersion = () => cache.version('catalog');
  const bumpCatalog = () => cache.bumpVersion('catalog');

  async function listProducts(q: ProductQuery): Promise<ProductListResponse> {
    const base: Record<string, unknown> = { active: true };
    if (q.category) base.category = q.category;
    if (q.inStock) base.stock = { $gt: 0 };
    if (q.featured) base.featured = true;

    let searchMode: ProductListResponse['searchMode'] = 'none';
    if (q.q) {
      const textCount = await Product.countDocuments({ ...base, $text: { $search: q.q } });
      if (textCount > 0) {
        base.$text = { $search: q.q };
        searchMode = 'text';
      } else {
        // Partial words ("head" for "headphones") are not matched by the text index.
        const rx = new RegExp(escapeRegex(q.q), 'i');
        base.$or = [{ name: rx }, { brand: rx }, { tags: rx }, { category: rx }];
        searchMode = 'partial';
      }
    }

    const filter: Record<string, unknown> = { ...base };
    if (q.brand?.length) filter.brand = { $in: q.brand };
    if (q.minPrice !== undefined || q.maxPrice !== undefined) {
      filter.price = {
        ...(q.minPrice !== undefined ? { $gte: q.minPrice } : {}),
        ...(q.maxPrice !== undefined ? { $lte: q.maxPrice } : {}),
      };
    }

    const sortKey = q.sort ?? (searchMode === 'text' ? 'relevance' : 'popular');
    const useScore = sortKey === 'relevance' && searchMode === 'text';
    const sort = useScore ? { score: { $meta: 'textScore' as const }, soldCount: -1 as const } : (SORTS[sortKey] ?? SORTS.popular!);
    const projection = useScore ? { score: { $meta: 'textScore' as const } } : {};

    const [docs, total, facetRows] = await Promise.all([
      Product.find(filter, projection)
        .sort(sort)
        .skip((q.page - 1) * q.limit)
        .limit(q.limit)
        .lean<ProductLean[]>(),
      Product.countDocuments(filter),
      Product.aggregate<{ brands: { _id: string; count: number }[]; price: { min: number; max: number }[] }>([
        { $match: base },
        {
          $facet: {
            brands: [{ $group: { _id: '$brand', count: { $sum: 1 } } }, { $sort: { count: -1, _id: 1 } }, { $limit: 20 }],
            price: [{ $group: { _id: null, min: { $min: '$price' }, max: { $max: '$price' } } }],
          },
        },
      ]),
    ]);
    const facets = facetRows[0];
    return {
      ...paginate(docs.map(toSummary), total, q.page, q.limit),
      searchMode,
      facets: {
        brands: (facets?.brands ?? []).map((b) => ({ name: b._id, count: b.count })),
        priceRange: { min: facets?.price[0]?.min ?? 0, max: facets?.price[0]?.max ?? 0 },
      },
    };
  }

  async function loadCategories(): Promise<Category[]> {
    const [cats, counts] = await Promise.all([
      CategoryModel.find().sort({ sortOrder: 1, name: 1 }).lean(),
      Product.aggregate<{ _id: string; n: number }>([{ $match: { active: true } }, { $group: { _id: '$category', n: { $sum: 1 } } }]),
    ]);
    const byCat = new Map(counts.map((c) => [c._id, c.n]));
    return cats.map((c) => ({
      slug: c.slug,
      name: c.name,
      description: c.description ?? '',
      image: c.image ? { url: c.image.url, alt: c.image.alt ?? '' } : null,
      productCount: byCat.get(c.slug) ?? 0,
    }));
  }

  async function findAdminProduct(id: string) {
    const doc = await Product.findById(parse(objectIdSchema, id)).lean<ProductLean>();
    if (!doc) throw notFound('Product');
    return doc;
  }

  const app = createServiceApp({
    name: base.name,
    version: base.version,
    logger,
    metrics,
    internalToken: base.internalToken,
    readiness: () => base.readiness(),
    routes: (app) => {
      // ---- Public catalogue ------------------------------------------------------
      app.get('/products', async (req, res) => {
        const q = parse(productQuerySchema, req.query);
        const key = `v${await catalogVersion()}:${hashKey(q)}`;
        const { value, hit } = await cache.wrap('list', key, CACHE_TTL.list, () => listProducts(q));
        setCacheHeader(res, hit);
        res.json(value);
      });

      app.get('/products/:slug', async (req, res) => {
        const slug = parse(z.string().regex(/^[a-z0-9-]{1,100}$/), req.params.slug);
        const cached = await cache.get<ReturnType<typeof toProduct>>('detail', slug);
        if (cached) {
          setCacheHeader(res, true);
          res.json(cached);
          return;
        }
        const doc = await Product.findOne({ slug, active: true }).lean<ProductLean>();
        if (!doc) throw notFound('Product');
        const product = toProduct(doc);
        await cache.set('detail', slug, product, CACHE_TTL.detail);
        setCacheHeader(res, false);
        res.json(product);
      });

      app.get('/products/:slug/recommendations', async (req, res) => {
        const slug = parse(z.string().regex(/^[a-z0-9-]{1,100}$/), req.params.slug);
        const key = `v${await catalogVersion()}:${slug}`;
        const { value, hit } = await cache.wrap('recs', key, CACHE_TTL.recommendations, async () => {
          const target = await Product.findOne({ slug, active: true }).lean<ProductLean>();
          if (!target) throw notFound('Product');
          const candidates = await Product.find({
            active: true,
            _id: { $ne: target._id },
            $or: [{ category: target.category }, { tags: { $in: target.tags ?? [] } }],
          })
            .limit(80)
            .lean<ProductLean[]>();
          return candidates
            .map((c) => ({ c, score: similarity(target, c) }))
            .sort((a, b) => b.score - a.score || (b.c.soldCount ?? 0) - (a.c.soldCount ?? 0))
            .slice(0, 8)
            .map(({ c, score }) => ({ ...toSummary(c), similarity: Math.round(score * 100) / 100 }));
        });
        setCacheHeader(res, hit);
        res.json({ items: value });
      });

      app.get('/categories', async (_req, res) => {
        const key = `v${await catalogVersion()}`;
        const { value, hit } = await cache.wrap('categories', key, CACHE_TTL.categories, loadCategories);
        setCacheHeader(res, hit);
        res.json({ items: value });
      });

      // ---- Admin catalogue and inventory --------------------------------------------
      app.get('/admin/products', requireAdmin, async (req, res) => {
        const q = parse(adminProductQuerySchema, req.query);
        const filter: Record<string, unknown> = {};
        if (q.status !== 'all') filter.active = q.status === 'active';
        if (q.category) filter.category = q.category;
        if (q.stock === 'low') filter.stock = { $gt: 0, $lte: LOW_STOCK_THRESHOLD };
        if (q.stock === 'out') filter.stock = 0;
        if (q.q) {
          const rx = new RegExp(escapeRegex(q.q), 'i');
          filter.$or = [{ name: rx }, { brand: rx }, { slug: rx }];
        }
        const [docs, total] = await Promise.all([
          Product.find(filter)
            .sort(q.stock === 'all' ? { updatedAt: -1 } : { stock: 1, name: 1 })
            .skip((q.page - 1) * q.limit)
            .limit(q.limit)
            .lean<ProductLean[]>(),
          Product.countDocuments(filter),
        ]);
        res.json(paginate(docs.map(toAdminProduct), total, q.page, q.limit));
      });

      app.get('/admin/products/:id', requireAdmin, async (req, res) => {
        res.json(toAdminProduct(await findAdminProduct(String(req.params.id))));
      });

      app.post('/admin/products', requireAdmin, async (req, res) => {
        const input = parse(productInputSchema, req.body);
        if (!(await CategoryModel.exists({ slug: input.category }))) throw badRequest('Unknown category', undefined, 'UNKNOWN_CATEGORY');
        let slug = slugify(`${input.brand} ${input.name}`) || 'product';
        if (await Product.exists({ slug })) slug = `${slug}-${Date.now().toString(36)}`;
        const doc = await Product.create({ ...input, slug, reserved: 0, soldCount: 0, rating: 0, ratingCount: 0 });
        await bumpCatalog();
        logger.info({ event: 'product_created', productId: doc.id, adminId: req.user?.id }, 'Product created');
        res.status(201).json(toAdminProduct(doc.toObject({ flattenMaps: true }) as unknown as ProductLean));
      });

      app.patch('/admin/products/:id', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const input = parse(productUpdateSchema, req.body);
        if (input.category && !(await CategoryModel.exists({ slug: input.category })))
          throw badRequest('Unknown category', undefined, 'UNKNOWN_CATEGORY');
        const current = await Product.findById(id).lean<ProductLean>();
        if (!current) throw notFound('Product');
        const price = input.price ?? current.price;
        const mrp = input.mrp ?? current.mrp;
        if (mrp < price) throw badRequest('MRP must be at least the selling price', [{ path: 'mrp', message: 'MRP must be at least the selling price' }], 'VALIDATION_ERROR');
        const doc = await Product.findByIdAndUpdate(id, { $set: input }, { returnDocument: 'after', runValidators: true }).lean<ProductLean>();
        if (!doc) throw notFound('Product');
        await cache.del('detail', doc.slug);
        await bumpCatalog();
        logger.info({ event: 'product_updated', productId: id, fields: Object.keys(input), adminId: req.user?.id }, 'Product updated');
        res.json(toAdminProduct(doc));
      });

      app.delete('/admin/products/:id', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        // Archived, not deleted: past orders keep pointing at the product.
        const doc = await Product.findByIdAndUpdate(id, { $set: { active: false, featured: false } }, { returnDocument: 'after' }).lean<ProductLean>();
        if (!doc) throw notFound('Product');
        await cache.del('detail', doc.slug);
        await bumpCatalog();
        logger.info({ event: 'product_archived', productId: id, adminId: req.user?.id }, 'Product archived');
        res.json(toAdminProduct(doc));
      });

      app.patch('/admin/products/:id/inventory', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const input = parse(inventoryUpdateSchema, req.body);
        let doc: ProductLean | null;
        if ('stock' in input) {
          doc = await Product.findByIdAndUpdate(id, { $set: { stock: input.stock } }, { returnDocument: 'after' }).lean<ProductLean>();
        } else {
          doc = await Product.findOneAndUpdate(
            { _id: id, ...(input.delta < 0 ? { stock: { $gte: -input.delta } } : {}) },
            { $inc: { stock: input.delta } },
            { returnDocument: 'after' },
          ).lean<ProductLean>();
          if (!doc && (await Product.exists({ _id: id }))) throw conflict('Not enough stock to remove', 'INSUFFICIENT_STOCK');
        }
        if (!doc) throw notFound('Product');
        await cache.del('detail', doc.slug);
        await bumpCatalog();
        logger.info({ event: 'inventory_adjusted', productId: id, change: input, stock: doc.stock, adminId: req.user?.id }, 'Inventory adjusted');
        res.json(toAdminProduct(doc));
      });

      app.get('/admin/inventory/summary', requireAdmin, async (_req, res) => {
        const [totals, byCategory] = await Promise.all([
          Product.aggregate<{
            totalProducts: number;
            activeProducts: number;
            outOfStock: number;
            lowStock: number;
            totalUnits: number;
            reservedUnits: number;
            inventoryValue: number;
          }>([
            {
              $group: {
                _id: null,
                totalProducts: { $sum: 1 },
                activeProducts: { $sum: { $cond: ['$active', 1, 0] } },
                outOfStock: { $sum: { $cond: [{ $and: ['$active', { $eq: ['$stock', 0] }] }, 1, 0] } },
                lowStock: {
                  $sum: { $cond: [{ $and: ['$active', { $gt: ['$stock', 0] }, { $lte: ['$stock', LOW_STOCK_THRESHOLD] }] }, 1, 0] },
                },
                totalUnits: { $sum: '$stock' },
                reservedUnits: { $sum: '$reserved' },
                inventoryValue: { $sum: { $multiply: ['$stock', '$price'] } },
              },
            },
          ]),
          Product.aggregate<{ _id: string; products: number; units: number; value: number }>([
            { $match: { active: true } },
            {
              $group: {
                _id: '$category',
                products: { $sum: 1 },
                units: { $sum: '$stock' },
                value: { $sum: { $multiply: ['$stock', '$price'] } },
              },
            },
            { $sort: { value: -1 } },
          ]),
        ]);
        const t = totals[0];
        const body: InventorySummary = {
          totalProducts: t?.totalProducts ?? 0,
          activeProducts: t?.activeProducts ?? 0,
          outOfStock: t?.outOfStock ?? 0,
          lowStock: t?.lowStock ?? 0,
          totalUnits: t?.totalUnits ?? 0,
          reservedUnits: t?.reservedUnits ?? 0,
          inventoryValue: t?.inventoryValue ?? 0,
          byCategory: byCategory.map((c) => ({ category: c._id, products: c.products, units: c.units, value: c.value })),
        };
        res.json(body);
      });

      // ---- Internal (other services) ---------------------------------------------------
      app.post('/internal/products/batch', async (req, res) => {
        const { ids } = parse(z.object({ ids: z.array(objectIdSchema).max(100) }), req.body);
        // Read straight from MongoDB: this is what carts and checkout price against.
        const docs = await Product.find({ _id: { $in: ids } }).lean<ProductLean[]>();
        res.json({ items: docs.map(toSummary) });
      });

      app.post('/internal/reservations', async (req, res) => {
        const input = parse(reserveSchema, req.body);
        const out = await inventory.reserve(input);
        res.status(out.replayed ? 200 : 201).json(out);
      });
      app.post('/internal/reservations/:reservationId/commit', async (req, res) => {
        res.json(await inventory.commit(parse(reservationIdParam, req.params).reservationId));
      });
      app.post('/internal/reservations/:reservationId/release', async (req, res) => {
        const { reason } = parse(z.object({ reason: z.string().max(60).default('released') }), req.body ?? {});
        res.json(await inventory.release(parse(reservationIdParam, req.params).reservationId, reason));
      });
      app.post('/internal/reservations/:reservationId/restock', async (req, res) => {
        res.json(await inventory.restock(parse(reservationIdParam, req.params).reservationId));
      });
      app.post('/internal/reconcile', async (_req, res) => {
        res.json(await inventory.reconcile());
      });
    },
  });

  return {
    ...base,
    app,
    models,
    inventory,
    start: () => mongo.connect(),
    stop: () => base.close(),
  };
}

export type ProductService = ReturnType<typeof createProductService>;
