import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { McpSessionService } from '../../src/mcp/mcp-session.service';
import { McpServerService } from '../../src/mcp/mcp-server.service';
import { ToolPolicyService } from '../../src/ai/guardrails/tool-policy.service';
import { Request, Response } from 'express';

describe('MCP surface and policy', () => {
  it('registers exactly the required eight MCP tool names', () => {
    const source = readFileSync(resolve(__dirname, '../../src/mcp/mcp-tool-registry.service.ts'), 'utf8');
    const names = [...source.matchAll(/^\s{6}'(search_restaurants|get_menu|add_to_cart|view_cart|preview_order|place_order|track_order|cancel_order)',$/gm)]
      .map((match) => match[1]);
    expect(names).toEqual([
      'search_restaurants',
      'get_menu',
      'add_to_cart',
      'view_cart',
      'preview_order',
      'place_order',
      'track_order',
      'cancel_order',
    ]);
  });

  it('rejects unauthenticated MCP requests before session creation', async () => {
    const service = new McpServerService(
      {} as never,
      {} as never,
      {} as never,
      {} as never,
      {} as never,
    );
    const response = {
      status: jest.fn().mockReturnThis(),
      json: jest.fn().mockReturnThis(),
    } as unknown as Response;
    await service.handleRequest({ headers: {}, method: 'POST' } as Request, response);
    expect(response.status).toHaveBeenCalledWith(401);
  });

  it('binds an MCP session to its creating user', () => {
    const config = {
      get: () => ({ sessionTtlMs: 60000, maxConcurrentSessions: 10 }),
    };
    const service = new McpSessionService(config as never, {} as never);
    const session = service.createSession('user-a');
    expect(service.validateSession(session.sessionId, 'user-a')).not.toBeNull();
    expect(service.validateSession(session.sessionId, 'user-b')).toBeNull();
  });

  it('requires explicit user confirmation before the agent can place an order', () => {
    const policy = new ToolPolicyService();
    expect(() => policy.assertAgentToolAllowed('place_order', { explicitUserConfirmation: false }))
      .toThrow('explicit user confirmation');
    expect(() => policy.assertAgentToolAllowed('place_order', {
      explicitUserConfirmation: true,
      confirmedCartVersion: 3,
      currentCartVersion: 4,
    })).toThrow('Cart changed');
    expect(() => policy.assertAgentToolAllowed('place_order', {
      explicitUserConfirmation: true,
      confirmedCartVersion: 4,
      currentCartVersion: 4,
    })).not.toThrow();
  });
});
