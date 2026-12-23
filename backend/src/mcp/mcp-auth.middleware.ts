import { Injectable, Logger } from '@nestjs/common';
import { AuthService } from '../auth/auth.service';

/**
 * MCP-level authentication is performed in McpServerService.handleRequest by
 * verifying the bearer token and resolving the user. This middleware exists
 * to attach lightweight identity context for MCP-bound requests before they
 * reach the protocol handler.
 */
@Injectable()
export class McpAuthMiddleware {
  private readonly logger = new Logger(McpAuthMiddleware.name);

  constructor(private readonly authService: AuthService) {}

  async verify(token: string): Promise<{ userId: string; email: string; role: string }> {
    return this.authService.verifyAccessToken(token);
  }
}
