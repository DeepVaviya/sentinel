import type { ReactNode } from 'react';
import { FREE_SHIPPING_THRESHOLD, type Totals } from '@shopsphere/shared';
import { formatINR } from '@/lib/format';

/** Server-computed totals. The storefront never computes prices it sends anywhere. */
export function TotalsSummary({
  totals,
  children,
  showShippingHint = false,
}: {
  totals: Totals;
  children?: ReactNode;
  showShippingHint?: boolean;
}) {
  const toFree = FREE_SHIPPING_THRESHOLD - totals.subtotal;
  const row = 'flex justify-between gap-4 text-sm';
  return (
    <div className="tabular space-y-3">
      <div className={row}>
        <span className="text-muted">Items ({totals.itemCount})</span>
        <span className="text-ink">{formatINR(totals.mrpTotal)}</span>
      </div>
      {totals.discount > 0 ? (
        <div className={row}>
          <span className="text-muted">Discount</span>
          <span className="text-good">−{formatINR(totals.discount)}</span>
        </div>
      ) : null}
      <div className={row}>
        <span className="text-muted">Shipping</span>
        <span className="text-ink">{totals.shipping === 0 ? 'Free' : formatINR(totals.shipping)}</span>
      </div>
      {showShippingHint && totals.shipping > 0 && toFree > 0 ? (
        <p className="rounded-xl bg-accent-soft px-3 py-2 text-[13px] text-accent">
          Add {formatINR(toFree)} more for free shipping.
        </p>
      ) : null}
      <div className="flex justify-between gap-4 border-t border-line pt-3 text-base font-semibold">
        <span>Total</span>
        <span>{formatINR(totals.total)}</span>
      </div>
      {children}
    </div>
  );
}
