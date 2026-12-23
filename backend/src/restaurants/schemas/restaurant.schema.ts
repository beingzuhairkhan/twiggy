import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export interface LocationPoint {
  type: 'Point';
  coordinates: [number, number]; // [lng, lat]
}

@Schema({ collection: 'restaurants', timestamps: true })
export class Restaurant {
  @Prop({ type: String })
  sourceId?: string;

  @Prop({ type: String, required: true, trim: true })
  name!: string;

  @Prop({ type: String, default: '' })
  description!: string;

  @Prop({ type: String, required: true, lowercase: true, trim: true, index: true })
  cuisine!: string;

  @Prop({ type: String, required: true, lowercase: true, trim: true, index: true })
  city!: string;

  @Prop({ type: { type: String, enum: ['Point'] }, coordinates: { type: [Number] } })
  location?: { type: 'Point'; coordinates: [number, number] };

  @Prop({ type: String })
  address?: string;

  @Prop({ type: Number, min: 0, max: 5, default: 0 })
  rating!: number;

  @Prop({ type: Boolean, default: true, index: true })
  isOpen!: boolean;

  @Prop({ type: String })
  openingHours?: string;

  @Prop({ type: Number, default: 10000 }) // meters
  deliveryRadius!: number;

  @Prop({ type: Number, default: 30 })
  averagePreparationTime!: number; // minutes

  @Prop({ type: Number, default: 0 })
  deliveryFee!: number; // paise

  @Prop({ type: Number, default: 0 })
  minimumOrderAmount!: number; // paise

  @Prop({ type: Boolean, default: false, index: true })
  hasVegOptions!: boolean;

  @Prop({ type: Boolean, default: false })
  hasJainOptions!: boolean;

  createdAt?: Date;
  updatedAt?: Date;
}

export type RestaurantDocument = HydratedDocument<Restaurant>;
export const RestaurantSchema = SchemaFactory.createForClass(Restaurant);
RestaurantSchema.index({ location: '2dsphere' });
RestaurantSchema.index({ sourceId: 1 }, { unique: true, sparse: true });
RestaurantSchema.index({ city: 1, cuisine: 1 });
RestaurantSchema.index({ city: 1, isOpen: 1, rating: -1 });
RestaurantSchema.index({ city: 1, deliveryFee: 1 });
RestaurantSchema.index({ name: 'text', cuisine: 'text' });
