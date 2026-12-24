import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export interface GroupCartItem {
  memberUserId: Types.ObjectId;
  dishId: Types.ObjectId;
  name: string;
  quantity: number;
  unitPriceSnapshot: number;
  itemTotal: number;
  isVeg: boolean;
  isJainFriendly: boolean;
  containsEgg: boolean;
  containsMeat: boolean;
  containsFish: boolean;
  allergens: string[];
  spiceLevel: number;
}

export enum GroupCartStatus {
  OPEN = 'OPEN',
  LOCKED = 'LOCKED',
  PLACED = 'PLACED',
}

@Schema({ collection: 'group_carts', timestamps: true })
export class GroupCart {
  @Prop({ type: String, required: true, unique: true, index: true })
  token!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  ownerUserId!: Types.ObjectId;

  @Prop({ type: Types.ObjectId, ref: 'Restaurant', required: true, index: true })
  restaurantId!: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], default: [] })
  participantUserIds!: Types.ObjectId[];

  @Prop({
    type: [
      {
        memberUserId: Types.ObjectId,
        dishId: Types.ObjectId,
        name: String,
        quantity: Number,
        unitPriceSnapshot: Number,
        itemTotal: Number,
        isVeg: Boolean,
        isJainFriendly: Boolean,
        containsEgg: Boolean,
        containsMeat: Boolean,
        containsFish: Boolean,
        allergens: [String],
        spiceLevel: Number,
      },
    ],
    default: [],
  })
  items!: GroupCartItem[];

  @Prop({ type: String, enum: Object.values(GroupCartStatus), default: GroupCartStatus.OPEN, index: true })
  status!: GroupCartStatus;

  @Prop({ type: Date, required: true, index: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type GroupCartDocument = HydratedDocument<GroupCart>;
export const GroupCartSchema = SchemaFactory.createForClass(GroupCart);
