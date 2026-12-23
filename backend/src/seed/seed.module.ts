import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { SeedService } from './seed.service';
import { DatasetLoader } from './dataset-loader';
import { Restaurant, RestaurantSchema } from '../restaurants/schemas/restaurant.schema';
import { Dish, DishSchema } from '../menus/schemas/dish.schema';
import { DatasetIntent, DatasetIntentSchema } from './schemas/dataset-intent.schema';
import { RedisModule } from '../redis/redis.module';

@Module({
  imports: [
    RedisModule,
    MongooseModule.forFeature([
      { name: Restaurant.name, schema: RestaurantSchema },
      { name: Dish.name, schema: DishSchema },
      { name: DatasetIntent.name, schema: DatasetIntentSchema },
    ]),
  ],
  providers: [SeedService, DatasetLoader],
  exports: [SeedService, DatasetLoader],
})
export class SeedModule {}
