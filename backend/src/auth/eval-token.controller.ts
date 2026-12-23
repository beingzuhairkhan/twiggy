import { Body, Controller, Post, Req, Res, HttpCode, Logger } from '@nestjs/common';
import { ApiTags, ApiOperation } from '@nestjs/swagger';
import { Request, Response } from 'express';
import { EvalTokenDto } from './dto/eval-token.dto';
import { UsersService } from '../users/users.service';
import { AuthService } from './auth.service';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { RateLimiterService } from '../common/guards/rate-limiter.service';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { HttpStatus } from '@nestjs/common';
import { getEnv, getEnvBoolean, getEnvNumber } from '../config/env.helper';

@ApiTags('eval')
@Controller('eval')
export class EvalTokenController {
  private readonly logger = new Logger(EvalTokenController.name);

  constructor(
    private readonly usersService: UsersService,
    private readonly authService: AuthService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly rateLimiter: RateLimiterService,
  ) {}

  @Post('token')
  @HttpCode(200)
  @ApiOperation({ summary: 'Create isolated evaluation user and return bearer token' })
  async createEvalToken(@Req() req: Request, @Res({ passthrough: true }) res: Response, @Body() dto: EvalTokenDto) {
    const enabled = getEnvBoolean(this.config, 'EVAL_TOKEN_ENABLED');
    const rateLimitPerHour = getEnvNumber(this.config, 'EVAL_TOKEN_RATE_LIMIT_PER_HOUR', 30);
    if (!enabled && getEnv(this.config, 'NODE_ENV', 'development') === 'production') {
      throw new AppException(
        ERROR_CODES.EVAL_TOKEN_DISABLED,
        'Evaluation token endpoint is disabled in production.',
        HttpStatus.FORBIDDEN,
      );
    }
    // Rate limit per IP for abuse protection
    const ipKey = `eval-token:${req.ip ?? 'unknown'}`;
    const rl = await this.rateLimiter.consume(ipKey, rateLimitPerHour, 3600000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      throw new AppException(
        ERROR_CODES.RATE_LIMITED,
        `Rate limit exceeded. Retry after ${rl.retryAfterSec}s.`,
        HttpStatus.TOO_MANY_REQUESTS,
      );
    }

    const user = await this.usersService.createEvaluationUser({
      diet: dto.diet,
      allergens: dto.allergens ?? [],
      city: dto.city,
      budget: dto.budget,
    });
    const tokens = await this.authService.issueTokenPairForUser(user);
    this.logger.log(`Eval token issued for user ${String(user._id)} diet=${dto.diet} city=${dto.city}`);
    return { token: tokens.accessToken };
  }
}
