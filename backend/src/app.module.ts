import { MiddlewareConsumer, Module, NestModule, RequestMethod } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { APP_GUARD } from '@nestjs/core';
import configuration from './config/configuration';
import { validateEnv } from './config/env-validation';
import { DatabaseModule } from './database/database.module';
import { RedisModule } from './redis/redis.module';
import { HealthModule } from './health/health.module';
import { AuthModule } from './auth/auth.module';
import { UsersModule } from './users/users.module';
import { RestaurantsModule } from './restaurants/restaurants.module';
import { MenusModule } from './menus/menus.module';
import { CartModule } from './cart/cart.module';
import { OrdersModule } from './orders/orders.module';
import { ConfirmationsModule } from './confirmations/confirmations.module';
import { McpModule } from './mcp/mcp.module';
import { AiModule } from './ai/ai.module';
import { VoiceModule } from './voice/voice.module';
import { EventsModule } from './events/events.module';
import { JobsModule } from './jobs/jobs.module';
import { EvaluationsModule } from './evaluations/evaluations.module';
import { SeedModule } from './seed/seed.module';
import { RequestIdMiddleware } from './common/middleware/request-id.middleware';
import { RateLimitGuard } from './common/guards/rate-limit.guard';

@Module({
  imports: [
    ConfigModule.forRoot({
      isGlobal: true,
      envFilePath: '.env',
      load: [configuration],
      validate: validateEnv,
    }),
    DatabaseModule,
    RedisModule,
    HealthModule,
    AuthModule,
    UsersModule,
    RestaurantsModule,
    MenusModule,
    CartModule,
    OrdersModule,
    ConfirmationsModule,
    McpModule,
    AiModule,
    VoiceModule,
    EventsModule,
    JobsModule,
    EvaluationsModule,
    SeedModule,
  ],
  providers: [{ provide: APP_GUARD, useClass: RateLimitGuard }],
})
export class AppModule implements NestModule {
  configure(consumer: MiddlewareConsumer): void {
    consumer.apply(RequestIdMiddleware).forRoutes({ path: '*', method: RequestMethod.ALL });
  }
}
