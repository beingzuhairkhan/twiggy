import { Module } from '@nestjs/common';
import { JobsModuleService } from './jobs.service';
import { OrdersModule } from '../orders/orders.module';
import { RedisModule } from '../redis/redis.module';

@Module({
  imports: [OrdersModule, RedisModule],
  providers: [JobsModuleService],
  exports: [JobsModuleService],
})
export class JobsModule {}
