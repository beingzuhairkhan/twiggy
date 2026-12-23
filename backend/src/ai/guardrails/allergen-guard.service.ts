import { Injectable } from '@nestjs/common';
import { normalizeAllergen, ALLERGEN_ALIASES } from '../../common/constants/diet-allergen.constants';
import { DomainError } from '../../common/exceptions/app-exception';
import { ERROR_CODES } from '../../common/constants/error-codes';

export interface DishAllergenInfo {
  allergens?: string[];
  containsEgg?: boolean;
}

@Injectable()
export class AllergenGuardService {
  /**
   * Returns list of user's allergens present in this dish.
   * Unknown allergen info on the dish that could matter to the user is surfaced
   * via `hasUnknownAllergenInfo` so callers can be conservative.
   */
  conflictingAllergens(dish: DishAllergenInfo, userAllergens: string[]): string[] {
    if (!userAllergens || userAllergens.length === 0) return [];
    const normalize = (allergen: string) => {
      const value = normalizeAllergen(allergen);
      return ALLERGEN_ALIASES[value] ?? value;
    };
    const dishAllergens = (dish.allergens ?? []).map(normalize);
    // Egg-containing dishes implicitly contain eggs allergen
    if (dish.containsEgg === true) {
      dishAllergens.push('eggs');
    }
    const normalizedUser = userAllergens.map(normalize);
    return normalizedUser.filter((ua) =>
      dishAllergens.some((da) => da === ua || da.includes(ua) || ua.includes(da)),
    );
  }

  isDishSafe(dish: DishAllergenInfo, userAllergens: string[]): boolean {
    return this.conflictingAllergens(dish, userAllergens).length === 0;
  }

  assertDishSafe(dish: DishAllergenInfo, userAllergens: string[], dishName?: string): void {
    const conflicts = this.conflictingAllergens(dish, userAllergens);
    if (conflicts.length > 0) {
      throw new DomainError(
        ERROR_CODES.ALLERGEN_VIOLATION,
        `Dish${dishName ? ` "${dishName}"` : ''} contains allergen(s) you must avoid: ${conflicts.join(', ')}.`,
        { conflicts },
      );
    }
  }

  filterSafe<T extends DishAllergenInfo>(dishes: T[], userAllergens: string[]): T[] {
    return dishes.filter((d) => this.isDishSafe(d, userAllergens));
  }
}
