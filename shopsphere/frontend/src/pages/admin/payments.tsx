import { useState } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import {
  PAYMENT_METHOD_LABELS,
  PAYMENT_METHODS,
  PAYMENT_STATUS_LABELS,
  PAYMENT_STATUSES,
  type Paginated,
  type Payment,
  type PaymentMethod,
  type PaymentStats,
  type PaymentStatus,
} from '@shopsphere/shared';
import { api } from '@/lib/api';
import { formatDateTime, formatINR, formatINRCompact, formatNumber, formatPercent } from '@/lib/format';
import { keys } from '@/lib/query';
import { HBarList } from '@/components/charts';
import {
  Card,
  ErrorState,
  Pagination,
  PaymentStatusBadge,
  Select,
  SimulatedBadge,
  Skeleton,
  Stat,
} from '@/components/ui';
import { AdminHeader, EmptyRow, Segmented, Table, TableSkeletonRows, td, th } from './common';

export default function AdminPayments() {
  const [days, setDays] = useState(30);
  const [status, setStatus] = useState<PaymentStatus | ''>('');
  const [method, setMethod] = useState<PaymentMethod | ''>('');
  const [page, setPage] = useState(1);
  const stats = useQuery({
    queryKey: keys.admin('payment-stats', days),
    queryFn: () => api<PaymentStats>('/admin/payments/stats', { query: { days } }),
    placeholderData: keepPreviousData,
  });
  const query = { status, method, page, limit: 20 };
  const list = useQuery({
    queryKey: keys.admin('payments', query),
    queryFn: () => api<Paginated<Payment>>('/admin/payments', { query }),
    placeholderData: keepPreviousData,
  });
  const s = stats.data;

  return (
    <div>
      <AdminHeader
        title="Payments"
        description={
          <span className="inline-flex flex-wrap items-center gap-2">
            Every record comes from the simulated gateway. <SimulatedBadge />
          </span>
        }
        actions={
          <Segmented
            label="Period"
            value={days}
            onChange={setDays}
            options={[
              { value: 7, label: '7 days' },
              { value: 30, label: '30 days' },
              { value: 90, label: '90 days' },
            ]}
          />
        }
      />
      {stats.isError ? (
        <ErrorState error={stats.error} onRetry={() => void stats.refetch()} />
      ) : (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {s ? (
            <>
              <Stat
                label="Captured"
                value={formatINRCompact(s.capturedAmount)}
                hint="Paid, collected or later refunded"
              />
              <Stat label="Refunded" value={formatINRCompact(s.refundedAmount)} />
              <Stat label="Attempts" value={formatNumber(s.attempts)} />
              <Stat label="Failure rate" value={formatPercent(s.failureRate)} hint="Declined or timed out" />
            </>
          ) : (
            Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)
          )}
        </div>
      )}
      {s ? (
        <div className="mt-6 grid gap-6 md:grid-cols-2">
          <Card className="p-6">
            <h2 className="mb-4 text-sm font-semibold text-ink">Attempts by status</h2>
            <HBarList
              rows={PAYMENT_STATUSES.filter((k) => s.byStatus[k]).map((k) => ({
                key: k,
                label: PAYMENT_STATUS_LABELS[k],
                value: s.byStatus[k] ?? 0,
                sub: s.attempts ? formatPercent((s.byStatus[k] ?? 0) / s.attempts, 0) : undefined,
              }))}
              formatValue={formatNumber}
            />
          </Card>
          <Card className="p-6">
            <h2 className="mb-4 text-sm font-semibold text-ink">Attempts by method</h2>
            <HBarList
              rows={PAYMENT_METHODS.filter((m) => s.byMethod[m]).map((m) => ({
                key: m,
                label: PAYMENT_METHOD_LABELS[m],
                value: s.byMethod[m]?.count ?? 0,
                sub: `${formatINRCompact(s.byMethod[m]?.amount ?? 0)} captured`,
              }))}
              formatValue={formatNumber}
            />
          </Card>
        </div>
      ) : null}

      <div className="mt-6 mb-4 flex flex-wrap gap-2">
        <Select
          aria-label="Payment status"
          value={status}
          onChange={(e) => (setStatus(e.target.value as PaymentStatus | ''), setPage(1))}
          className="h-10 w-auto"
        >
          <option value="">All statuses</option>
          {PAYMENT_STATUSES.map((k) => (
            <option key={k} value={k}>
              {PAYMENT_STATUS_LABELS[k]}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Payment method"
          value={method}
          onChange={(e) => (setMethod(e.target.value as PaymentMethod | ''), setPage(1))}
          className="h-10 w-auto"
        >
          <option value="">All methods</option>
          {PAYMENT_METHODS.map((m) => (
            <option key={m} value={m}>
              {PAYMENT_METHOD_LABELS[m]}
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
              <th className={th}>Reference</th>
              <th className={th}>Order</th>
              <th className={th}>Method</th>
              <th className={th}>Status</th>
              <th className={`${th} text-right`}>Amount</th>
              <th className={`${th} text-right`}>Gateway time</th>
              <th className={th}>Created</th>
            </tr>
          }
        >
          {!list.data ? (
            <TableSkeletonRows cols={7} />
          ) : !list.data.items.length ? (
            <EmptyRow cols={7}>No payments match.</EmptyRow>
          ) : (
            list.data.items.map((p) => (
              <tr key={p.id}>
                <td className={`${td} font-mono text-xs`}>{p.paymentRef}</td>
                <td className={td}>
                  <Link to={`/admin/orders/${p.orderId}`} className="font-mono hover:underline">
                    {p.orderNumber}
                  </Link>
                  <span className="text-xs text-subtle"> #{p.attempt}</span>
                </td>
                <td className={td}>{PAYMENT_METHOD_LABELS[p.method]}</td>
                <td className={td}>
                  <PaymentStatusBadge status={p.status} />
                  {p.failureReason ? (
                    <p className="mt-1 max-w-48 truncate text-xs text-bad">{p.failureReason}</p>
                  ) : null}
                </td>
                <td className={`${td} text-right`}>
                  {formatINR(p.amount)}
                  {p.refundedAmount ? (
                    <p className="text-xs text-info">−{formatINR(p.refundedAmount)} refunded</p>
                  ) : null}
                </td>
                <td className={`${td} text-right text-ink-2`}>
                  {p.processingMs !== null ? `${formatNumber(p.processingMs)} ms` : '—'}
                </td>
                <td className={`${td} whitespace-nowrap text-ink-2`}>{formatDateTime(p.createdAt)}</td>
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
