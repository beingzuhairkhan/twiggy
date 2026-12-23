import 'reflect-metadata';
import { Module } from '@nestjs/common';
import { ConfigModule } from '@nestjs/config';
import { getConnectionToken } from '@nestjs/mongoose';
import { NestFactory } from '@nestjs/core';
import { Connection } from 'mongoose';
import configuration from '../src/config/configuration';
import { validateEnv } from '../src/config/env-validation';
import { DatabaseModule } from '../src/database/database.module';

@Module({
  imports: [
    ConfigModule.forRoot({ load: [configuration], validate: validateEnv, isGlobal: true }),
    DatabaseModule,
  ],
})
class ConversationHistoryMigrationModule {}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(ConversationHistoryMigrationModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const connection = app.get<Connection>(getConnectionToken());
    const database = connection.db;
    if (!database) throw new Error('MongoDB connection is not initialized.');
    const collection = database.collection('conversations');
    const indexes = await collection.indexes();
    for (const index of indexes) {
      if (index.expireAfterSeconds !== undefined && index.key.lastActivityAt === 1 && index.name) {
        await collection.dropIndex(index.name);
      }
    }
    const hasUserUpdatedAtIndex = indexes.some(
      (index) => index.key.userId === 1 && index.key.updatedAt === -1,
    );
    if (!hasUserUpdatedAtIndex) {
      await collection.createIndex({ userId: 1, updatedAt: -1 }, { name: 'userId_1_updatedAt_-1' });
    }
    console.log('Conversation history index migration completed.');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error('Conversation history migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
