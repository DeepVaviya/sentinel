import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';
import { ROLES } from '@sentinel/shared';

const membershipSchema = new Schema(
  {
    user: { type: Schema.Types.ObjectId, ref: 'User', required: true },
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true, index: true },
    role: { type: String, enum: ROLES, required: true },
  },
  { timestamps: true },
);
membershipSchema.index({ user: 1, organization: 1 }, { unique: true });

export type MembershipAttrs = InferSchemaType<typeof membershipSchema>;
export type MembershipDoc = HydratedDocumentFromSchema<typeof membershipSchema>;
export const Membership = model('Membership', membershipSchema);
