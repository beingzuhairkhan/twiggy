import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { MenusController } from './menus.controller';
import { MenusService } from './menus.service';
import { Dish, DishSchema } from './schemas/dish.schema';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { AuthModule } from '../auth/auth.module';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Dish.name, schema: DishSchema }]),
    RestaurantsModule,
    AuthModule,
  ],
  controllers: [MenusController],
  providers: [MenusService, DietaryGuardService, AllergenGuardService],
  exports: [MenusService],
})
export class MenusModule {}
