import { Link, useNavigate } from 'react-router';
import { AnimatePresence, motion } from 'motion/react';
import { AlertTriangle, Minus, Plus, ShoppingBag, Trash2 } from 'lucide-react';
import { MAX_QTY_PER_ITEM, type CartLine } from '@shopsphere/shared';
import { formatINR } from '@/lib/format';
import { useCart, useCartMutations, useWishlistMutations } from '@/hooks/shop';
import { Price, ProductImage } from '@/components/product';
import { TotalsSummary } from '@/components/totals';
import { Button, ButtonLink, Card, EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui';

function Line({ line }: { line: CartLine }) {
  const { update, remove } = useCartMutations();
  const { save } = useWishlistMutations();
  const p = line.product;
  const busy = update.isPending || remove.isPending;
  const max = p ? Math.min(MAX_QTY_PER_ITEM, Math.max(p.stock, 1)) : 1;
  return (
    <motion.li
      layout
      initial={{ opacity: 0 }}
      animate={{ opacity: 1 }}
      exit={{ opacity: 0, height: 0 }}
      className="flex gap-4 py-6 sm:gap-6"
    >
      <Link
        to={p ? `/products/${p.slug}` : '#'}
        className="size-24 shrink-0 overflow-hidden rounded-xl bg-sand sm:size-32"
      >
        <ProductImage image={p?.image} width={260} />
      </Link>
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="flex justify-between gap-4">
          <div className="min-w-0">
            <p className="text-xs font-medium tracking-wide text-subtle uppercase">
              {p?.brand ?? 'Unavailable'}
            </p>
            {p ? (
              <Link to={`/products/${p.slug}`} className="line-clamp-2 font-medium text-ink hover:underline">
                {p.name}
              </Link>
            ) : (
              <p className="font-medium text-ink">This product is no longer available</p>
            )}
            {p ? (
              <div className="mt-1">
                <Price price={p.price} mrp={p.mrp} size="sm" />
              </div>
            ) : null}
          </div>
          <p className="tabular shrink-0 font-semibold text-ink">{formatINR(line.lineTotal)}</p>
        </div>
        {line.issue ? (
          <p className="mt-2 inline-flex items-center gap-1.5 text-[13px] text-bad">
            <AlertTriangle className="size-4" />
            {line.issue === 'unavailable'
              ? 'Unavailable. Remove it to check out.'
              : p && p.stock > 0
                ? `Only ${p.stock} left. Lower the quantity to check out.`
                : 'Out of stock. Remove it to check out.'}
          </p>
        ) : null}
        <div className="mt-auto flex flex-wrap items-center gap-3 pt-3">
          {p ? (
            <div className="inline-flex h-9 items-center rounded-lg border border-line-strong bg-surface">
              <button
                type="button"
                className="grid h-full w-9 place-items-center disabled:opacity-30"
                disabled={busy || line.quantity <= 1}
                onClick={() => update.mutate({ productId: line.productId, quantity: line.quantity - 1 })}
                aria-label="Decrease quantity"
              >
                <Minus className="size-3.5" />
              </button>
              <span className="tabular w-7 text-center text-sm font-medium">{line.quantity}</span>
              <button
                type="button"
                className="grid h-full w-9 place-items-center disabled:opacity-30"
                disabled={busy || line.quantity >= max}
                onClick={() => update.mutate({ productId: line.productId, quantity: line.quantity + 1 })}
                aria-label="Increase quantity"
              >
                <Plus className="size-3.5" />
              </button>
            </div>
          ) : null}
          {p ? (
            <button
              type="button"
              className="text-[13px] font-medium text-ink-2 hover:text-ink"
              disabled={busy}
              onClick={() => save.mutate(line.productId, { onSuccess: () => remove.mutate(line.productId) })}
            >
              Save for later
            </button>
          ) : null}
          <button
            type="button"
            className="inline-flex items-center gap-1 text-[13px] font-medium text-bad hover:underline"
            disabled={busy}
            onClick={() => remove.mutate(line.productId)}
          >
            <Trash2 className="size-3.5" /> Remove
          </button>
        </div>
      </div>
    </motion.li>
  );
}

export default function CartPage() {
  const cart = useCart();
  const navigate = useNavigate();
  const { clear } = useCartMutations();

  if (cart.isError) return <ErrorState error={cart.error} onRetry={() => void cart.refetch()} />;
  if (!cart.data) {
    return (
      <div className="grid gap-10 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-32" />
          ))}
        </div>
        <Skeleton className="h-64" />
      </div>
    );
  }
  const { items, totals, hasIssues } = cart.data;

  if (!items.length) {
    return (
      <div>
        <PageHeader title="Your cart" />
        <EmptyState
          icon={ShoppingBag}
          title="Your cart is empty"
          description="Products you add will show up here."
          action={<ButtonLink to="/products">Start shopping</ButtonLink>}
        />
      </div>
    );
  }

  return (
    <div>
      <PageHeader
        title="Your cart"
        description={`${totals.itemCount} ${totals.itemCount === 1 ? 'item' : 'items'}`}
        actions={
          <Button variant="ghost" size="sm" loading={clear.isPending} onClick={() => clear.mutate()}>
            Clear cart
          </Button>
        }
      />
      <div className="grid gap-10 lg:grid-cols-[1fr_360px]">
        <ul className="divide-y divide-line border-y border-line">
          <AnimatePresence initial={false}>
            {items.map((l) => (
              <Line key={l.productId} line={l} />
            ))}
          </AnimatePresence>
        </ul>
        <aside>
          <Card className="sticky top-24 p-6">
            <h2 className="mb-5 font-semibold text-ink">Order summary</h2>
            <TotalsSummary totals={totals} showShippingHint>
              {hasIssues ? (
                <p className="text-[13px] text-bad">Fix the highlighted items to continue.</p>
              ) : null}
              <Button
                size="lg"
                className="mt-2 w-full"
                disabled={hasIssues}
                onClick={() => navigate('/checkout')}
              >
                Checkout
              </Button>
              <p className="text-center text-xs text-subtle">
                Prices are confirmed by the server at checkout.
              </p>
            </TotalsSummary>
          </Card>
        </aside>
      </div>
    </div>
  );
}
