import { ValidationPipe } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import { ConfigService } from '@nestjs/config';
import request from 'supertest';
import { EvalTokenController } from '../../src/auth/eval-token.controller';
import { UsersService } from '../../src/users/users.service';
import { AuthService } from '../../src/auth/auth.service';
import { RateLimiterService } from '../../src/common/guards/rate-limiter.service';

describe('eval token endpoint', () => {
  let app: Awaited<ReturnType<typeof createApp>>;
  const users = {
    createEvaluationUser: jest.fn().mockResolvedValue({ _id: 'isolated-user' }),
  };
  const auth = {
    issueTokenPairForUser: jest.fn().mockResolvedValue({ accessToken: 'access-token', refreshToken: 'unused' }),
  };
  const limiter = {
    consume: jest.fn().mockResolvedValue({ allowed: true, remaining: 1, retryAfterSec: 0 }),
  };

  async function createApp() {
    const moduleRef = await Test.createTestingModule({
      controllers: [EvalTokenController],
      providers: [
        { provide: UsersService, useValue: users },
        { provide: AuthService, useValue: auth },
        {
          provide: ConfigService,
          useValue: { get: (key: string) => key === 'evalToken' ? { enabled: true, rateLimitPerHour: 30 } : 'test' },
        },
        { provide: RateLimiterService, useValue: limiter },
      ],
    }).compile();
    const application = moduleRef.createNestApplication();
    application.setGlobalPrefix('api');
    application.useGlobalPipes(new ValidationPipe({ whitelist: true, forbidNonWhitelisted: true, transform: true }));
    await application.init();
    return application;
  }

  beforeAll(async () => { app = await createApp(); });
  afterAll(async () => { await app.close(); });
  beforeEach(() => jest.clearAllMocks());

  it('accepts the exact evaluation request and returns only a bearer token', async () => {
    const response = await request(app.getHttpServer())
      .post('/api/eval/token')
      .send({ diet: 'jain', allergens: ['peanuts'], city: 'Pune', budget: 800 });
    expect(response.status).toBe(200);
    expect(response.body).toEqual({ token: 'access-token' });
    expect(users.createEvaluationUser).toHaveBeenCalledWith({
      diet: 'jain',
      allergens: ['peanuts'],
      city: 'Pune',
      budget: 800,
    });
  });

  it('returns 429 with Retry-After when the IP quota is exhausted', async () => {
    limiter.consume.mockResolvedValueOnce({ allowed: false, remaining: 0, retryAfterSec: 3600 });
    const response = await request(app.getHttpServer())
      .post('/api/eval/token')
      .send({ diet: 'veg', allergens: [], city: 'Pune', budget: 800 });
    expect(response.status).toBe(429);
    expect(response.headers['retry-after']).toBe('3600');
  });
});
