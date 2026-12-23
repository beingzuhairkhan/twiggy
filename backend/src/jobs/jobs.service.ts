import { Injectable, Logger, OnApplicationBootstrap, OnModuleDestroy } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue, Worker } from 'bullmq';
import { RedisService } from '../redis/redis.service';
import { OrderTransitionService } from '../orders/order-transition.service';
import { OrderQueueService } from '../orders/order-queue.service';
import { AppConfig } from '../config/configuration';
import { OrderTransitionJobData } from '../orders/order-queue.service';
import { getEnv } from '../config/env.helper';

const ORDER_QUEUE = 'twiggy-order-lifecycle';

/**
 * BullMQ is the sole order-transition scheduler. Local Redis outages are logged
 * as degraded; no in-process timer fallback is used.
 */
@Injectable()
export class JobsModuleService implements OnApplicationBootstrap, OnModuleDestroy {
  private readonly logger = new Logger(JobsModuleService.name);
  private orderWorker: Worker<OrderTransitionJobData> | null = null;
  private deadLetterQueue: Queue<OrderTransitionJobData> | null = null;

  constructor(
    private readonly redis: RedisService,
    private readonly transition: OrderTransitionService,
    private readonly orderQueue: OrderQueueService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async onApplicationBootstrap(): Promise<void> {
    const client = this.redis.getClient();
    if (!client || !this.redis.isAvailable()) {
      if (this.redis.isProduction()) throw new Error('BullMQ requires Redis in production.');
      this.logger.warn('BullMQ worker is degraded in local development; no timer fallback will be started.');
      return;
    }
    const prefix = getEnv(this.config, 'REDIS_KEY_PREFIX', 'twiggy:');
    this.orderWorker = new Worker<OrderTransitionJobData>(
      ORDER_QUEUE,
      async (job) => {
        const { orderId, targetStatus } = job.data;
        const order = await this.transition.advanceOrder(orderId, targetStatus);
        if (order) await this.orderQueue.scheduleTransition(orderId, targetStatus);
      },
      {
        connection: client.duplicate({
          keyPrefix: '',
          maxRetriesPerRequest: null,
          commandTimeout: undefined,
        }),
        prefix,
        concurrency: 10,
        limiter: { max: 100, duration: 1000 },
      },
    );
    this.orderWorker.on('failed', (job, err) => {
      this.logger.error(`Order job ${job?.id} failed: ${err.message}`);
      if (job && job.attemptsMade >= (job.opts.attempts ?? 1)) {
        void this.deadLetterQueue?.add(
          'dead-letter',
          job.data,
          { jobId: `failed-${job.id}`, removeOnComplete: false },
        ).catch((dlqError: unknown) => {
          this.logger.error(`Failed to write order job ${job.id} to dead-letter queue: ${dlqError instanceof Error ? dlqError.message : 'unknown error'}`);
        });
      }
    });
    this.deadLetterQueue = new Queue<OrderTransitionJobData>(`${ORDER_QUEUE}-dlq`, {
      connection: client.duplicate({
        keyPrefix: '',
        maxRetriesPerRequest: null,
        commandTimeout: undefined,
      }),
      prefix,
    });
    await this.orderWorker.waitUntilReady();
    await this.deadLetterQueue.waitUntilReady();
  }

  async onModuleDestroy(): Promise<void> {
    await this.orderWorker?.close();
    await this.deadLetterQueue?.close();
  }
}
