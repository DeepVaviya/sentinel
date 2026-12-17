import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link, useParams } from 'react-router';
import { toast } from 'sonner';
import {
  canTransition,
  ORDER_STATUS_LABELS,
  PAYMENT_METHOD_LABELS,
  type Order,
  type Payment,
} from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { formatDateTime, formatINR } from '@/lib/format';
import { keys } from '@/lib/query';
import { AddressText } from '@/components/address-form';
import { OrderItems, OrderTimeline } from '@/components/order-parts';
import { TotalsSummary } from '@/components/totals';
import {
  Button,
  Card,
  ErrorState,
  Input,
  OrderStatusBadge,
  PaymentStatusBadge,
  SimulatedBadge,
  Skeleton,
} from '@/components/ui';

const ACTIONS = [
  { to: 'SHIPPED', label: 'Mark shipped', variant: 'primary' },
  { to: 'DELIVERED', label: 'Mark delivered', variant: 'primary' },
  { to: 'CANCELLED', label: 'Cancel order', variant: 'danger' },
] as const;

export default function AdminOrder() {
  const { id = '' } = useParams();
  const qc = useQueryClient();
  const [note, setNote] = useState('');
  const order = useQuery({
    queryKey: keys.admin('order', id),
    queryFn: () => api<Order>(`/admin/orders/${id}`),
  });
  const payments = useQuery({
    queryKey: keys.admin('order-payments', id, order.data?.status),
    queryFn: () => api<{ items: Payment[] }>(`/payments/order/${id}`),
    enabled: order.isSuccess,
  });
  const update = useMutation({
    mutationFn: (status: (typeof ACTIONS)[number]['to']) =>
      api<Order>(`/admin/orders/${id}/status`, {
        method: 'PATCH',
        body: { status, ...(note.trim() ? { note: note.trim() } : {}) },
      }),
    onSuccess: (o) => {
      qc.setQueryData(keys.admin('order', id), o);
      void qc.invalidateQueries({ queryKey: ['admin'] });
      setNote('');
      toast.success(`Order ${ORDER_STATUS_LABELS[o.status].toLowerCase()}`, {
        description: 'The customer is emailed by the background workers (simulated).',
      });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  if (order.isError) return <ErrorState error={order.error} onRetry={() => void order.refetch()} />;
  if (!order.data) return <Skeleton className="h-[480px]" />;
  const o = order.data;
  const actions = ACTIONS.filter((a) => canTransition(o.status, a.to));

  return (
    <div>
      <nav aria-label="Breadcrumb" className="mb-4 text-[13px] text-subtle">
        <Link to="/admin/orders" className="hover:text-ink">
          Orders
        </Link>{' '}
        / <span className="font-mono text-ink-2">{o.orderNumber}</span>
      </nav>
      <div className="mb-6 flex flex-wrap items-center gap-3">
        <h1 className="font-display text-4xl text-ink">{o.orderNumber}</h1>
        <OrderStatusBadge status={o.status} />
      </div>

      <div className="grid gap-6 xl:grid-cols-[1fr_340px]">
        <div className="space-y-6">
          <Card className="p-6">
            <h2 className="mb-4 font-semibold text-ink">Update status</h2>
            {actions.length ? (
              <div className="space-y-3">
                <Input
                  placeholder="Optional note shown in the order history"
                  value={note}
                  maxLength={200}
                  onChange={(e) => setNote(e.target.value)}
                  aria-label="Status note"
                />
                <div className="flex flex-wrap gap-2">
                  {actions.map((a) => (
                    <Button
                      key={a.to}
                      variant={a.variant}
                      loading={update.isPending && update.variables === a.to}
                      disabled={update.isPending}
                      onClick={() => update.mutate(a.to)}
                    >
                      {a.label}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-subtle">
                  Only transitions allowed by the order lifecycle are offered. Cancelling releases stock and
                  refunds a captured payment (simulated).
                </p>
              </div>
            ) : (
              <p className="text-sm text-muted">
                {ORDER_STATUS_LABELS[o.status]} orders have no further manual steps.
              </p>
            )}
          </Card>
          <Card className="p-6">
            <h2 className="mb-6 font-semibold text-ink">History</h2>
            <OrderTimeline order={o} />
          </Card>
          <Card className="p-6">
            <h2 className="mb-2 font-semibold text-ink">Items</h2>
            <OrderItems order={o} />
          </Card>
        </div>
        <aside className="space-y-6">
          <Card className="p-6">
            <h2 className="mb-3 font-semibold text-ink">Customer</h2>
            <p className="text-sm text-ink">{o.customer.name}</p>
            <p className="mb-4 text-[13px] text-muted">{o.customer.email}</p>
            <AddressText address={o.shippingAddress} />
          </Card>
          <Card className="p-6">
            <h2 className="mb-4 font-semibold text-ink">Totals</h2>
            <TotalsSummary totals={o.totals} />
          </Card>
          <Card className="p-6">
            <div className="mb-4 flex items-center justify-between gap-2">
              <h2 className="font-semibold text-ink">Payments</h2>
              <SimulatedBadge />
            </div>
            {!payments.data ? (
              <Skeleton className="h-16" />
            ) : (
              <ul className="space-y-3">
                {payments.data.items.map((p) => (
                  <li key={p.id} className="rounded-xl border border-line p-3 text-[13px]">
                    <div className="flex items-center justify-between gap-2">
                      <span className="font-medium">
                        #{p.attempt} {PAYMENT_METHOD_LABELS[p.method]}
                      </span>
                      <PaymentStatusBadge status={p.status} />
                    </div>
                    <p className="tabular mt-1 text-muted">
                      {formatINR(p.amount)} · {formatDateTime(p.createdAt)}
                      {p.processingMs !== null ? ` · ${p.processingMs} ms` : ''}
                    </p>
                    {p.simulatedOutcome ? (
                      <p className="text-xs text-subtle">Requested outcome: {p.simulatedOutcome}</p>
                    ) : null}
                    {p.failureReason ? <p className="text-bad">{p.failureReason}</p> : null}
                    <p className="mt-1 font-mono text-[11px] text-subtle">{p.paymentRef}</p>
                  </li>
                ))}
                {!payments.data.items.length ? (
                  <li className="text-sm text-muted">No payment attempts.</li>
                ) : null}
              </ul>
            )}
          </Card>
        </aside>
      </div>
    </div>
  );
}
