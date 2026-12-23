import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ConfigModule } from '@nestjs/config';
import configuration from '../src/config/configuration';
import { validateEnv } from '../src/config/env-validation';
import { Module } from '@nestjs/common';
import { MongooseModule } from '@nestjs/mongoose';
import { User, UserSchema } from '../src/users/schemas/user.schema';
import { AuthService } from '../src/auth/auth.service';
import { AuthModule } from '../src/auth/auth.module';

@Module({
  imports: [
    MongooseModule.forFeature([{ name: User.name, schema: UserSchema }]),
    AuthModule,
  ],
})
class TestUserModule {}

async function main(): Promise<void> {
  ConfigModule.forRoot({ load: [configuration], validate: validateEnv, isGlobal: true });
  const email = process.argv[2] ?? 'test@twiggy.local';
  const password = process.argv[3] ?? 'TestPass123!';
  const app = await NestFactory.createApplicationContext(TestUserModule, { logger: ['error', 'warn', 'log'] });
  const auth = app.get(AuthService);
  try {
    const tokens = await auth.signup({ name: 'Test User', email, password });
    console.log(JSON.stringify({ email, ...tokens }, null, 2));
  } catch (err) {
    console.error('Failed to create test user:', err instanceof Error ? err.message : err);
    process.exit(1);
  }
  await app.close();
}

void main().catch((e) => {
  console.error(e);
  process.exit(1);
});
