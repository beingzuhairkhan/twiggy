import { CartService } from '../../src/cart/cart.service';
import { DietaryGuardService } from '../../src/ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../../src/ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../../src/ai/guardrails/budget-guard.service';

describe('cart service guardrails integration', () => {
  it.each([
    ['peanuts', ['peanuts']],
    ['dairy', ['milk']],
  ])('blocks a profile allergen (%s) before cart persistence', async (_label, allergens) => {
    const dish = {
      _id: 'dish-id',
      restaurantId: 'restaurant-id',
      name: 'Safe-looking dish',
      price: 25000,
      isVeg: true,
      isJainFriendly: true,
      containsEgg: false,
      allergens,
      spiceLevel: 0,
      isAvailable: true,
    };
    const cartRepository = {
      findActiveByUser: jest.fn().mockResolvedValue(null),
      createActive: jest.fn(),
      updateWithVersion: jest.fn(),
    };
    const restaurantsRepository = {
      findDishById: jest.fn().mockResolvedValue(dish),
      findById: jest.fn().mockResolvedValue({ isOpen: true, deliveryFee: 0 }),
    };
    const users = {
      getProfile: jest.fn().mockResolvedValue({ dietaryPreference: 'veg', allergens }),
    };
    const service = new CartService(
      cartRepository as never,
      {} as never,
      restaurantsRepository as never,
      new DietaryGuardService(),
      new AllergenGuardService(),
      {} as BudgetGuardService,
      users as never,
      { get: jest.fn() } as never,
      { emitToUser: jest.fn() } as never,
    );

    await expect(service.addItem('user-id', 'dish-id', 1)).rejects.toThrow();
    expect(cartRepository.createActive).not.toHaveBeenCalled();
    expect(cartRepository.updateWithVersion).not.toHaveBeenCalled();
  });
});
