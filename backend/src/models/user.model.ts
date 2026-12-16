import { Schema, model, type InferSchemaType, type HydratedDocumentFromSchema } from 'mongoose';

const userSchema = new Schema(
  {
    name: { type: String, required: true, trim: true, minlength: 2, maxlength: 80 },
    email: { type: String, required: true, trim: true, lowercase: true, maxlength: 254, unique: true },
    /** bcrypt hash. Never selected unless explicitly requested. */
    passwordHash: { type: String, required: true, select: false },
    lastLoginAt: { type: Date, default: null },
  },
  { timestamps: true },
);

export type UserAttrs = InferSchemaType<typeof userSchema>;
export type UserDoc = HydratedDocumentFromSchema<typeof userSchema>;
export const User = model('User', userSchema);
