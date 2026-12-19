import { useState } from 'react';
import { Link } from 'react-router';
import { ApiError } from '@/lib/api';
import { priceSnapshot, PRICE_CHANGED } from '@shopsphere/shared';
import { RotateCcw, CheckCircle2 } from 'lucide-react';
import type { Order, OrderStatus } from '@shopsphere/shared';
import { ORDER_STATUS_LABELS } from '@shopsphere/shared';
import { cn } from '@/lib/cn';
import { historyIcon, ORDER_STATUS_STYLE } from '@/lib/status';
import { formatDateTime, formatINR } from '@/lib/format';
import { useOrderActions } from '@/hooks/orders';
import { PaymentChoice, type PaymentChoiceValue } from './payment-choice';
import { ProductImage } from './product';
import { Button } from './ui';

const HAPPY_PATH: OrderStatus[] = ['CONFIRMED', 'SHIPPED', 'DELIVERED'];

/** Progress across the normal lifecycle, plus the recorded history underneath. */
export function OrderTimeline({ order }: { order: Order }) {
  const reached = new Set(order.statusHistory.map((e) => e.status));
  const offPath = order.status === 'CANCELLED' || order.status === 'PAYMENT_FAILED';
  return (
    <div>
      {!offPath ? (
        <ol className="mb-8 grid grid-cols-3 gap-2">
          {HAPPY_PATH.map((s) => {
            const done = reached.has(s);
            const Icon = done ? CheckCircle2 : ORDER_STATUS_STYLE[s].icon;
            return (
              <li key={s} className="flex flex-col gap-2">
                <div
                  className={cn(
                    'h-1.5 rounded-full transition-colors duration-700',
                    done ? 'bg-ink' : 'bg-line',
                  )}
                />
                <span
                  className={cn(
                    'flex items-center gap-1.5 text-[13px]',
                    done ? 'font-medium text-ink' : 'text-subtle',
                  )}
                >
                  <Icon className="size-4" aria-hidden />
                  {ORDER_STATUS_LABELS[s]}
                </span>
              </li>
            );
          })}
        </ol>
      ) : null}
      <ol className="relative space-y-5 border-l border-line pl-6">
        {[...order.statusHistory].reverse().map((e, i) => {
          const failed = ['CANCELLED', 'PAYMENT_FAILED'].includes(e.status);
          const Icon = historyIcon(e.status, i === 0);
          return (
            <li key={`${e.status}-${e.at}-${i}`} className="relative">
              <span
                className={cn(
                  'absolute top-0.5 -left-[35px] grid size-[22px] place-items-center rounded-full border bg-surface',
                  failed
                    ? 'border-bad text-bad'
                    : i === 0
                      ? 'ring-2 ring-accent text-accent'
                      : 'border-line text-good',
                )}
              >
                <Icon className="size-3" aria-hidden />
              </span>
              <p className={cn('text-sm', i === 0 ? 'font-medium text-ink' : 'text-ink-2')}>
                {ORDER_STATUS_LABELS[e.status]}
                {i === 0 ? ' · Current' : ''}
                {e.status === 'CANCELLED' && order.payment.status === 'refunded' ? ' · Refunded' : ''}
              </p>
              <p className="text-xs text-subtle">
                {formatDateTime(e.at)} ·{' '}
                {e.actor === 'system' ? 'ShopSphere' : e.actor === 'admin' ? 'ShopSphere team' : 'You'}
              </p>
              {e.note ? <p className="mt-0.5 text-[13px] text-muted">{e.note}</p> : null}
            </li>
          );
        })}
      </ol>
    </div>
  );
}

export function OrderItems({ order, linkProducts = true }: { order: Order; linkProducts?: boolean }) {
  return (
    <ul className="divide-y divide-line">
      {order.items.map((it) => (
        <li key={it.productId} className="flex items-center gap-4 py-4">
          <div className="size-16 shrink-0 overflow-hidden rounded-xl bg-sand">
            <ProductImage image={it.image} width={140} />
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-xs text-subtle uppercase">{it.brand}</p>
            {linkProducts ? (
              <Link
                to={`/products/${it.slug}`}
                className="line-clamp-1 text-sm font-medium text-ink hover:underline"
              >
                {it.name}
              </Link>
            ) : (
              <p className="line-clamp-1 text-sm font-medium text-ink">{it.name}</p>
            )}
            <p className="tabular text-xs text-muted">
              {it.quantity} × {formatINR(it.unitPrice)}
            </p>
          </div>
          <span className="tabular text-sm font-medium">{formatINR(it.lineTotal)}</span>
        </li>
      ))}
    </ul>
  );
}

export function RetryPayment({ order }: { order: Order }) {
  const { retry } = useOrderActions(order.id);
  const [update, setUpdate] = useState<{ quote: string; totals: Order['totals']; before: number } | null>(
    null,
  );
  const [accepted, setAccepted] = useState(false);
  const current = update?.totals ?? order.totals;
  const [choice, setChoice] = useState<PaymentChoiceValue>({
    paymentMethod: order.payment.method,
    simulatedOutcome: 'success',
  });
  return (
    <div className="space-y-5">
      <PaymentChoice value={choice} onChange={setChoice} />
      {update && (
        <div role="alert" className="rounded-xl bg-sand p-4 text-sm">
          {PRICE_CHANGED}
          <p className="my-2">
            Previous {formatINR(update.before)} · Updated {formatINR(current.total)} · Shipping{' '}
            {formatINR(current.shipping)} · Savings {formatINR(current.discount)}
          </p>
          <label>
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} /> I
            confirm the updated total
          </label>
        </div>
      )}
      <Button
        icon={RotateCcw}
        disabled={!!update && !accepted}
        loading={retry.isPending}
        onClick={() =>
          retry.mutate(
            { ...choice, quote: update?.quote ?? priceSnapshot(order.items, order.totals) },
            {
              onSuccess: () => setUpdate(null),
              onError: (err) => {
                if (err instanceof ApiError && err.code === 'PRICE_CHANGED') {
                  setAccepted(false);
                  if (err.details)
                    setUpdate({ ...(err.details as NonNullable<typeof update>), before: current.total });
                }
              },
            },
          )
        }
      >
        {choice.paymentMethod === 'cod'
          ? 'Switch to cash on delivery'
          : `Retry payment of ${formatINR(current.total)}`}
      </Button>
    </div>
  );
}
