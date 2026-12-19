import { useSession } from '@/hooks/session';
import { useState } from 'react';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { Heart, ShoppingBag, Star } from 'lucide-react';
import {
  discountPercent,
  LOW_STOCK_THRESHOLD,
  type ProductImage as Img,
  type ProductSummary,
} from '@shopsphere/shared';
import { cn } from '@/lib/cn';
import { formatINR, formatNumber, imageUrl } from '@/lib/format';
import { useCartMutations, useRequireLogin, useWishlist, useWishlistMutations } from '@/hooks/shop';
import { Skeleton } from './ui';

const PLACEHOLDER = '/placeholder.svg';

/** Product photo with a local placeholder when the image is missing or fails to load. */
export function ProductImage({
  image,
  width = 600,
  className,
  eager,
}: {
  image: Img | null | undefined;
  width?: number;
  className?: string;
  eager?: boolean;
}) {
  const [failed, setFailed] = useState(false);
  const [loaded, setLoaded] = useState(false);
  const src = !image || failed ? PLACEHOLDER : imageUrl(image.url, width);
  return (
    <img
      src={src}
      alt={image?.alt || 'Product image unavailable'}
      loading={eager ? 'eager' : 'lazy'}
      decoding="async"
      onLoad={() => setLoaded(true)}
      onError={() => setFailed(true)}
      className={cn(
        'h-full w-full object-cover transition-opacity duration-500',
        loaded ? 'opacity-100' : 'opacity-0',
        className,
      )}
    />
  );
}

export function Price({
  price,
  mrp,
  size = 'md',
}: {
  price: number;
  mrp: number;
  size?: 'sm' | 'md' | 'lg';
}) {
  const off = discountPercent(price, mrp);
  return (
    <div className="tabular flex flex-wrap items-baseline gap-x-2">
      <span
        className={cn(
          'font-semibold text-ink',
          size === 'lg' ? 'text-3xl' : size === 'md' ? 'text-base' : 'text-sm',
        )}
      >
        {formatINR(price)}
      </span>
      {off > 0 ? (
        <>
          <span className={cn('text-subtle line-through', size === 'lg' ? 'text-base' : 'text-[13px]')}>
            {formatINR(mrp)}
          </span>
          <span className={cn('font-medium text-good', size === 'lg' ? 'text-base' : 'text-[13px]')}>
            {off}% off
          </span>
        </>
      ) : null}
    </div>
  );
}

export function Rating({ rating, count }: { rating: number; count: number }) {
  if (!count) return <span className="text-xs text-subtle">No reviews yet</span>;
  return (
    <span className="inline-flex items-center gap-1 text-[13px] text-ink-2">
      <Star className="size-3.5 fill-amber-400 text-amber-400" aria-hidden />
      <span className="tabular font-medium">{rating.toFixed(1)}</span>
      <span className="text-subtle">({formatNumber(count)})</span>
    </span>
  );
}

export function StockNote({ stock }: { stock: number }) {
  if (stock <= 0) return <span className="text-[13px] font-medium text-bad">Out of stock</span>;
  if (stock <= LOW_STOCK_THRESHOLD)
    return <span className="text-[13px] font-medium text-warn">Only {stock} left</span>;
  return <span className="text-[13px] text-good">In stock</span>;
}

export function WishlistButton({ productId, className }: { productId: string; className?: string }) {
  const wishlist = useWishlist();
  const { save, unsave } = useWishlistMutations();
  const requireLogin = useRequireLogin();
  const { user } = useSession();
  if (user?.role === 'admin') return null;
  const saved = !!wishlist.data?.items.some((p) => p.id === productId);
  const busy = save.isPending || unsave.isPending;
  return (
    <button
      type="button"
      aria-pressed={saved}
      aria-label={saved ? 'Remove from wishlist' : 'Save to wishlist'}
      disabled={busy}
      onClick={(e) => {
        e.preventDefault();
        e.stopPropagation();
        if (!requireLogin()) return;
        if (saved) unsave.mutate(productId);
        else save.mutate(productId);
      }}
      className={cn(
        'grid size-9 place-items-center rounded-full bg-surface/90 shadow-sm backdrop-blur transition hover:scale-105 disabled:opacity-60',
        className,
      )}
    >
      <Heart className={cn('size-[18px] transition-colors', saved ? 'fill-bad text-bad' : 'text-ink-2')} />
    </button>
  );
}

