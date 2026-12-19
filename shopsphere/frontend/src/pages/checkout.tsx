import { useRef, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link, useNavigate } from 'react-router';
import { Lock, MapPin, Plus, ShoppingBag } from 'lucide-react';
import { toast } from 'sonner';
import type { CheckoutResponse } from '@shopsphere/shared';
import { api, ApiError, errorMessage, newIdempotencyKey } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatINR } from '@/lib/format';
import { keys } from '@/lib/query';
import { useAddresses, useAddressMutations } from '@/hooks/addresses';
import { useCart } from '@/hooks/shop';
import { AddressForm, AddressText } from '@/components/address-form';
import { PaymentChoice, type PaymentChoiceValue } from '@/components/payment-choice';
import { ProductImage } from '@/components/product';
import { TotalsSummary } from '@/components/totals';
import {
  Button,
  ButtonLink,
  Card,
  EmptyState,
  ErrorState,
  PageHeader,
  SimulatedBadge,
  Skeleton,
} from '@/components/ui';

function Step({ n, title, children }: { n: number; title: string; children: React.ReactNode }) {
  return (
    <Card className="p-6">
      <h2 className="mb-5 flex items-center gap-3 font-semibold text-ink">
        <span className="tabular grid size-7 place-items-center rounded-full bg-ink text-[13px] text-paper">
          {n}
        </span>
        {title}
      </h2>
      {children}
    </Card>
  );
}

