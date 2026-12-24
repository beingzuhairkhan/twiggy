import { forwardRef, Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { OrdersController } from './orders.controller';
import { OrdersService } from './orders.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { OrderTransitionService } from './order-transition.service';
import { OrderQueueService } from './order-queue.service';
import { IdempotencyService } from './idempotency.service';
import { Order, OrderSchema } from './schemas/order.schema';
import { IdempotencyRecord, IdempotencyRecordSchema } from './schemas/idempotency.schema';
import { CartModule } from '../cart/cart.module';
import { RestaurantsModule } from '../restaurants/restaurants.module';
import { ConfirmationsModule } from '../confirmations/confirmations.module';
import { EventsCoreModule } from '../events/events-core.module';
import { AuthModule } from '../auth/auth.module';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';

@Module({
  imports: [
    MongooseModule.forFeature([
      { name: Order.name, schema: OrderSchema },
      { name: IdempotencyRecord.name, schema: IdempotencyRecordSchema },
    ]),
    forwardRef(() => CartModule),
    RestaurantsModule,
    ConfirmationsModule,
    EventsCoreModule,
    AuthModule,
  ],
  controllers: [OrdersController],
  providers: [
    OrdersService,
    OrderLifecycleService,
    OrderTransitionService,
    OrderQueueService,
    IdempotencyService,
    DietaryGuardService,
    AllergenGuardService,
    BudgetGuardService,
  ],
  exports: [OrdersService, OrderTransitionService, OrderQueueService, OrderLifecycleService, IdempotencyService],
})
export class OrdersModule {}
