import { Link } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { Heart, ShoppingBag, Trash2 } from 'lucide-react';
import { useWishlist, useWishlistMutations } from '@/hooks/shop';
import { Price, ProductImage, StockNote } from '@/components/product';
import { Button, ButtonLink, EmptyState, ErrorState, PageHeader } from '@/components/ui';
import { ProductGridSkeleton } from '@/components/product';

export default function WishlistPage() {
  const wishlist = useWishlist();
  const { unsave, moveToCart } = useWishlistMutations();

  return (
    <div>
      <PageHeader
        title="Wishlist"
        description={wishlist.data ? `${wishlist.data.items.length} saved` : undefined}
      />
      {wishlist.isError ? (
        <ErrorState error={wishlist.error} onRetry={() => void wishlist.refetch()} />
      ) : !wishlist.data ? (
        <ProductGridSkeleton count={4} />
      ) : !wishlist.data.items.length ? (
        <EmptyState
          icon={Heart}
          title="Nothing saved yet"
          description="Tap the heart on any product to keep it here."
          action={<ButtonLink to="/products">Browse products</ButtonLink>}
        />
      ) : (
        <ul className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          <AnimatePresence initial={false}>
            {wishlist.data.items.map((p) => (
              <motion.li
                key={p.id}
                layout
                initial={{ opacity: 0, y: 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, scale: 0.96 }}
                className="flex gap-4 rounded-2xl border border-line bg-surface p-4"
              >
                <Link
                  to={`/products/${p.slug}`}
                  className="size-28 shrink-0 overflow-hidden rounded-xl bg-sand"
                >
                  <ProductImage image={p.image} width={240} />
                </Link>
                <div className="flex min-w-0 flex-1 flex-col">
                  <p className="text-xs text-subtle uppercase">{p.brand}</p>
                  <Link
                    to={`/products/${p.slug}`}
                    className="line-clamp-2 text-sm font-medium text-ink hover:underline"
                  >
                    {p.name}
                  </Link>
                  <div className="mt-1">
                    <Price price={p.price} mrp={p.mrp} size="sm" />
                  </div>
                  <StockNote stock={p.stock} />
                  <div className="mt-auto flex gap-2 pt-2">
                    <Button
                      size="sm"
                      icon={ShoppingBag}
                      disabled={p.stock <= 0 || moveToCart.isPending}
                      onClick={() => moveToCart.mutate(p.id)}
                    >
                      Move to cart
                    </Button>
                    <Button
                      size="sm"
                      variant="ghost"
                      icon={Trash2}
                      aria-label={`Remove ${p.name}`}
                      disabled={unsave.isPending}
                      onClick={() => unsave.mutate(p.id)}
                    />
                  </div>
                </div>
              </motion.li>
            ))}
          </AnimatePresence>
        </ul>
      )}
    </div>
  );
}
