import type {
  NotificationTemplate,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  QueueName,
  Role,
  SimulatedOutcome,
} from './constants.js';
import type { Totals } from './money.js';

export interface ApiErrorBody {
  error: {
    code: string;
    message: string;
    details?: unknown;
    requestId?: string;
    correlationId?: string;
  };
}

export interface Paginated<T> {
  items: T[];
  page: number;
  limit: number;
  total: number;
  totalPages: number;
}

export interface PublicUser {
  id: string;
  name: string;
  email: string;
  role: Role;
  phone: string;
  createdAt: string;
}

export interface ProductImage {
  url: string;
  alt: string;
  credit?: string;
  creditUrl?: string;
}

export interface ProductSummary {
  id: string;
  slug: string;
  name: string;
  brand: string;
  category: string;
  price: number;
  mrp: number;
  image: ProductImage | null;
  images: ProductImage[];
  rating: number;
  ratingSource?: 'verified';
  ratingCount: number;
  demoRating?: { rating: number; count: number };
  stock: number;
  featured: boolean;
  active: boolean;
}

export interface Product extends ProductSummary {
  description: string;
  highlights: string[];
  tags: string[];
  attributes: Record<string, string>;
  createdAt: string;
}

export interface AdminProduct extends Product {
  reserved: number;
  soldCount: number;
  updatedAt: string;
}

export interface ProductListResponse extends Paginated<ProductSummary> {
  searchMode: 'none' | 'text' | 'partial';
  facets: { brands: { name: string; count: number }[]; priceRange: { min: number; max: number } };
}

export interface Category {
  archived?: boolean;
  slug: string;
  name: string;
  description: string;
  image: ProductImage | null;
  productCount: number;
}

export type CartLineIssue = 'unavailable' | 'insufficient_stock';

export interface CartLine {
  productId: string;
  quantity: number;
  product: ProductSummary | null;
  lineTotal: number;
  issue: CartLineIssue | null;
}

export interface CartView {
  quote: string;
  items: CartLine[];
  totals: Totals;
  hasIssues: boolean;
}

export interface Address {
  id: string;
  label: string;
  fullName: string;
  phone: string;
  line1: string;
  line2: string;
  city: string;
  state: string;
  pincode: string;
  isDefault: boolean;
}

export interface OrderItem {
  productId: string;
  slug: string;
  name: string;
  brand: string;
  image: ProductImage | null;
  unitPrice: number;
  mrp: number;
  quantity: number;
  lineTotal: number;
}

export interface StatusEvent {
  status: OrderStatus;
  at: string;
  note: string;
  actor: 'customer' | 'admin' | 'system';
}

export interface Order {
  cartCleanupPending?: boolean;
  id: string;
  orderNumber: string;
  userId: string;
  customer: { name: string; email: string };
  items: OrderItem[];
  totals: Totals;
  shippingAddress: Omit<Address, 'id' | 'isDefault'>;
  status: OrderStatus;
  statusHistory: StatusEvent[];
  payment: {
    method: PaymentMethod;
    status: PaymentStatus | null;
    paymentRef: string | null;
    attempts: number;
    lastFailureReason: string | null;
  };
  cancelReason: string | null;
  createdAt: string;
  updatedAt: string;
}

export interface CheckoutResponse {
  order: Order;
  replayed: boolean;
}

export interface Payment {
  id: string;
  paymentRef: string;
  orderId: string;
  orderNumber: string;
  userId: string;
  attempt: number;
  method: PaymentMethod;
  amount: number;
  currency: 'INR';
  status: PaymentStatus;
  simulatedOutcome: SimulatedOutcome | null;
  failureReason: string | null;
  processingMs: number | null;
  refundedAmount: number;
  simulated: true;
  createdAt: string;
  updatedAt: string;
}

export interface Notification {
  id: string;
  template: NotificationTemplate;
  subject: string;
  body: string;
  orderId: string | null;
  read: boolean;
  deliveredAt: string;
  channel: 'simulated-email';
}

// ---- Admin --------------------------------------------------------------------

export interface DailyPoint {
  date: string;
  orders: number;
  revenue: number;
}

export interface OrderStats {
  days: number;
  totals: { orders: number; revenue: number; avgOrderValue: number; itemsSold: number };
  byStatus: Record<OrderStatus, number>;
  daily: DailyPoint[];
  topProducts: { productId: string; name: string; quantity: number; revenue: number }[];
  recent: Order[];
}

export interface PaymentStats {
  days: number;
  byStatus: Record<string, number>;
  byMethod: Record<string, { count: number; amount: number }>;
  capturedAmount: number;
  refundedAmount: number;
  attempts: number;
  failureRate: number;
}

export interface InventorySummary {
  totalProducts: number;
  activeProducts: number;
  outOfStock: number;
  lowStock: number;
  totalUnits: number;
  reservedUnits: number;
  inventoryValue: number;
  byCategory: { category: string; products: number; units: number; value: number }[];
}

export interface CustomerStats {
  total: number;
  newLast7d: number;
  newLast30d: number;
  signupsByDay: { date: string; count: number }[];
}

export interface AdminCustomer {
  id: string;
  name: string;
  email: string;
  phone: string;
  createdAt: string;
  lastLoginAt: string | null;
}

export interface CustomerOrderSummary {
  userId: string;
  orders: number;
  spent: number;
  lastOrderAt: string | null;
}

export interface QueueCounts {
  waiting: number;
  active: number;
  delayed: number;
  failed: number;
  completed: number;
  paused: number;
  prioritized: number;
}

export interface FailedJob {
  id: string;
  name: string;
  failedReason: string;
  attemptsMade: number;
  maxAttempts: number;
  timestamp: string;
  finishedOn: string | null;
}

export interface QueueOverview {
  queue: QueueName;
  counts: QueueCounts;
  failed: FailedJob[];
}

export interface HealthReport {
  service: string;
  version: string;
  status: 'ok' | 'degraded';
  checks?: Record<string, { ok: boolean; detail?: string; latencyMs?: number }>;
  uptimeSec: number;
  timestamp: string;
}
