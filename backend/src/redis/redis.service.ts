import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import Redis, { RedisOptions } from 'ioredis';
import { AppConfig } from '../config/configuration';
import { getEnv, getEnvNumber } from '../config/env.helper';

@Injectable()
export class RedisService implements OnModuleInit, OnModuleDestroy {
  private client: Redis | null = null;
  private unavailable = false;
  private readonly logger = new Logger(RedisService.name);

  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  async onModuleInit(): Promise<void> {
    const production = getEnv(this.config, 'NODE_ENV', 'development') === 'production';
    const redisUrl = getEnv(this.config, 'REDIS_URL');
    const redisHost = getEnv(this.config, 'REDIS_HOST');
    const options: RedisOptions = {
      maxRetriesPerRequest: 2,
      connectTimeout: 5000,
      commandTimeout: 10000,
      lazyConnect: true,
      keyPrefix: getEnv(this.config, 'REDIS_KEY_PREFIX', 'twiggy:'),
      retryStrategy: (attempt: number) => (attempt > 2 ? null : Math.min(attempt * 250, 1000)),
    };
    if (redisUrl) {
      this.client = new Redis(redisUrl, options);
    } else if (redisHost) {
      this.client = new Redis({
        ...options,
        host: redisHost,
        port: getEnvNumber(this.config, 'REDIS_PORT', 6379),
        password: getEnv(this.config, 'REDIS_PASSWORD') || undefined,
      });
    } else {
      if (production) {
        throw new Error('REDIS_URL (or REDIS_HOST) is required in production.');
      }
      this.logger.warn('No Redis configuration provided. Distributed features (rate limiting, locks, queues) are degraded.');
      this.unavailable = true;
      return;
    }
    this.client.on('error', (err: Error) => {
      this.unavailable = true;
      this.logger.warn(`Redis error: ${err.message}`);
    });
    this.client.on('ready', () => {
      this.unavailable = false;
      this.logger.log('Redis connected');
    });
    try {
      await this.client.connect();
      await this.client.ping();
      this.unavailable = false;
    } catch (error) {
      this.unavailable = true;
      const message = error instanceof Error ? error.message : 'unknown connection error';
      if (production) {
        this.client.disconnect();
        this.client = null;
        throw new Error(`Redis is configured but unavailable in production: ${message}`);
      }
      this.logger.warn(`Redis unavailable in local development; distributed features are degraded: ${message}`);
      this.client.disconnect();
      this.client = null;
    }
  }

  isProduction(): boolean {
    return getEnv(this.config, 'NODE_ENV', 'development') === 'production';
  }

  isAvailable(): boolean {
    return this.client !== null && !this.unavailable;
  }

  getClient(): Redis | null {
    return this.client;
  }

  async get(key: string): Promise<string | null> {
    if (!this.client) return null;
    return this.client.get(key);
  }

  async set(key: string, value: string, ttlMs?: number): Promise<void> {
    if (!this.client) return;
    if (ttlMs !== undefined) {
      await this.client.set(key, value, 'PX', ttlMs);
    } else {
      await this.client.set(key, value);
    }
  }

  async invalidateCatalogCache(): Promise<void> {
    if (!this.client) return;
    const keyPrefix = getEnv(this.config, 'REDIS_KEY_PREFIX', 'twiggy:');
    let cursor = '0';
    const keysToDelete: string[] = [];
    do {
      const [nextCursor, keys] = await this.client.scan(
        cursor,
        'MATCH',
        `${keyPrefix}api-cache:*`,
        'COUNT',
        100,
      );
      keysToDelete.push(...keys.map((key) => key.startsWith(keyPrefix) ? key.slice(keyPrefix.length) : key));
      cursor = nextCursor;
    } while (cursor !== '0');
    for (let offset = 0; offset < keysToDelete.length; offset += 500) {
      await this.client.del(...keysToDelete.slice(offset, offset + 500));
    }
  }

  async del(key: string): Promise<void> {
    if (!this.client) return;
    await this.client.del(key);
  }

  async incrWithTtl(key: string, ttlMs: number): Promise<number> {
    if (!this.client) return -1;
    const multi = this.client.multi();
    multi.incr(key);
    multi.pexpire(key, ttlMs);
    const res = await multi.exec();
    return Number(res?.[0]?.[1] ?? -1);
  }

  /**
   * Distributed lock with token-based release. Returns null when lock not acquired.
   */
  async acquireLock(key: string, ttlMs: number): Promise<{ key: string; token: string } | null> {
    if (!this.client) return null;
    const token = Math.random().toString(36).slice(2);
    const ok = await this.client.set(key, token, 'PX', ttlMs, 'NX');
    return ok === 'OK' ? { key, token } : null;
  }

  async releaseLock(lock: { key: string; token: string }): Promise<void> {
    if (!this.client) return;
    const script = `if redis.call("get", KEYS[1]) == ARGV[1] then return redis.call("del", KEYS[1]) else return 0 end`;
    await this.client.eval(script, 1, lock.key, lock.token);
  }

  async ping(): Promise<boolean> {
    if (!this.client || this.unavailable) return false;
    try {
      const res = await this.client.ping();
      return res === 'PONG';
    } catch {
      return false;
    }
  }

  async onModuleDestroy(): Promise<void> {
    if (this.client) {
      await this.client.quit().catch(() => this.client?.disconnect());
    }
  }
}
