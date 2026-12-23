import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum ConfirmationStatus {
  PENDING = 'pending',
  CONSUMED = 'consumed',
  EXPIRED = 'expired',
}

export interface ConfirmationPricingSnapshot {
  subtotal: number;
  deliveryFee: number;
  tax: number;
  total: number;
  currency: 'INR';
}

@Schema({ collection: 'order_confirmations', timestamps: true })
export class OrderConfirmation {
  @Prop({ type: String, required: true, unique: true, index: true })
  confirmationId!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, required: true })
  cartId!: Types.ObjectId;

  @Prop({ type: Number, required: true })
  cartVersion!: number;

  @Prop({ type: String, required: true })
  cartHash!: string;

  @Prop({ type: Object, required: true })
  pricingSnapshot!: ConfirmationPricingSnapshot;

  @Prop({ type: Boolean, required: true, default: false })
  requiresHighValueConfirmation!: boolean;

  @Prop({ type: Object })
  deliveryAddress?: Record<string, string>;

  @Prop({ type: String })
  specialInstructions?: string;

  @Prop({ type: Date, required: true })
  expiresAt!: Date;

  @Prop({ type: Date })
  consumedAt?: Date;

  @Prop({ type: Date })
  highValueConfirmedAt?: Date;

  @Prop({ type: String, enum: Object.values(ConfirmationStatus), required: true, index: true })
  status!: ConfirmationStatus;

  createdAt?: Date;
  updatedAt?: Date;
}

export type OrderConfirmationDocument = HydratedDocument<OrderConfirmation>;
export const OrderConfirmationSchema = SchemaFactory.createForClass(OrderConfirmation);
OrderConfirmationSchema.index({ expiresAt: 1 }, { expireAfterSeconds: 0 });
OrderConfirmationSchema.index({ userId: 1, status: 1 });
