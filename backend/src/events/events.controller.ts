import { Controller, MessageEvent, Sse, UseGuards, Req } from '@nestjs/common';
import { AuthGuard } from '@nestjs/passport';
import { ApiBearerAuth, ApiOperation, ApiTags } from '@nestjs/swagger';
import { Observable } from 'rxjs';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { RateLimitScope } from '../common/guards/rate-limit.guard';
import { EventsService } from './events.service';

@ApiTags('events')
@ApiBearerAuth()
@UseGuards(AuthGuard('jwt-access'))
@Controller('events')
export class EventsController {
  constructor(private readonly events: EventsService) {}

  @Sse('stream')
  @RateLimitScope('events.stream', 10, 60000)
  @ApiOperation({ summary: 'Stream user-scoped real-time events using SSE' })
  stream(@Req() req: AuthedRequest): Observable<MessageEvent> {
    return this.events.streamForUser(req.user.userId);
  }
}
