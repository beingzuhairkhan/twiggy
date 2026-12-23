import { Injectable } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { MongooseModuleOptions } from '@nestjs/mongoose';
import mongoose from 'mongoose';
import { AppConfig } from '../config/configuration';
import { getEnv } from './env.helper';

@Injectable()
export class DatabaseConfigService {
  constructor(private readonly config: ConfigService<AppConfig, true>) {}

  createMongooseOptions(): MongooseModuleOptions {
    const uri = getEnv(this.config, 'MONGODB_URI', 'mongodb://127.0.0.1:27017/twiggy?directConnection=true');
    const dbName = getEnv(this.config, 'MONGODB_DB_NAME', 'twiggy');
    return {
      uri,
      dbName,
      serverSelectionTimeoutMS: 10000,
      connectTimeoutMS: 10000,
      socketTimeoutMS: 45000,
      autoIndex: getEnv(this.config, 'NODE_ENV', 'development') !== 'production',
      retryWrites: true,
    };
  }
}

// Ensures transactions are only used when the deployment supports them
export function supportsTransactions(): boolean {
  // MongoDB Atlas and replica sets support transactions; standalone does not.
  // mongoose reports the topology via connection client.
  const topology = ((mongoose.connection as unknown as { client?: { topology?: { s?: { options?: { replicaSet?: string } } } } })
    .client)
    ?.topology;
  const rs = topology?.s?.options?.replicaSet;
  return Boolean(rs);
}
