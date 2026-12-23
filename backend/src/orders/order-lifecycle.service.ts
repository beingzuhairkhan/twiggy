import { Injectable, Logger } from '@nestjs/common';
import { OrderStatus, STATUS_TRANSITIONS, CANCELLABLE_STATUSES } from './schemas/order.schema';
import { DomainError, ConflictError } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';

@Injectable()
export class OrderLifecycleService {
  private readonly logger = new Logger(OrderLifecycleService.name);

  canTransition(from: OrderStatus, to: OrderStatus): boolean {
    return STATUS_TRANSITIONS[from]?.includes(to) ?? false;
  }

  assertTransition(from: OrderStatus, to: OrderStatus): void {
    if (from === to) {
      // Idempotent no-op (e.g. duplicate job) is safe to swallow silently.
      return;
    }
    if (!this.canTransition(from, to)) {
      throw new DomainError(
        ERROR_CODES.INVALID_ORDER_TRANSITION,
        `Invalid status transition from ${from} to ${to}.`,
        { from, to },
      );
    }
  }

  assertCancellable(status: OrderStatus): void {
    if (!CANCELLABLE_STATUSES.includes(status)) {
      throw new DomainError(
        ERROR_CODES.ORDER_NOT_CANCELLABLE,
        `Order in status ${status} can no longer be cancelled.`,
        { status },
      );
    }
  }
}
