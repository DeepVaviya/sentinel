import { Schema, type Connection } from 'mongoose';
import { PAYMENT_METHODS, PAYMENT_STATUSES, SIMULATED_OUTCOMES } from '@shopsphere/shared';

type Instrument = <S extends Schema>(schema: S) => S;

export function createPaymentModels(conn: Connection, instrument: Instrument = (s) => s) {
  const paymentSchema = new Schema(
    {
      paymentRef: { type: String, required: true, unique: true },
      /** One payment per order attempt: retries of the same attempt return this record. */
      idempotencyKey: { type: String, required: true, unique: true },
      orderId: { type: String, required: true, index: true },
      orderNumber: { type: String, required: true },
      userId: { type: String, required: true, index: true },
      attempt: { type: Number, required: true, min: 1 },
      method: { type: String, enum: PAYMENT_METHODS, required: true },
      amount: { type: Number, required: true, min: 0 },
      currency: { type: String, default: 'INR' },
      status: { type: String, enum: PAYMENT_STATUSES, required: true, index: true },
      simulatedOutcome: { type: String, enum: [...SIMULATED_OUTCOMES, null], default: null },
      failureReason: { type: String, default: null },
      processingMs: { type: Number, default: null },
      refundedAmount: { type: Number, default: 0 },
      refunds: {
        type: [new Schema({ refundRef: String, amount: Number, reason: String, at: Date }, { _id: false })],
        default: [],
      },
      timeline: {
        type: [new Schema({ status: String, at: Date, note: String }, { _id: false })],
        default: [],
      },
      /** Always true: ShopSphere never moves real money. */
      simulated: { type: Boolean, default: true, immutable: true },
    },
    { timestamps: true },
  );
  paymentSchema.index({ createdAt: -1 });
  paymentSchema.index({ method: 1, status: 1 });

  return { Payment: conn.model('Payment', instrument(paymentSchema)) };
}

export type PaymentModels = ReturnType<typeof createPaymentModels>;
