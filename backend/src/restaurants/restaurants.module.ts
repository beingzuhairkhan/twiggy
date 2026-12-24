import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { RestaurantsController } from './restaurants.controller';
import { RestaurantsService } from './restaurants.service';
import { RestaurantsRepository } from './restaurants.repository';
import { EtaEstimatorService } from './eta-estimator.service';
import { Restaurant, RestaurantSchema } from './schemas/restaurant.schema';
import { Dish, DishSchema } from '../menus/schemas/dish.schema';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { AuthModule } from '../auth/auth.module';
import { RedisModule } from '../redis/redis.module';
import { SuggestionsController } from './suggestions.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Restaurant.name, schema: RestaurantSchema },
      { name: Dish.name, schema: DishSchema },
    ]),
    AuthModule,
    RedisModule,
  ],
  controllers: [RestaurantsController, SuggestionsController],
  providers: [RestaurantsService, RestaurantsRepository, EtaEstimatorService, DietaryGuardService, AllergenGuardService],
  exports: [RestaurantsService, RestaurantsRepository, EtaEstimatorService],
})
export class RestaurantsModule {}
