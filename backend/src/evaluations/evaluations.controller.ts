import { Controller, Get, Post, Query, UseGuards, SetMetadata } from '@nestjs/common';
import { ApiQuery, ApiTags } from '@nestjs/swagger';
import { EvaluationsService } from './evaluations.service';
import { AuthGuard } from '@nestjs/passport';
import { RolesGuard, Roles } from '../common/guards/roles.guard';
import { RateLimitScope } from '../common/guards/rate-limit.guard';

@ApiTags('evaluations')
@Controller('evaluations')
export class EvaluationsController {
  constructor(private readonly evaluationsService: EvaluationsService) {}

  @Get('intents')
  @RateLimitScope('evaluations.intents', 30, 60000)
  @UseGuards(AuthGuard('jwt-access'), RolesGuard)
  @Roles('admin')
  getIntents() {
    return this.evaluationsService.getSampleIntents();
  }

  @Post('run')
  @RateLimitScope('evaluations.run', 5, 60000)
  @UseGuards(AuthGuard('jwt-access'), RolesGuard)
  @Roles('admin')
  @ApiQuery({ name: 'count', type: Number, required: false })
  async run(@Query('count') count?: number) {
    return this.evaluationsService.run(count ?? 25);
  }
}
