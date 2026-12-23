import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'dataset_intents', timestamps: true })
export class DatasetIntent {
  @Prop({ type: String, required: true, unique: true, index: true })
  intentId!: string;

  @Prop({ type: Object, required: true })
  payload!: Record<string, unknown>;
}

export type DatasetIntentDocument = HydratedDocument<DatasetIntent>;
export const DatasetIntentSchema = SchemaFactory.createForClass(DatasetIntent);
