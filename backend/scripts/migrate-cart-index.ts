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
class CartIndexMigrationModule {}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(CartIndexMigrationModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const connection = app.get<Connection>(getConnectionToken());
    const database = connection.db;
    if (!database) throw new Error('MongoDB connection is not initialized.');
    const collection = database.collection('carts');
    const indexes = await collection.indexes();
    const legacyIndex = indexes.find((index) =>
      index.unique &&
      !index.partialFilterExpression &&
      index.key.userId === 1 &&
      Object.keys(index.key).length === 1,
    );

    if (legacyIndex?.name) {
      await collection.dropIndex(legacyIndex.name);
    }

    await collection.createIndex(
      { userId: 1 },
      {
        name: 'userId_1_active',
        unique: true,
        partialFilterExpression: { status: 'active' },
      },
    );
    console.log('Cart index migration completed.');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error('Cart index migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
