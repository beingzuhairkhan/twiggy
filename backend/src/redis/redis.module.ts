import { Global, Module } from '@nestjs/common';
import { RedisService } from './redis.service';
import { RateLimiterService } from '../common/guards/rate-limiter.service';
import { RateLimitGuard } from '../common/guards/rate-limit.guard';

@Global()
@Module({
  providers: [RedisService, RateLimiterService, RateLimitGuard],
  exports: [RedisService, RateLimiterService, RateLimitGuard],
})
export class RedisModule {}
