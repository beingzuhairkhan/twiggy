import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { CartController } from './cart.controller';
import { CartService } from './cart.service';
import { CartRepository } from './cart.repository';
import { PricingService } from './pricing.service';
import { Cart, CartSchema } from './schemas/cart.schema';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';
import { AuthModule } from '../auth/auth.module';
import { EventsCoreModule } from '../events/events-core.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: Cart.name, schema: CartSchema }]),
    RestaurantsModule,
    AuthModule,
    EventsCoreModule,
  ],
  controllers: [CartController],
  providers: [CartService, CartRepository, PricingService, DietaryGuardService, AllergenGuardService, BudgetGuardService],
  exports: [CartService, CartRepository, PricingService],
})
export class CartModule {}
