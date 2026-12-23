import { Injectable } from '@nestjs/common';
import { DietaryPreference } from '../../users/schemas/user.schema';
import { DIET_TO_EXCLUDED_FLAGS } from '../../common/constants/diet-allergen.constants';
import { DomainError } from '../../common/exceptions/app-exception';
import { ERROR_CODES } from '../../common/constants/error-codes';

export interface DishDietaryInfo {
  isVeg?: boolean;
  containsEgg?: boolean;
  containsMeat?: boolean;
  containsFish?: boolean;
  isJainFriendly?: boolean;
  spiceLevel?: number;
}

export interface DietaryProfileInfo {
  dietaryPreference?: DietaryPreference;
}

@Injectable()
export class DietaryGuardService {
  /**
   * Conservative check: if a dish lacks explicit `isVeg` classification,
   * it is treated as unsafe for restricted users (never inferred).
   */
  isDishAllowed(dish: DishDietaryInfo, profile: DietaryProfileInfo): boolean {
    const rule = DIET_TO_EXCLUDED_FLAGS[profile.dietaryPreference ?? DietaryPreference.NONVEG];
    if (!rule) return false;

    if (rule.mustBeVeg) {
      if (dish.isVeg !== true) return false;
    }
    if (rule.noMeat && dish.containsMeat === true) return false;
    if (rule.noMeat && !rule.mustBeVeg && dish.isVeg !== true && dish.containsEgg !== true && dish.containsMeat !== false) return false;
    if (rule.noFish && dish.containsFish === true) return false;
    if (rule.noEgg && dish.containsEgg === true) return false;
    if (rule.requiresJainFriendly && dish.isJainFriendly !== true) return false;
    return true;
  }

  assertDishAllowed(dish: DishDietaryInfo, profile: DietaryProfileInfo, dishName?: string): void {
    if (!this.isDishAllowed(dish, profile)) {
      throw new DomainError(
        ERROR_CODES.DIETARY_VIOLATION,
        `Dish${dishName ? ` "${dishName}"` : ''} violates your dietary preference (${profile.dietaryPreference}).`,
      );
    }
  }

  filterAllowed<T extends DishDietaryInfo>(dishes: T[], profile: DietaryProfileInfo): T[] {
    return dishes.filter((d) => this.isDishAllowed(d, profile));
  }
}
