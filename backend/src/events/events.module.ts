import { Module } from '@nestjs/common';
import { EventsGateway } from './events.gateway';
import { EventsController } from './events.controller';
import { AuthModule } from '../auth/auth.module';
import { OrdersModule } from '../orders/orders.module';
import { EventsCoreModule } from './events-core.module';

@Module({
  imports: [AuthModule, OrdersModule, EventsCoreModule],
  controllers: [EventsController],
  providers: [EventsGateway],
  exports: [EventsCoreModule],
})
export class EventsModule {}
