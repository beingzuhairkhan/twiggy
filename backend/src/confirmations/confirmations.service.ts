import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { OrderConfirmation, OrderConfirmationDocument, ConfirmationStatus } from './schemas/order-confirmation.schema';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { CartDocument } from '../cart/schemas/cart.schema';
import { sha256Hex } from '../common/utils/crypto';
import { getEnvNumber } from '../config/env.helper';

@Injectable()
export class ConfirmationsService {
  private readonly logger = new Logger(ConfirmationsService.name);

  constructor(
    @InjectModel(OrderConfirmation.name)
    private readonly confirmationModel: Model<OrderConfirmationDocument>,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async createConfirmation(params: {
    userId: string;
    cart: CartDocument;
    cartHash: string;
    pricingSnapshot: { subtotal: number; deliveryFee: number; tax: number; total: number; currency: 'INR' };
    requiresHighValueConfirmation: boolean;
    deliveryAddress?: Record<string, string>;
    specialInstructions?: string;
  }): Promise<OrderConfirmationDocument> {
    const ttl = getEnvNumber(this.config, 'ORDER_CONFIRMATION_TTL_SECONDS', 300);
    const confirmationId = randomBytes(24).toString('base64url');
    const confirmation = await this.confirmationModel.create({
      confirmationId,
      userId: new Types.ObjectId(params.userId),
      cartId: params.cart._id as Types.ObjectId,
      cartVersion: params.cart.version,
      cartHash: params.cartHash,
      pricingSnapshot: params.pricingSnapshot,
      requiresHighValueConfirmation: params.requiresHighValueConfirmation,
      deliveryAddress: params.deliveryAddress,
      specialInstructions: params.specialInstructions,
      expiresAt: new Date(Date.now() + ttl * 1000),
      status: ConfirmationStatus.PENDING,
    });
    return confirmation;
  }

  async findPending(confirmationId: string): Promise<OrderConfirmationDocument | null> {
    const c = await this.confirmationModel.findOne({ confirmationId });
    if (!c) return null;
    if (c.status === ConfirmationStatus.PENDING && c.expiresAt.getTime() < Date.now()) {
      c.status = ConfirmationStatus.EXPIRED;
      await c.save();
    }
    return c;
  }

  /**
   * Atomically consumes a pending, unexpired confirmation.
   * Returns the consumed doc, or null if not found.
   * Throws when expired, already consumed, or stale (hash/version mismatch).
   */
  async consumeAtomically(params: {
    confirmationId: string;
    userId: string;
    cartId: string;
    cartVersion: number;
    cartHash: string;
    pricingSnapshot: { subtotal: number; deliveryFee: number; tax: number; total: number; currency: 'INR' };
    explicitHighValueConfirmation?: boolean;
  }): Promise<{ consumed: OrderConfirmationDocument } | { error: string; code: string }> {
    const existing = await this.confirmationModel.findOne({ confirmationId: params.confirmationId });
    if (!existing) return { error: 'Confirmation not found.', code: 'CONFIRMATION_NOT_FOUND' };
    if (String(existing.userId) !== params.userId) return { error: 'Confirmation not owned by user.', code: 'CONFIRMATION_NOT_FOUND' };
    if (String(existing.cartId) !== params.cartId) return { error: 'Confirmation is not bound to this cart.', code: 'CONFIRMATION_STALE' };
    if (existing.status === ConfirmationStatus.CONSUMED) return { error: 'Confirmation already used.', code: 'CONFIRMATION_CONSUMED' };
    if (existing.status === ConfirmationStatus.EXPIRED || existing.expiresAt.getTime() < Date.now()) {
      return { error: 'Confirmation expired.', code: 'CONFIRMATION_EXPIRED' };
    }
    if (existing.cartVersion !== params.cartVersion) {
      return { error: 'Cart changed after confirmation. Please preview again.', code: 'CONFIRMATION_STALE' };
    }
    if (existing.cartHash !== params.cartHash) {
      return { error: 'Cart contents changed after confirmation. Please preview again.', code: 'CONFIRMATION_STALE' };
    }
    if (
      existing.pricingSnapshot.subtotal !== params.pricingSnapshot.subtotal ||
      existing.pricingSnapshot.deliveryFee !== params.pricingSnapshot.deliveryFee ||
      existing.pricingSnapshot.tax !== params.pricingSnapshot.tax ||
      existing.pricingSnapshot.total !== params.pricingSnapshot.total ||
      existing.pricingSnapshot.currency !== params.pricingSnapshot.currency
    ) {
      return { error: 'Pricing changed after confirmation. Please preview again.', code: 'CONFIRMATION_STALE' };
    }
    if (existing.requiresHighValueConfirmation && params.explicitHighValueConfirmation !== true) {
      return {
        error: 'Explicit confirmation is required for orders above the high-value threshold.',
        code: 'HIGH_VALUE_CONFIRMATION_REQUIRED',
      };
    }

    const updated = await this.confirmationModel.findOneAndUpdate(
      {
        confirmationId: params.confirmationId,
        userId: new Types.ObjectId(params.userId),
        cartId: new Types.ObjectId(params.cartId),
        cartVersion: params.cartVersion,
        cartHash: params.cartHash,
        'pricingSnapshot.subtotal': params.pricingSnapshot.subtotal,
        'pricingSnapshot.deliveryFee': params.pricingSnapshot.deliveryFee,
        'pricingSnapshot.tax': params.pricingSnapshot.tax,
        'pricingSnapshot.total': params.pricingSnapshot.total,
        'pricingSnapshot.currency': params.pricingSnapshot.currency,
        ...(existing.requiresHighValueConfirmation
          ? { requiresHighValueConfirmation: true }
          : { requiresHighValueConfirmation: { $ne: true } }),
        status: ConfirmationStatus.PENDING,
        expiresAt: { $gt: new Date() },
      },
      {
        $set: {
          status: ConfirmationStatus.CONSUMED,
          consumedAt: new Date(),
          ...(existing.requiresHighValueConfirmation ? { highValueConfirmedAt: new Date() } : {}),
        },
      },
      { new: true },
    );
    if (!updated) {
      return { error: 'Confirmation already used or expired.', code: 'CONFIRMATION_CONSUMED' };
    }
    return { consumed: updated };
  }
}
