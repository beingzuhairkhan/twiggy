import { Model } from 'mongoose';
import { ConfirmationsService } from '../../src/confirmations/confirmations.service';
import { OrderConfirmationDocument, ConfirmationStatus } from '../../src/confirmations/schemas/order-confirmation.schema';
import { IdempotencyService } from '../../src/orders/idempotency.service';
import { IdempotencyRecordDocument } from '../../src/orders/schemas/idempotency.schema';

const confirmationParams = {
  confirmationId: 'confirmation',
  userId: 'aaaaaaaaaaaaaaaaaaaaaaaa',
  cartId: 'bbbbbbbbbbbbbbbbbbbbbbbb',
  cartVersion: 4,
  cartHash: 'cart-hash',
  pricingSnapshot: { subtotal: 1000, deliveryFee: 200, tax: 50, total: 1250, currency: 'INR' as const },
};

function confirmation(status = ConfirmationStatus.PENDING, overrides: Record<string, unknown> = {}) {
  return {
    confirmationId: confirmationParams.confirmationId,
    userId: confirmationParams.userId,
    cartId: confirmationParams.cartId,
    cartVersion: confirmationParams.cartVersion,
    cartHash: confirmationParams.cartHash,
    pricingSnapshot: confirmationParams.pricingSnapshot,
    requiresHighValueConfirmation: false,
    expiresAt: new Date(Date.now() + 60_000),
    status,
    ...overrides,
  } as unknown as OrderConfirmationDocument;
}

describe('confirmation consume and idempotency claims', () => {
  it('binds confirmation to user, cart, version, hash, and every price field', async () => {
    const doc = confirmation();
    const model = {
      findOne: jest.fn().mockResolvedValue(doc),
      findOneAndUpdate: jest.fn().mockResolvedValue({ ...doc, status: ConfirmationStatus.CONSUMED }),
    } as unknown as Model<OrderConfirmationDocument>;
    const service = new ConfirmationsService(model, {} as never);

    const result = await service.consumeAtomically(confirmationParams);
    expect('consumed' in result).toBe(true);
    expect((model.findOneAndUpdate as jest.Mock).mock.calls[0][0]).toMatchObject({
      userId: expect.anything(),
      cartId: expect.anything(),
      cartVersion: 4,
      cartHash: 'cart-hash',
      'pricingSnapshot.subtotal': 1000,
      'pricingSnapshot.deliveryFee': 200,
      'pricingSnapshot.tax': 50,
      'pricingSnapshot.total': 1250,
    });
  });

  it.each([
    [{ cartId: 'cccccccccccccccccccccccc' }, 'CONFIRMATION_STALE'],
    [{ cartVersion: 5 }, 'CONFIRMATION_STALE'],
    [{ cartHash: 'changed' }, 'CONFIRMATION_STALE'],
    [{ pricingSnapshot: { ...confirmationParams.pricingSnapshot, tax: 51 } }, 'CONFIRMATION_STALE'],
    [{ expiresAt: new Date(Date.now() - 1) }, 'CONFIRMATION_EXPIRED'],
    [{ status: ConfirmationStatus.CONSUMED }, 'CONFIRMATION_CONSUMED'],
  ])('rejects stale/expired/reused confirmation variants', async (overrides, expectedCode) => {
    const model = {
      findOne: jest.fn().mockResolvedValue(confirmation(ConfirmationStatus.PENDING, overrides)),
    } as unknown as Model<OrderConfirmationDocument>;
    const service = new ConfirmationsService(model, {} as never);
    const result = await service.consumeAtomically(confirmationParams);
    expect('error' in result && result.code).toBe(expectedCode);
  });

  it('atomically permits only one concurrent consume', async () => {
    const doc = confirmation();
    let consumed = false;
    const model = {
      findOne: jest.fn().mockResolvedValue(doc),
      findOneAndUpdate: jest.fn().mockImplementation(async () => {
        if (consumed) return null;
        consumed = true;
        return { ...doc, status: ConfirmationStatus.CONSUMED };
      }),
    } as unknown as Model<OrderConfirmationDocument>;
    const service = new ConfirmationsService(model, {} as never);
    const results = await Promise.all([
      service.consumeAtomically(confirmationParams),
      service.consumeAtomically(confirmationParams),
    ]);
    expect(results.filter((result) => 'consumed' in result)).toHaveLength(1);
    expect(results.filter((result) => 'error' in result)).toHaveLength(1);
  });

  it('requires explicit acknowledgement for a high-value preview before atomic consumption', async () => {
    const doc = confirmation(ConfirmationStatus.PENDING, { requiresHighValueConfirmation: true });
    const model = {
      findOne: jest.fn().mockResolvedValue(doc),
      findOneAndUpdate: jest.fn().mockResolvedValue({ ...doc, status: ConfirmationStatus.CONSUMED }),
    } as unknown as Model<OrderConfirmationDocument>;
    const service = new ConfirmationsService(model, {} as never);

    const withoutAcknowledgement = await service.consumeAtomically(confirmationParams);
    expect(withoutAcknowledgement).toMatchObject({ error: expect.any(String), code: 'HIGH_VALUE_CONFIRMATION_REQUIRED' });
    expect(model.findOneAndUpdate).not.toHaveBeenCalled();

    const withAcknowledgement = await service.consumeAtomically({
      ...confirmationParams,
      explicitHighValueConfirmation: true,
    });
    expect('consumed' in withAcknowledgement).toBe(true);
    expect(model.findOneAndUpdate).toHaveBeenCalledWith(
      expect.objectContaining({ requiresHighValueConfirmation: true }),
      expect.objectContaining({ $set: expect.objectContaining({ highValueConfirmedAt: expect.any(Date) }) }),
      { new: true },
    );
  });

  it('claims a repeated idempotency key once under concurrency', async () => {
    let claimed = false;
    const record = { resultRefId: 'order-1' } as IdempotencyRecordDocument;
    const model = {
      create: jest.fn().mockImplementation(async () => {
        if (claimed) throw { code: 11000 };
        claimed = true;
        return record;
      }),
      findOne: jest.fn().mockResolvedValue(record),
    } as unknown as Model<IdempotencyRecordDocument>;
    const service = new IdempotencyService(model);
    const results = await Promise.all([
      service.tryClaim({ userId: 'user', operation: 'place_order', idempotencyKey: 'key-12345678' }),
      service.tryClaim({ userId: 'user', operation: 'place_order', idempotencyKey: 'key-12345678' }),
    ]);
    expect(results.map((result) => result.status).sort()).toEqual(['claimed', 'exists']);
  });
});
