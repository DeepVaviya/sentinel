import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useSearchParams } from 'react-router';
import { ChevronRight, Package } from 'lucide-react';
import {
  ORDER_STATUS_LABELS,
  ORDER_STATUSES,
  type Order,
  type OrderStatus,
  type Paginated,
} from '@shopsphere/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatDate, formatINR } from '@/lib/format';
import { keys } from '@/lib/query';
import { ProductImage } from '@/components/product';
import {
  ButtonLink,
  EmptyState,
  ErrorState,
  OrderStatusBadge,
  PageHeader,
  Pagination,
  Skeleton,
} from '@/components/ui';

const FILTERS: (OrderStatus | '')[] = [
  '',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'PAYMENT_FAILED',
  'CANCELLED',
];

export default function OrdersPage() {
  const [params, setParams] = useSearchParams();
  const status = (ORDER_STATUSES as readonly string[]).includes(params.get('status') ?? '')
    ? (params.get('status') as OrderStatus)
    : '';
  const page = Math.max(1, Number(params.get('page')) || 1);
  const query = { status, page, limit: 10 };
  const orders = useQuery({
    queryKey: keys.orders(query),
    queryFn: () => api<Paginated<Order>>('/orders', { query }),
    placeholderData: keepPreviousData,
  });

  return (
    <div>
      <PageHeader
        title="Your orders"
        description={
          orders.data
            ? `${orders.data.total} ${status ? ORDER_STATUS_LABELS[status].toLowerCase() : 'in total'}`
            : undefined
        }
      />
      <div className="mb-6 flex gap-2 overflow-x-auto pb-1">
        {FILTERS.map((s) => (
          <button
            key={s || 'all'}
            type="button"
            onClick={() => setParams(s ? { status: s } : {})}
            className={cn(
              'rounded-full border px-4 py-1.5 text-[13px] whitespace-nowrap transition',
              status === s
                ? 'border-ink bg-ink text-paper'
                : 'border-line-strong bg-surface text-ink-2 hover:border-ink/40',
            )}
          >
            {s ? ORDER_STATUS_LABELS[s] : 'All'}
          </button>
        ))}
      </div>
      {orders.isError ? (
        <ErrorState error={orders.error} onRetry={() => void orders.refetch()} />
      ) : !orders.data ? (
        <div className="space-y-4">
          {Array.from({ length: 3 }, (_, i) => (
            <Skeleton key={i} className="h-28" />
          ))}
        </div>
      ) : !orders.data.items.length ? (
        <EmptyState
          icon={Package}
          title={status ? `No ${ORDER_STATUS_LABELS[status].toLowerCase()} orders` : 'No orders yet'}
          description={status ? undefined : 'When you place an order it will appear here.'}
          action={<ButtonLink to="/products">Start shopping</ButtonLink>}
        />
      ) : (
        <ul className="space-y-4">
          {orders.data.items.map((o) => (
            <li key={o.id}>
              <Link
                to={`/orders/${o.id}`}
                className="group flex flex-col gap-4 rounded-2xl border border-line bg-surface p-5 shadow-card transition hover:border-line-strong hover:shadow-lift sm:flex-row sm:items-center"
              >
                <div className="flex -space-x-3">
                  {o.items.slice(0, 3).map((it) => (
                    <div
                      key={it.productId}
                      className="size-14 overflow-hidden rounded-xl border-2 border-surface bg-sand"
                    >
                      <ProductImage image={it.image} width={120} />
                    </div>
                  ))}
                </div>
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono text-sm text-ink">{o.orderNumber}</span>
                    <OrderStatusBadge status={o.status} />
                  </div>
                  <p className="mt-1 truncate text-[13px] text-muted">
                    {formatDate(o.createdAt)} · {o.items.map((i) => i.name).join(', ')}
                  </p>
                </div>
                <div className="flex items-center justify-between gap-3 sm:justify-end">
                  <span className="tabular font-semibold text-ink">{formatINR(o.totals.total)}</span>
                  <ChevronRight className="size-5 text-subtle transition group-hover:translate-x-0.5 group-hover:text-ink" />
                </div>
              </Link>
            </li>
          ))}
        </ul>
      )}
      {orders.data ? (
        <Pagination
          page={orders.data.page}
          totalPages={orders.data.totalPages}
          onPage={(p) => setParams({ ...(status ? { status } : {}), page: String(p) })}
        />
      ) : null}
    </div>
  );
}
