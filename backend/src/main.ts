import 'reflect-metadata';
import { NestFactory } from '@nestjs/core';
import { ValidationPipe, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { NestExpressApplication } from '@nestjs/platform-express';
import { DocumentBuilder, SwaggerModule } from '@nestjs/swagger';
import helmet from 'helmet';
import compression from 'compression';
import express from 'express';
import { AppModule } from './app.module';
import { GlobalExceptionFilter } from './common/filters/global-exception.filter';
import { LoggingInterceptor } from './common/interceptors/logging.interceptor';
import { RequestIdInterceptor } from './common/interceptors/request-id.interceptor';
import { AppConfig } from './config/configuration';
import { getEnv, getEnvNumber } from './config/env.helper';

async function bootstrap(): Promise<void> {
  const app = await NestFactory.create<NestExpressApplication>(AppModule, {
    bufferLogs: false,
  });
  const config = app.get<ConfigService<AppConfig, true>>(ConfigService);
  const port = getEnvNumber(config, 'PORT', 3000);
  const apiPrefix = getEnv(config, 'API_PREFIX', 'api');
  const corsOrigins = getEnv(config, 'CORS_ORIGINS').split(',').map(origin => origin.trim()).filter(Boolean);

  // Browser MediaRecorder sends a raw audio/webm|ogg body. Keep this parser
  // isolated to transcription; JSON parsing and all existing routes stay intact.
  app.use(`${apiPrefix}/voice/transcribe`, express.raw({ type: ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/webm', 'audio/ogg'], limit: '5mb' }));

  app.use(helmet());
  app.use(compression());
  app.enableCors({
    origin: corsOrigins.length > 0 ? corsOrigins : false,
    credentials: true,
    exposedHeaders: ['mcp-session-id'],
  });
  app.setGlobalPrefix(apiPrefix, { exclude: ['/mcp', '/health', '/health/live', '/health/ready'] });
  app.useGlobalPipes(
    new ValidationPipe({
      whitelist: true,
      forbidNonWhitelisted: true,
      transform: true,
      transformOptions: { enableImplicitConversion: true },
    }),
  );
  app.useGlobalInterceptors(new RequestIdInterceptor(), new LoggingInterceptor(config));
  app.useGlobalFilters(new GlobalExceptionFilter());
  app.enableShutdownHooks();
  app.set('trust proxy', true);
  app.disable('x-powered-by');

  const swaggerConfig = new DocumentBuilder()
    .setTitle('Twiggy Genie API')
    .setDescription('AI-powered food ordering platform backend')
    .setVersion('1.0')
    .addBearerAuth()
    .build();
  const document = SwaggerModule.createDocument(app, swaggerConfig);
  SwaggerModule.setup(`${apiPrefix}/docs`, app, document);

  await app.listen(port, '0.0.0.0');
  new Logger('Bootstrap').log(`Twiggy Genie backend listening on port ${port} (${getEnv(config, 'NODE_ENV', 'development')})`);
}

void bootstrap();
