import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

@Schema({ collection: 'group_carts', timestamps: true })
export class GroupCart {
  @Prop({ type: String, required: true, unique: true, index: true })
  token!: string;

  @Prop({ type: Types.ObjectId, required: true, index: true })
  ownerUserId!: Types.ObjectId;

  @Prop({ type: [Types.ObjectId], default: [] })
  participantUserIds!: Types.ObjectId[];

  @Prop({ type: Date, required: true, index: true })
  expiresAt!: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type GroupCartDocument = HydratedDocument<GroupCart>;
export const GroupCartSchema = SchemaFactory.createForClass(GroupCart);
