import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router';
import { PackageSearch, Search, SlidersHorizontal, X } from 'lucide-react';
import {
  PRODUCT_SORT_LABELS,
  PRODUCT_SORTS,
  type ProductListResponse,
  type ProductSort,
} from '@shopsphere/shared';
import { api } from '@/lib/api';
import { cn } from '@/lib/cn';
import { formatINR, pluralize } from '@/lib/format';
import { keys } from '@/lib/query';
import { useCategories } from '@/hooks/catalog';
import { ProductGrid, ProductGridSkeleton } from '@/components/product';
import {
  Button,
  Checkbox,
  Dialog,
  EmptyState,
  ErrorState,
  Input,
  PageHeader,
  Pagination,
  Select,
} from '@/components/ui';

type Mode = 'all' | 'search' | 'category';
const PAGE_SIZE = 24;

function useFilters() {
  const [params, setParams] = useSearchParams();
  const brands = (params.get('brand') ?? '').split(',').filter(Boolean);
  const filters = {
    q: params.get('q') ?? '',
    brands,
    minPrice: params.get('minPrice') ?? '',
    maxPrice: params.get('maxPrice') ?? '',
    inStock: params.get('inStock') === 'true',
    sort: (PRODUCT_SORTS as readonly string[]).includes(params.get('sort') ?? '')
      ? (params.get('sort') as ProductSort)
      : undefined,
    page: Math.max(1, Number(params.get('page')) || 1),
  };
  const update = (patch: Record<string, string | null>, keepPage = false) => {
    const next = new URLSearchParams(params);
    for (const [k, v] of Object.entries(patch)) {
      if (v === null || v === '') next.delete(k);
      else next.set(k, v);
    }
    if (!keepPage) next.delete('page');
    setParams(next);
  };
  return { filters, update, clear: () => setParams(filters.q ? { q: filters.q } : {}) };
}

