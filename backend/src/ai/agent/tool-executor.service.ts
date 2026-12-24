import { Injectable, Logger } from '@nestjs/common';
import { McpToolRegistryService } from '../../mcp/mcp-tool-registry.service';
import { ToolPolicyService, ToolName } from '../guardrails/tool-policy.service';

export interface ToolTrace {
  tool: ToolName;
  args: Record<string, unknown>;
  startedAt: number;
  latencyMs?: number;
  success?: boolean;
  error?: string;
}

export interface ToolExecutionResult {
  ok: boolean;
  result?: Record<string, unknown>;
  errorCode?: string;
  errorMessage?: string;
}

export const MAX_TOOL_CALLS_PER_TURN = 8;
const TOOL_TIMEOUT_MS = 10000;

/**
 * Executes tool calls on behalf of the authenticated user with:
 * - per-turn call budget (max tool calls)
 * - per-call timeout (AbortController)
 * - policy check (model may not call blocked tools without confirmation)
 * - full trace recording
 */
@Injectable()
export class ToolExecutorService {
  private readonly logger = new Logger(ToolExecutorService.name);

  constructor(
    private readonly toolRegistry: McpToolRegistryService,
    private readonly toolPolicy: ToolPolicyService,
  ) {}

  async executeForTurn(
    userId: string,
    calls: { name: string; args: Record<string, unknown> }[],
    policyCtx: { explicitUserConfirmation: boolean; confirmedCartVersion?: number; currentCartVersion?: number },
    onTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
  ): Promise<{ results: ToolExecutionResult[]; traces: ToolTrace[] }> {
    const boundedCalls = calls.slice(0, MAX_TOOL_CALLS_PER_TURN);
    const executions = await Promise.all(boundedCalls.map(async (call, index) => {
      const trace: ToolTrace = { tool: call.name as ToolName, args: call.args, startedAt: Date.now() };
      onTrace?.(trace, 'running', index);
      try {
        this.toolPolicy.assertAgentToolAllowed(call.name as ToolName, policyCtx);
      } catch (err) {
        trace.success = false;
        trace.error = err instanceof Error ? err.message : 'policy denied';
        trace.latencyMs = Date.now() - trace.startedAt;
        onTrace?.(trace, 'failed', index);
        return {
          trace,
          result: { ok: false, errorCode: 'TOOL_POLICY_VIOLATION', errorMessage: trace.error } as ToolExecutionResult,
        };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS);
      try {
        const handler = this.resolveHandler(call.name);
        const result = await Promise.race([
          handler(call.args, userId),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener('abort', () => reject(new Error('Tool execution timed out')));
          }),
        ]);
        trace.success = true;
        trace.latencyMs = Date.now() - trace.startedAt;
        onTrace?.(trace, 'completed', index);
        return { trace, result: { ok: true, result } as ToolExecutionResult };
      } catch (err) {
        trace.success = false;
        trace.error = err instanceof Error ? err.message : 'unknown';
        trace.latencyMs = Date.now() - trace.startedAt;
        onTrace?.(trace, 'failed', index);
        return {
          trace,
          result: {
            ok: false,
            errorCode: (err as { code?: string }).code ?? 'TOOL_EXECUTION_ERROR',
            errorMessage: trace.error,
          } as ToolExecutionResult,
        };
      } finally {
        clearTimeout(timeout);
      }
    }));
    const traces = executions.map((execution) => execution.trace);
    const results = executions.map((execution) => execution.result);
    if (calls.length > MAX_TOOL_CALLS_PER_TURN) {
      results.push({ ok: false, errorCode: 'TOOL_POLICY_VIOLATION', errorMessage: 'Max tool calls per turn exceeded' });
      traces.push({ tool: 'search_restaurants', args: {}, startedAt: Date.now(), success: false, error: 'Max tool calls per turn exceeded' });
    }
    return { results, traces };
  }

  private resolveHandler(toolName: string): (args: Record<string, unknown>, userId: string) => Promise<Record<string, unknown>> {
    const handlers: Record<string, (args: Record<string, unknown>, userId: string) => Promise<Record<string, unknown>>> = {
      search_restaurants: (args, uid) => this.callRegistry('searchRestaurants', args, uid),
      get_menu: (args, uid) => this.callRegistry('getMenu', args, uid),
      add_to_cart: (args, uid) => this.callRegistry('addToCart', args, uid),
      view_cart: (_args, uid) => this.callRegistry('viewCart', {}, uid),
      preview_order: (args, uid) => this.callRegistry('previewOrder', args, uid),
      place_order: (args, uid) => this.callRegistry('placeOrder', args, uid),
      track_order: (args, uid) => this.callRegistry('trackOrder', args, uid),
      cancel_order: (args, uid) => this.callRegistry('cancelOrder', args, uid),
    };
    const handler = handlers[toolName];
    if (!handler) {
      throw new Error(`Unknown tool: ${toolName}`);
    }
    return handler;
  }

  private async callRegistry(
    method: 'searchRestaurants' | 'getMenu' | 'addToCart' | 'viewCart' | 'previewOrder' | 'placeOrder' | 'trackOrder' | 'cancelOrder',
    args: Record<string, unknown>,
    userId: string,
  ): Promise<Record<string, unknown>> {
    // Invoke the same underlying service methods the MCP tools use.
    const registry = this.toolRegistry as unknown as Record<string, (...a: unknown[]) => Promise<Record<string, unknown>>>;
    const fn = registry[method];
    if (typeof fn !== 'function') {
      throw new Error(`Registry method ${method} not found`);
    }
    return fn.call(this.toolRegistry, args, userId);
  }
}
