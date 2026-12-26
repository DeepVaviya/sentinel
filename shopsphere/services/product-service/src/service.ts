import { setTimeout as wait } from 'node:timers/promises';
import { Types } from 'mongoose';
import type { Response } from 'express';
import { z } from 'zod';
import {
  adminProductQuerySchema,
  inventoryUpdateSchema,
  LOW_STOCK_THRESHOLD,
  objectIdSchema,
  productInputSchema,
  productImageSchema,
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
  requireCustomer,
  authUser,
  forbidden,
  type Logger,
  type ShopConfig,
} from '@shopsphere/shared/server';
import { createInventory } from './inventory.js';
import { similarity, slugify, toAdminProduct, toProduct, toSummary, type ProductLean } from './mappers.js';
import { createProductModels } from './models.js';

export const CACHE_TTL = { list: 60, detail: 300, categories: 600, recommendations: 600 } as const;

const SORTS: Record<string, Record<string, 1 | -1>> = {
  popular: { soldCount: -1, verifiedRating: -1, _id: 1 },
  price_asc: { price: 1, _id: 1 },
  price_desc: { price: -1, _id: 1 },
  rating: { verifiedRating: -1, verifiedCount: -1, _id: 1 },
  newest: { createdAt: -1, _id: 1 },
};

const reserveSchema = z.object({
  reservationId: z.string().regex(/^[\w-]{8,80}$/),
  orderId: z.string().min(1).max(64),
  items: z
    .array(
      z.object({
        productId: objectIdSchema,
        unitPrice: z.number().optional(),
        mrp: z.number().optional(),
        quantity: z.number().int().min(1).max(1000),
      }),
    )
    .min(1)
    .max(100),
});
const reservationIdParam = z.object({ reservationId: z.string().regex(/^[\w-]{8,80}$/) });

function setCacheHeader(res: Response, hit: boolean) {
  res.setHeader('X-Cache', hit ? 'HIT' : 'MISS');
}

/** Only supplied by the private experiment runner. No request can select a fault. */
export interface CatalogExperiment {
  namespace: string;
  ttlSeconds: number;
  queryDelayMs: number;
}