function FilterPanel({
  data,
  filters,
  update,
}: {
  data: ProductListResponse | undefined;
  filters: ReturnType<typeof useFilters>['filters'];
  update: ReturnType<typeof useFilters>['update'];
}) {
  // Callers key this panel by the URL price range, so local inputs reset when it changes.
  const [min, setMin] = useState(filters.minPrice);
  const [max, setMax] = useState(filters.maxPrice);

  const facetBrands = data?.facets.brands ?? [];
  // Keep selected brands visible even when the current result set no longer contains them.
  const brandList = [
    ...facetBrands,
    ...filters.brands
      .filter((b) => !facetBrands.some((f) => f.name === b))
      .map((name) => ({ name, count: 0 })),
  ];
  const toggleBrand = (name: string, on: boolean) => {
    const next = on ? [...filters.brands, name] : filters.brands.filter((b) => b !== name);
    update({ brand: next.join(',') || null });
  };
  const applyPrice = (e: FormEvent) => {
    e.preventDefault();
    update({ minPrice: min.trim() || null, maxPrice: max.trim() || null });
  };
  const range = data?.facets.priceRange;

  return (
    <div className="space-y-8">
      <div>
        <p className="mb-3 text-sm font-semibold text-ink">Availability</p>
        <Checkbox
          label="In stock only"
          checked={filters.inStock}
          onChange={(v) => update({ inStock: v ? 'true' : null })}
        />
      </div>
      <form onSubmit={applyPrice}>
        <p className="mb-1 text-sm font-semibold text-ink">Price</p>
        {range && range.max > 0 ? (
          <p className="mb-3 text-xs text-subtle">
            {formatINR(range.min)} – {formatINR(range.max)} in these results
          </p>
        ) : null}
        <div className="flex items-center gap-2">
          <Input
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Min ₹"
            aria-label="Minimum price"
            value={min}
            onChange={(e) => setMin(e.target.value.replace(/\D/g, ''))}
            className="h-10"
          />
          <span className="text-subtle">–</span>
          <Input
            inputMode="numeric"
            pattern="[0-9]*"
            placeholder="Max ₹"
            aria-label="Maximum price"
            value={max}
            onChange={(e) => setMax(e.target.value.replace(/\D/g, ''))}
            className="h-10"
          />
        </div>
        <Button type="submit" variant="secondary" size="sm" className="mt-3 w-full">
          Apply price
        </Button>
      </form>
      {brandList.length ? (
        <div>
          <p className="mb-3 text-sm font-semibold text-ink">Brand</p>
          <div className="max-h-72 space-y-2.5 overflow-y-auto pr-1">
            {brandList.map((b) => (
              <Checkbox
                key={b.name}
                checked={filters.brands.includes(b.name)}
                onChange={(v) => toggleBrand(b.name, v)}
                label={
                  <span className="flex w-full justify-between gap-3">
                    <span>{b.name}</span>
                    <span className="tabular text-subtle">{b.count}</span>
                  </span>
                }
              />
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}

function SearchPrompt() {
  const navigate = useNavigate();
  const [q, setQ] = useState('');
  return (
    <div className="mx-auto max-w-xl py-10">
      <PageHeader title="Search" description="Find products by name, brand, category or what they are for." />
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          if (q.trim()) navigate(`/search?q=${encodeURIComponent(q.trim())}`);
        }}
        className="flex gap-2"
      >
        <Input
          autoFocus
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Try “headphones” or “cast iron”"
          aria-label="Search products"
          maxLength={100}
        />
        <Button type="submit" icon={Search}>
          Search
        </Button>
      </form>
    </div>
  );
}

export default function CatalogPage({ mode }: { mode: Mode }) {
  const { category: categorySlug } = useParams();
  const { filters, update, clear } = useFilters();
  const categories = useCategories();
  const [drawer, setDrawer] = useState(false);
  const category = categories.data?.items.find((c) => c.slug === categorySlug);

  const query = {
    q: mode === 'search' ? filters.q : undefined,
    category: mode === 'category' ? categorySlug : undefined,
    brand: filters.brands,
    minPrice: filters.minPrice,
    maxPrice: filters.maxPrice,
    inStock: filters.inStock ? 'true' : undefined,
    sort: filters.sort,
    page: filters.page,
    limit: PAGE_SIZE,
  };
  const enabled = mode !== 'search' || !!filters.q.trim();
  const list = useQuery({
    queryKey: keys.products(query),
    queryFn: () => api<ProductListResponse>('/products', { query }),
    placeholderData: keepPreviousData,
    enabled,
  });

  if (mode === 'search' && !filters.q.trim()) return <SearchPrompt />;

  const activeCount =
    filters.brands.length + (filters.minPrice || filters.maxPrice ? 1 : 0) + (filters.inStock ? 1 : 0);
  const data = list.data;
  const title =
    mode === 'search' ? (
      <>
        Results for <span className="italic">“{filters.q}”</span>
      </>
    ) : mode === 'category' ? (
      (category?.name ?? (categories.isLoading ? '…' : 'Category'))
    ) : (
      'All products'
    );
  const defaultSort: ProductSort = mode === 'search' ? 'relevance' : 'popular';

  return (
    <div>
      {mode === 'category' ? (
        <nav aria-label="Breadcrumb" className="mb-4 text-[13px] text-subtle">
          <Link to="/categories" className="hover:text-ink">
            Categories
          </Link>{' '}
          / <span className="text-ink-2">{category?.name ?? categorySlug}</span>
        </nav>
      ) : null}
      <PageHeader
        title={title}
        description={
          mode === 'category' && category
            ? category.description
            : data
              ? `${pluralize(data.total, 'product')}${data.searchMode === 'partial' ? ' · showing partial matches' : ''}`
              : undefined
        }
      />

      {mode === 'category' && categories.isSuccess && !category ? (
        <EmptyState
          icon={PackageSearch}
          title="Category not found"
          description="It may have been renamed or removed."
          action={<Button onClick={() => history.back()}>Go back</Button>}
        />
      ) : (
        <div className="grid gap-10 lg:grid-cols-[240px_1fr]">
          <aside className="hidden lg:block">
            <div className="sticky top-24">
              <FilterPanel
                key={`${filters.minPrice}-${filters.maxPrice}`}
                data={data}
                filters={filters}
                update={update}
              />
            </div>
          </aside>
          <div>
            <div className="mb-6 flex flex-wrap items-center gap-3">
              <Button
                variant="secondary"
                size="sm"
                icon={SlidersHorizontal}
                className="lg:hidden"
                onClick={() => setDrawer(true)}
              >
                Filters{activeCount ? ` (${activeCount})` : ''}
              </Button>
              {filters.brands.map((b) => (
                <button
                  key={b}
                  type="button"
                  onClick={() => update({ brand: filters.brands.filter((x) => x !== b).join(',') || null })}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-[13px] text-ink-2 hover:border-ink/30"
                >
                  {b} <X className="size-3.5" aria-label={`Remove ${b}`} />
                </button>
              ))}
              {filters.minPrice || filters.maxPrice ? (
                <button
                  type="button"
                  onClick={() => update({ minPrice: null, maxPrice: null })}
                  className="inline-flex items-center gap-1 rounded-full border border-line bg-surface px-3 py-1 text-[13px] text-ink-2 hover:border-ink/30"
                >
                  {filters.minPrice ? formatINR(Number(filters.minPrice)) : '₹0'} –{' '}
                  {filters.maxPrice ? formatINR(Number(filters.maxPrice)) : 'any'}
                  <X className="size-3.5" aria-label="Remove price filter" />
                </button>
              ) : null}
              {activeCount ? (
                <button
                  type="button"
                  onClick={clear}
                  className="text-[13px] font-medium text-accent hover:underline"
                >
                  Clear all
                </button>
              ) : null}
              <label className="ml-auto flex items-center gap-2 text-[13px] text-muted">
                Sort
                <Select
                  value={filters.sort ?? defaultSort}
                  onChange={(e) => update({ sort: e.target.value === defaultSort ? null : e.target.value })}
                  className="h-9 w-auto rounded-full py-0 text-[13px]"
                >
                  {PRODUCT_SORTS.filter((s) => mode === 'search' || s !== 'relevance').map((s) => (
                    <option key={s} value={s}>
                      {PRODUCT_SORT_LABELS[s]}
                    </option>
                  ))}
                </Select>
              </label>
            </div>

            <div
              className={cn(
                'transition-opacity',
                list.isFetching && list.isPlaceholderData ? 'opacity-60' : 'opacity-100',
              )}
            >
              {list.isError ? (
                <ErrorState error={list.error} onRetry={() => void list.refetch()} />
              ) : !data ? (
                <ProductGridSkeleton count={8} className="md:grid-cols-3 xl:grid-cols-3" />
              ) : data.items.length === 0 ? (
                <EmptyState
                  icon={PackageSearch}
                  title={
                    mode === 'search' ? 'No products match your search' : 'No products match these filters'
                  }
                  description={
                    activeCount
                      ? 'Try removing a filter or widening the price range.'
                      : mode === 'search'
                        ? 'Check the spelling or try a more general word.'
                        : undefined
                  }
                  action={activeCount ? <Button onClick={clear}>Clear filters</Button> : undefined}
                />
              ) : (
                <ProductGrid products={data.items} className="md:grid-cols-3 xl:grid-cols-3" />
              )}
            </div>
            {data ? (
              <Pagination
                page={data.page}
                totalPages={data.totalPages}
                onPage={(p) => update({ page: String(p) }, true)}
              />
            ) : null}
          </div>
        </div>
      )}

      <Dialog open={drawer} onClose={() => setDrawer(false)} title="Filters">
        <FilterPanel
          key={`${filters.minPrice}-${filters.maxPrice}`}
          data={data}
          filters={filters}
          update={update}
        />
        <Button className="mt-8 w-full" onClick={() => setDrawer(false)}>
          Show {data ? pluralize(data.total, 'product') : 'products'}
        </Button>
      </Dialog>
    </div>
  );
}
