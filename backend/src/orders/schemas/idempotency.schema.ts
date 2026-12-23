import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'idempotency_keys', timestamps: true })
export class IdempotencyRecord {
  @Prop({ type: String, required: true, index: true })
  userId!: string;

  @Prop({ type: String, required: true })
  operation!: string;

  @Prop({ type: String, required: true })
  idempotencyKey!: string;

  @Prop({ type: String })
  resultRefId?: string;

  @Prop({ type: String })
  resultSnapshot?: string;

  @Prop({ type: Date })
  completedAt?: Date;
}

export type IdempotencyRecordDocument = HydratedDocument<IdempotencyRecord>;
export const IdempotencyRecordSchema = SchemaFactory.createForClass(IdempotencyRecord);
IdempotencyRecordSchema.index(
  { userId: 1, operation: 1, idempotencyKey: 1 },
  { unique: true },
);