export function createProductService(
  config: ShopConfig,
  opts: { logger?: Logger; experiment?: () => CatalogExperiment } = {},
) {
  if (config.isProduction && opts.experiment) throw new Error('Catalog experiments are local only');
  const base = createServiceBase(config, 'product', { logger: opts.logger, db: 'products' });
  const { logger, mongo, cache, metrics } = base;
  const models = createProductModels(mongo.conn, (s) => mongo.instrument(s));
  const { Product, Category: CategoryModel } = models;
  const orders = base.client('order');
  const inventory = createInventory({
    models,
    cache,
    logger,
    metrics,
    reservationTtlMinutes: config.reservationTtlMinutes,
  });

  const catalogVersion = async () => 'verified-' + (await cache.version('catalog'));
  const bumpCatalog = () => cache.bumpVersion('catalog');

  async function listProducts(q: ProductQuery): Promise<ProductListResponse> {
    const base: Record<string, unknown> = { active: true };
    if (q.category) base.category = q.category;
    if (q.inStock) base.stock = { $gt: 0 };
    if (q.featured) base.featured = true;

    let searchMode: ProductListResponse['searchMode'] = 'none';
    if (q.q) {
      const matching = await CategoryModel.distinct('slug', {
        archived: { $ne: true },
        name: new RegExp(escapeRegex(q.q), 'i'),
      });
      const textCount = matching.length
        ? 0
        : await Product.countDocuments({ ...base, $text: { $search: q.q } });
      if (textCount > 0) {
        base.$text = { $search: q.q };
        searchMode = 'text';
      } else {
        // Partial words ("head" for "headphones") are not matched by the text index.
        const rx = new RegExp(escapeRegex(q.q), 'i');
        base.$or = [
          { name: rx },
          { brand: rx },
          { tags: rx },
          { category: rx },
          { category: { $in: matching } },
        ];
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
    const sort = useScore
      ? { score: { $meta: 'textScore' as const }, soldCount: -1 as const }
      : (SORTS[sortKey] ?? SORTS.popular!);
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
            brands: [
              { $group: { _id: '$brand', count: { $sum: 1 } } },
              { $sort: { count: -1, _id: 1 } },
              { $limit: 20 },
            ],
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

  async function loadCategories(all = false): Promise<Category[]> {
    const [cats, counts] = await Promise.all([
      CategoryModel.find(all ? {} : { archived: { $ne: true } })
        .sort({ sortOrder: 1, name: 1 })
        .lean(),
      Product.aggregate<{ _id: string; n: number }>([
        { $match: { active: true } },
        { $group: { _id: '$category', n: { $sum: 1 } } },
      ]),
    ]);
    const byCat = new Map(counts.map((c) => [c._id, c.n]));
    return cats.map((c) => ({
      slug: c.slug,
      archived: !!c.archived,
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
        const experiment = opts.experiment?.();
        const { value, hit } = await cache.wrap(
          experiment?.namespace ?? 'list',
          key,
          experiment?.ttlSeconds ?? CACHE_TTL.list,
          () => listProducts(q),
        );
        setCacheHeader(res, hit);
        res.json(value);
      });

      app.get('/products/:slug', async (req, res) => {
        const slug = parse(z.string().regex(/^[a-z0-9-]{1,100}$/), req.params.slug);
        const cached = await cache.get<ReturnType<typeof toProduct>>('detail', slug);
        if (cached && cached.ratingSource === 'verified') {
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
        const { value, hit } = await cache.wrap('categories', key, CACHE_TTL.categories, () =>
          loadCategories(),
        );
        setCacheHeader(res, hit);
        res.json({ items: value });
      });

      // ---- Admin catalogue and inventory --------------------------------------------

      app.get('/admin/categories', requireAdmin, async (_req, res) => {
        res.json({ items: await loadCategories(true) });
      });
      const categoryInput = z
        .object({
          name: z.string().trim().min(1).max(80),
          slug: z
            .string()
            .trim()
            .toLowerCase()
            .max(60)
            .regex(/^[a-z0-9]+(-[a-z0-9]+)*$/),
          description: z.string().trim().max(500).default(''),
          image: productImageSchema
            .refine(
              (i) => {
                const url = new URL(i.url);
                return url.protocol === 'https:' && url.hostname === 'images.unsplash.com';
              },
              { message: 'Use an HTTPS image from images.unsplash.com' },
            )
            .nullable()
            .default(null),
          archived: z.boolean().default(false),
        })
        .strict();
      async function saveCategory(body: unknown, slug?: string) {
        const input = parse(categoryInput, body);
        const existing = slug ? await CategoryModel.findOne({ slug }).lean() : null;
        if (slug && !existing) throw notFound('Category');
        const nameKey = input.name.toLowerCase();
        if (
          await CategoryModel.exists({
            _id: { $ne: existing?._id ?? null },
            $or: [{ name: new RegExp('^' + escapeRegex(input.name) + '$', 'i') }, { slug: input.slug }],
          })
        )
          throw conflict('Category name or slug already exists', 'DUPLICATE_CATEGORY');
        if (existing && input.slug !== slug && (await Product.exists({ category: slug })))
          throw conflict('Reassign all products before changing this slug', 'CATEGORY_IN_USE');
        const data = { ...input, nameKey };
        const result = existing
          ? await CategoryModel.findOneAndUpdate(
              { _id: existing._id, slug },
              { $set: data },
              { returnDocument: 'after' },
            )
          : await CategoryModel.create(data);
        if (!result) throw conflict('Category changed, reload and retry', 'CATEGORY_CHANGED');
        await bumpCatalog();
        return result;
      }
      app.post('/admin/categories', requireAdmin, async (req, res) => {
        res.status(201).json(await saveCategory(req.body));
      });
      app.patch('/admin/categories/:slug', requireAdmin, async (req, res) => {
        const slug = parse(categoryInput.shape.slug, req.params.slug);
        const old = await CategoryModel.findOne({ slug }).lean();
        if (!old) throw notFound('Category');
        const { name, description, image, archived } = old;
        res.json(
          await saveCategory(
            {
              name,
              description,
              image,
              archived,
              slug,
              ...parse(categoryInput.partial().strict(), req.body),
            },
            slug,
          ),
        );
      });
      const reviewInput = z
        .object({ stars: z.number().int().min(1).max(5), text: z.string().trim().min(1).max(2000) })
        .strict();
      const eligible = async (user: string, id: string) =>
        (await orders.get<{ eligible: boolean }>('/internal/delivered/' + user + '/' + id)).eligible;
      app.get('/products/:id/reviews', async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const experiment = opts.experiment?.();
        const started = experiment ? performance.now() : 0;
        if (experiment?.queryDelayMs) await wait(experiment.queryDelayMs);
        const p = await Product.findOne({ _id: id, active: true }).select('+reviews').lean();
        if (experiment) res.setHeader('X-Experiment-Db-Ms', (performance.now() - started).toFixed(3));
        if (!p) throw notFound('Product');
        const items = (p.reviews ?? [])
          .map(({ reviewId, stars, text, at }) => ({ reviewId, stars, text, at }))
          .reverse();
        res.json({
          items,
          distribution: [5, 4, 3, 2, 1].map((n) => items.filter((r) => r.stars === n).length),
          rating: p.verifiedRating ?? 0,
          count: items.length,
        });
      });
      app.get('/reviews/:id', requireCustomer, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const owner = authUser(req).id;
        const p = await Product.findById(id).select('+reviews').lean();
        if (!p) throw notFound('Product');
        res.json({
          eligible: await eligible(owner, id),
          mine: p.reviews?.find((r) => r.owner === owner) ?? null,
        });
      });
      // Membership, uniqueness and derived ratings change in one document write.
      async function changeReview(
        id: string,
        match: { owner: string } | { reviewId: string },
        mode: 'create' | 'edit' | 'delete',
        body?: unknown,
      ) {
        const input = mode === 'delete' ? null : parse(reviewInput, body);
        if (input && 'owner' in match && !(await eligible(match.owner, id)))
          throw forbidden('Only customers with a delivered purchase can review this product');
        const field = 'owner' in match ? 'owner' : 'reviewId';
        const value = 'owner' in match ? match.owner : match.reviewId;
        const retained = {
          $filter: { input: { $ifNull: ['$reviews', []] }, as: 'r', cond: { $ne: ['$$r.' + field, value] } },
        };
        const reviews = input
          ? {
              $concatArrays: [
                retained,
                {
                  $literal: [
                    { ...input, ...match, reviewId: new Types.ObjectId().toString(), at: new Date() },
                  ],
                },
              ],
            }
          : retained;
        const result = await Product.collection.findOneAndUpdate(
          {
            _id: new Types.ObjectId(id),
            ...(input ? { active: true } : {}),
            ['reviews.' + field]: mode === 'create' ? { $ne: value } : value,
          },
          [
            { $set: { reviews } },
            {
              $set: {
                verifiedCount: { $size: '$reviews' },
                verifiedRating: { $ifNull: [{ $avg: '$reviews.stars' }, 0] },
                updatedAt: '$$NOW',
              },
            },
          ],
          { returnDocument: 'after', projection: { slug: 1 } },
        );
        if (!result) {
          if (mode === 'create') throw conflict('Already reviewed or unavailable', 'REVIEW_CONFLICT');
          throw notFound('Review');
        }
        await cache.del('detail', result.slug);
        await bumpCatalog();
      }
      app.post('/reviews/:id', requireCustomer, async (req, res) => {
        await changeReview(
          parse(objectIdSchema, req.params.id),
          { owner: authUser(req).id },
          'create',
          req.body,
        );
        res.status(201).json({ ok: true });
      });
      app.patch('/reviews/:id', requireCustomer, async (req, res) => {
        await changeReview(
          parse(objectIdSchema, req.params.id),
          { owner: authUser(req).id },
          'edit',
          req.body,
        );
        res.json({ ok: true });
      });
      app.delete('/reviews/:id', requireCustomer, async (req, res) => {
        await changeReview(parse(objectIdSchema, req.params.id), { owner: authUser(req).id }, 'delete');
        res.status(204).end();
      });
      app.delete('/admin/reviews/:id/:reviewId', requireAdmin, async (req, res) => {
        await changeReview(
          parse(objectIdSchema, req.params.id),
          { reviewId: parse(objectIdSchema, req.params.reviewId) },
          'delete',
        );
        res.status(204).end();
      });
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
        if (!(await CategoryModel.exists({ slug: input.category, archived: { $ne: true } })))
          throw badRequest('Unknown category', undefined, 'UNKNOWN_CATEGORY');
        let slug = slugify(`${input.brand} ${input.name}`) || 'product';
        if (await Product.exists({ slug })) slug = `${slug}-${Date.now().toString(36)}`;
        const doc = await Product.create({
          ...input,
          slug,
          reserved: 0,
          soldCount: 0,
          rating: 0,
          ratingCount: 0,
        });
        await bumpCatalog();
        logger.info(
          { event: 'product_created', productId: doc.id, adminId: req.user?.id },
          'Product created',
        );
        res.status(201).json(toAdminProduct(doc.toObject({ flattenMaps: true }) as unknown as ProductLean));
      });

      app.patch('/admin/products/:id', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        const input = parse(productUpdateSchema, req.body);
        const current = await Product.findById(id).lean<ProductLean>();
        if (!current) throw notFound('Product');

        if (
          input.category &&
          current.category !== input.category &&
          !(await CategoryModel.exists({ slug: input.category, archived: { $ne: true } }))
        )
          throw badRequest('Unknown category', undefined, 'UNKNOWN_CATEGORY');
        const price = input.price ?? current.price;
        const mrp = input.mrp ?? current.mrp;
        if (mrp < price)
          throw badRequest(
            'MRP must be at least the selling price',
            [{ path: 'mrp', message: 'MRP must be at least the selling price' }],
            'VALIDATION_ERROR',
          );
        const doc = await Product.findOneAndUpdate(
          {
            _id: id,
            ...(input.price !== undefined || input.mrp !== undefined
              ? { reserved: 0, price: current.price, mrp: current.mrp }
              : {}),
          },
          { $set: input },
          { returnDocument: 'after', runValidators: true },
        ).lean<ProductLean>();
        if (!doc) throw conflict('Price is reserved for checkout or has changed. Try again.', 'PRICE_LOCKED');
        await cache.del('detail', doc.slug);
        await bumpCatalog();
        logger.info(
          { event: 'product_updated', productId: id, fields: Object.keys(input), adminId: req.user?.id },
          'Product updated',
        );
        res.json(toAdminProduct(doc));
      });

      app.delete('/admin/products/:id', requireAdmin, async (req, res) => {
        const id = parse(objectIdSchema, req.params.id);
        // Archived, not deleted: past orders keep pointing at the product.
        const doc = await Product.findByIdAndUpdate(
          id,
          { $set: { active: false, featured: false } },
          { returnDocument: 'after' },
        ).lean<ProductLean>();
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
          doc = await Product.findByIdAndUpdate(
            id,
            { $set: { stock: input.stock } },
            { returnDocument: 'after' },
          ).lean<ProductLean>();
        } else {
          doc = await Product.findOneAndUpdate(
            { _id: id, ...(input.delta < 0 ? { stock: { $gte: -input.delta } } : {}) },
            { $inc: { stock: input.delta } },
            { returnDocument: 'after' },
          ).lean<ProductLean>();
          if (!doc && (await Product.exists({ _id: id })))
            throw conflict('Not enough stock to remove', 'INSUFFICIENT_STOCK');
        }
        if (!doc) throw notFound('Product');
        await cache.del('detail', doc.slug);
        await bumpCatalog();
        logger.info(
          {
            event: 'inventory_adjusted',
            productId: id,
            change: input,
            stock: doc.stock,
            adminId: req.user?.id,
          },
          'Inventory adjusted',
        );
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
                  $sum: {
                    $cond: [
                      {
                        $and: ['$active', { $gt: ['$stock', 0] }, { $lte: ['$stock', LOW_STOCK_THRESHOLD] }],
                      },
                      1,
                      0,
                    ],
                  },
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
          byCategory: byCategory.map((c) => ({
            category: c._id,
            products: c.products,
            units: c.units,
            value: c.value,
          })),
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
        const { reason } = parse(
          z.object({ reason: z.string().max(60).default('released') }),
          req.body ?? {},
        );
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
