import type { AdminProduct, Product, ProductImage, ProductSummary } from '@shopsphere/shared';
import { iso } from '@shopsphere/shared/server';

export interface ProductLean {
  _id: { toString(): string };
  slug: string;
  name: string;
  brand: string;
  description: string;
  highlights?: string[];
  category: string;
  price: number;
  mrp: number;
  images?: ProductImage[];
  tags?: string[];
  attributes?: Map<string, string> | Record<string, string> | null;
  verifiedRating?: number;
  verifiedCount?: number;
  rating?: number;
  ratingCount?: number;
  stock: number;
  reserved?: number;
  soldCount?: number;
  active?: boolean;
  featured?: boolean;
  createdAt?: Date;
  updatedAt?: Date;
}

const cleanImage = (i: ProductImage): ProductImage => ({
  url: i.url,
  alt: i.alt ?? '',
  ...(i.credit ? { credit: i.credit } : {}),
  ...(i.creditUrl ? { creditUrl: i.creditUrl } : {}),
});

export function toSummary(p: ProductLean): ProductSummary {
  const images = (p.images ?? []).map(cleanImage);
  return {
    id: p._id.toString(),
    slug: p.slug,
    name: p.name,
    brand: p.brand,
    category: p.category,
    price: p.price,
    mrp: p.mrp,
    image: images[0] ?? null,
    images: images.slice(0, 2),
    rating: p.verifiedRating ?? 0,
    demoRating: p.ratingCount ? { rating: p.rating ?? 0, count: p.ratingCount } : undefined,
    ratingSource: 'verified',
    ratingCount: p.verifiedCount ?? 0,
    stock: p.stock,
    featured: p.featured ?? false,
    active: p.active ?? true,
  };
}

function attributesOf(a: ProductLean['attributes']): Record<string, string> {
  if (!a) return {};
  return a instanceof Map ? Object.fromEntries(a) : { ...a };
}

export function toProduct(p: ProductLean): Product {
  return {
    ...toSummary(p),
    images: (p.images ?? []).map(cleanImage),
    description: p.description,
    highlights: p.highlights ?? [],
    tags: p.tags ?? [],
    attributes: attributesOf(p.attributes),
    createdAt: iso(p.createdAt) ?? '',
  };
}

export function toAdminProduct(p: ProductLean): AdminProduct {
  return {
    ...toProduct(p),
    reserved: p.reserved ?? 0,
    soldCount: p.soldCount ?? 0,
    updatedAt: iso(p.updatedAt) ?? '',
  };
}

export function slugify(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 80);
}

/** Similarity used for "You may also like": category, shared tags, brand and price proximity. */
export function similarity(a: ProductLean, b: ProductLean): number {
  const ta = new Set(a.tags ?? []);
  const tb = new Set(b.tags ?? []);
  const inter = [...ta].filter((t) => tb.has(t)).length;
  const union = new Set([...ta, ...tb]).size || 1;
  const priceRatio = Math.abs(Math.log(Math.max(1, a.price) / Math.max(1, b.price)));
  return (
    0.45 * (a.category === b.category ? 1 : 0) +
    0.35 * (inter / union) +
    0.1 * (a.brand === b.brand ? 1 : 0) +
    0.1 * Math.max(0, 1 - priceRatio / Math.log(3))
  );
}
