import { Injectable, NotFoundException } from '@nestjs/common';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';

@Injectable()
export class MenusService {
  constructor(
    private readonly repository: RestaurantsRepository,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
  ) {}

  async getDishById(id: string, profile: { dietaryPreference?: string; allergens?: string[] }) {
    const dish = await this.repository.findDishById(id);
    if (!dish) {
      throw new NotFoundException({ code: 'DISH_NOT_FOUND', message: 'Dish not found.' });
    }
    this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: profile.dietaryPreference as never }, dish.name);
    this.allergenGuard.assertDishSafe(dish, profile.allergens ?? [], dish.name);
    return dish;
  }
}
