import { Types } from 'mongoose';
import { GroupCartService } from '../../src/cart/group-cart.service';
import { GroupCartStatus } from '../../src/cart/schemas/group-cart.schema';

const ownerId = '6b2b9556c3ca36acd2e10f01';
const friendId = '6b2b9556c3ca36acd2e10f02';
const restaurantId = '6b2b9556c3ca36acd2e10f03';
const dishId = '6b2b9558c3ca36acd2e114f3';

function makeGroup() {
  return {
    token: 'group-token',
    ownerUserId: new Types.ObjectId(ownerId),
    restaurantId: new Types.ObjectId(restaurantId),
    participantUserIds: [new Types.ObjectId(ownerId)],
    items: [] as any[],
    status: GroupCartStatus.OPEN,
    expiresAt: new Date(Date.now() + 600000),
    save: jest.fn(),
  };
}

function createService(group: ReturnType<typeof makeGroup>) {
  const groupModel = { findOne: jest.fn().mockResolvedValue(group) };
  const restaurantsService = {
    getById: jest.fn().mockResolvedValue({
      id: restaurantId,
      name: 'Tadka Cafe',
      cuisine: 'north indian',
      city: 'Bengaluru',
      isOpen: true,
      deliveryFee: 0,
      eta: { totalMinutes: 30, isEstimate: true },
    }),
  };
  const usersService = {
    getProfile: jest.fn().mockImplementation(async (id: string) => ({
      _id: new Types.ObjectId(id),
      name: id === ownerId ? 'Host' : 'Friend',
      dietaryPreference: 'nonveg',
      allergens: [],
    })),
    findById: jest.fn().mockImplementation(async (id: string) => ({
      _id: new Types.ObjectId(id),
      name: id === ownerId ? 'Host' : 'Friend',
    })),
  };
  const repository = {
    findDishesPageForRestaurant: jest.fn().mockResolvedValue({
      items: [{
        _id: new Types.ObjectId(dishId),
        name: 'Prawn Curry',
        price: 70600,
        isVeg: false,
        isJainFriendly: false,
        allergens: [],
        spiceLevel: 3,
        isAvailable: true,
      }],
      total: 1,
    }),
  };
  const service = new GroupCartService(
    groupModel as never,
    {} as never,
    {} as never,
    { recalculate: jest.fn().mockReturnValue({ subtotal: 0, deliveryFee: 0, tax: 0, total: 0 }) } as never,
    usersService as never,
    repository as never,
    restaurantsService as never,
    { assertDishAllowed: jest.fn() } as never,
    { assertDishSafe: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, group, usersService };
}

describe('group cart link state', () => {
  it('joins with the group restaurant from the database and returns the same menu', async () => {
    const group = makeGroup();
    const { service } = createService(group);
    const result = await service.get('group-token', friendId);
    expect(result.restaurant.id).toBe(restaurantId);
    expect(result.restaurant.name).toBe('Tadka Cafe');
    expect(result.menu[0].dishId).toBe(dishId);
    expect(group.participantUserIds.map(String)).toContain(friendId);
  });

  it('prevents a friend from removing a host item', async () => {
    const group = makeGroup();
    group.items.push({
      memberUserId: new Types.ObjectId(ownerId),
      dishId: new Types.ObjectId(dishId),
      name: 'Prawn Curry',
      quantity: 1,
      unitPriceSnapshot: 70600,
      itemTotal: 70600,
      isVeg: false,
      isJainFriendly: false,
      containsEgg: false,
      containsMeat: false,
      containsFish: true,
      allergens: ['shellfish'],
      spiceLevel: 3,
    });
    const { service } = createService(group);
    await expect(service.removeItem('group-token', friendId, dishId))
      .rejects.toThrow('only remove your own');
  });
});
