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
  const cartService = { addItem: jest.fn() };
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
    findDishById: jest.fn().mockResolvedValue({
      _id: new Types.ObjectId(dishId),
      restaurantId: new Types.ObjectId(restaurantId),
      name: 'Prawn Curry',
      price: 70600,
      isVeg: false,
      isJainFriendly: false,
      containsEgg: false,
      containsMeat: false,
      containsFish: true,
      allergens: ['shellfish'],
      spiceLevel: 3,
      isAvailable: true,
    }),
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
    cartService as never,
    {} as never,
    {
      recalculate: jest.fn().mockImplementation((items: { itemTotal: number }[]) => {
        const subtotal = items.reduce((sum, item) => sum + item.itemTotal, 0);
        return { subtotal, deliveryFee: 0, tax: 0, total: subtotal };
      }),
    } as never,
    usersService as never,
    repository as never,
    restaurantsService as never,
    { assertDishAllowed: jest.fn() } as never,
    { assertDishSafe: jest.fn() } as never,
    {} as never,
    {} as never,
    {} as never,
  );
  return { service, group, usersService, cartService };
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

  it('syncs host and friend additions without touching personal cart', async () => {
    const group = makeGroup();
    const { service, cartService } = createService(group);
    await service.addItem('group-token', ownerId, dishId, 1);
    const friendView = await service.get('group-token', friendId);
    expect(friendView.items).toHaveLength(1);
    expect(friendView.items[0].memberUserId).toBe(ownerId);
    expect(friendView.members.find(member => member.userId === ownerId)?.totalPaise).toBe(70600);

    await service.addItem('group-token', friendId, dishId, 2);
    const hostView = await service.get('group-token', ownerId);
    expect(hostView.items).toHaveLength(2);
    expect(hostView.members.find(member => member.userId === friendId)?.totalPaise).toBe(141200);
    expect(hostView.total).toBe(211800);
    expect(cartService.addItem).not.toHaveBeenCalled();
  });

  it('blocks add after host locks the group', async () => {
    const group = makeGroup();
    const { service } = createService(group);
    await service.lock('group-token', ownerId);
    await expect(service.addItem('group-token', friendId, dishId, 1))
      .rejects.toThrow('locked or closed');
  });
});
