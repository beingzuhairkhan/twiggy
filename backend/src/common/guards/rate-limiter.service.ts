import { Injectable, Logger, ServiceUnavailableException } from '@nestjs/common';
import { RedisService } from '../../redis/redis.service';

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  retryAfterSec: number;
}

@Injectable()
export class RateLimiterService {
  private readonly logger = new Logger(RateLimiterService.name);

  constructor(private readonly redis: RedisService) {}

  /**
   * Fixed-window distributed rate limiter.
   * Returns allowed=true when Redis is unavailable (fail-open) - callers needing
   * strict enforcement should combine with in-process concurrency limits.
   */
  async consume(key: string, limit: number, windowMs: number): Promise<RateLimitResult> {
    if (!this.redis.isAvailable()) {
      if (this.redis.isProduction()) {
        throw new ServiceUnavailableException('Redis-backed rate limiting is unavailable.');
      }
      this.logger.warn('Rate limiter degraded; Redis is unavailable in local development.');
      return { allowed: true, remaining: limit, retryAfterSec: 0 };
    }
    let count: number;
    try {
      count = await this.redis.incrWithTtl(key, windowMs);
    } catch (error) {
      if (this.redis.isProduction()) throw error;
      this.logger.warn(`Rate limiter degraded after Redis error: ${error instanceof Error ? error.message : 'unknown error'}`);
      return { allowed: true, remaining: limit, retryAfterSec: 0 };
    }
    if (count < 0) {
      if (this.redis.isProduction()) {
        throw new ServiceUnavailableException('Redis-backed rate limiting is unavailable.');
      }
      return { allowed: true, remaining: limit, retryAfterSec: 0 };
    }
    if (count === 1) {
      // ensure TTL applied even under race with incrWithTtl
      await this.redis.getClient()?.pexpire(key, windowMs);
    }
    if (count > limit) {
      return { allowed: false, remaining: 0, retryAfterSec: Math.ceil(windowMs / 1000) };
    }
    return { allowed: true, remaining: limit - count, retryAfterSec: 0 };
  }

  async userKey(scope: string, userId: string): Promise<string> {
    return `rl:${scope}:${userId}`;
  }

  async ipKey(scope: string, ip: string): Promise<string> {
    return `rl:ip:${scope}:${ip}`;
  }
}
