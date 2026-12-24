import { RestaurantsRepository } from '../../src/restaurants/restaurants.repository';

describe('RestaurantsRepository pagination ordering', () => {
  it('uses a stable ID tie-breaker for page boundaries', async () => {
    const query = {
      select: jest.fn(),
      sort: jest.fn(),
      skip: jest.fn(),
      limit: jest.fn(),
      then: (resolve: (value: unknown[]) => unknown, reject: (reason: unknown) => unknown) =>
        Promise.resolve([]).then(resolve, reject),
    };
    query.select.mockReturnValue(query);
    query.sort.mockReturnValue(query);
    query.skip.mockReturnValue(query);
    query.limit.mockReturnValue(query);
    const restaurantModel = {
      find: jest.fn().mockReturnValue(query),
      countDocuments: jest.fn().mockResolvedValue(30),
    };
    const repository = new RestaurantsRepository(
      restaurantModel as never,
      {} as never,
      {} as never,
      {} as never,
    );

    await repository.search({ page: 2, limit: 12, sortBy: 'rating' });

    expect(query.sort).toHaveBeenCalledWith({ rating: -1, _id: 1 });
    expect(query.skip).toHaveBeenCalledWith(12);
    expect(query.limit).toHaveBeenCalledWith(12);
  });
});
