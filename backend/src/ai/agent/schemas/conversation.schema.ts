import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument, Types } from 'mongoose';

export interface ConversationMessage {
  role: 'user' | 'assistant' | 'tool' | 'system';
  content: string;
  toolName?: string;
  timestamp: Date;
}

export type AgentStateName =
  | 'IDLE'
  | 'UNDERSTANDING_REQUEST'
  | 'NEEDS_CLARIFICATION'
  | 'SEARCHING'
  | 'RECOMMENDING'
  | 'CART_MODIFICATION'
  | 'PREVIEW_READY'
  | 'AWAITING_CONFIRMATION'
  | 'PLACING_ORDER'
  | 'ORDER_PLACED'
  | 'TRACKING_ORDER'
  | 'ERROR';

@Schema({ collection: 'conversations', timestamps: true })
export class Conversation {
  @Prop({ type: Types.ObjectId, required: true, index: true })
  userId!: Types.ObjectId;

  @Prop({ type: String, required: true, unique: true })
  conversationId!: string;

  @Prop({
    type: [
      {
        role: String,
        content: String,
        toolName: String,
        timestamp: Date,
      },
    ],
    default: [],
  })
  messages!: ConversationMessage[];

  @Prop({ type: String })
  agentState?: AgentStateName;

  @Prop({ type: Object })
  agentContext?: Record<string, unknown>;

  @Prop({ type: Date })
  lastActivityAt?: Date;

  createdAt?: Date;
  updatedAt?: Date;
}

export type ConversationDocument = HydratedDocument<Conversation>;
export const ConversationSchema = SchemaFactory.createForClass(Conversation);
ConversationSchema.index({ userId: 1, updatedAt: -1 });
ConversationSchema.index({ lastActivityAt: 1 }, { expireAfterSeconds: 86400 * 7 });
