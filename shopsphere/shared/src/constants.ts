/** Shared, browser-safe constants for every ShopSphere process and the storefront. */

export const SHOP_VERSION = '0.1.0';

export const SERVICE_NAMES = {
  gateway: 'shopsphere-gateway',
  auth: 'shopsphere-auth-service',
  product: 'shopsphere-product-service',
  cart: 'shopsphere-cart-service',
  order: 'shopsphere-order-service',
  payment: 'shopsphere-payment-service',
  workers: 'shopsphere-workers',
} as const;
export type ServiceKey = keyof typeof SERVICE_NAMES;

export const ROLES = ['customer', 'admin'] as const;
export type Role = (typeof ROLES)[number];

// ---- Orders -------------------------------------------------------------

export const ORDER_STATUSES = [
  'PENDING',
  'PAYMENT_PROCESSING',
  'CONFIRMED',
  'SHIPPED',
  'DELIVERED',
  'CANCELLED',
  'PAYMENT_FAILED',
] as const;
export type OrderStatus = (typeof ORDER_STATUSES)[number];

/** Allowed lifecycle transitions. Every status change in the order service goes through this table. */
export const ORDER_TRANSITIONS: Record<OrderStatus, readonly OrderStatus[]> = {
  PENDING: ['PAYMENT_PROCESSING', 'CANCELLED'],
  PAYMENT_PROCESSING: ['CONFIRMED', 'PAYMENT_FAILED'],
  CONFIRMED: ['SHIPPED', 'CANCELLED'],
  SHIPPED: ['DELIVERED'],
  DELIVERED: [],
  CANCELLED: [],
  PAYMENT_FAILED: ['PAYMENT_PROCESSING', 'CANCELLED'],
};

export function canTransition(from: OrderStatus, to: OrderStatus): boolean {
  return ORDER_TRANSITIONS[from].includes(to);
}

/** Statuses whose order total counts as revenue. */
export const REVENUE_STATUSES: readonly OrderStatus[] = ['CONFIRMED', 'SHIPPED', 'DELIVERED'];
/** Statuses a customer may cancel from. */
export const CUSTOMER_CANCELLABLE: readonly OrderStatus[] = ['CONFIRMED', 'PAYMENT_FAILED'];

export const ORDER_STATUS_LABELS: Record<OrderStatus, string> = {
  PENDING: 'Pending',
  PAYMENT_PROCESSING: 'Processing payment',
  CONFIRMED: 'Confirmed',
  SHIPPED: 'Shipped',
  DELIVERED: 'Delivered',
  CANCELLED: 'Cancelled',
  PAYMENT_FAILED: 'Payment failed',
};

// ---- Payments (all simulated) -------------------------------------------

export const PAYMENT_METHODS = ['upi', 'card', 'cod'] as const;
export type PaymentMethod = (typeof PAYMENT_METHODS)[number];

/** Deterministic outcome requested from the simulated gateway. Ignored for cash on delivery. */
export const SIMULATED_OUTCOMES = ['success', 'decline', 'timeout'] as const;
export type SimulatedOutcome = (typeof SIMULATED_OUTCOMES)[number];

export const PAYMENT_STATUSES = [
  'processing',
  'captured',
  'failed',
  'timeout',
  'cod_pending',
  'cod_collected',
  'refunded',
  'voided',
] as const;
export type PaymentStatus = (typeof PAYMENT_STATUSES)[number];

export const PAYMENT_METHOD_LABELS: Record<PaymentMethod, string> = {
  upi: 'UPI (simulated)',
  card: 'Card (simulated)',
  cod: 'Cash on delivery',
};

export const PAYMENT_STATUS_LABELS: Record<PaymentStatus, string> = {
  processing: 'Processing',
  captured: 'Paid',
  failed: 'Declined',
  timeout: 'Timed out',
  cod_pending: 'Pay on delivery',
  cod_collected: 'Collected on delivery',
  refunded: 'Refunded',
  voided: 'Voided',
};

/** Payment statuses that mean the order can be confirmed. */
export const PAYMENT_SUCCESS_STATUSES: readonly PaymentStatus[] = ['captured', 'cod_pending'];

// ---- Catalogue, cart and pricing ----------------------------------------

export const PRODUCT_SORTS = ['relevance', 'popular', 'price_asc', 'price_desc', 'rating', 'newest'] as const;
export type ProductSort = (typeof PRODUCT_SORTS)[number];

export const PRODUCT_SORT_LABELS: Record<ProductSort, string> = {
  relevance: 'Relevance',
  popular: 'Popularity',
  price_asc: 'Price: low to high',
  price_desc: 'Price: high to low',
  rating: 'Customer rating',
  newest: 'Newest first',
};

export const MAX_QTY_PER_ITEM = 10;
export const MAX_CART_LINES = 30;
export const LOW_STOCK_THRESHOLD = 5;
/** Orders at or above this subtotal (INR) ship free. */
export const FREE_SHIPPING_THRESHOLD = 999;
export const SHIPPING_FEE = 49;

// ---- Background jobs ------------------------------------------------------

export const QUEUES = {
  orderConfirmation: 'order-confirmation',
  notifications: 'notifications',
  orderStatus: 'order-status',
  inventoryReconciliation: 'inventory-reconciliation',
} as const;
export type QueueName = (typeof QUEUES)[keyof typeof QUEUES];
export const QUEUE_NAMES: readonly QueueName[] = Object.values(QUEUES);

export const NOTIFICATION_TEMPLATES = [
  'order_confirmed',
  'payment_failed',
  'order_shipped',
  'order_delivered',
  'order_cancelled',
] as const;
export type NotificationTemplate = (typeof NOTIFICATION_TEMPLATES)[number];

// ---- Addresses --------------------------------------------------------------

export const INDIAN_STATES = [
  'Andaman and Nicobar Islands',
  'Andhra Pradesh',
  'Arunachal Pradesh',
  'Assam',
  'Bihar',
  'Chandigarh',
  'Chhattisgarh',
  'Dadra and Nagar Haveli and Daman and Diu',
  'Delhi',
  'Goa',
  'Gujarat',
  'Haryana',
  'Himachal Pradesh',
  'Jammu and Kashmir',
  'Jharkhand',
  'Karnataka',
  'Kerala',
  'Ladakh',
  'Lakshadweep',
  'Madhya Pradesh',
  'Maharashtra',
  'Manipur',
  'Meghalaya',
  'Mizoram',
  'Nagaland',
  'Odisha',
  'Puducherry',
  'Punjab',
  'Rajasthan',
  'Sikkim',
  'Tamil Nadu',
  'Telangana',
  'Tripura',
  'Uttar Pradesh',
  'Uttarakhand',
  'West Bengal',
] as const;
