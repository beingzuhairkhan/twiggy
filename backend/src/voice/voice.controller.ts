import { Body, Controller, Post, Req, Res, UseGuards, Logger, HttpCode, Get, Delete, Param, NotFoundException } from '@nestjs/common';
import { ApiBearerAuth, ApiTags, ApiOperation, ApiParam } from '@nestjs/swagger';
import { AuthGuard } from '@nestjs/passport';
import { IsOptional, IsString, MaxLength } from 'class-validator';
import { SarvamService } from './sarvam.service';
import { GenieAgentService } from '../ai/agent/genie-agent.service';
import { AuthedRequest } from '../auth/guards/authed-request.interface';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { HttpStatus } from '@nestjs/common';
import { RateLimitScope } from '../common/guards/rate-limit.guard';
import type { Response } from 'express';

const MAX_AUDIO_BYTES = 5 * 1024 * 1024; // 5MB
const ALLOWED_AUDIO_TYPES = ['audio/wav', 'audio/x-wav', 'audio/mpeg', 'audio/mp3', 'audio/webm', 'audio/ogg'];

export class SpeakDto {
  @IsString()
  @MaxLength(2500)
  text!: string;
}

export class AgentMessageDto {
  @IsString()
  @MaxLength(2000)
  message!: string;

  @IsOptional() @IsString() @MaxLength(64)
  conversationId?: string;
}

@ApiTags('voice')
@ApiBearerAuth()
@Controller('voice')
@UseGuards(AuthGuard('jwt-access'))
export class VoiceController {
  private readonly logger = new Logger(VoiceController.name);

  constructor(
    private readonly sarvam: SarvamService,
    private readonly agent: GenieAgentService,
  ) {}

  /**
   * Voice transcription flows through the same Genie agent and guardrails as
   * text - there is no separate voice ordering path.
   */
  @Post('transcribe')
  @RateLimitScope('voice.transcribe', 20, 60000)
  @HttpCode(200)
  @ApiOperation({ summary: 'Transcribe audio and run through Genie agent with full guardrails' })
  async transcribe(@Req() req: AuthedRequest & { body: Buffer | { audio?: Buffer }; headers: Record<string, string | string[] | undefined> }): Promise<unknown> {
    const contentType = req.headers['content-type'] ?? '';
    const audioBuffer = Buffer.isBuffer(req.body) ? req.body : req.body?.audio;
    if (!audioBuffer || !Buffer.isBuffer(audioBuffer)) {
      throw new AppException(ERROR_CODES.VOICE_INPUT_INVALID, 'Audio payload required.', HttpStatus.BAD_REQUEST);
    }
    if (!ALLOWED_AUDIO_TYPES.some((t) => contentType.includes(t))) {
      throw new AppException(ERROR_CODES.VOICE_INPUT_INVALID, `Unsupported content type. Allowed: ${ALLOWED_AUDIO_TYPES.join(', ')}`, HttpStatus.UNSUPPORTED_MEDIA_TYPE);
    }
    if (audioBuffer.length > MAX_AUDIO_BYTES) {
      throw new AppException(ERROR_CODES.VOICE_INPUT_INVALID, 'Audio exceeds 5MB limit.', HttpStatus.PAYLOAD_TOO_LARGE);
    }
    const transcription = await this.sarvam.transcribe(audioBuffer, contentType);
    const rawConversationId = req.headers['x-conversation-id'];
    const conversationId = typeof rawConversationId === 'string' && rawConversationId.length <= 64
      ? rawConversationId
      : undefined;
    const agentResult = await this.agent.handleMessage({
      userId: req.user.userId,
      message: transcription.text,
      conversationId,
    });
    return { transcription, agent: agentResult };
  }

  @Post('speak')
  @RateLimitScope('voice.speak', 30, 60000)
  @HttpCode(200)
  async speak(@Body() dto: SpeakDto): Promise<{ audioBase64: string; format: string }> {
    return this.sarvam.synthesize(dto.text);
  }

  @Get('conversations')
  @RateLimitScope('voice.conversations', 60, 60000)
  async conversations(@Req() req: AuthedRequest) {
    return this.agent.listConversations(req.user.userId);
  }

  @Get('conversations/:conversationId')
  @RateLimitScope('voice.conversation', 60, 60000)
  @ApiParam({ name: 'conversationId', type: String })
  async conversation(@Req() req: AuthedRequest, @Param('conversationId') conversationId: string) {
    const conversation = await this.agent.getConversation(conversationId, req.user.userId);
    if (!conversation) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found.' });
    return {
      conversationId: conversation.conversationId,
      title: conversation.title,
      updatedAt: conversation.updatedAt ?? conversation.createdAt,
      messages: conversation.messages
        .filter((message) => message.role === 'user' || message.role === 'assistant')
        .map(({ role, content, timestamp }) => ({ role, content, timestamp })),
    };
  }

  @Delete('conversations/:conversationId')
  @RateLimitScope('voice.conversation.delete', 30, 60000)
  @ApiParam({ name: 'conversationId', type: String })
  async deleteConversation(@Req() req: AuthedRequest, @Param('conversationId') conversationId: string) {
    const deleted = await this.agent.deleteConversation(conversationId, req.user.userId);
    if (!deleted) throw new NotFoundException({ code: 'CONVERSATION_NOT_FOUND', message: 'Conversation not found.' });
    return { deleted: true };
  }

  @Post('chat')
  @RateLimitScope('agent', 30, 60000)
  @HttpCode(200)
  async chat(@Req() req: AuthedRequest, @Body() dto: AgentMessageDto): Promise<unknown> {
    return this.agent.handleMessage({
      userId: req.user.userId,
      message: dto.message,
      conversationId: dto.conversationId,
    });
  }

  @Post('chat/stream')
  @RateLimitScope('agent', 30, 60000)
  @HttpCode(200)
  @ApiOperation({ summary: 'Run a Genie turn and stream its real result and tool traces as SSE' })
  async chatStream(@Req() req: AuthedRequest, @Body() dto: AgentMessageDto, @Res() response: Response): Promise<void> {
    const requestId = (req as AuthedRequest & { requestId?: string }).requestId;
    response.status(200);
    response.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    response.setHeader('Cache-Control', 'no-cache, no-transform');
    response.setHeader('Connection', 'keep-alive');
    response.setHeader('X-Accel-Buffering', 'no');
    response.flushHeaders();
    let connected = true;
    response.on('close', () => { connected = false; });
    const emit = (event: string, data: unknown) => { if (connected && !response.destroyed) response.write(`event: ${event}\ndata: ${JSON.stringify(data)}\n\n`); };
    emit('status', { status: 'running' });
    try {
      const result = await this.agent.handleMessage({
        userId: req.user.userId,
        message: dto.message,
        conversationId: dto.conversationId,
        onToolTrace: (trace, status, index) => emit('tool_trace', {
          id: `${trace.startedAt}-${index}`,
          tool: trace.tool,
          status,
          success: trace.success,
          latencyMs: trace.latencyMs,
          ...(trace.error ? { error: trace.error } : {}),
        }),
      });
      emit('message', result);
    } catch (error) {
      this.logger.error('Streaming Genie turn failed', error instanceof Error ? error.stack : undefined);
      emit('error', {
        message: 'Genie could not complete this request. Please try again.',
        requestId,
      });
    } finally {
      if (connected && !response.destroyed) response.end();
    }
  }
}
