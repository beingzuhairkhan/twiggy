import { RestaurantsService } from '../../src/restaurants/restaurants.service';

const restaurant = {
  _id: { toString: () => 'restaurant-1' },
  city: 'bengaluru',
  isOpen: true,
};

const view = {
  id: 'restaurant-1',
  name: 'Tadka Cafe',
  cuisine: 'north indian',
  city: 'Bengaluru',
  rating: 4.7,
  isOpen: true,
  averagePreparationTime: 20,
  deliveryFee: 0,
  minimumOrderAmount: 0,
  eta: { totalMinutes: 25, isEstimate: true },
};

describe('weather and time suggestions', () => {
  it('uses mock time/weather and returns scored dish cards', async () => {
    const repository = {
      search: jest.fn()
        .mockResolvedValueOnce({ items: [restaurant], total: 1 })
        .mockResolvedValueOnce({ items: [], total: 0 }),
      findDishesPageForRestaurant: jest.fn().mockResolvedValue({
        items: [{
          _id: { toString: () => 'dish-1' },
          name: 'Masala Maggi',
          description: 'Hot and comforting',
          price: 12000,
          rating: 4.8,
          isVeg: true,
          isJainFriendly: false,
          allergens: [],
          spiceLevel: 2,
          preparationTime: 10,
          isAvailable: true,
          category: 'snacks',
        }],
        total: 1,
      }),
    };
    const service = new RestaurantsService(repository as never, {} as never, {} as never);
    jest.spyOn(service, 'toView').mockResolvedValue(view as never);
    const result = await service.getSuggestions(
      { city: 'Bengaluru', dietaryPreference: 'veg', allergens: [], defaultBudget: 20000 },
      undefined,
      '17:00',
      'rain',
    );
    expect(result.timeSlot).toBe('snacks');
    expect(result.weather).toBe('rain');
    expect(result.dishes[0].dishId).toBe('dish-1');
    expect(result.dishes[0].reason).toContain('Baarish');
  });

  it('falls back to time-only suggestions when Open-Meteo fails', async () => {
    const repository = {
      search: jest.fn()
        .mockResolvedValueOnce({ items: [restaurant], total: 1 })
        .mockResolvedValueOnce({ items: [], total: 0 }),
      findDishesPageForRestaurant: jest.fn().mockResolvedValue({
        items: [{
          _id: { toString: () => 'dish-2' },
          name: 'Masala Dosa',
          description: '',
          price: 15000,
          rating: 4.6,
          isVeg: true,
          isJainFriendly: false,
          allergens: [],
          spiceLevel: 1,
          preparationTime: 15,
          isAvailable: true,
          category: 'breakfast',
        }],
        total: 1,
      }),
    };
    const service = new RestaurantsService(repository as never, {} as never, {} as never);
    jest.spyOn(service, 'toView').mockResolvedValue(view as never);
    const originalFetch = global.fetch;
    global.fetch = jest.fn().mockRejectedValue(new Error('offline')) as unknown as typeof fetch;
    const result = await service.getSuggestions(
      { city: 'Bengaluru', dietaryPreference: 'veg', allergens: [] },
      undefined,
      '09:00',
    );
    expect(result.timeSlot).toBe('breakfast');
    expect(result.weather).toBe('clear');
    expect(result.dishes).toHaveLength(1);
    global.fetch = originalFetch;
  });
});
