import { Prop, Schema, SchemaFactory } from '@nestjs/mongoose';
import { HydratedDocument } from 'mongoose';

@Schema({ collection: 'audit_logs', timestamps: true })
export class AuditLog {
  @Prop({ type: String, index: true })
  userId?: string;

  @Prop({ type: String, required: true, index: true })
  action!: string;

  @Prop({ type: String })
  resourceId?: string;

  @Prop({ type: Date, default: Date.now })
  timestamp!: Date;

  @Prop({ type: String })
  requestId?: string;

  @Prop({ type: Object })
  metadata?: Record<string, unknown>;
}

export type AuditLogDocument = HydratedDocument<AuditLog>;
export const AuditLogSchema = SchemaFactory.createForClass(AuditLog);
AuditLogSchema.index({ userId: 1, timestamp: -1 });
AuditLogSchema.index({ createdAt: 1 }, { expireAfterSeconds: 86400 * 90 });
