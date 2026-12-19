import { Schema, type Connection } from 'mongoose';

type Instrument = <S extends Schema>(schema: S) => S;

const imageSchema = new Schema(
  {
    url: { type: String, required: true },
    alt: { type: String, default: '' },
    credit: String,
    creditUrl: String,
  },
  { _id: false },
);

export const RESERVATION_STATUSES = [
  'pending',
  'held',
  'committed',
  'released',
  'restocked',
  'failed',
] as const;
export type ReservationStatus = (typeof RESERVATION_STATUSES)[number];

export function createProductModels(conn: Connection, instrument: Instrument = (s) => s) {
  const categorySchema = new Schema(
    {
      slug: { type: String, required: true, unique: true },
      name: { type: String, required: true },
      description: { type: String, default: '' },
      image: { type: imageSchema, default: null },
      archived: { type: Boolean, default: false },
      nameKey: { type: String, unique: true, sparse: true },
      sortOrder: { type: Number, default: 0 },
    },
    { timestamps: true },
  );

  const productSchema = new Schema(
    {
      slug: { type: String, required: true, unique: true },
      name: { type: String, required: true, trim: true },
      brand: { type: String, required: true, trim: true },
      description: { type: String, required: true },
      highlights: { type: [String], default: [] },
      category: { type: String, required: true },
      price: { type: Number, required: true, min: 1 },
      mrp: { type: Number, required: true, min: 1 },
      images: { type: [imageSchema], default: [] },
      tags: { type: [String], default: [] },
      attributes: { type: Map, of: String, default: {} },
      verifiedRating: Number,
      verifiedCount: Number,
      reviews: {
        type: [
          new Schema(
            { reviewId: String, owner: String, stars: Number, text: String, at: Date },
            { _id: false },
          ),
        ],
        default: undefined,
        select: false,
      },
      rating: { type: Number, default: 0, min: 0, max: 5 },
      ratingCount: { type: Number, default: 0, min: 0 },
      /** Units available to sell. Units held for in-flight checkouts are moved to `reserved`. */
      stock: { type: Number, required: true, min: 0, default: 0 },
      reserved: { type: Number, required: true, min: 0, default: 0 },
      soldCount: { type: Number, default: 0, min: 0 },
      active: { type: Boolean, default: true },
      featured: { type: Boolean, default: false },
    },
    { timestamps: true },
  );
  productSchema.index(
    { name: 'text', brand: 'text', tags: 'text', description: 'text' },
    { name: 'product_search', weights: { name: 10, brand: 6, tags: 4, description: 1 } },
  );
  productSchema.index({ active: 1, category: 1, price: 1 });
  productSchema.index({ active: 1, soldCount: -1 });
  productSchema.index({ active: 1, createdAt: -1 });
  productSchema.index({ active: 1, rating: -1 });
  productSchema.index({ active: 1, featured: 1 });
  productSchema.index({ stock: 1 });

  const reservationSchema = new Schema(
    {
      reservationId: { type: String, required: true, unique: true },
      orderId: { type: String, required: true, index: true },
      items: {
        type: [
          new Schema(
            {
              productId: { type: Schema.Types.ObjectId, required: true },
              quantity: { type: Number, required: true, min: 1 },
            },
            { _id: false },
          ),
        ],
        required: true,
      },
      status: { type: String, enum: RESERVATION_STATUSES, required: true, default: 'pending' },
      failure: { type: Schema.Types.Mixed, default: null },
      expiresAt: { type: Date, required: true },
    },
    { timestamps: true },
  );
  reservationSchema.index({ status: 1, expiresAt: 1 });

  return {
    Category: conn.model('Category', instrument(categorySchema)),
    Product: conn.model('Product', instrument(productSchema)),
    Reservation: conn.model('Reservation', instrument(reservationSchema)),
  };
}

export type ProductModels = ReturnType<typeof createProductModels>;
