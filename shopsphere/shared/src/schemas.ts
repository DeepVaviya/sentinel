import { z } from 'zod';
import {
  INDIAN_STATES,
  MAX_QTY_PER_ITEM,
  ORDER_STATUSES,
  PAYMENT_METHODS,
  PAYMENT_STATUSES,
  PRODUCT_SORTS,
  SIMULATED_OUTCOMES,
} from './constants.js';

export const objectIdSchema = z.string().regex(/^[a-f\d]{24}$/i, 'Invalid identifier');

const email = z.string().trim().toLowerCase().email('Enter a valid email address').max(254);
const password = z
  .string()
  .min(8, 'Use at least 8 characters')
  .max(128, 'Use at most 128 characters')
  .regex(/[A-Za-z]/, 'Include at least one letter')
  .regex(/\d/, 'Include at least one number');
const personName = z.string().trim().min(2, 'Enter your name').max(60);
const indianPhone = z
  .string()
  .trim()
  .regex(/^[6-9]\d{9}$/, 'Enter a 10-digit Indian mobile number');

// ---- Auth -------------------------------------------------------------------

export const registerSchema = z.object({ name: personName, email, password });
export type RegisterInput = z.infer<typeof registerSchema>;

export const loginSchema = z.object({ email, password: z.string().min(1, 'Enter your password').max(128) });
export type LoginInput = z.infer<typeof loginSchema>;

export const updateProfileSchema = z
  .object({ name: personName.optional(), phone: indianPhone.or(z.literal('')).optional() })
  .refine((v) => v.name !== undefined || v.phone !== undefined, 'Nothing to update');
export type UpdateProfileInput = z.infer<typeof updateProfileSchema>;

export const changePasswordSchema = z
  .object({ currentPassword: z.string().min(1).max(128), newPassword: password })
  .refine((v) => v.currentPassword !== v.newPassword, {
    message: 'Choose a different password',
    path: ['newPassword'],
  });
export type ChangePasswordInput = z.infer<typeof changePasswordSchema>;

// ---- Catalogue ----------------------------------------------------------------

const boolParam = z
  .enum(['true', 'false', '1', '0'])
  .transform((v) => v === 'true' || v === '1')
  .optional();
const csv = z
  .string()
  .max(500)
  .transform((v) =>
    v
      .split(',')
      .map((s) => s.trim())
      .filter(Boolean),
  )
  .optional();

export const productQuerySchema = z
  .object({
    q: z.string().trim().max(100).optional(),
    category: z.string().trim().max(60).optional(),
    brand: csv,
    minPrice: z.coerce.number().int().min(0).optional(),
    maxPrice: z.coerce.number().int().min(0).optional(),
    inStock: boolParam,
    featured: boolParam,
    sort: z.enum(PRODUCT_SORTS).optional(),
    page: z.coerce.number().int().min(1).max(1000).default(1),
    limit: z.coerce.number().int().min(1).max(48).default(12),
  })
  .refine((v) => v.minPrice === undefined || v.maxPrice === undefined || v.minPrice <= v.maxPrice, {
    message: 'minPrice must not exceed maxPrice',
    path: ['minPrice'],
  });
export type ProductQuery = z.infer<typeof productQuerySchema>;

export const productImageSchema = z.object({
  url: z.string().url().max(500),
  alt: z.string().max(200).default(''),
  credit: z.string().max(120).optional(),
  creditUrl: z.string().url().max(300).optional(),
});

export const productInputSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    brand: z.string().trim().min(1).max(60),
    description: z.string().trim().min(10).max(4000),
    highlights: z.array(z.string().trim().min(1).max(160)).max(8).default([]),
    category: z.string().trim().min(1).max(60),
    price: z.number().int().min(1).max(10_000_000),
    mrp: z.number().int().min(1).max(10_000_000),
    images: z.array(productImageSchema).max(8).default([]),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20).default([]),
    attributes: z.record(z.string().max(40), z.string().max(120)).default({}),
    stock: z.number().int().min(0).max(1_000_000).default(0),
    active: z.boolean().default(true),
    featured: z.boolean().default(false),
  })
  .refine((v) => v.mrp >= v.price, { message: 'MRP must be at least the selling price', path: ['mrp'] });
export type ProductInput = z.infer<typeof productInputSchema>;

