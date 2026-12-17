import { Schema, type Connection } from 'mongoose';
import { NOTIFICATION_TEMPLATES } from '@shopsphere/shared';

type Instrument = <S extends Schema>(schema: S) => S;

export function createWorkerModels(conn: Connection, instrument: Instrument = (s) => s) {
  const notificationSchema = new Schema(
    {
      /** One notification per business event, however many times the job runs. */
      dedupeKey: { type: String, required: true, unique: true },
      userId: { type: String, required: true },
      to: { type: String, required: true },
      template: { type: String, enum: NOTIFICATION_TEMPLATES, required: true },
      subject: { type: String, required: true },
      body: { type: String, required: true },
      orderId: { type: String, default: null },
      read: { type: Boolean, default: false },
      channel: { type: String, default: 'simulated-email' },
      correlationId: { type: String, default: null },
      deliveredAt: { type: Date, required: true },
    },
    { timestamps: true },
  );
  notificationSchema.index({ userId: 1, deliveredAt: -1 });

  return { Notification: conn.model('Notification', instrument(notificationSchema)) };
}

export type WorkerModels = ReturnType<typeof createWorkerModels>;
