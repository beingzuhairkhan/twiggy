import { forwardRef, Module } from '@nestjs/common';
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
import { UsersModule } from '../users/users.module';
import { OrdersModule } from '../orders/orders.module';
import { ConfirmationsModule } from '../confirmations/confirmations.module';
import { GroupCart, GroupCartSchema } from './schemas/group-cart.schema';
import { GroupCartService } from './group-cart.service';
import { GroupCartController } from './group-cart.controller';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Cart.name, schema: CartSchema },
      { name: GroupCart.name, schema: GroupCartSchema },
    ]),
    RestaurantsModule,
    AuthModule,
    EventsCoreModule,
    UsersModule,
    forwardRef(() => OrdersModule),
    ConfirmationsModule,
  ],
  controllers: [CartController, GroupCartController],
  providers: [CartService, CartRepository, PricingService, DietaryGuardService, AllergenGuardService, BudgetGuardService, GroupCartService],
  exports: [CartService, CartRepository, PricingService],
})
export class CartModule {}
