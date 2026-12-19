import { Schema, type Connection } from 'mongoose';

type Instrument = <S extends Schema>(schema: S) => S;

export function createCartModels(conn: Connection, instrument: Instrument = (s) => s) {
  const cartSchema = new Schema(
    {
      userId: { type: String, required: true, unique: true },
      items: {
        type: [
          new Schema(
            {
              productId: { type: String, required: true },
              quantity: { type: Number, required: true, min: 1 },
              lineKey: String,
              removed: { type: Number, default: 0 },
              addedAt: { type: Date, default: Date.now },
            },
            { _id: false },
          ),
        ],
        default: [],
      },
    },
    { timestamps: true },
  );

  const wishlistSchema = new Schema(
    {
      userId: { type: String, required: true, unique: true },
      productIds: { type: [String], default: [] },
    },
    { timestamps: true },
  );

  return {
    Cart: conn.model('Cart', instrument(cartSchema)),
    Wishlist: conn.model('Wishlist', instrument(wishlistSchema)),
  };
}

export type CartModels = ReturnType<typeof createCartModels>;
