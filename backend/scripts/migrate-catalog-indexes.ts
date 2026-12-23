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
class CatalogIndexMigrationModule {}

type MongoCollection = ReturnType<NonNullable<Connection['db']>['collection']>;

async function ensureIndex(
  collection: MongoCollection,
  keys: Record<string, 1 | -1>,
  name: string,
): Promise<void> {
  const indexes = await collection.indexes();
  const exists = indexes.some((index) =>
    Object.keys(keys).length === Object.keys(index.key).length &&
    Object.entries(keys).every(([key, direction]) => index.key[key] === direction),
  );
  if (!exists) await collection.createIndex(keys, { name });
}

async function main(): Promise<void> {
  const app = await NestFactory.createApplicationContext(CatalogIndexMigrationModule, {
    logger: ['error', 'warn', 'log'],
  });

  try {
    const connection = app.get<Connection>(getConnectionToken());
    const database = connection.db;
    if (!database) throw new Error('MongoDB connection is not initialized.');
    await ensureIndex(database.collection('restaurants'), { city: 1, isOpen: 1, rating: -1 }, 'city_1_isOpen_1_rating_-1');
    await ensureIndex(database.collection('restaurants'), { city: 1, deliveryFee: 1 }, 'city_1_deliveryFee_1');
    await ensureIndex(database.collection('dishes'), { restaurantId: 1, category: 1, rating: -1 }, 'restaurantId_1_category_1_rating_-1');
    await ensureIndex(database.collection('dishes'), { isAvailable: 1, price: 1, restaurantId: 1 }, 'isAvailable_1_price_1_restaurantId_1');
    await ensureIndex(database.collection('dishes'), { price: 1, restaurantId: 1 }, 'price_1_restaurantId_1');
    console.log('Catalog index migration completed.');
  } finally {
    await app.close();
  }
}

void main().catch((error: unknown) => {
  console.error('Catalog index migration failed:', error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
