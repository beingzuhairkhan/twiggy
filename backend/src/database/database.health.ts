import { Injectable, Logger, OnModuleDestroy, OnModuleInit } from '@nestjs/common';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';

@Injectable()
export class DatabaseHealth implements OnModuleInit, OnModuleDestroy {
  private readonly logger = new Logger(DatabaseHealth.name);

  constructor(@InjectConnection() private readonly connection: Connection) {}

  async onModuleInit(): Promise<void> {
    this.logger.log(`MongoDB connection state: ${this.connection.readyState}`);
  }

  async check(): Promise<{ healthy: boolean; state: number }> {
    const state = this.connection.readyState;
    let healthy = state === 1;
    if (healthy) {
      try {
        await this.connection.db?.admin().ping();
      } catch {
        healthy = false;
      }
    }
    return { healthy, state };
  }

  async onModuleDestroy(): Promise<void> {
    await this.connection.close();
  }
}
