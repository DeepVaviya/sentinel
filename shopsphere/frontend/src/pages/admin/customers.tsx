import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Search } from 'lucide-react';
import type { AdminCustomer, CustomerOrderSummary, CustomerStats, Paginated } from '@shopsphere/shared';
import { api } from '@/lib/api';
import { formatDate, formatDayKey, formatINR, formatNumber, relativeTime } from '@/lib/format';
import { keys } from '@/lib/query';
import { BarChart } from '@/components/charts';
import { Card, ErrorState, Input, Pagination, Skeleton, Stat } from '@/components/ui';
import { AdminHeader, EmptyRow, Table, TableSkeletonRows, td, th } from './common';

export default function AdminCustomers() {
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const stats = useQuery({
    queryKey: keys.admin('customer-stats'),
    queryFn: () => api<CustomerStats>('/admin/customers/stats'),
  });
  const query = { q: search, page, limit: 20 };
  const list = useQuery({
    queryKey: keys.admin('customers', query),
    queryFn: () => api<Paginated<AdminCustomer>>('/admin/customers', { query }),
    placeholderData: keepPreviousData,
  });
  const ids = list.data?.items.map((c) => c.id) ?? [];
  // Order totals live in the order service; it summarises just the customers on this page.
  const summary = useQuery({
    queryKey: keys.admin('customer-summary', ids),
    queryFn: () =>
      api<{ items: CustomerOrderSummary[] }>('/admin/customers/summary', {
        method: 'POST',
        body: { userIds: ids },
      }),
    enabled: ids.length > 0,
  });
  const byUser = new Map(summary.data?.items.map((s) => [s.userId, s]));

  return (
    <div>
      <AdminHeader title="Customers" />
      <div className="grid gap-4 sm:grid-cols-3">
        {stats.data ? (
          <>
            <Stat label="Customers" value={formatNumber(stats.data.total)} />
            <Stat label="New in 7 days" value={stats.data.newLast7d} />
            <Stat label="New in 30 days" value={stats.data.newLast30d} />
          </>
        ) : stats.isError ? (
          <ErrorState error={stats.error} className="sm:col-span-3" />
        ) : (
          Array.from({ length: 3 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)
        )}
      </div>
      {stats.data ? (
        <Card className="mt-6 p-6">
          <BarChart
            title="Sign-ups per day, last 30 days"
            valueLabel="Sign-ups"
            data={stats.data.signupsByDay.map((d) => ({
              key: d.date,
              label: formatDayKey(d.date),
              value: d.count,
            }))}
            formatValue={(v) => formatNumber(Math.round(v))}
            height={160}
            emptyText="No sign-ups in the last 30 days"
          />
        </Card>
      ) : null}

      <form
        className="relative mt-6 mb-4 max-w-md"
        onSubmit={(e) => {
          e.preventDefault();
          setSearch(q.trim());
          setPage(1);
        }}
      >
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-subtle" />
        <Input
          type="search"
          placeholder="Name or email, then Enter"
          aria-label="Search customers"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          className="h-10 pl-9"
        />
      </form>
      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          head={
            <tr>
              <th className={th}>Customer</th>
              <th className={th}>Joined</th>
              <th className={th}>Last sign-in</th>
              <th className={`${th} text-right`}>Orders</th>
              <th className={`${th} text-right`}>Spent</th>
              <th className={th}>Last order</th>
            </tr>
          }
        >
          {!list.data ? (
            <TableSkeletonRows cols={6} />
          ) : !list.data.items.length ? (
            <EmptyRow cols={6}>No customers match.</EmptyRow>
          ) : (
            list.data.items.map((c) => {
              const s = byUser.get(c.id);
              return (
                <tr key={c.id}>
                  <td className={td}>
                    <p className="font-medium text-ink">{c.name}</p>
                    <p className="text-xs text-subtle">{c.email}</p>
                  </td>
                  <td className={`${td} text-ink-2`}>{formatDate(c.createdAt)}</td>
                  <td className={`${td} text-ink-2`}>
                    {c.lastLoginAt ? relativeTime(c.lastLoginAt) : 'Never'}
                  </td>
                  <td className={`${td} text-right`}>{s ? s.orders : summary.isError ? '?' : '…'}</td>
                  <td className={`${td} text-right`}>
                    {s ? formatINR(s.spent) : summary.isError ? '?' : '…'}
                  </td>
                  <td className={`${td} text-ink-2`}>
                    {s?.lastOrderAt ? formatDate(s.lastOrderAt) : s ? '—' : ''}
                  </td>
                </tr>
              );
            })
          )}
        </Table>
      )}
      {summary.isError ? (
        <p className="mt-2 text-xs text-bad">Order totals are unavailable (order service unreachable).</p>
      ) : null}
      {list.data ? (
        <Pagination page={list.data.page} totalPages={list.data.totalPages} onPage={setPage} />
      ) : null}
    </div>
  );
}
