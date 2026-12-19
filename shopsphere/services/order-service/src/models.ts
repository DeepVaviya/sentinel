import { Schema, type Connection } from 'mongoose';
import { ORDER_STATUSES, PAYMENT_METHODS, PAYMENT_STATUSES } from '@shopsphere/shared';

type Instrument = <S extends Schema>(schema: S) => S;

const addressFields = {
  label: { type: String, default: 'Home' },
  fullName: { type: String, required: true },
  phone: { type: String, required: true },
  line1: { type: String, required: true },
  line2: { type: String, default: '' },
  city: { type: String, required: true },
  state: { type: String, required: true },
  pincode: { type: String, required: true },
};

export const COMPENSATION_ACTIONS = ['release', 'restock', 'refund', 'collect'] as const;

export function createOrderModels(conn: Connection, instrument: Instrument = (s) => s) {
  const addressSchema = new Schema(
    {
      userId: { type: String, required: true, index: true },
      ...addressFields,
      isDefault: { type: Boolean, default: false },
    },
    { timestamps: true },
  );

  const orderSchema = new Schema(
    {
      orderNumber: { type: String, required: true, unique: true },
      userId: { type: String, required: true },
      customer: { name: { type: String, required: true }, email: { type: String, required: true } },
      /** Client-generated key: the same checkout submitted twice returns the same order. */
      idempotencyKey: { type: String, default: null },
      items: {
        type: [
          new Schema(
            {
              productId: { type: String, required: true },
              slug: String,
              name: { type: String, required: true },
              brand: String,
              image: { type: new Schema({ url: String, alt: String }, { _id: false }), default: null },
              unitPrice: { type: Number, required: true },
              mrp: { type: Number, required: true },
              quantity: { type: Number, required: true, min: 1 },
              lineTotal: { type: Number, required: true },
            },
            { _id: false },
          ),
        ],
        required: true,
      },
      totals: {
        itemCount: Number,
        subtotal: Number,
        mrpTotal: Number,
        discount: Number,
        shipping: Number,
        total: Number,
      },
      shippingAddress: new Schema(addressFields, { _id: false }),
      status: { type: String, enum: ORDER_STATUSES, required: true },
      statusHistory: {
        type: [
          new Schema(
            {
              status: String,
              at: Date,
              note: String,
              actor: { type: String, enum: ['customer', 'admin', 'system'] },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
      payment: {
        method: { type: String, enum: PAYMENT_METHODS, required: true },
        status: { type: String, enum: [...PAYMENT_STATUSES, null], default: null },
        paymentRef: { type: String, default: null },
        attempts: { type: Number, default: 0 },
        lastFailureReason: { type: String, default: null },
      },
      /** Payment attempt number; each attempt has its own reservation and payment idempotency key. */
      attempt: { type: Number, default: 1 },
      reservationId: { type: String, required: true },
      cancelReason: { type: String, default: null },
      /** Compensating actions that failed (a service was down) and are retried by reconciliation. */
      pendingCompensation: {
        type: [
          new Schema(
            { action: { type: String, enum: COMPENSATION_ACTIONS }, ref: String, at: Date },
            { _id: false },
          ),
        ],
        default: [],
      },
      pendingNotifications: {
        type: [new Schema({ template: String, dedupe: String, vars: Schema.Types.Mixed }, { _id: false })],
        default: undefined,
      },
      deliveryPending: Boolean,
      cartCleanup: {
        type: [new Schema({ productId: String, lineKey: String, through: Number }, { _id: false })],
        default: undefined,
      },
      followUps: {
        queued: { type: Boolean, default: false },
        confirmationSentAt: { type: Date, default: null },
      },
      source: { type: String, enum: ['checkout', 'seed'], default: 'checkout' },
    },
    { timestamps: true },
  );
  orderSchema.index(
    { userId: 1, idempotencyKey: 1 },
    { unique: true, partialFilterExpression: { idempotencyKey: { $type: 'string' } } },
  );
  orderSchema.index({ userId: 1, createdAt: -1 });
  orderSchema.index({ status: 1, updatedAt: 1 });
  orderSchema.index({ createdAt: -1 });

  const counterSchema = new Schema({
    _id: { type: String, required: true },
    seq: { type: Number, default: 0 },
  });

  return {
    Address: conn.model('Address', instrument(addressSchema)),
    Order: conn.model('Order', instrument(orderSchema)),
    Counter: conn.model('Counter', instrument(counterSchema)),
  };
}

export type OrderModels = ReturnType<typeof createOrderModels>;
