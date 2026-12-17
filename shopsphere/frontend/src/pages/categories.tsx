import { Link } from 'react-router';
import { motion } from 'motion/react';
import { ArrowUpRight, LayoutGrid } from 'lucide-react';
import { useCategories } from '@/hooks/catalog';
import { ProductImage } from '@/components/product';
import { EmptyState, ErrorState, PageHeader, Skeleton } from '@/components/ui';

export default function CategoriesPage() {
  const categories = useCategories();
  return (
    <div>
      <PageHeader
        eyebrow="Browse"
        title="Categories"
        description="Every corner of the catalogue, with live product counts."
      />
      {categories.isError ? (
        <ErrorState error={categories.error} onRetry={() => void categories.refetch()} />
      ) : !categories.data ? (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="aspect-[4/3] rounded-3xl" />
          ))}
        </div>
      ) : categories.data.items.length === 0 ? (
        <EmptyState
          icon={LayoutGrid}
          title="No categories yet"
          description="Seed the catalogue with npm run shop:seed."
        />
      ) : (
        <div className="grid gap-5 sm:grid-cols-2 lg:grid-cols-3">
          {categories.data.items.map((c, i) => (
            <motion.div
              key={c.slug}
              initial={{ opacity: 0, y: 14 }}
              animate={{ opacity: 1, y: 0 }}
              transition={{ delay: Math.min(i, 9) * 0.04, duration: 0.4 }}
            >
              <Link
                to={`/categories/${c.slug}`}
                className="group relative block aspect-[4/3] overflow-hidden rounded-3xl bg-sand"
              >
                <div className="h-full transition-transform duration-700 group-hover:scale-105">
                  <ProductImage image={c.image} width={640} />
                </div>
                <div className="absolute inset-0 bg-gradient-to-t from-ink/70 via-ink/10 to-transparent" />
                <div className="absolute inset-x-0 bottom-0 flex items-end justify-between gap-3 p-5 text-paper">
                  <div>
                    <p className="font-display text-3xl leading-tight">{c.name}</p>
                    <p className="text-sm text-paper/80">{c.productCount} products</p>
                  </div>
                  <span className="grid size-10 place-items-center rounded-full bg-paper/15 backdrop-blur transition group-hover:bg-paper group-hover:text-ink">
                    <ArrowUpRight className="size-5" />
                  </span>
                </div>
              </Link>
            </motion.div>
          ))}
        </div>
      )}
    </div>
  );
}
