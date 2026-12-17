import { useState } from 'react';
import { Link, useParams } from 'react-router';
import { PackageX } from 'lucide-react';
import { CUSTOMER_CANCELLABLE, PAYMENT_METHOD_LABELS } from '@shopsphere/shared';
import { ApiError } from '@/lib/api';
import { formatDateTime, formatINR } from '@/lib/format';
import { useOrder, useOrderActions, useOrderPayments } from '@/hooks/orders';
import { AddressText } from '@/components/address-form';
import { OrderItems, OrderTimeline, RetryPayment } from '@/components/order-parts';
import { TotalsSummary } from '@/components/totals';
import {
  Button,
  ButtonLink,
  Card,
  Dialog,
  EmptyState,
  ErrorState,
  OrderStatusBadge,
  PaymentStatusBadge,
  SimulatedBadge,
  Skeleton,
} from '@/components/ui';

export default function OrderPage() {
  const { id = '' } = useParams();
  const order = useOrder(id);
  const payments = useOrderPayments(id, order.data?.status);
  const { cancel } = useOrderActions(id);
  const [confirmCancel, setConfirmCancel] = useState(false);

  if (order.isError) {
    if (order.error instanceof ApiError && (order.error.status === 404 || order.error.status === 400)) {
      return (
        <EmptyState
          icon={PackageX}
          title="Order not found"
          action={<ButtonLink to="/orders">Your orders</ButtonLink>}
        />
      );
    }
    return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  }
  if (!order.data) return <Skeleton className="h-[480px]" />;
  const o = order.data;
  const cancellable = CUSTOMER_CANCELLABLE.includes(o.status);

  return (
    <div>
      <nav aria-label="Breadcrumb" className="mb-4 text-[13px] text-subtle">
        <Link to="/orders" className="hover:text-ink">
          Orders
        </Link>{' '}
        / <span className="font-mono text-ink-2">{o.orderNumber}</span>
      </nav>
      <div className="mb-8 flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <h1 className="font-display text-4xl text-ink">Order {o.orderNumber}</h1>
          <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted">
            <OrderStatusBadge status={o.status} /> Placed {formatDateTime(o.createdAt)}
          </div>
        </div>
        {cancellable ? (
          <Button variant="danger" onClick={() => setConfirmCancel(true)}>
            Cancel order
          </Button>
        ) : null}
      </div>

      <div className="grid gap-8 lg:grid-cols-[1fr_360px]">
        <div className="space-y-6">
          {o.status === 'PAYMENT_FAILED' ? (
            <Card className="border-bad/20 p-6">
              <h2 className="mb-1 font-semibold text-ink">Payment needed</h2>
              <p className="mb-5 text-sm text-bad">
                {o.payment.lastFailureReason ?? 'The last payment attempt failed.'}
              </p>
              <RetryPayment order={o} />
            </Card>
          ) : null}
          {o.status === 'CANCELLED' && o.cancelReason ? (
            <Card className="p-5 text-sm text-ink-2">
              <span className="font-medium text-ink">Cancelled:</span> {o.cancelReason}
            </Card>
          ) : null}
          <Card className="p-6">
            <h2 className="mb-6 font-semibold text-ink">Tracking</h2>
            <OrderTimeline order={o} />
          </Card>
          <Card className="p-6">
            <h2 className="mb-2 font-semibold text-ink">Items</h2>
            <OrderItems order={o} />
          </Card>
        </div>

        <aside className="space-y-6">
          <Card className="p-6">
            <h2 className="mb-4 font-semibold text-ink">Summary</h2>
            <TotalsSummary totals={o.totals} />
          </Card>
          <Card className="p-6">
            <h2 className="mb-3 font-semibold text-ink">Delivery address</h2>
            <AddressText address={o.shippingAddress} />
          </Card>
          <Card className="p-6">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-semibold text-ink">Payments</h2>
              <SimulatedBadge />
            </div>
            {payments.isError ? (
              <p className="text-sm text-bad">Payment history is unavailable right now.</p>
            ) : !payments.data ? (
              <Skeleton className="h-16" />
            ) : !payments.data.items.length ? (
              <p className="text-sm text-muted">No payment attempts recorded.</p>
            ) : (
              <ul className="space-y-3">
                {payments.data.items.map((p) => (
                  <li key={p.id} className="rounded-xl border border-line p-3 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium text-ink">
                        #{p.attempt} · {PAYMENT_METHOD_LABELS[p.method]}
                      </span>
                      <PaymentStatusBadge status={p.status} />
                    </div>
                    <p className="tabular mt-1 text-muted">
                      {formatINR(p.amount)} · {formatDateTime(p.createdAt)}
                      {p.refundedAmount ? ` · refunded ${formatINR(p.refundedAmount)}` : ''}
                    </p>
                    {p.failureReason ? <p className="mt-1 text-bad">{p.failureReason}</p> : null}
                    <p className="mt-1 font-mono text-[11px] text-subtle">{p.paymentRef}</p>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </aside>
      </div>

      <Dialog open={confirmCancel} onClose={() => setConfirmCancel(false)} title="Cancel this order?">
        <p className="text-sm text-ink-2">
          The items go back into stock.{' '}
          {o.payment.status === 'captured'
            ? `The ${formatINR(o.totals.total)} paid is refunded (simulated).`
            : 'No payment was taken.'}
        </p>
        <div className="mt-6 flex justify-end gap-2">
          <Button variant="ghost" onClick={() => setConfirmCancel(false)}>
            Keep order
          </Button>
          <Button
            variant="danger"
            loading={cancel.isPending}
            onClick={() => cancel.mutate(undefined, { onSuccess: () => setConfirmCancel(false) })}
          >
            Cancel order
          </Button>
        </div>
      </Dialog>
    </div>
  );
}
