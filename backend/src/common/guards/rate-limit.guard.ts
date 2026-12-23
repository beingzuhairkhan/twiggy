import { CanActivate, ExecutionContext, Injectable, SetMetadata } from '@nestjs/common';
import { Reflector } from '@nestjs/core';
import { Request, Response } from 'express';
import { ConfigService } from '@nestjs/config';
import { RateLimiterService } from './rate-limiter.service';
import { TooManyRequestsException } from '../exceptions/too-many-requests.exception';
import { AppConfig } from '../../config/configuration';
import { getEnvNumber } from '../../config/env.helper';

export const RATE_LIMIT_SCOPE_KEY = 'rateLimitScope';
export const RateLimitScope = (scope: string, limit?: number, windowMs?: number): MethodDecorator & ClassDecorator =>
  SetMetadata(RATE_LIMIT_SCOPE_KEY, { scope, limit, windowMs }) as MethodDecorator & ClassDecorator;

@Injectable()
export class RateLimitGuard implements CanActivate {
  constructor(
    private readonly reflector: Reflector,
    private readonly limiter: RateLimiterService,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async canActivate(context: ExecutionContext): Promise<boolean> {
    const opts = this.reflector.getAllAndOverride<{ scope: string; limit?: number; windowMs?: number }>(
      RATE_LIMIT_SCOPE_KEY,
      [context.getHandler(), context.getClass()],
    );
    if (!opts) return true;
    const http = context.switchToHttp();
    const req = http.getRequest<Request & { user?: { userId?: string; sub?: string } }>();
    const res = http.getResponse<Response>();
    const userId = req.user?.userId ?? req.user?.sub;
    const ip = req.ip ?? req.socket.remoteAddress ?? 'unknown';
    const key = userId
      ? await this.limiter.userKey(opts.scope, userId)
      : await this.limiter.ipKey(opts.scope, ip);
    const result = await this.limiter.consume(
      key,
      opts.limit ?? getEnvNumber(this.config, 'RATE_LIMIT_MAX_REQUESTS', 100),
      opts.windowMs ?? getEnvNumber(this.config, 'RATE_LIMIT_WINDOW_MS', 60000),
    );
    if (!result.allowed) {
      res.setHeader('Retry-After', String(result.retryAfterSec));
      throw new TooManyRequestsException(result.retryAfterSec);
    }
    return true;
  }
}
