import { Controller, Get, Res } from '@nestjs/common';
import { ApiTags } from '@nestjs/swagger';
import { Response } from 'express';
import { InjectConnection } from '@nestjs/mongoose';
import { Connection } from 'mongoose';
import { RedisService } from '../redis/redis.service';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

@ApiTags('health')
@Controller('health')
@RateLimitScope('health', 300, 60000)
export class HealthController {
  constructor(
    @InjectConnection() private readonly connection: Connection,
    private readonly redis: RedisService,
  ) {}

  @Get()
  async health(): Promise<{ status: string; uptime: number; timestamp: string }> {
    return { status: 'ok', uptime: Math.floor(process.uptime()), timestamp: new Date().toISOString() };
  }

  @Get('live')
  live(): { status: string } {
    return { status: 'alive' };
  }

  @Get('ready')
  async ready(@Res() res: Response): Promise<Response> {
    const mongoOk = this.connection.readyState === 1;
    const checks: Record<string, string> = {
      mongodb: mongoOk ? 'up' : 'down',
      redis: this.redis.isAvailable() ? 'up' : 'down',
    };
    // Redis is degraded-but-optional; Mongo is mandatory for readiness.
    const ready = mongoOk;
    return res.status(ready ? 200 : 503).json({ status: ready ? 'ready' : 'not_ready', checks });
  }
}
