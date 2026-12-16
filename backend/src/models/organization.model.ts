import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';

const organizationSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    slug: { type: String, required: true, unique: true, lowercase: true, maxlength: 64 },
    /** Monotonic counter used for human-readable incident keys (INC-0001). */
    incidentSeq: { type: Number, default: 0, min: 0 },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);

export type OrganizationAttrs = InferSchemaType<typeof organizationSchema>;
export type OrganizationDoc = HydratedDocumentFromSchema<typeof organizationSchema>;
export const Organization = model('Organization', organizationSchema);
