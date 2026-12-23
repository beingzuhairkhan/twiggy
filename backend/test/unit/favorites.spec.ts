import { UsersService } from '../../src/users/users.service';

describe('account-owned favorites', () => {
  it('adds a favorite to the authenticated user field with addToSet', async () => {
    const userModel = { findByIdAndUpdate: jest.fn().mockResolvedValue({ favoriteRestaurantIds: ['r1'], favoriteDishIds: [] }) };
    const service = new UsersService(userModel as never);
    await expect(service.setFavorite('user-a', 'restaurant', 'r1', true)).resolves.toEqual({ restaurantIds: ['r1'], dishIds: [] });
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith('user-a', { $addToSet: { favoriteRestaurantIds: 'r1' } }, expect.objectContaining({ new: true, runValidators: true }));
  });
  it('removes only from the authenticated user field with pull', async () => {
    const userModel = { findByIdAndUpdate: jest.fn().mockResolvedValue({ favoriteRestaurantIds: [], favoriteDishIds: [] }) };
    const service = new UsersService(userModel as never);
    await service.setFavorite('user-b', 'dish', 'd1', false);
    expect(userModel.findByIdAndUpdate).toHaveBeenCalledWith('user-b', { $pull: { favoriteDishIds: 'd1' } }, expect.objectContaining({ new: true, runValidators: true }));
  });
});
