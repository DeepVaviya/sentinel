import { Schema, type Connection } from 'mongoose';
import { ROLES } from '@shopsphere/shared';

type Instrument = <S extends Schema>(schema: S) => S;

export function createAuthModels(conn: Connection, instrument: Instrument = (s) => s) {
  const userSchema = new Schema(
    {
      email: { type: String, required: true, unique: true, lowercase: true, trim: true },
      name: { type: String, required: true, trim: true },
      passwordHash: { type: String, required: true, select: false },
      role: { type: String, enum: ROLES, default: 'customer', index: true },
      phone: { type: String, default: '' },
      lastLoginAt: { type: Date, default: null },
    },
    { timestamps: true },
  );
  userSchema.index({ role: 1, createdAt: -1 });

  const sessionSchema = new Schema(
    {
      tokenHash: { type: String, required: true, unique: true },
      userId: { type: Schema.Types.ObjectId, required: true, index: true },
      expiresAt: { type: Date, required: true },
      userAgent: { type: String, default: '' },
      ip: { type: String, default: '' },
    },
    { timestamps: true },
  );
  // MongoDB removes expired sessions automatically.
  sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

  return {
    User: conn.model('User', instrument(userSchema)),
    Session: conn.model('Session', instrument(sessionSchema)),
  };
}

export type AuthModels = ReturnType<typeof createAuthModels>;
