import type {
  NotificationTemplate,
  Address,
  Order,
  OrderStatus,
  PaymentMethod,
  PaymentStatus,
  StatusEvent,
} from '@shopsphere/shared';
import { iso } from '@shopsphere/shared/server';

export interface AddressLean {
  _id: { toString(): string };
  label?: string | null;
  fullName: string;
  phone: string;
  line1: string;
  line2?: string | null;
  city: string;
  state: string;
  pincode: string;
  isDefault?: boolean | null;
}

export function toAddress(a: AddressLean): Address {
  return {
    id: a._id.toString(),
    label: a.label ?? 'Home',
    fullName: a.fullName,
    phone: a.phone,
    line1: a.line1,
    line2: a.line2 ?? '',
    city: a.city,
    state: a.state,
    pincode: a.pincode,
    isDefault: a.isDefault ?? false,
  };
}

export interface OrderLean {
  _id: { toString(): string };
  orderNumber: string;
  userId: string;
  customer: { name: string; email: string };
  items: Order['items'];
  totals: Order['totals'];
  shippingAddress: Omit<AddressLean, '_id' | 'isDefault'>;
  status: OrderStatus;
  statusHistory: { status: string; at: Date; note?: string | null; actor: StatusEvent['actor'] }[];
  payment: {
    method: PaymentMethod;
    status?: PaymentStatus | null;
    paymentRef?: string | null;
    attempts?: number;
    lastFailureReason?: string | null;
  };
  attempt: number;
  reservationId: string;
  cancelReason?: string | null;
  pendingCompensation?: { action: 'release' | 'restock' | 'refund' | 'collect'; ref: string; at: Date }[];
  pendingNotifications?: {
    template: NotificationTemplate;
    dedupe: string;
    vars: Record<string, string | number>;
  }[];
  cartCleanup?: { productId: string; lineKey: string | null; through: number }[];
  followUps?: { queued?: boolean; confirmationSentAt?: Date | null };
  createdAt?: Date;
  updatedAt?: Date;
}

export function toOrder(o: OrderLean): Order {
  const a = o.shippingAddress;
  return {
    id: o._id.toString(),
    orderNumber: o.orderNumber,
    cartCleanupPending: !!o.cartCleanup?.length && o.statusHistory.some((e) => e.status === 'CONFIRMED'),
    userId: o.userId,
    customer: { name: o.customer.name, email: o.customer.email },
    items: o.items.map((i) => ({
      productId: i.productId,
      slug: i.slug,
      name: i.name,
      brand: i.brand,
      image: i.image?.url ? { url: i.image.url, alt: i.image.alt ?? '' } : null,
      unitPrice: i.unitPrice,
      mrp: i.mrp,
      quantity: i.quantity,
      lineTotal: i.lineTotal,
    })),
    totals: {
      itemCount: o.totals.itemCount,
      subtotal: o.totals.subtotal,
      mrpTotal: o.totals.mrpTotal,
      discount: o.totals.discount,
      shipping: o.totals.shipping,
      total: o.totals.total,
    },
    shippingAddress: {
      label: a.label ?? 'Home',
      fullName: a.fullName,
      phone: a.phone,
      line1: a.line1,
      line2: a.line2 ?? '',
      city: a.city,
      state: a.state,
      pincode: a.pincode,
    },
    status: o.status,
    statusHistory: o.statusHistory.map((h) => ({
      status: h.status as OrderStatus,
      at: iso(h.at) ?? '',
      note: h.note ?? '',
      actor: h.actor,
    })),
    payment: {
      method: o.payment.method,
      status: o.payment.status ?? null,
      paymentRef: o.payment.paymentRef ?? null,
      attempts: o.payment.attempts ?? 0,
      lastFailureReason: o.payment.lastFailureReason ?? null,
    },
    cancelReason: o.cancelReason ?? null,
    createdAt: iso(o.createdAt) ?? '',
    updatedAt: iso(o.updatedAt) ?? '',
  };
}
