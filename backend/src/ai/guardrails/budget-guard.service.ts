import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { DomainError } from '../../common/exceptions/app-exception';
import { ERROR_CODES } from '../../common/constants/error-codes';
import { getEnvNumber } from '../../config/env.helper';

export interface BudgetCheckResult {
  ok: boolean;
  requiresExplicitConfirmation: boolean;
  total: number; // paise
  budget?: number; // paise
  highValueThreshold: number; // paise
}

@Injectable()
export class BudgetGuardService {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  /**
   * Checks cart/order total against user budget and the high-value threshold.
   * Includes delivery fee and tax in the total. All amounts in paise.
   */
  check(total: number, userBudget?: number, explicitHighValueConfirmation = false): BudgetCheckResult {
    const highValueThreshold = getEnvNumber(this.config, 'HIGH_VALUE_ORDER_THRESHOLD', 200000);
    const result: BudgetCheckResult = {
      ok: true,
      requiresExplicitConfirmation: false,
      total,
      budget: userBudget,
      highValueThreshold,
    };
    if (userBudget !== undefined && userBudget > 0 && total > userBudget) {
      result.ok = false;
      return result;
    }
    if (total > highValueThreshold && !explicitHighValueConfirmation) {
      result.requiresExplicitConfirmation = true;
    }
    return result;
  }

  assertWithinBudget(total: number, userBudget?: number): void {
    const res = this.check(total, userBudget);
    if (!res.ok) {
      throw new DomainError(ERROR_CODES.BUDGET_EXCEEDED, 'Cart total exceeds your configured budget.', {
        total,
        budget: userBudget,
      });
    }
  }
}