export default function CheckoutPage() {
  const navigate = useNavigate();
  const qc = useQueryClient();
  const cart = useCart();
  const [change, setChange] = useState<{ old: number; accepted?: string } | null>(null);
  const addresses = useAddresses();
  const { create } = useAddressMutations();
  const [addressId, setAddressId] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [payment, setPayment] = useState<PaymentChoiceValue>({
    paymentMethod: 'upi',
    simulatedOutcome: 'success',
  });
  // One key per checkout: a resubmission (double click, network retry) replays the same order instead of creating another.
  const idempotencyKey = useRef(newIdempotencyKey());

  const list = addresses.data?.items;
  // Fall back to the default address until the shopper picks one (or if theirs was removed).
  const selectedId = list?.some((a) => a.id === addressId)
    ? addressId
    : (list?.find((a) => a.isDefault)?.id ?? list?.[0]?.id ?? null);
  const showForm = adding || (!!list && !list.length);

  const placeOrder = useMutation({
    mutationFn: () =>
      api<CheckoutResponse>('/orders/checkout', {
        method: 'POST',
        headers: { 'Idempotency-Key': idempotencyKey.current },
        body: { addressId: selectedId, ...payment, quote: cart.data?.quote },
      }),
    onSuccess: async ({ order }) => {
      await qc.cancelQueries({ queryKey: keys.cart });
      await qc.invalidateQueries({ queryKey: keys.cart, refetchType: 'all' });
      void qc.invalidateQueries({ queryKey: ['orders'] });
      qc.setQueryData(keys.order(order.id), order);
      navigate(`/orders/${order.id}/confirmation`, { replace: true });
    },
    onError: (err) => {
      if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
        setChange({ old: cart.data!.totals.total });
        idempotencyKey.current = newIdempotencyKey();
        void cart.refetch();
      }
      if (err instanceof ApiError && err.code === 'CART_INVALID')
        void qc.invalidateQueries({ queryKey: keys.cart });
      toast.error(errorMessage(err, 'Your order could not be placed'));
    },
  });

  if (cart.isError) return <ErrorState error={cart.error} onRetry={() => void cart.refetch()} />;
  if (!cart.data || addresses.isLoading) {
    return (
      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Skeleton className="h-48" />
          <Skeleton className="h-64" />
        </div>
        <Skeleton className="h-80" />
      </div>
    );
  }
  if (!cart.data.items.length) {
    return (
      <EmptyState
        icon={ShoppingBag}
        title="Your cart is empty"
        description="Add something before checking out."
        action={<ButtonLink to="/products">Browse products</ButtonLink>}
      />
    );
  }

  const { items, totals, hasIssues } = cart.data;
  const canPlace = !!selectedId && !hasIssues && !showForm;

  return (
    <div>
      <PageHeader title="Checkout" actions={<SimulatedBadge />} />
      <div className="grid gap-8 lg:grid-cols-[1fr_380px]">
        <div className="space-y-6">
          <Step n={1} title="Delivery address">
            {addresses.isError ? (
              <ErrorState error={addresses.error} onRetry={() => void addresses.refetch()} />
            ) : showForm ? (
              <AddressForm
                submitting={create.isPending}
                serverErrors={create.error instanceof ApiError ? create.error.fieldErrors() : undefined}
                submitLabel="Save and use this address"
                onCancel={list?.length ? () => setAdding(false) : undefined}
                onSubmit={(input) =>
                  create.mutate(input, {
                    onSuccess: (a) => {
                      setAddressId(a.id);
                      setAdding(false);
                    },
                    onError: (err) => toast.error(errorMessage(err)),
                  })
                }
              />
            ) : (
              <div className="space-y-3">
                <div className="grid gap-3 sm:grid-cols-2">
                  {list?.map((a) => (
                    <label
                      key={a.id}
                      className={cn(
                        'cursor-pointer rounded-2xl border p-4 transition',
                        selectedId === a.id
                          ? 'border-ink ring-4 ring-ink/5'
                          : 'border-line-strong hover:border-ink/40',
                      )}
                    >
                      <input
                        type="radio"
                        name="address"
                        className="sr-only"
                        checked={selectedId === a.id}
                        onChange={() => setAddressId(a.id)}
                      />
                      <span className="mb-2 flex items-center gap-2 text-xs font-medium tracking-wide text-subtle uppercase">
                        <MapPin className="size-3.5" /> {a.label}
                        {a.isDefault ? <span className="text-accent">· Default</span> : null}
                      </span>
                      <AddressText address={a} />
                    </label>
                  ))}
                </div>
                <Button variant="ghost" size="sm" icon={Plus} onClick={() => setAdding(true)}>
                  Add a new address
                </Button>
              </div>
            )}
          </Step>

          <Step n={2} title="Payment">
            <PaymentChoice value={payment} onChange={setPayment} />
          </Step>
        </div>

        <aside>
          <Card className="sticky top-24 p-6">
            <h2 className="mb-4 font-semibold text-ink">Order summary</h2>
            <ul className="mb-5 max-h-72 space-y-3 overflow-y-auto pr-1">
              {items.map((l) => (
                <li key={l.productId} className="flex items-center gap-3">
                  <div className="relative size-14 shrink-0 overflow-hidden rounded-lg bg-sand">
                    <ProductImage image={l.product?.image} width={120} />
                    <span className="tabular absolute -top-0 -right-0 grid size-5 place-items-center rounded-bl-lg bg-ink text-[11px] text-paper">
                      {l.quantity}
                    </span>
                  </div>
                  <p className="line-clamp-2 flex-1 text-[13px] text-ink-2">
                    {l.product?.name ?? 'Unavailable item'}
                  </p>
                  <span className="tabular text-[13px] font-medium">{formatINR(l.lineTotal)}</span>
                </li>
              ))}
            </ul>
            <TotalsSummary totals={totals}>
              {change && (
                <div role="alert" className="mb-4 rounded-xl bg-sand p-4 text-sm">
                  Product prices have changed. Please review your updated total before proceeding.
                  <p className="my-2">
                    Previous {formatINR(change.old)} · Updated {formatINR(totals.total)}
                  </p>
                  <label>
                    <input
                      type="checkbox"
                      disabled={cart.isFetching}
                      checked={change.accepted === cart.data.quote}
                      onChange={(e) =>
                        setChange({ ...change, accepted: e.target.checked ? cart.data?.quote : undefined })
                      }
                    />{' '}
                    I confirm the updated total
                  </label>
                </div>
              )}
              {hasIssues ? (
                <p className="text-[13px] text-bad">
                  Some items need attention.{' '}
                  <Link to="/cart" className="font-medium underline">
                    Review your cart
                  </Link>
                </p>
              ) : null}
              <Button
                size="lg"
                className="mt-2 w-full"
                icon={Lock}
                disabled={!canPlace || cart.isFetching || !!(change && change.accepted !== cart.data.quote)}
                loading={placeOrder.isPending}
                onClick={() => placeOrder.mutate()}
              >
                {payment.paymentMethod === 'cod'
                  ? 'Place order'
                  : `Pay ${formatINR(totals.total)} (simulated)`}
              </Button>
              {placeOrder.isPending ? (
                <p className="text-center text-xs text-muted">Contacting the simulated payment gateway…</p>
              ) : null}
              <p className="text-center text-xs text-subtle">
                The total is recalculated on the server from current prices and stock.
              </p>
            </TotalsSummary>
          </Card>
        </aside>
      </div>
    </div>
  );
}
