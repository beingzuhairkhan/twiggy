import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { Module } from '@nestjs/common';
import { SeedService } from '../src/seed/seed.service';
import { ConfigModule } from '@nestjs/config';
import configuration from '../src/config/configuration';
import { validateEnv } from '../src/config/env-validation';
import { DatabaseModule } from '../src/database/database.module';
import { SeedModule } from '../src/seed/seed.module';

@Module({
  imports: [
    ConfigModule.forRoot({ load: [configuration], validate: validateEnv, isGlobal: true }),
    DatabaseModule,
    SeedModule,
  ],
})
class SeedCommandModule {}

async function main(): Promise<void> {
  const args = process.argv.slice(2);
  const reset = args.includes('--reset');
  const validateOnly = args.includes('--validate-only');

  const app = await NestFactory.createApplicationContext(SeedCommandModule, { logger: ['error', 'warn', 'log'] });
  const seedService = app.get(SeedService);

  if (validateOnly) {
    const report = await seedService.validateDataset();
    console.log(JSON.stringify(report, null, 2));
    if (!report.realDataLoaded) process.exitCode = 1;
  } else {
    const report = await seedService.seedFromFiles({ reset });
    console.log(JSON.stringify(report, null, 2));
    if (!report.realDataLoaded) {
      console.log('Real dataset import PENDING - see report.errors.');
      process.exitCode = 1;
    }
  }
  await app.close();
}

void main().catch((err) => {
  console.error('Seed failed:', err instanceof Error ? err.message : err);
  process.exit(1);
});
