import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum SpiceLevel {
  NONE = 0,
  MILD = 1,
  MEDIUM = 2,
  HOT = 3,
}

@Schema({ collection: 'dishes', timestamps: true })
export class Dish {
  @Prop({ type: String })
  sourceId?: string;

  @Prop({ type: Types.ObjectId, ref: 'Restaurant', required: true, index: true })
  restaurantId!: Types.ObjectId;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, required: true, lowercase: true, trim: true, index: true })
  cuisine!: string;

  @Prop({
    type: Number,
    required: true,
    min: 0,
    validate: { validator: Number.isSafeInteger, message: 'price must be a non-negative integer number of paise' },
  })
  price!: number; // paise

  @Prop({ type: Boolean, required: true, index: true })
  isVeg!: boolean;

  @Prop({ type: Boolean, default: false, index: true })
  isJainFriendly!: boolean;

  @Prop({ type: Boolean, default: false })
  containsEgg!: boolean;

  @Prop({ type: Boolean, default: false })
  containsMeat!: boolean;

  @Prop({ type: Boolean, default: false })
  containsFish!: boolean;

  @Prop({ type: Number, min: 0, max: 3, default: 0 })
  spiceLevel!: number;

  @Prop({ type: [String], default: [], index: true })
  allergens!: string[];

  @Prop({ type: Number, default: 15 })
  preparationTime!: number; // minutes

  @Prop({ type: Number, min: 0, max: 5, default: 0 })
  rating!: number;

  @Prop({ type: Boolean, default: true, index: true })
  isAvailable!: boolean;

  @Prop({ type: String })
  category?: string;

  @Prop({ type: String })
  imageUrl?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type DishDocument = HydratedDocument<Dish>;
export const DishSchema = SchemaFactory.createForClass(Dish);
DishSchema.index({ restaurantId: 1, category: 1 });
DishSchema.index({ sourceId: 1 }, { unique: true, sparse: true });
DishSchema.index({ restaurantId: 1, isAvailable: 1 });
DishSchema.index({ restaurantId: 1, category: 1, rating: -1 });
DishSchema.index({ isAvailable: 1, price: 1, restaurantId: 1 });
DishSchema.index({ price: 1, restaurantId: 1 });
DishSchema.index({ name: 'text', description: 'text' });
