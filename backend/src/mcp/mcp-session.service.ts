import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AuthService } from '../auth/auth.service';
import { RedisService } from '../redis/redis.service';
import { AppConfig } from '../config/configuration';
import { sha256Hex } from '../common/utils/crypto';
import { getEnvNumber } from '../config/env.helper';

export interface McpSessionInfo {
  sessionId: string;
  userId: string;
  createdAt: number;
  lastSeenAt: number;
}

/**
 * Tracks active MCP sessions and enforces per-user binding: a session ID is
 * cryptographically tied to the authenticated user and expires after a TTL.
 * Prevents cross-user session reuse and fixation.
 */
@Injectable()
export class McpSessionService {
  private readonly logger = new Logger(McpSessionService.name);
  private readonly sessions = new Map<string, McpSessionInfo>();
  private sessionTtlMs: number;
  private maxSessions: number;

  constructor(
    private readonly config: ConfigService<AppConfig, true>,
    private readonly redis: RedisService,
  ) {
    this.sessionTtlMs = getEnvNumber(this.config, 'MCP_SESSION_TTL', 3600000);
    this.maxSessions = getEnvNumber(this.config, 'MCP_MAX_CONCURRENT_SESSIONS', 200);
  }

  createSession(userId: string): McpSessionInfo {
    if (this.sessions.size >= this.maxSessions) {
      this.evictExpired();
      if (this.sessions.size >= this.maxSessions) {
        throw new Error('MCP_SESSION_LIMIT');
      }
    }
    const sessionId = crypto.randomUUID();
    const info: McpSessionInfo = { sessionId, userId, createdAt: Date.now(), lastSeenAt: Date.now() };
    this.sessions.set(sessionId, info);
    return info;
  }

  /**
   * Returns session info only when it exists, belongs to this user, and is unexpired.
   */
  validateSession(sessionId: string, userId: string): McpSessionInfo | null {
    const info = this.sessions.get(sessionId);
    if (!info) return null;
    if (info.userId !== userId) {
      this.logger.warn(`MCP session ${sessionId} attempted cross-user access by ${userId}`);
      return null;
    }
    if (Date.now() - info.lastSeenAt > this.sessionTtlMs) {
      this.sessions.delete(sessionId);
      return null;
    }
    info.lastSeenAt = Date.now();
    return info;
  }

  destroySession(sessionId: string, userId: string): void {
    const info = this.sessions.get(sessionId);
    if (info && info.userId === userId) {
      this.sessions.delete(sessionId);
    }
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [id, info] of this.sessions) {
      if (now - info.lastSeenAt > this.sessionTtlMs) {
        this.sessions.delete(id);
      }
    }
  }
}
