import { useQuery } from '@tanstack/react-query';
import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowRight, RotateCcw, ShieldCheck, Truck } from 'lucide-react';
import { FREE_SHIPPING_THRESHOLD, type ProductListResponse } from '@shopsphere/shared';
import { api } from '@/lib/api';
import { keys } from '@/lib/query';
import { formatINR } from '@/lib/format';
import { useCategories } from '@/hooks/catalog';
import { ProductGrid, ProductGridSkeleton, ProductImage } from '@/components/product';
import { ButtonLink, ErrorState, Skeleton } from '@/components/ui';

function useProducts(params: Record<string, string | number>) {
  return useQuery({
    queryKey: keys.products(params),
    queryFn: () => api<ProductListResponse>('/products', { query: params }),
  });
}

function Section({
  title,
  link,
  children,
}: {
  title: string;
  link?: { to: string; label: string };
  children: React.ReactNode;
}) {
  return (
    <section className="mt-20">
      <div className="mb-7 flex items-end justify-between gap-4">
        <h2 className="font-display text-3xl text-ink sm:text-4xl">{title}</h2>
        {link ? (
          <Link
            to={link.to}
            className="group inline-flex items-center gap-1.5 text-sm font-medium text-ink-2 hover:text-ink"
          >
            {link.label}
            <ArrowRight className="size-4 transition-transform group-hover:translate-x-0.5" />
          </Link>
        ) : null}
      </div>
      {children}
    </section>
  );
}

export default function HomePage() {
  const featured = useProducts({ featured: 'true', sort: 'popular', limit: 8 });
  const newest = useProducts({ sort: 'newest', limit: 4, inStock: 'true' });
  const categories = useCategories();
  const hero = featured.data?.items.slice(0, 3) ?? [];

  return (
    <div>
      {/* Hero */}
      <section className="grid items-center gap-10 overflow-hidden rounded-[28px] bg-sand px-6 py-12 sm:px-10 lg:grid-cols-[1.05fr_1fr] lg:py-16">
        <motion.div
          initial={{ opacity: 0, y: 16 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.5, ease: [0.22, 1, 0.36, 1] }}
        >
          <p className="mb-4 text-xs font-medium tracking-[0.16em] text-accent uppercase">
            Considered everyday goods
          </p>
          <h1 className="font-display text-5xl leading-[1.02] text-ink sm:text-6xl lg:text-7xl">
            Things worth
            <br />
            <span className="italic">keeping.</span>
          </h1>
          <p className="mt-5 max-w-md text-[16px] text-ink-2">
            Audio, home, kitchen, travel and more, chosen for how they are made and how long they last. Free
            shipping over {formatINR(FREE_SHIPPING_THRESHOLD)}.
          </p>
          <div className="mt-8 flex flex-wrap gap-3">
            <ButtonLink to="/products" size="lg">
              Shop the collection <ArrowRight className="size-4" />
            </ButtonLink>
            <ButtonLink to="/categories" size="lg" variant="secondary">
              Browse categories
            </ButtonLink>
          </div>
        </motion.div>
        <div className="grid grid-cols-2 gap-3 sm:gap-4">
          {featured.isLoading
            ? Array.from({ length: 3 }, (_, i) => (
                <Skeleton
                  key={i}
                  className={i === 0 ? 'row-span-2 h-full min-h-72 rounded-2xl' : 'aspect-square rounded-2xl'}
                />
              ))
            : hero.map((p, i) => (
                <motion.div
                  key={p.id}
                  initial={{ opacity: 0, scale: 0.96 }}
                  animate={{ opacity: 1, scale: 1 }}
                  transition={{ delay: 0.1 + i * 0.08, duration: 0.5 }}
                  className={i === 0 ? 'row-span-2' : ''}
                >
                  <Link
                    to={`/products/${p.slug}`}
                    className="group relative block h-full overflow-hidden rounded-2xl bg-surface"
                  >
                    <div className={i === 0 ? 'h-full min-h-72' : 'aspect-square'}>
                      <div className="h-full transition-transform duration-700 group-hover:scale-105">
                        <ProductImage image={p.image} width={i === 0 ? 700 : 420} eager />
                      </div>
                    </div>
                    <span className="absolute bottom-3 left-3 max-w-[85%] truncate rounded-full bg-surface/90 px-3 py-1 text-xs font-medium text-ink backdrop-blur">
                      {p.name}
                    </span>
                  </Link>
                </motion.div>
              ))}
        </div>
      </section>

      {/* Promise strip */}
      <div className="mt-6 grid gap-3 sm:grid-cols-3">
        {[
          {
            icon: Truck,
            title: 'Free shipping',
            text: `On orders of ${formatINR(FREE_SHIPPING_THRESHOLD)} or more`,
          },
          { icon: RotateCcw, title: 'Easy cancellation', text: 'Cancel any confirmed order before it ships' },
          {
            icon: ShieldCheck,
            title: 'Safe demo checkout',
            text: 'Payments are simulated: no real money moves',
          },
        ].map(({ icon: Icon, title, text }) => (
          <div
            key={title}
            className="flex items-center gap-3.5 rounded-2xl border border-line bg-surface px-5 py-4"
          >
            <Icon className="size-5 shrink-0 text-accent" aria-hidden />
            <div>
              <p className="text-sm font-medium text-ink">{title}</p>
              <p className="text-[13px] text-muted">{text}</p>
            </div>
          </div>
        ))}
      </div>

      <Section title="Shop by category" link={{ to: '/categories', label: 'All categories' }}>
        {categories.isError ? (
          <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
        ) : (
          <div className="flex snap-x gap-4 overflow-x-auto pb-2 [scrollbar-width:thin]">
            {(categories.data?.items ?? Array.from({ length: 6 }, () => null)).map((c, i) =>
              c ? (
                <Link
                  key={c.slug}
                  to={`/categories/${c.slug}`}
                  className="group w-40 shrink-0 snap-start sm:w-48"
                >
                  <div className="aspect-square overflow-hidden rounded-2xl bg-sand">
                    <div className="h-full transition-transform duration-700 group-hover:scale-105">
                      <ProductImage image={c.image} width={360} />
                    </div>
                  </div>
                  <p className="mt-3 text-[15px] font-medium text-ink">{c.name}</p>
                  <p className="text-[13px] text-subtle">{c.productCount} products</p>
                </Link>
              ) : (
                <div key={i} className="w-40 shrink-0 sm:w-48">
                  <Skeleton className="aspect-square rounded-2xl" />
                  <Skeleton className="mt-3 h-4 w-2/3" />
                </div>
              ),
            )}
          </div>
        )}
      </Section>

      <Section title="Most loved" link={{ to: '/products?sort=popular', label: 'See all' }}>
        {featured.isError ? (
          <ErrorState error={featured.error} onRetry={() => void featured.refetch()} />
        ) : featured.data ? (
          <ProductGrid products={featured.data.items} />
        ) : (
          <ProductGridSkeleton />
        )}
      </Section>

      <Section title="New arrivals" link={{ to: '/products?sort=newest', label: 'See all' }}>
        {newest.isError ? (
          <ErrorState error={newest.error} onRetry={() => void newest.refetch()} />
        ) : newest.data ? (
          <ProductGrid products={newest.data.items} />
        ) : (
          <ProductGridSkeleton count={4} />
        )}
      </Section>
    </div>
  );
}