export function ProductCard({ product, index = 0 }: { product: ProductSummary; index?: number }) {
  const { user } = useSession();
  const { add } = useCartMutations();
  const requireLogin = useRequireLogin();
  const off = discountPercent(product.price, product.mrp);
  const soldOut = product.stock <= 0;
  return (
    <motion.article
      initial={{ opacity: 0, y: 14 }}
      animate={{ opacity: 1, y: 0 }}
      transition={{ duration: 0.35, delay: Math.min(index, 8) * 0.035, ease: [0.22, 1, 0.36, 1] }}
      className="group relative flex flex-col"
    >
      <Link to={`/products/${product.slug}`} className="block">
        <div className="relative aspect-[4/5] overflow-hidden rounded-2xl bg-sand">
          <div className="h-full w-full transition-transform duration-700 ease-out group-hover:scale-[1.04]">
            <ProductImage image={product.image} width={520} />
          </div>
          <div className="absolute top-3 left-3 flex flex-col gap-1.5">
            {off >= 20 ? (
              <span className="rounded-full bg-surface/95 px-2.5 py-1 text-[11px] font-semibold text-good shadow-sm">
                {off}% off
              </span>
            ) : null}
            {soldOut ? (
              <span className="rounded-full bg-ink px-2.5 py-1 text-[11px] font-semibold text-paper">
                Sold out
              </span>
            ) : null}
          </div>
        </div>
      </Link>
      <WishlistButton productId={product.id} className="absolute top-3 right-3" />
      <div className="mt-3.5 flex flex-1 flex-col">
        <p className="text-xs font-medium tracking-wide text-subtle uppercase">{product.brand}</p>
        <Link
          to={`/products/${product.slug}`}
          className="mt-0.5 line-clamp-2 text-[15px] leading-snug font-medium text-ink hover:underline hover:decoration-line-strong hover:underline-offset-4"
        >
          {product.name}
        </Link>
        <div className="mt-1.5">
          <Rating rating={product.rating} count={product.ratingCount} />
        </div>
        <div className="mt-auto flex items-end justify-between gap-2 pt-3">
          <Price price={product.price} mrp={product.mrp} size="sm" />
          <button
            type="button"
            disabled={user?.role === 'admin' || soldOut || add.isPending}
            onClick={() => requireLogin() && add.mutate({ productId: product.id })}
            aria-label={soldOut ? `${product.name} is out of stock` : `Add ${product.name} to cart`}
            className="grid size-9 shrink-0 place-items-center rounded-full border border-line-strong bg-surface text-ink transition hover:border-ink hover:bg-ink hover:text-paper disabled:pointer-events-none disabled:opacity-40"
          >
            <ShoppingBag className="size-4" />
          </button>
        </div>
      </div>
    </motion.article>
  );
}

export function ProductGrid({ products, className }: { products: ProductSummary[]; className?: string }) {
  return (
    <div
      className={cn('grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 md:grid-cols-3 xl:grid-cols-4', className)}
    >
      {products.map((p, i) => (
        <ProductCard key={p.id} product={p} index={i} />
      ))}
    </div>
  );
}

export function ProductGridSkeleton({ count = 8, className }: { count?: number; className?: string }) {
  return (
    <div
      className={cn('grid grid-cols-2 gap-x-4 gap-y-10 sm:gap-x-6 md:grid-cols-3 xl:grid-cols-4', className)}
    >
      {Array.from({ length: count }, (_, i) => (
        <div key={i}>
          <Skeleton className="aspect-[4/5] rounded-2xl" />
          <Skeleton className="mt-4 h-3 w-1/3" />
          <Skeleton className="mt-2 h-4 w-4/5" />
          <Skeleton className="mt-3 h-4 w-1/2" />
        </div>
      ))}
    </div>
  );
}
