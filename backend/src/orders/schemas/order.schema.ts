import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export enum OrderStatus {
  PLACED = 'PLACED',
  ACCEPTED = 'ACCEPTED',
  PREPARING = 'PREPARING',
  OUT_FOR_DELIVERY = 'OUT_FOR_DELIVERY',
  DELIVERED = 'DELIVERED',
  CANCELLED = 'CANCELLED',
}

export const CANCELLABLE_STATUSES: OrderStatus[] = [OrderStatus.PLACED, OrderStatus.ACCEPTED];

export const STATUS_TRANSITIONS: Record<OrderStatus, OrderStatus[]> = {
  [OrderStatus.PLACED]: [OrderStatus.ACCEPTED, OrderStatus.CANCELLED],
  [OrderStatus.ACCEPTED]: [OrderStatus.PREPARING, OrderStatus.CANCELLED],
  [OrderStatus.PREPARING]: [OrderStatus.OUT_FOR_DELIVERY],
  [OrderStatus.OUT_FOR_DELIVERY]: [OrderStatus.DELIVERED],
  [OrderStatus.DELIVERED]: [],
  [OrderStatus.CANCELLED]: [],
};

export interface OrderItem {
  dishId: Types.ObjectId;
  name: string;
  quantity: number;
  unitPriceSnapshot: number;
  itemTotal: number;
  selectedCustomizations: Record<string, string>;
  isVeg: boolean;
  isJainFriendly: boolean;
  containsEgg: boolean;
  containsMeat: boolean;
  containsFish: boolean;
  allergens: string[];
  spiceLevel: number;
}

export interface StatusHistoryEntry {
  status: OrderStatus;
  timestamp: Date;
  note?: string;
}

export interface PricingSnapshot {
  subtotal: number;
  deliveryFee: number;
  tax: number;
  total: number;
  currency: 'INR';
}

@Schema({ collection: 'orders', timestamps: true })
export class Order {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Restaurant', required: true, index: true })
  restaurantId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId })
  sourceCartId?: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true })
  orderNumber!: string;

  @Prop({
    type: [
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
    ],
    required: true,
  })
  items!: OrderItem[];

  @Prop({ type: Object })
  deliveryAddressSnapshot!: Record<string, string>;

  @Prop({ type: Object })
  pricingSnapshot!: PricingSnapshot;

  @Prop({ type: Number, required: true })
  subtotal!: number;

  @Prop({ type: Number, required: true })
  deliveryFee!: number;

  @Prop({ type: Number, required: true })
  tax!: number;

  @Prop({ type: Number, required: true })
  total!: number;

  @Prop({ type: String, enum: Object.values(OrderStatus), required: true, index: true })
  status!: OrderStatus;

  @Prop({ type: Date })
  estimatedDeliveryTime?: Date;

  @Prop({ type: [{ status: String, timestamp: Date, note: String }], default: [] })
  statusHistory!: StatusHistoryEntry[];

  @Prop({ type: String })
  cancellationReason?: string;

  @Prop({ type: String, index: true })
  idempotencyKey?: string;

  createdAt?: Date;
  updatedAt?: Date;
}

export type OrderDocument = HydratedDocument<Order>;
export const OrderSchema = SchemaFactory.createForClass(Order);
OrderSchema.index({ userId: 1, createdAt: -1 });
OrderSchema.index({ userId: 1, idempotencyKey: 1 }, { unique: true, sparse: true });
OrderSchema.index({ status: 1, updatedAt: 1 });
