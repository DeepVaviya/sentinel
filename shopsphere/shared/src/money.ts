import { FREE_SHIPPING_THRESHOLD, SHIPPING_FEE } from './constants.js';

/** All prices are whole Indian rupees (MRP-style, GST inclusive). */
export interface PricedLine {
  unitPrice: number;
  mrp: number;
  quantity: number;
}

export interface Totals {
  itemCount: number;
  subtotal: number;
  mrpTotal: number;
  discount: number;
  shipping: number;
  total: number;
}

/** Computes order totals from server-side prices. Never call this with client-supplied prices. */
export function computeTotals(lines: readonly PricedLine[]): Totals {
  let itemCount = 0;
  let subtotal = 0;
  let mrpTotal = 0;
  for (const l of lines) {
    itemCount += l.quantity;
    subtotal += l.unitPrice * l.quantity;
    mrpTotal += Math.max(l.mrp, l.unitPrice) * l.quantity;
  }
  const shipping = itemCount === 0 || subtotal >= FREE_SHIPPING_THRESHOLD ? 0 : SHIPPING_FEE;
  return {
    itemCount,
    subtotal,
    mrpTotal,
    discount: mrpTotal - subtotal,
    shipping,
    total: subtotal + shipping,
  };
}

const inr = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 0 });

export function formatINR(amount: number): string {
  return inr.format(amount);
}

export function discountPercent(price: number, mrp: number): number {
  if (mrp <= price || mrp <= 0) return 0;
  return Math.round(((mrp - price) / mrp) * 100);
}

/** Comparison only. Prices charged always come from the catalogue. */
export function priceSnapshot(lines: readonly (PricedLine & { productId: string })[], t: Totals) {
  return JSON.stringify([
    lines.map((l) => [l.productId, l.quantity, l.unitPrice, l.mrp]).sort(),
    t.itemCount,
    t.subtotal,
    t.mrpTotal,
    t.discount,
    t.shipping,
    t.total,
  ]);
}
export const PRICE_CHANGED =
  'Product prices have changed. Please review your updated total before proceeding.';
