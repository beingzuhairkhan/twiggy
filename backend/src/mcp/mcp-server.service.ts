import { Injectable, Logger, OnModuleDestroy } from '@nestjs/common';
import { Request, Response } from 'express';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { AuthService } from '../auth/auth.service';
import { McpSessionService } from './mcp-session.service';
import { McpToolRegistryService } from './mcp-tool-registry.service';
import { RateLimiterService } from '../common/guards/rate-limiter.service';
import { RedisService } from '../redis/redis.service';

interface SessionEntry {
  transport: StreamableHTTPServerTransport;
  server: McpServer;
  userId: string;
  lastSeen: number;
}

/**
 * Handles MCP Streamable HTTP protocol handling end to end.
 * One McpServer + transport instance per (user, session) pair so user-scoped
 * tool closures capture the right authenticated identity.
 */
@Injectable()
export class McpServerService implements OnModuleDestroy {
  private readonly logger = new Logger(McpServerService.name);
  private readonly sessions = new Map<string, SessionEntry>();
  private readonly sessionTtlMs: number;

  constructor(
    private readonly authService: AuthService,
    private readonly sessionService: McpSessionService,
    private readonly toolRegistry: McpToolRegistryService,
    private readonly rateLimiter: RateLimiterService,
    private readonly redis: RedisService,
  ) {
    this.sessionTtlMs = 3600000;
    // Periodic cleanup of idle sessions
    setInterval(() => this.evictExpired(), 300000).unref();
  }

  async handleRequest(req: Request, res: Response): Promise<void> {
    const authHeader = req.headers.authorization ?? '';
    const token = authHeader.startsWith('Bearer ') ? authHeader.slice(7) : null;
    if (!token) {
      res.status(401).json({ error: 'missing_bearer_token', error_description: 'Authorization: Bearer <token> required' });
      return;
    }

    let user: { userId: string; email: string; role: string };
    try {
      user = await this.authService.verifyAccessToken(token);
    } catch (err) {
      const status = (err as { status?: number }).status ?? 401;
      res.status(401).json({
        error: 'invalid_token',
        error_description: err instanceof Error ? err.message : 'Invalid or expired access token',
      });
      return;
    }

    // Per-user MCP request rate limit
    const rlKey = `mcp:req:${user.userId}`;
    const rl = await this.rateLimiter.consume(rlKey, 120, 60000);
    if (!rl.allowed) {
      res.setHeader('Retry-After', String(rl.retryAfterSec));
      res.status(429).json({ error: 'rate_limited', error_description: 'Too many MCP requests' });
      return;
    }

    const sessionIdHeader = req.headers['mcp-session-id'] as string | undefined;
    let entry: SessionEntry | undefined;

    if (sessionIdHeader) {
      const valid = this.sessionService.validateSession(sessionIdHeader, user.userId);
      entry = this.sessions.get(sessionIdHeader);
      if (!valid || !entry || entry.userId !== user.userId) {
        res.status(404).json({
          jsonrpc: '2.0',
          error: { code: -32001, message: 'Session not found or expired' },
          id: null,
        });
        return;
      }
    }

    if (!entry) {
      // Only create new sessions on initialize requests
      const body = req.body as { method?: string } | undefined;
      if (body?.method !== 'initialize' && req.method === 'POST') {
        res.status(400).json({
          jsonrpc: '2.0',
          error: { code: -32002, message: 'Bad Request: Mcp-Session-Id header is required' },
          id: null,
        });
        return;
      }
      try {
        entry = this.createServerInstance(user.userId, token);
      } catch (err) {
        this.logger.error(`Failed to create MCP server instance: ${err instanceof Error ? err.message : err}`);
        res.status(503).json({ error: 'server_capacity', error_description: 'Cannot create MCP session at this time' });
        return;
      }
    }

    entry.lastSeen = Date.now();
    const transport = entry.transport;

    await transport.handleRequest(req, res, req.body);
  }

  private createServerInstance(userId: string, token: string): SessionEntry {
    const info = this.sessionService.createSession(userId);
    const { server, transport } = this.toolRegistry.createServerForUser(userId, token, info.sessionId);
    const entry: SessionEntry = { transport, server, userId, lastSeen: Date.now() };
    this.sessions.set(info.sessionId, entry);
    return entry;
  }

  private evictExpired(): void {
    const now = Date.now();
    for (const [sessionId, entry] of this.sessions) {
      if (now - entry.lastSeen > this.sessionTtlMs) {
        void entry.transport.close().catch(() => undefined);
        this.sessions.delete(sessionId);
        this.sessionService.destroySession(sessionId, entry.userId);
      }
    }
  }

  async onModuleDestroy(): Promise<void> {
    for (const [, entry] of this.sessions) {
      await entry.transport.close().catch(() => undefined);
    }
  }
}
