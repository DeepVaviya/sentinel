import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';

/**
 * Server-side session. Only the SHA-256 hash of the random cookie token is stored, so a database
 * leak does not expose usable session tokens. MongoDB's TTL monitor deletes expired sessions.
 */
const sessionSchema = new Schema(
  {
    tokenHash: { type: String, required: true, unique: true },
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true, index: true },
    activeOrganization: { type: Schema.Types.ObjectId, ref: 'Organization', default: null },
    expiresAt: { type: Date, required: true },
    lastSeenAt: { type: Date, default: () => new Date() },
    userAgent: { type: String, maxlength: 300, default: '' },
    ip: { type: String, maxlength: 64, default: '' },
  },
  { timestamps: true },
);
sessionSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });

export type SessionAttrs = InferSchemaType<typeof sessionSchema>;
export type SessionDoc = HydratedDocumentFromSchema<typeof sessionSchema>;
export const Session = model('Session', sessionSchema);
