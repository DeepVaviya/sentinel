import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';
import { PROJECT_ENVIRONMENTS } from '@sentinel/shared';

const projectSchema = new Schema(
  {
    organization: { type: Schema.Types.ObjectId, ref: 'Organization', required: true },
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 60 },
    slug: { type: String, required: true, lowercase: true, maxlength: 64 },
    description: { type: String, trim: true, maxlength: 280, default: '' },
    environment: { type: String, enum: PROJECT_ENVIRONMENTS, default: 'development' },
    createdBy: { type: Schema.Types.ObjectId, ref: 'User', required: true },
  },
  { timestamps: true },
);
projectSchema.index({ organization: 1, slug: 1 }, { unique: true });
projectSchema.index({ organization: 1, createdAt: -1 });

export type ProjectAttrs = InferSchemaType<typeof projectSchema>;
export type ProjectDoc = HydratedDocumentFromSchema<typeof projectSchema>;
export const Project = model('Project', projectSchema);
