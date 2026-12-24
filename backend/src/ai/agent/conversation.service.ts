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
      conversationId: randomUUID(),
      messages: [],
      agentState: 'IDLE',
      lastActivityAt: new Date(),
    });
  }

  async appendMessage(conversationId: string, userId: string, message: ConversationMessage): Promise<void> {
    const maxMessages = getEnvNumber(this.config, 'MAX_CONVERSATION_MESSAGES', 60);
    const filter = { conversationId, userId: new Types.ObjectId(userId) };
    const writes = [this.conversationModel.updateOne(
      filter,
      {
        $push: {
          messages: {
            $each: [message],
            $slice: -maxMessages, // keep bounded
          },
        },
        $set: { lastActivityAt: new Date() },
      },
    )];
    if (message.role === 'user') {
      writes.push(this.conversationModel.updateOne(
        { ...filter, $or: [{ title: { $exists: false } }, { title: null }, { title: '' }] },
        { $set: { title: this.titleFrom(message.content) } },
      ));
    }
    await Promise.all(writes);
  }

  async list(userId: string, limit = 30) {
    const conversations = await this.conversationModel.aggregate<{
      conversationId: string;
      title?: string;
      firstUserMessage?: ConversationMessage;
      lastMessage?: ConversationMessage;
      updatedAt?: Date;
      createdAt?: Date;
    }>([
      { $match: { userId: new Types.ObjectId(userId) } },
      { $sort: { updatedAt: -1 } },
      { $limit: Math.min(Math.max(limit, 1), 50) },
      {
        $project: {
          conversationId: 1,
          title: 1,
          updatedAt: 1,
          createdAt: 1,
          firstUserMessage: {
            $arrayElemAt: [
              {
                $filter: {
                  input: { $ifNull: ['$messages', []] },
                  as: 'message',
                  cond: { $eq: ['$$message.role', 'user'] },
                },
              },
              0,
            ],
          },
          lastMessage: { $arrayElemAt: [{ $ifNull: ['$messages', []] }, -1] },
        },
      },
    ]);
    return conversations.map((conversation) => {
      return {
        conversationId: conversation.conversationId,
        title: conversation.title || this.titleFrom(conversation.firstUserMessage?.content ?? ''),
        lastMessage: conversation.lastMessage?.content ?? '',
        updatedAt: conversation.updatedAt ?? conversation.createdAt,
      };
    });
  }

  async get(conversationId: string, userId: string) {
    return this.conversationModel
      .findOne({ conversationId, userId: new Types.ObjectId(userId) })
      .select('conversationId title messages updatedAt createdAt');
  }

  async delete(conversationId: string, userId: string): Promise<boolean> {
    const result = await this.conversationModel.deleteOne({
      conversationId,
      userId: new Types.ObjectId(userId),
    });
    return result.deletedCount === 1;
  }

  async setState(conversationId: string, userId: string, state: AgentStateName): Promise<void> {
    await this.conversationModel.updateOne(
      { conversationId, userId: new Types.ObjectId(userId) },
      { $set: { agentState: state, lastActivityAt: new Date() } },
    );
  }

  async getAgentContext(conversationId: string, userId: string): Promise<Record<string, unknown>> {
    const convo = await this.conversationModel
      .findOne({ conversationId, userId: new Types.ObjectId(userId) })
      .select('agentContext');
    return (convo?.agentContext ?? {}) as Record<string, unknown>;
  }

  async mergeAgentContext(
    conversationId: string,
    userId: string,
    patch: Record<string, unknown>,
  ): Promise<void> {
    const set = Object.fromEntries(
      Object.entries(patch).map(([key, value]) => [`agentContext.${key}`, value]),
    );
    await this.conversationModel.updateOne(
      { conversationId, userId: new Types.ObjectId(userId) },
      { $set: { ...set, lastActivityAt: new Date() } },
    );
  }

  async clearAgentContextKeys(
    conversationId: string,
    userId: string,
    keys: string[],
  ): Promise<void> {
    const unset = Object.fromEntries(keys.map(key => [`agentContext.${key}`, 1]));
    await this.conversationModel.updateOne(
      { conversationId, userId: new Types.ObjectId(userId) },
      { $unset: unset, $set: { lastActivityAt: new Date() } },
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

  private titleFrom(content: string): string {
    const title = content.trim().replace(/\s+/g, ' ');
    return title.length > 64 ? `${title.slice(0, 61)}...` : title || 'New chat';
  }
}
