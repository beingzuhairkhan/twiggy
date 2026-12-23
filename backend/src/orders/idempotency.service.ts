import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { IdempotencyRecord, IdempotencyRecordDocument } from './schemas/idempotency.schema';
import { sha256Hex } from '../common/utils/crypto';

@Injectable()
export class IdempotencyService {
  private readonly logger = new Logger(IdempotencyService.name);

  constructor(
    @InjectModel(IdempotencyRecord.name)
    private readonly idempotencyModel: Model<IdempotencyRecordDocument>,
  ) {}

  /**
   * Attempts to atomically claim an idempotency key for a given user+operation.
   * Returns 'claimed' on first claim, 'exists' when already claimed previously.
   * Uses a unique compound index so concurrent inserts can't both succeed.
   */
  async tryClaim(params: {
    userId: string;
    operation: string;
    idempotencyKey: string;
  }): Promise<{ status: 'claimed' | 'exists'; existing?: IdempotencyRecordDocument | null }> {
    try {
      await this.idempotencyModel.create(params);
      return { status: 'claimed' };
    } catch (err) {
      if ((err as { code?: number }).code === 11000) {
        const existing = await this.idempotencyModel.findOne(params);
        return { status: 'exists', existing };
      }
      throw err;
    }
  }

  async complete(id: { userId: string; operation: string; idempotencyKey: string }, resultRefId: string, resultSnapshot: string): Promise<void> {
    await this.idempotencyModel.updateOne(
      { ...id },
      { resultRefId, resultSnapshot, completedAt: new Date() },
    );
  }

  async release(id: { userId: string; operation: string; idempotencyKey: string }): Promise<void> {
    await this.idempotencyModel.deleteOne({ ...id });
  }
}
