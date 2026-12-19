import { useSession } from '@/hooks/session';
import { Reviews } from '@/components/reviews';
import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Check, Minus, PackageX, Plus, ShoppingBag, Truck } from 'lucide-react';
import {
  FREE_SHIPPING_THRESHOLD,
  MAX_QTY_PER_ITEM,
  type Product,
  type ProductSummary,
} from '@shopsphere/shared';
import { api, ApiError } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatINR } from '@/lib/format';
import { keys } from '@/lib/query';
import { useCategories } from '@/hooks/catalog';
import {
  Price,
  ProductGrid,
  ProductGridSkeleton,
  ProductImage,
  Rating,
  StockNote,
  WishlistButton,
} from '@/components/product';
import { Button, ButtonLink, EmptyState, ErrorState, Skeleton } from '@/components/ui';
import { useCart, useCartMutations, useRequireLogin } from '@/hooks/shop';

function QuantityPicker({
  value,
  max,
  onChange,
}: {
  value: number;
  max: number;
  onChange: (n: number) => void;
}) {
  return (
    <div className="inline-flex h-12 items-center rounded-xl border border-line-strong bg-surface">
      <button
        type="button"
        className="grid h-full w-11 place-items-center text-ink-2 hover:text-ink disabled:opacity-30"
        onClick={() => onChange(value - 1)}
        disabled={value <= 1}
        aria-label="Decrease quantity"
      >
        <Minus className="size-4" />
      </button>
      <span className="tabular w-8 text-center text-[15px] font-medium" aria-live="polite">
        {value}
      </span>
      <button
        type="button"
        className="grid h-full w-11 place-items-center text-ink-2 hover:text-ink disabled:opacity-30"
        onClick={() => onChange(value + 1)}
        disabled={value >= max}
        aria-label="Increase quantity"
      >
        <Plus className="size-4" />
      </button>
    </div>
  );
}

function DetailSkeleton() {
  return (
    <div className="grid gap-10 lg:grid-cols-2">
      <Skeleton className="aspect-square rounded-3xl" />
      <div className="space-y-4">
        <Skeleton className="h-4 w-24" />
        <Skeleton className="h-10 w-4/5" />
        <Skeleton className="h-5 w-40" />
        <Skeleton className="h-8 w-48" />
        <Skeleton className="h-24 w-full" />
      </div>
    </div>
  );
}

