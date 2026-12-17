import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Search } from 'lucide-react';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  PAYMENT_METHOD_LABELS,
  type Order,
  type OrderStatus,
  type Paginated,
} from '@shopsphere/shared';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, formatNumber } from '@/lib/format';
import { keys } from '@/lib/query';
import { ErrorState, Input, OrderStatusBadge, Pagination, PaymentStatusBadge, Select } from '@/components/ui';
import { AdminHeader, EmptyRow, Table, TableSkeletonRows, td, th } from './common';

export default function AdminOrders() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [status, setStatus] = useState<OrderStatus | ''>('');
  const [page, setPage] = useState(1);
  const query = { q: search, status, page, limit: 20 };
  const list = useQuery({
    queryKey: keys.admin('orders', query),
    queryFn: () => api<Paginated<Order>>('/admin/orders', { query }),
    placeholderData: keepPreviousData,
    refetchInterval: 20_000,
  });

  return (
    <div>
      <AdminHeader
        title="Orders"
        description={list.data ? `${formatNumber(list.data.total)} orders` : undefined}
      />
      <div className="mb-4 flex flex-wrap gap-2">
        <form
          className="relative min-w-56 flex-1"
          onSubmit={(e) => {
            e.preventDefault();
            setSearch(q.trim());
            setPage(1);
          }}
        >
          <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
          <Input
            type="search"
            placeholder="Order number or customer name, then Enter"
            aria-label="Search orders"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-10 pl-9"
          />
        </form>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => (setStatus(e.target.value as OrderStatus | ''), setPage(1))}
          className="h-10 w-auto"
        >
          <option value="">All statuses</option>
          {ORDER_STATUSES.map((s) => (
            <option key={s} value={s}>
              {ORDER_STATUS_LABELS[s]}
            </option>
          ))}
        </Select>
      </div>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          head={
            <tr>
              <th className={th}>Order</th>
              <th className={th}>Customer</th>
              <th className={th}>Placed</th>
              <th className={th}>Status</th>
              <th className={th}>Payment</th>
              <th className={`${th} text-right`}>Total</th>
            </tr>
          }
        >
          {!list.data ? (
            <TableSkeletonRows cols={6} />
          ) : !list.data.items.length ? (
            <EmptyRow cols={6}>No orders match.</EmptyRow>
          ) : (
            list.data.items.map((o) => (
              <tr key={o.id} className="hover:bg-sand/40">
                <td className={td}>
                  <Link
                    to={`/admin/orders/${o.id}`}
                    className="font-mono font-medium text-ink hover:underline"
                  >
                    {o.orderNumber}
                  </Link>
                  <p className="text-xs text-subtle">{o.totals.itemCount} items</p>
                </td>
                <td className={td}>
                  <p className="text-ink">{o.customer.name}</p>
                  <p className="text-xs text-subtle">{o.customer.email}</p>
                </td>
                <td className={`${td} whitespace-nowrap text-ink-2`}>{formatDateTime(o.createdAt)}</td>
                <td className={td}>
                  <OrderStatusBadge status={o.status} />
                </td>
                <td className={td}>
                  <div className="flex flex-col items-start gap-1">
                    {o.payment.status ? (
                      <PaymentStatusBadge status={o.payment.status} />
                    ) : (
                      <span className="text-subtle">—</span>
                    )}
                    <span className="text-xs text-subtle">{PAYMENT_METHOD_LABELS[o.payment.method]}</span>
                  </div>
                </td>
                <td className={`${td} text-right font-medium`}>{formatINR(o.totals.total)}</td>
              </tr>
            ))
          )}
        </Table>
      )}
      {list.data ? (
        <Pagination page={list.data.page} totalPages={list.data.totalPages} onPage={setPage} />
      ) : null}
    </div>
  );
}
