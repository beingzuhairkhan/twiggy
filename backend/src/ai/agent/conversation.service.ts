import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { Conversation, ConversationDocument, ConversationMessage, AgentStateName } from './schemas/conversation.schema';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../../config/configuration';
import { randomUUID } from 'node:crypto';
import { getEnvNumber } from '../../config/env.helper';

@Injectable()
export class ConversationService {
  private readonly logger = new Logger(ConversationService.name);

  constructor(
    @InjectModel(Conversation.name) private readonly conversationModel: Model<ConversationDocument>,
    private readonly config: ConfigService<AppConfig, true>,
  ) {}

  async getOrCreate(userId: string, conversationId?: string): Promise<ConversationDocument> {
    if (conversationId) {
      const existing = await this.conversationModel.findOne({ conversationId, userId: new Types.ObjectId(userId) });
      if (existing) return existing;
    }
    return this.conversationModel.create({
      userId: new Types.ObjectId(userId),
      conversationId: conversationId ?? randomUUID(),
      messages: [],
      agentState: 'IDLE',
      lastActivityAt: new Date(),
    });
  }

  async appendMessage(conversationId: string, userId: string, message: ConversationMessage): Promise<void> {
    const maxMessages = getEnvNumber(this.config, 'MAX_CONVERSATION_MESSAGES', 60);
    await this.conversationModel.updateOne(
      { conversationId, userId: new Types.ObjectId(userId) },
      {
        $push: {
          messages: {
            $each: [message],
            $slice: -maxMessages, // keep bounded
          },
        },
        $set: { lastActivityAt: new Date() },
      },
    );
  }

  async setState(conversationId: string, userId: string, state: AgentStateName): Promise<void> {
    await this.conversationModel.updateOne(
      { conversationId, userId: new Types.ObjectId(userId) },
      { $set: { agentState: state, lastActivityAt: new Date() } },
    );
  }

  async getContext(conversationId: string, userId: string, limit = 20): Promise<ConversationMessage[]> {
    const convo = await this.conversationModel
      .findOne({ conversationId, userId: new Types.ObjectId(userId) })
      .select('messages');
    if (!convo) return [];
    return convo.messages.slice(-limit);
  }

  /**
   * Summarizes older context to a compact representation to stay within token limits.
   */
  summarize(messages: ConversationMessage[], keepRecent = 8): string {
    const recent = messages.slice(-keepRecent);
    const older = messages.slice(0, -keepRecent);
    const summary = older.length > 0
      ? `[Earlier conversation: ${older.length} messages. Topics mentioned: ${Array.from(new Set(older.filter((m) => m.role === 'user').map((m) => m.content.slice(0, 40)).slice(0, 5))).join(' | ')}]\n`
      : '';
    return summary + recent.map((m) => `${m.role}: ${m.content}`).join('\n');
  }
}
