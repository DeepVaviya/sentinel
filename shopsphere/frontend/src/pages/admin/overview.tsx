import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { AlertTriangle } from 'lucide-react';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  PAYMENT_METHOD_LABELS,
  type CustomerStats,
  type InventorySummary,
  type OrderStats,
  type PaymentMethod,
  type PaymentStats,
} from '@shopsphere/shared';
import { api } from '@/lib/api';
import { ORDER_STATUS_STYLE } from '@/lib/status';
import {
  formatDayKey,
  formatINR,
  formatINRCompact,
  formatNumber,
  formatPercent,
  relativeTime,
} from '@/lib/format';
import { keys } from '@/lib/query';
import { BarChart, HBarList } from '@/components/charts';
import { Card, ErrorState, OrderStatusBadge, Skeleton, Stat } from '@/components/ui';
import { AdminHeader, Segmented } from './common';

const PERIODS = [
  { value: 7, label: '7 days' },
  { value: 30, label: '30 days' },
  { value: 90, label: '90 days' },
];

export default function AdminOverview() {
  const [days, setDays] = useState(30);
  const orders = useQuery({
    queryKey: keys.admin('order-stats', days),
    queryFn: () => api<OrderStats>('/admin/orders/stats', { query: { days } }),
    placeholderData: keepPreviousData,
    refetchInterval: 30_000,
  });
  const payments = useQuery({
    queryKey: keys.admin('payment-stats', days),
    queryFn: () => api<PaymentStats>('/admin/payments/stats', { query: { days } }),
    placeholderData: keepPreviousData,
  });
  const inventory = useQuery({
    queryKey: keys.admin('inventory-summary'),
    queryFn: () => api<InventorySummary>('/admin/inventory/summary'),
  });
  const customers = useQuery({
    queryKey: keys.admin('customer-stats'),
    queryFn: () => api<CustomerStats>('/admin/customers/stats'),
  });

  const o = orders.data;
  return (
    <div>
      <AdminHeader
        title="Overview"
        description="Every figure comes from the order, payment, product and account databases."
        actions={<Segmented label="Period" value={days} options={PERIODS} onChange={setDays} />}
      />

      {orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      ) : (
        <>
          <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
            {o ? (
              <>
                <Stat
                  label="Revenue"
                  value={formatINRCompact(o.totals.revenue)}
                  hint={`${formatINR(o.totals.revenue)} from confirmed, shipped and delivered orders`}
                />
                <Stat
                  label="Orders placed"
                  value={formatNumber(o.totals.orders)}
                  hint={`All statuses, last ${days} days`}
                />
                <Stat label="Average order value" value={formatINR(o.totals.avgOrderValue)} />
                <Stat label="Items sold" value={formatNumber(o.totals.itemsSold)} />
              </>
            ) : (
              Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)
            )}
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-[1.6fr_1fr]">
            <Card className="p-6">
              {o ? (
                <BarChart
                  title="Daily revenue"
                  valueLabel="Revenue"
                  data={o.daily.map((d) => ({
                    key: d.date,
                    label: formatDayKey(d.date),
                    value: d.revenue,
                    detail: `${d.orders} ${d.orders === 1 ? 'order' : 'orders'}`,
                  }))}
                  formatValue={formatINR}
                  formatAxis={formatINRCompact}
                />
              ) : (
                <Skeleton className="h-64" />
              )}
            </Card>
            <Card className="p-6">
              <h2 className="mb-4 text-sm font-semibold text-ink">Orders by status</h2>
              {o ? (
                <HBarList
                  rows={ORDER_STATUSES.filter(
                    (s) => o.byStatus[s] > 0 || ['CONFIRMED', 'SHIPPED', 'DELIVERED'].includes(s),
                  ).map((s) => ({
                    key: s,
                    label: ORDER_STATUS_LABELS[s],
                    value: o.byStatus[s],
                    sub: o.totals.orders ? formatPercent(o.byStatus[s] / o.totals.orders, 0) : undefined,
                  }))}
                  formatValue={formatNumber}
                  icon={(k) => {
                    const Icon = ORDER_STATUS_STYLE[k as keyof typeof ORDER_STATUS_STYLE].icon;
                    return <Icon className="size-3.5 text-chart-text-2" aria-hidden />;
                  }}
                />
              ) : (
                <Skeleton className="h-48" />
              )}
            </Card>
          </div>

          <div className="mt-6 grid gap-6 xl:grid-cols-2">
            <Card className="p-6">
              <h2 className="mb-4 text-sm font-semibold text-ink">Top products by units</h2>
              {!o ? (
                <Skeleton className="h-40" />
              ) : o.topProducts.length ? (
                <HBarList
                  rows={o.topProducts.map((p) => ({
                    key: p.productId,
                    label: p.name,
                    value: p.quantity,
                    sub: formatINRCompact(p.revenue),
                  }))}
                  formatValue={(v) => `${formatNumber(v)} units`}
                />
              ) : (
                <p className="text-sm text-muted">No sales in this period.</p>
              )}
            </Card>
            <Card className="p-6">
              <div className="mb-3 flex items-center justify-between">
                <h2 className="text-sm font-semibold text-ink">Latest orders</h2>
                <Link to="/admin/orders" className="text-[13px] font-medium text-accent hover:underline">
                  All orders
                </Link>
              </div>
              {!o ? (
                <Skeleton className="h-40" />
              ) : o.recent.length ? (
                <ul className="divide-y divide-line">
                  {o.recent.map((r) => (
                    <li key={r.id}>
                      <Link
                        to={`/admin/orders/${r.id}`}
                        className="flex items-center gap-3 py-2.5 text-[13px] hover:bg-sand/40"
                      >
                        <span className="font-mono text-ink">{r.orderNumber}</span>
                        <span className="min-w-0 flex-1 truncate text-muted">{r.customer.name}</span>
                        <OrderStatusBadge status={r.status} />
                        <span className="tabular w-20 text-right font-medium">
                          {formatINR(r.totals.total)}
                        </span>
                        <span className="hidden w-20 text-right text-subtle sm:block">
                          {relativeTime(r.createdAt)}
                        </span>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted">No orders yet.</p>
              )}
            </Card>
          </div>
        </>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-3">
        <Card className="p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Inventory</h2>
            <Link to="/admin/inventory" className="text-[13px] font-medium text-accent hover:underline">
              Manage
            </Link>
          </div>
          {inventory.isError ? (
            <p className="text-sm text-bad">Inventory summary unavailable.</p>
          ) : !inventory.data ? (
            <Skeleton className="h-32" />
          ) : (
            <dl className="tabular grid grid-cols-2 gap-4 text-sm">
              <div>
                <dt className="text-muted">Active products</dt>
                <dd className="text-lg font-semibold">{formatNumber(inventory.data.activeProducts)}</dd>
              </div>
              <div>
                <dt className="text-muted">Units in stock</dt>
                <dd className="text-lg font-semibold">{formatNumber(inventory.data.totalUnits)}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1 text-muted">
                  <AlertTriangle className="size-3.5 text-warn" aria-hidden /> Low stock
                </dt>
                <dd className="text-lg font-semibold">{inventory.data.lowStock}</dd>
              </div>
              <div>
                <dt className="flex items-center gap-1 text-muted">
                  <AlertTriangle className="size-3.5 text-bad" aria-hidden /> Out of stock
                </dt>
                <dd className="text-lg font-semibold">{inventory.data.outOfStock}</dd>
              </div>
              <div className="col-span-2 border-t border-line pt-3 text-[13px] text-muted">
                {formatNumber(inventory.data.reservedUnits)} units held by in-flight checkouts · stock value{' '}
                {formatINRCompact(inventory.data.inventoryValue)}
              </div>
            </dl>
          )}
        </Card>
        <Card className="p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Payments (simulated)</h2>
            <Link to="/admin/payments" className="text-[13px] font-medium text-accent hover:underline">
              Details
            </Link>
          </div>
          {payments.isError ? (
            <p className="text-sm text-bad">Payment stats unavailable.</p>
          ) : !payments.data ? (
            <Skeleton className="h-32" />
          ) : (
            <div className="tabular space-y-4 text-sm">
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <p className="text-muted">Captured</p>
                  <p className="text-lg font-semibold">{formatINRCompact(payments.data.capturedAmount)}</p>
                </div>
                <div>
                  <p className="text-muted">Failure rate</p>
                  <p className="text-lg font-semibold">{formatPercent(payments.data.failureRate)}</p>
                </div>
              </div>
              <HBarList
                rows={Object.entries(payments.data.byMethod).map(([m, v]) => ({
                  key: m,
                  label: PAYMENT_METHOD_LABELS[m as PaymentMethod] ?? m,
                  value: v.count,
                  sub: formatINRCompact(v.amount),
                }))}
                formatValue={(v) => `${formatNumber(v)} attempts`}
              />
            </div>
          )}
        </Card>
        <Card className="p-6">
          <div className="mb-4 flex items-center justify-between">
            <h2 className="text-sm font-semibold text-ink">Customers</h2>
            <Link to="/admin/customers" className="text-[13px] font-medium text-accent hover:underline">
              View
            </Link>
          </div>
          {customers.isError ? (
            <p className="text-sm text-bad">Customer stats unavailable.</p>
          ) : !customers.data ? (
            <Skeleton className="h-32" />
          ) : (
            <dl className="tabular grid grid-cols-3 gap-3 text-sm">
              <div>
                <dt className="text-muted">Total</dt>
                <dd className="text-lg font-semibold">{formatNumber(customers.data.total)}</dd>
              </div>
              <div>
                <dt className="text-muted">New, 7 d</dt>
                <dd className="text-lg font-semibold">{customers.data.newLast7d}</dd>
              </div>
              <div>
                <dt className="text-muted">New, 30 d</dt>
                <dd className="text-lg font-semibold">{customers.data.newLast30d}</dd>
              </div>
            </dl>
          )}
        </Card>
      </div>
    </div>
  );
}
