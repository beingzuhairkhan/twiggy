import { validate } from 'class-validator';
import { ConfigService } from '@nestjs/config';
import { Types } from 'mongoose';
import { DishSchema } from '../../src/menus/schemas/dish.schema';
import { EtaEstimatorService } from '../../src/restaurants/eta-estimator.service';
import { RestaurantSearchQueryDto } from '../../src/restaurants/restaurants.controller';
import { AppConfig } from '../../src/config/configuration';

describe('integer paise and ETA', () => {
  it('rejects fractional paise in the dish schema and price filter DTO', async () => {
    const pricePath = DishSchema.path('price');
    const integerValidator = pricePath.validators.find((item) => item.type === 'user defined')?.validator;
    expect(integerValidator?.call(pricePath, 125)).toBe(true);
    expect(integerValidator?.call(pricePath, 125.5)).toBe(false);

    const dto = Object.assign(new RestaurantSearchQueryDto(), { maxPrice: 125.5 });
    const errors = await validate(dto);
    expect(errors.some((error) => error.property === 'maxPrice')).toBe(true);
  });

  it('returns preparation plus travel, with a default zero traffic buffer', async () => {
    const config = {
      get: jest.fn().mockReturnValue(0),
    } as unknown as ConfigService<AppConfig, true>;
    const eta = new EtaEstimatorService(config);
    const location = { type: 'Point' as const, coordinates: [77.6, 12.9] as [number, number] };
    const result = await eta.estimate({
      restaurantLocation: location,
      deliveryLocation: location,
      deliveryRadiusMeters: 5000,
      preparationTimeMinutes: 21,
    });
    expect(result.components.travelMinutes).toBe(0);
    expect(result.components.trafficBufferMinutes).toBe(0);
    expect(result.totalMinutes).toBe(21);
  });
});
