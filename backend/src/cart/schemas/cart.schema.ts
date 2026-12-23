import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum CartStatus {
  ACTIVE = 'active',
  CONVERTED = 'converted',
  ABANDONED = 'abandoned',
}

export interface CartItem {
  dishId: Types.ObjectId;
  name: string;
  quantity: number;
  unitPriceSnapshot: number; // paise
  itemTotal: number; // paise
  selectedCustomizations: Record<string, string>;
  isVeg: boolean;
  isJainFriendly: boolean;
  containsEgg: boolean;
  containsMeat: boolean;
  containsFish: boolean;
  allergens: string[];
  spiceLevel: number;
}

@Schema({ collection: 'carts', timestamps: true })
export class Cart {
  @Prop({ type: Types.ObjectId, required: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Restaurant' })
  restaurantId?: Types.ObjectId;

  @Prop({ type: [
    {
      dishId: Types.ObjectId,
      name: String,
      quantity: Number,
      unitPriceSnapshot: Number,
      itemTotal: Number,
      selectedCustomizations: { type: Map, of: String },
      isVeg: Boolean,
      isJainFriendly: Boolean,
      containsEgg: Boolean,
      containsMeat: Boolean,
      containsFish: Boolean,
      allergens: [String],
      spiceLevel: Number,
    },
  ], default: [] })
  items!: CartItem[];

  @Prop({ type: Number, default: 0 })
  subtotal!: number; // paise

  @Prop({ type: Number, default: 0 })
  deliveryFee!: number; // paise

  @Prop({ type: Number, default: 0 })
  tax!: number; // paise

  @Prop({ type: Number, default: 0 })
  total!: number; // paise

  @Prop({ type: Number, default: 1 })
  version!: number;

  @Prop({ type: String, enum: Object.values(CartStatus), default: CartStatus.ACTIVE })
  status!: CartStatus;

  createdAt?: Date;
  updatedAt?: Date;
}

export type CartDocument = HydratedDocument<Cart>;
export const CartSchema = SchemaFactory.createForClass(Cart);
CartSchema.index({ userId: 1, status: 1 });
CartSchema.index(
  { userId: 1 },
  {
    name: 'userId_1_active',
    unique: true,
    partialFilterExpression: { status: CartStatus.ACTIVE },
  },
);
