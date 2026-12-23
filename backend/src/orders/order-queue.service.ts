import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { JobsOptions, Queue } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { AppConfig } from '../config/configuration';
import { OrderStatus } from './schemas/order.schema';
import { getEnv, getEnvNumber } from '../config/env.helper';

export interface OrderTransitionJobData {
  orderId: string;
  targetStatus: OrderStatus;
}

const ORDER_QUEUE = 'twiggy-order-lifecycle';

@Injectable()
export class OrderQueueService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(OrderQueueService.name);
  private queue: Queue<OrderTransitionJobData> | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const client = this.redis.getClient();
    if (!client || !this.redis.isAvailable()) {
      if (this.redis.isProduction()) throw new Error('BullMQ requires Redis in production.');
      this.logger.warn('BullMQ is degraded in local development; order status transitions will remain queued until Redis is available.');
      return;
    }
    this.queue = new Queue<OrderTransitionJobData>(ORDER_QUEUE, {
      connection: client.duplicate({
        keyPrefix: '',
        maxRetriesPerRequest: null,
        commandTimeout: undefined,
      }),
      prefix: getEnv(this.config, 'REDIS_KEY_PREFIX', 'twiggy:'),
    });
    await this.queue.waitUntilReady();
  }

  async scheduleTransition(orderId: string, fromStatus: OrderStatus): Promise<void> {
    if (!this.queue) return;
    const next = this.nextStatus(fromStatus);
    if (!next) return;
    const delay = fromStatus === OrderStatus.PLACED
      ? getEnvNumber(this.config, 'ORDER_ACCEPT_DELAY_MS', 15000)
      : fromStatus === OrderStatus.ACCEPTED
        ? getEnvNumber(this.config, 'ORDER_PREPARING_DELAY_MS', 30000)
        : getEnvNumber(this.config, 'ORDER_DELIVERY_DELAY_MS', 45000);
    await this.queue.add(
      'transition',
      { orderId, targetStatus: next },
      {
        jobId: `${orderId}-${next.toLowerCase()}`,
        delay,
        attempts: 5,
        backoff: { type: 'exponential', delay: 2000, jitter: 0.5 },
        removeOnComplete: 100,
        removeOnFail: 200,
      } as JobsOptions,
    );
  }

  private nextStatus(status: OrderStatus): OrderStatus | null {
    switch (status) {
      case OrderStatus.PLACED: return OrderStatus.ACCEPTED;
      case OrderStatus.ACCEPTED: return OrderStatus.PREPARING;
      case OrderStatus.PREPARING: return OrderStatus.OUT_FOR_DELIVERY;
      case OrderStatus.OUT_FOR_DELIVERY: return OrderStatus.DELIVERED;
      default: return null;
    }
  }

  async onModuleDestroy(): Promise<void> {
    await this.queue?.close();
  }
}
