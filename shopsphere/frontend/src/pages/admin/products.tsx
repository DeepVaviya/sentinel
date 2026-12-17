import { useState, type FormEvent } from 'react';
import { keepPreviousData, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router';
import { Archive, ExternalLink, Pencil, Plus, RotateCcw, Search } from 'lucide-react';
import { toast } from 'sonner';
import {
  productInputSchema,
  productUpdateSchema,
  type AdminProduct,
  type Paginated,
} from '@shopsphere/shared';
import { api, ApiError, errorMessage } from '@/lib/api';
import { formatINR, formatNumber } from '@/lib/format';
import { keys } from '@/lib/query';
import { useCategories } from '@/hooks/catalog';
import { ProductImage } from '@/components/product';
import {
  Badge,
  Button,
  Checkbox,
  Dialog,
  ErrorState,
  Field,
  Input,
  Pagination,
  Select,
  Textarea,
} from '@/components/ui';
import { AdminHeader, EmptyRow, Table, TableSkeletonRows, td, th } from './common';

interface Draft {
  name: string;
  brand: string;
  category: string;
  price: string;
  mrp: string;
  stock: string;
  description: string;
  highlights: string;
  tags: string;
  images: string;
  active: boolean;
  featured: boolean;
}

function toDraft(p?: AdminProduct): Draft {
  return {
    name: p?.name ?? '',
    brand: p?.brand ?? '',
    category: p?.category ?? '',
    price: p ? String(p.price) : '',
    mrp: p ? String(p.mrp) : '',
    stock: p ? String(p.stock) : '0',
    description: p?.description ?? '',
    highlights: p?.highlights.join('\n') ?? '',
    tags: p?.tags.join(', ') ?? '',
    images: p?.images.map((i) => i.url).join('\n') ?? '',
    active: p?.active ?? true,
    featured: p?.featured ?? false,
  };
}

function lines(v: string) {
  return v
    .split('\n')
    .map((s) => s.trim())
    .filter(Boolean);
}

function ProductForm({ product, onDone }: { product?: AdminProduct; onDone: () => void }) {
  const qc = useQueryClient();
  const categories = useCategories();
  const [d, setD] = useState<Draft>(() => toDraft(product));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const set = (k: keyof Draft) => (e: { target: { value: string } }) =>
    setD((x) => ({ ...x, [k]: e.target.value }));

  const save = useMutation({
    mutationFn: (body: unknown) =>
      product
        ? api<AdminProduct>(`/admin/products/${product.id}`, { method: 'PATCH', body })
        : api<AdminProduct>('/admin/products', { method: 'POST', body }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['admin'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      void qc.invalidateQueries({ queryKey: keys.product(p.slug) });
      void qc.invalidateQueries({ queryKey: keys.categories });
      toast.success(product ? 'Product updated' : 'Product created');
      onDone();
    },
    onError: (err) => {
      if (err instanceof ApiError && err.status === 400) setErrors(err.fieldErrors());
      toast.error(errorMessage(err));
    },
  });

  const submit = (e: FormEvent) => {
    e.preventDefault();
    const keepCredits = new Map((product?.images ?? []).map((i) => [i.url, i]));
    const body = {
      name: d.name,
      brand: d.brand,
      category: d.category,
      price: Number(d.price),
      mrp: Number(d.mrp),
      description: d.description,
      highlights: lines(d.highlights),
      tags: d.tags
        .split(',')
        .map((t) => t.trim())
        .filter(Boolean),
      images: lines(d.images).map((url) => keepCredits.get(url) ?? { url, alt: d.name }),
      active: d.active,
      featured: d.featured,
      ...(product ? {} : { stock: Number(d.stock) }),
    };
    const parsed = (product ? productUpdateSchema : productInputSchema).safeParse(body);
    if (!parsed.success) {
      const out: Record<string, string> = {};
      for (const i of parsed.error.issues) out[String(i.path[0] ?? '')] ??= i.message;
      setErrors(out);
      return;
    }
    setErrors({});
    save.mutate(parsed.data);
  };

  return (
    <form onSubmit={submit} noValidate className="grid gap-4 sm:grid-cols-2">
      <Field label="Name" error={errors.name} className="sm:col-span-2">
        {(p) => <Input {...p} value={d.name} onChange={set('name')} />}
      </Field>
      <Field label="Brand" error={errors.brand}>
        {(p) => <Input {...p} value={d.brand} onChange={set('brand')} />}
      </Field>
      <Field label="Category" error={errors.category}>
        {(p) => (
          <Select {...p} value={d.category} onChange={set('category')}>
            <option value="">Choose…</option>
            {categories.data?.items.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </Select>
        )}
      </Field>
      <Field label="Selling price (₹)" error={errors.price}>
        {(p) => <Input {...p} inputMode="numeric" value={d.price} onChange={set('price')} />}
      </Field>
      <Field label="MRP (₹)" error={errors.mrp}>
        {(p) => <Input {...p} inputMode="numeric" value={d.mrp} onChange={set('mrp')} />}
      </Field>
      {!product ? (
        <Field label="Opening stock" error={errors.stock} hint="Adjust later from Inventory">
          {(p) => <Input {...p} inputMode="numeric" value={d.stock} onChange={set('stock')} />}
        </Field>
      ) : null}
      <Field label="Tags (comma separated)" error={errors.tags} className={product ? 'sm:col-span-2' : ''}>
        {(p) => <Input {...p} value={d.tags} onChange={set('tags')} />}
      </Field>
      <Field label="Description" error={errors.description} className="sm:col-span-2">
        {(p) => <Textarea {...p} rows={4} value={d.description} onChange={set('description')} />}
      </Field>
      <Field label="Highlights (one per line)" error={errors.highlights} className="sm:col-span-2">
        {(p) => <Textarea {...p} rows={3} value={d.highlights} onChange={set('highlights')} />}
      </Field>
      <Field
        label="Image URLs (one per line)"
        error={errors.images}
        hint="Use images you are allowed to use. Missing images show a placeholder."
        className="sm:col-span-2"
      >
        {(p) => (
          <Textarea {...p} rows={2} value={d.images} onChange={set('images')} className="font-mono text-xs" />
        )}
      </Field>
      <div className="flex flex-wrap gap-6 sm:col-span-2">
        <Checkbox
          label="Active (visible in the store)"
          checked={d.active}
          onChange={(v) => setD((x) => ({ ...x, active: v }))}
        />
        <Checkbox
          label="Featured on the home page"
          checked={d.featured}
          onChange={(v) => setD((x) => ({ ...x, featured: v }))}
        />
      </div>
      <div className="flex gap-2 sm:col-span-2">
        <Button type="submit" loading={save.isPending}>
          {product ? 'Save changes' : 'Create product'}
        </Button>
        <Button variant="ghost" onClick={onDone}>
          Cancel
        </Button>
      </div>
    </form>
  );
}

export default function AdminProducts() {
  const qc = useQueryClient();
  const categories = useCategories();
  const [q, setQ] = useState('');
  const [search, setSearch] = useState('');
  const [category, setCategory] = useState('');
  const [status, setStatus] = useState<'all' | 'active' | 'inactive'>('all');
  const [page, setPage] = useState(1);
  const [editing, setEditing] = useState<AdminProduct | 'new' | null>(null);
  const query = { q: search, category, status, page, limit: 20 };
  const list = useQuery({
    queryKey: keys.admin('products', query),
    queryFn: () => api<Paginated<AdminProduct>>('/admin/products', { query }),
    placeholderData: keepPreviousData,
  });

  const toggleActive = useMutation({
    mutationFn: (p: AdminProduct) =>
      p.active
        ? api<AdminProduct>(`/admin/products/${p.id}`, { method: 'DELETE' })
        : api<AdminProduct>(`/admin/products/${p.id}`, { method: 'PATCH', body: { active: true } }),
    onSuccess: (p) => {
      void qc.invalidateQueries({ queryKey: ['admin'] });
      void qc.invalidateQueries({ queryKey: ['products'] });
      toast.success(p.active ? 'Product restored' : 'Product archived', {
        description: p.active ? undefined : 'Hidden from the store; past orders are unaffected.',
      });
    },
    onError: (err) => toast.error(errorMessage(err)),
  });

  const catName = (slug: string) => categories.data?.items.find((c) => c.slug === slug)?.name ?? slug;

  return (
    <div>
      <AdminHeader
        title="Products"
        description={list.data ? `${formatNumber(list.data.total)} products` : undefined}
        actions={
          <Button icon={Plus} onClick={() => setEditing('new')}>
            New product
          </Button>
        }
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
            placeholder="Search name, brand or slug, then press Enter"
            aria-label="Search products"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            className="h-10 pl-9"
          />
        </form>
        <Select
          aria-label="Category"
          value={category}
          onChange={(e) => (setCategory(e.target.value), setPage(1))}
          className="h-10 w-auto"
        >
          <option value="">All categories</option>
          {categories.data?.items.map((c) => (
            <option key={c.slug} value={c.slug}>
              {c.name}
            </option>
          ))}
        </Select>
        <Select
          aria-label="Status"
          value={status}
          onChange={(e) => (setStatus(e.target.value as typeof status), setPage(1))}
          className="h-10 w-auto"
        >
          <option value="all">Active and archived</option>
          <option value="active">Active</option>
          <option value="inactive">Archived</option>
        </Select>
      </div>

      {list.isError ? (
        <ErrorState error={list.error} onRetry={() => void list.refetch()} />
      ) : (
        <Table
          head={
            <tr>
              <th className={th}>Product</th>
              <th className={th}>Category</th>
              <th className={`${th} text-right`}>Price</th>
              <th className={`${th} text-right`}>Stock</th>
              <th className={`${th} text-right`}>Sold</th>
              <th className={th}>Status</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </tr>
          }
        >
          {!list.data ? (
            <TableSkeletonRows cols={7} />
          ) : !list.data.items.length ? (
            <EmptyRow cols={7}>No products match.</EmptyRow>
          ) : (
            list.data.items.map((p) => (
              <tr key={p.id} className={p.active ? '' : 'bg-sand/40'}>
                <td className={td}>
                  <div className="flex items-center gap-3">
                    <div className="size-10 shrink-0 overflow-hidden rounded-lg bg-sand">
                      <ProductImage image={p.image} width={80} />
                    </div>
                    <div className="min-w-0">
                      <p className="max-w-64 truncate font-medium text-ink">{p.name}</p>
                      <p className="text-xs text-subtle">{p.brand}</p>
                    </div>
                  </div>
                </td>
                <td className={`${td} text-ink-2`}>{catName(p.category)}</td>
                <td className={`${td} text-right`}>{formatINR(p.price)}</td>
                <td
                  className={`${td} text-right ${p.stock === 0 ? 'text-bad' : p.stock <= 5 ? 'text-warn' : ''}`}
                >
                  {p.stock}
                  {p.reserved ? <span className="text-subtle"> (+{p.reserved} held)</span> : null}
                </td>
                <td className={`${td} text-right`}>{formatNumber(p.soldCount)}</td>
                <td className={td}>
                  <div className="flex gap-1">
                    {p.active ? <Badge tone="good">Active</Badge> : <Badge>Archived</Badge>}
                    {p.featured ? <Badge tone="accent">Featured</Badge> : null}
                  </div>
                </td>
                <td className={`${td} text-right whitespace-nowrap`}>
                  {p.active ? (
                    <Link
                      to={`/products/${p.slug}`}
                      className="inline-grid size-8 place-items-center rounded-lg text-muted hover:bg-sand hover:text-ink"
                      aria-label={`View ${p.name} in store`}
                    >
                      <ExternalLink className="size-4" />
                    </Link>
                  ) : null}
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={Pencil}
                    aria-label={`Edit ${p.name}`}
                    onClick={() => setEditing(p)}
                  />
                  <Button
                    variant="ghost"
                    size="sm"
                    icon={p.active ? Archive : RotateCcw}
                    aria-label={p.active ? `Archive ${p.name}` : `Restore ${p.name}`}
                    disabled={toggleActive.isPending}
                    onClick={() => toggleActive.mutate(p)}
                  />
                </td>
              </tr>
            ))
          )}
        </Table>
      )}
      {list.data ? (
        <Pagination page={list.data.page} totalPages={list.data.totalPages} onPage={setPage} />
      ) : null}

      <Dialog
        open={!!editing}
        onClose={() => setEditing(null)}
        title={editing === 'new' ? 'New product' : 'Edit product'}
        wide
      >
        {editing ? (
          <ProductForm
            key={editing === 'new' ? 'new' : editing.id}
            product={editing === 'new' ? undefined : editing}
            onDone={() => setEditing(null)}
          />
        ) : null}
      </Dialog>
    </div>
  );
}
