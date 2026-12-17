import { useState } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Minus, Plus } from 'lucide-react';
import { toast } from 'sonner';
import {
  LOW_STOCK_THRESHOLD,
  type AdminProduct,
  type InventorySummary,
  type Paginated,
} from '@shopsphere/shared';
import { api, errorMessage } from '@/lib/api';
import { formatINRCompact, formatNumber } from '@/lib/format';
import { keys } from '@/lib/query';
import { useCategories } from '@/hooks/catalog';
import { HBarList } from '@/components/charts';
import { ProductImage } from '@/components/product';
import { Badge, Button, Card, ErrorState, Input, Pagination, Skeleton, Stat } from '@/components/ui';
import { AdminHeader, EmptyRow, Segmented, Table, TableSkeletonRows, td, th } from './common';

function StockEditor({ product }: { product: AdminProduct }) {
  const qc = useQueryClient();
  const [value, setValue] = useState(String(product.stock));
  const adjust = useMutation({
    mutationFn: (body: { stock: number } | { delta: number }) =>
      api<AdminProduct>(`/admin/products/${product.id}/inventory`, { method: 'PATCH', body }),
    onSuccess: (p) => {
      setValue(String(p.stock));
      void qc.invalidateQueries({ queryKey: ['admin'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      toast.success(`${p.name}: ${p.stock} in stock`);
    },
    onError: (err) => {
      setValue(String(product.stock));
      toast.error(errorMessage(err));
    },
  });
  const dirty = value !== String(product.stock);
  return (
    <div className="flex items-center justify-end gap-1">
      <Button
        variant="ghost"
        size="sm"
        icon={Minus}
        aria-label="Remove one unit"
        disabled={adjust.isPending || product.stock <= 0}
        onClick={() => adjust.mutate({ delta: -1 })}
      />
      <Input
        aria-label={`Stock for ${product.name}`}
        inputMode="numeric"
        value={value}
        onChange={(e) => setValue(e.target.value.replace(/\D/g, ''))}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && dirty && value !== '') adjust.mutate({ stock: Number(value) });
        }}
        className="tabular h-8 w-20 rounded-lg px-2 text-right"
      />
      <Button
        variant="ghost"
        size="sm"
        icon={Plus}
        aria-label="Add one unit"
        disabled={adjust.isPending}
        onClick={() => adjust.mutate({ delta: 1 })}
      />
      <Button
        size="sm"
        variant="secondary"
        disabled={!dirty || value === '' || adjust.isPending}
        onClick={() => adjust.mutate({ stock: Number(value) })}
      >
        Set
      </Button>
    </div>
  );
}

export default function AdminInventory() {
  const categories = useCategories();
  const [stock, setStock] = useState<'all' | 'low' | 'out'>('low');
  const [page, setPage] = useState(1);
  const summary = useQuery({
    queryKey: keys.admin('inventory-summary'),
    queryFn: () => api<InventorySummary>('/admin/inventory/summary'),
  });
  const query = { stock, status: 'active', page, limit: 25 };
  const list = useQuery({
    queryKey: keys.admin('products', query),
    queryFn: () => api<Paginated<AdminProduct>>('/admin/products', { query }),
    placeholderData: keepPreviousData,
  });
  const catName = (slug: string) => categories.data?.items.find((c) => c.slug === slug)?.name ?? slug;
  const s = summary.data;

  return (
    <div>
      <AdminHeader
        title="Inventory"
        description={`Low stock means ${LOW_STOCK_THRESHOLD} units or fewer. Held units belong to checkouts in progress.`}
      />
      {summary.isError ? (
        <ErrorState error={summary.error} onRetry={() => void summary.refetch()} />
      ) : (
        <div className="grid grid-cols-2 gap-4 xl:grid-cols-4">
          {s ? (
            <>
              <Stat
                label="Units in stock"
                value={formatNumber(s.totalUnits)}
                hint={`${formatNumber(s.reservedUnits)} held by checkouts`}
              />
              <Stat
                label="Stock value"
                value={formatINRCompact(s.inventoryValue)}
                hint="At current selling prices"
              />
              <Stat label="Low stock" value={s.lowStock} hint="Active products" />
              <Stat label="Out of stock" value={s.outOfStock} hint="Active products" />
            </>
          ) : (
            Array.from({ length: 4 }, (_, i) => <Skeleton key={i} className="h-28 rounded-2xl" />)
          )}
        </div>
      )}

      <div className="mt-6 grid gap-6 xl:grid-cols-[1fr_320px]">
        <div>
          <div className="mb-4">
            <Segmented
              label="Stock filter"
              value={stock}
              options={[
                { value: 'low', label: 'Low stock' },
                { value: 'out', label: 'Out of stock' },
                { value: 'all', label: 'All active' },
              ]}
              onChange={(v) => (setStock(v), setPage(1))}
            />
          </div>
          {list.isError ? (
            <ErrorState error={list.error} onRetry={() => void list.refetch()} />
          ) : (
            <Table
              head={
                <tr>
                  <th className={th}>Product</th>
                  <th className={th}>Category</th>
                  <th className={`${th} text-right`}>Held</th>
                  <th className={`${th} text-right`}>Stock</th>
                </tr>
              }
            >
              {!list.data ? (
                <TableSkeletonRows cols={4} />
              ) : !list.data.items.length ? (
                <EmptyRow cols={4}>
                  {stock === 'out'
                    ? 'Nothing is out of stock.'
                    : stock === 'low'
                      ? 'Nothing is running low.'
                      : 'No active products.'}
                </EmptyRow>
              ) : (
                list.data.items.map((p) => (
                  <tr key={p.id}>
                    <td className={td}>
                      <div className="flex items-center gap-3">
                        <div className="size-9 shrink-0 overflow-hidden rounded-lg bg-sand">
                          <ProductImage image={p.image} width={72} />
                        </div>
                        <div className="min-w-0">
                          <p className="max-w-56 truncate font-medium text-ink">{p.name}</p>
                          {p.stock === 0 ? (
                            <Badge tone="bad">Out of stock</Badge>
                          ) : p.stock <= LOW_STOCK_THRESHOLD ? (
                            <Badge tone="warn">Low</Badge>
                          ) : null}
                        </div>
                      </div>
                    </td>
                    <td className={`${td} text-ink-2`}>{catName(p.category)}</td>
                    <td className={`${td} text-right text-muted`}>{p.reserved}</td>
                    <td className={td}>
                      <StockEditor key={`${p.id}-${p.stock}`} product={p} />
                    </td>
                  </tr>
                ))
              )}
            </Table>
          )}
          {list.data ? (
            <Pagination page={list.data.page} totalPages={list.data.totalPages} onPage={setPage} />
          ) : null}
        </div>
        <Card className="h-fit p-6">
          <h2 className="mb-4 text-sm font-semibold text-ink">Stock value by category</h2>
          {s ? (
            <HBarList
              rows={s.byCategory.map((c) => ({
                key: c.category,
                label: catName(c.category),
                value: c.value,
                sub: `${formatNumber(c.units)} units`,
              }))}
              formatValue={formatINRCompact}
            />
          ) : (
            <Skeleton className="h-64" />
          )}
        </Card>
      </div>
    </div>
  );
}