export const productUpdateSchema = z
  .object({
    name: z.string().trim().min(3).max(120),
    brand: z.string().trim().min(1).max(60),
    description: z.string().trim().min(10).max(4000),
    highlights: z.array(z.string().trim().min(1).max(160)).max(8),
    category: z.string().trim().min(1).max(60),
    price: z.number().int().min(1).max(10_000_000),
    mrp: z.number().int().min(1).max(10_000_000),
    images: z.array(productImageSchema).max(8),
    tags: z.array(z.string().trim().toLowerCase().min(1).max(40)).max(20),
    attributes: z.record(z.string().max(40), z.string().max(120)),
    active: z.boolean(),
    featured: z.boolean(),
  })
  .partial()
  .refine((v) => Object.keys(v).length > 0, 'Nothing to update');
export type ProductUpdate = z.infer<typeof productUpdateSchema>;

export const inventoryUpdateSchema = z.union([
  z.object({ stock: z.number().int().min(0).max(1_000_000) }),
  z.object({ delta: z.number().int().min(-1_000_000).max(1_000_000) }),
]);
export type InventoryUpdate = z.infer<typeof inventoryUpdateSchema>;

export const adminProductQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  category: z.string().trim().max(60).optional(),
  status: z.enum(['all', 'active', 'inactive']).default('all'),
  stock: z.enum(['all', 'low', 'out']).default('all'),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

// ---- Cart and wishlist ---------------------------------------------------------

// Only product ids and quantities are accepted: prices always come from the product service.
export const cartAddSchema = z.object({
  productId: objectIdSchema,
  quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM).default(1),
});
export const cartQuantitySchema = z.object({ quantity: z.number().int().min(1).max(MAX_QTY_PER_ITEM) });
export const wishlistAddSchema = z.object({ productId: objectIdSchema });

// ---- Addresses, checkout and orders ---------------------------------------------

export const addressSchema = z.object({
  label: z.string().trim().max(30).default('Home'),
  fullName: personName,
  phone: indianPhone,
  line1: z.string().trim().min(3, 'Enter the house number and street').max(120),
  line2: z.string().trim().max(120).default(''),
  city: z.string().trim().min(2, 'Enter the city').max(60),
  state: z.enum(INDIAN_STATES, 'Choose a state'),
  pincode: z
    .string()
    .trim()
    .regex(/^[1-9]\d{5}$/, 'Enter a 6-digit PIN code'),
  isDefault: z.boolean().default(false),
});
export type AddressInput = z.infer<typeof addressSchema>;

export const paymentChoiceSchema = z.object({
  quote: z.string().max(16000).optional(),
  paymentMethod: z.enum(PAYMENT_METHODS),
  /** Simulated gateway result. Only test outcomes exist: no real card or UPI details are ever accepted. */
  simulatedOutcome: z.enum(SIMULATED_OUTCOMES).default('success'),
});

export const checkoutSchema = paymentChoiceSchema.extend({ addressId: objectIdSchema });
export type CheckoutInput = z.infer<typeof checkoutSchema>;
export type PaymentChoice = z.infer<typeof paymentChoiceSchema>;

export const idempotencyKeySchema = z
  .string()
  .regex(/^[A-Za-z0-9_-]{16,80}$/, 'Idempotency-Key must be 16-80 characters of A-Z, a-z, 0-9, _ or -');

export const orderQuerySchema = z.object({
  status: z.enum(ORDER_STATUSES).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(50).default(10),
});

export const adminOrderQuerySchema = orderQuerySchema.extend({
  q: z.string().trim().max(40).optional(),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminOrderStatusSchema = z.object({
  status: z.enum(['SHIPPED', 'DELIVERED', 'CANCELLED']),
  note: z.string().trim().max(200).optional(),
});

export const statsQuerySchema = z.object({ days: z.coerce.number().int().min(7).max(90).default(30) });

export const adminPaymentQuerySchema = z.object({
  status: z.enum(PAYMENT_STATUSES).optional(),
  method: z.enum(PAYMENT_METHODS).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const adminCustomerQuerySchema = z.object({
  q: z.string().trim().max(100).optional(),
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});

export const pageQuerySchema = z.object({
  page: z.coerce.number().int().min(1).max(1000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
});