export default function ProductPage() {
  const { slug = '' } = useParams();
  const navigate = useNavigate();
  const { user } = useSession();
  const product = useQuery({
    queryKey: keys.product(slug),
    queryFn: () => api<Product>(`/products/${slug}`),
  });
  const recs = useQuery({
    queryKey: keys.recommendations(slug),
    queryFn: () => api<{ items: ProductSummary[] }>(`/products/${slug}/recommendations`),
    enabled: product.isSuccess,
  });
  const categories = useCategories();
  const cart = useCart();
  const { add } = useCartMutations();
  const requireLogin = useRequireLogin();
  const [active, setActive] = useState(0);
  const [qty, setQty] = useState(1);

  if (product.isError) {
    if (product.error instanceof ApiError && product.error.status === 404) {
      return (
        <EmptyState
          icon={PackageX}
          title="Product not found"
          description="It may have been removed from the catalogue."
          action={<ButtonLink to="/products">Browse products</ButtonLink>}
        />
      );
    }
    return <ErrorState error={product.error} onRetry={() => void product.refetch()} />;
  }
  if (!product.data) return <DetailSkeleton />;

  const p = product.data;
  const images = p.images.length ? p.images : [null];
  const image = images[Math.min(active, images.length - 1)] ?? null;
  const category = categories.data?.items.find((c) => c.slug === p.category);
  const inCart = cart.data?.items.find((l) => l.productId === p.id)?.quantity ?? 0;
  const maxQty = Math.max(1, Math.min(MAX_QTY_PER_ITEM - inCart, p.stock - inCart));
  const canAdd = user?.role !== 'admin' && p.stock > 0 && inCart < Math.min(MAX_QTY_PER_ITEM, p.stock);

  const addToCart = (goToCart: boolean) => {
    if (!requireLogin()) return;
    add.mutate(
      { productId: p.id, quantity: Math.min(qty, maxQty) },
      {
        onSuccess: () => {
          setQty(1);
          if (goToCart) navigate('/cart');
        },
      },
    );
  };

  return (
    <div>
      <nav aria-label="Breadcrumb" className="mb-6 text-[13px] text-subtle">
        <Link to="/products" className="hover:text-ink">
          Shop
        </Link>
        {' / '}
        <Link to={`/categories/${p.category}`} className="hover:text-ink">
          {category?.name ?? p.category}
        </Link>
        {' / '}
        <span className="text-ink-2">{p.name}</span>
      </nav>

      <div className="grid gap-10 lg:grid-cols-2 lg:gap-14">
        {/* Gallery */}
        <div className="lg:sticky lg:top-24 lg:self-start">
          <div className="relative aspect-square overflow-hidden rounded-3xl bg-sand">
            <AnimatePresence mode="wait">
              <motion.div
                key={active}
                initial={{ opacity: 0 }}
                animate={{ opacity: 1 }}
                exit={{ opacity: 0 }}
                transition={{ duration: 0.25 }}
                className="h-full"
              >
                <ProductImage image={image} width={1000} eager />
              </motion.div>
            </AnimatePresence>
            <WishlistButton productId={p.id} className="absolute top-4 right-4 size-11" />
          </div>
          {images.length > 1 ? (
            <div className="mt-3 flex gap-3">
              {images.map((img, i) => (
                <button
                  key={img?.url ?? i}
                  type="button"
                  onClick={() => setActive(i)}
                  aria-label={`Show image ${i + 1}`}
                  aria-current={i === active}
                  className={cn(
                    'size-20 overflow-hidden rounded-xl bg-sand ring-2 ring-offset-2 ring-offset-paper transition',
                    i === active ? 'ring-ink' : 'ring-transparent opacity-70 hover:opacity-100',
                  )}
                >
                  <ProductImage image={img} width={160} />
                </button>
              ))}
            </div>
          ) : null}
          {image?.credit ? (
            <p className="mt-3 text-xs text-subtle">
              Photo:{' '}
              {image.creditUrl ? (
                <a
                  href={`${image.creditUrl}?utm_source=shopsphere_demo&utm_medium=referral`}
                  target="_blank"
                  rel="noreferrer noopener"
                  className="underline hover:text-ink"
                >
                  {image.credit}
                </a>
              ) : (
                image.credit
              )}
            </p>
          ) : null}
        </div>

        {/* Details */}
        <div>
          <p className="text-xs font-semibold tracking-[0.14em] text-accent uppercase">{p.brand}</p>
          <h1 className="mt-2 font-display text-4xl leading-tight text-ink sm:text-5xl">{p.name}</h1>
          <div className="mt-3">
            <Rating rating={p.rating} count={p.ratingCount} />
            {p.demoRating && (
              <p className="text-xs text-muted">
                Demo rating {p.demoRating.rating.toFixed(1)} ★ · excluded from verified reviews
              </p>
            )}
          </div>
          <div className="mt-6">
            <Price price={p.price} mrp={p.mrp} size="lg" />
            <p className="mt-1 text-xs text-subtle">Inclusive of all taxes</p>
          </div>
          <div className="mt-4">
            <StockNote stock={p.stock} />
          </div>

          <div className="mt-7 flex flex-wrap items-center gap-3">
            {canAdd ? <QuantityPicker value={Math.min(qty, maxQty)} max={maxQty} onChange={setQty} /> : null}
            <Button
              size="lg"
              icon={ShoppingBag}
              disabled={!canAdd}
              loading={add.isPending}
              onClick={() => addToCart(false)}
              className="flex-1 sm:flex-none"
            >
              {user?.role === 'admin'
                ? 'Admin preview'
                : p.stock <= 0
                  ? 'Out of stock'
                  : canAdd
                    ? 'Add to cart'
                    : 'Limit reached'}
            </Button>
            {canAdd ? (
              <Button
                size="lg"
                variant="accent"
                disabled={add.isPending}
                onClick={() => addToCart(true)}
                className="flex-1 sm:flex-none"
              >
                Buy now
              </Button>
            ) : null}
          </div>
          {inCart > 0 ? (
            <p className="mt-3 inline-flex items-center gap-1.5 text-[13px] text-good">
              <Check className="size-4" /> {inCart} in your cart ·{' '}
              <Link to="/cart" className="font-medium underline">
                View cart
              </Link>
            </p>
          ) : null}

          <div className="mt-7 flex items-center gap-3 rounded-2xl border border-line bg-surface px-4 py-3.5 text-sm text-ink-2">
            <Truck className="size-5 shrink-0 text-accent" aria-hidden />
            {p.price >= FREE_SHIPPING_THRESHOLD
              ? 'Ships free.'
              : `Free shipping on orders of ${formatINR(FREE_SHIPPING_THRESHOLD)} or more.`}{' '}
            Simulated delivery in a few minutes.
          </div>

          {p.highlights.length ? (
            <ul className="mt-8 space-y-2.5">
              {p.highlights.map((h) => (
                <li key={h} className="flex gap-2.5 text-[15px] text-ink-2">
                  <Check className="mt-1 size-4 shrink-0 text-accent" aria-hidden />
                  {h}
                </li>
              ))}
            </ul>
          ) : null}

          <div className="mt-10 border-t border-line pt-8">
            <h2 className="text-sm font-semibold text-ink">About this product</h2>
            <p className="mt-3 text-[15px] leading-relaxed whitespace-pre-line text-ink-2">{p.description}</p>
          </div>

          {Object.keys(p.attributes).length ? (
            <div className="mt-8">
              <h2 className="text-sm font-semibold text-ink">Specifications</h2>
              <dl className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface">
                {Object.entries(p.attributes).map(([k, v]) => (
                  <div key={k} className="grid grid-cols-[40%_1fr] gap-4 px-4 py-3 text-sm">
                    <dt className="text-muted capitalize">{k}</dt>
                    <dd className="text-ink">{v}</dd>
                  </div>
                ))}
              </dl>
            </div>
          ) : null}
        </div>
      </div>

      <Reviews key={p.id} productId={p.id} />
      <section className="mt-24">
        <h2 className="mb-2 font-display text-3xl text-ink sm:text-4xl">You may also like</h2>
        <p className="mb-7 text-sm text-muted">Similar by category, tags and price.</p>
        {recs.isError ? (
          <ErrorState error={recs.error} onRetry={() => void recs.refetch()} />
        ) : !recs.data ? (
          <ProductGridSkeleton count={4} />
        ) : recs.data.items.length ? (
          <ProductGrid products={recs.data.items.slice(0, 8)} />
        ) : (
          <p className="text-sm text-muted">No similar products yet.</p>
        )}
      </section>
    </div>
  );
}
