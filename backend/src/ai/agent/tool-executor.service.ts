import { Injectable, Logger } from '@nestjs/common';
import { z } from 'zod';
import { McpToolRegistryService } from '../../mcp/mcp-tool-registry.service';
import { ToolPolicyService, ToolName } from '../guardrails/tool-policy.service';
import { GenieLogger } from './genie-logger';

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

const TOOL_SCHEMAS: Record<ToolName, z.ZodTypeAny> = {
  get_usual_order: z.object({}).strict(),
  search_restaurants: z.object({
    city: z.string().optional(),
    cuisine: z.string().optional(),
    q: z.string().optional(),
    vegOnly: z.boolean().optional(),
    maxBudget: z.number().optional(),
    minRating: z.number().optional(),
    maxEta: z.number().optional(),
    spiceLevel: z.number().optional(),
    limit: z.number().optional(),
    offset: z.number().optional(),
    deliveryLat: z.number().optional(),
    deliveryLng: z.number().optional(),
  }).strict(),
  get_menu: z.object({
    restaurantId: z.string().regex(/^[a-f\d]{24}$/i),
    q: z.string().optional(),
    category: z.string().optional(),
    maxPrice: z.number().optional(),
    page: z.number().optional(),
    limit: z.number().optional(),
    deliveryLat: z.number().optional(),
    deliveryLng: z.number().optional(),
  }).strict(),
  add_to_cart: z.object({
    dishId: z.string().regex(/^[a-f\d]{24}$/i),
    quantity: z.number().int().min(1).max(10),
    customizations: z.record(z.string()).optional(),
  }).strict(),
  view_cart: z.object({}).strict(),
  preview_order: z.object({
    deliveryAddress: z.record(z.string()).optional(),
    specialInstructions: z.string().optional(),
  }).strict(),
  place_order: z.object({
    confirmationId: z.string().min(1),
    idempotencyKey: z.string().min(8).max(128),
    explicitHighValueConfirmation: z.boolean().optional(),
  }).strict(),
  track_order: z.object({
    orderId: z.string().regex(/^[a-f\d]{24}$/i).optional(),
    latest: z.boolean().optional(),
  }).strict(),
  cancel_order: z.object({
    orderId: z.string().regex(/^[a-f\d]{24}$/i),
    reason: z.string().min(3).max(500),
  }).strict(),
};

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
    policyCtx: { explicitUserConfirmation: boolean; allowCartMutation?: boolean; confirmedCartVersion?: number; currentCartVersion?: number },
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
        GenieLogger.log('warn', 'tool_call', {
          tool: call.name,
          args: GenieLogger.safeToolArgs(call.args),
          status: 'fail',
          latencyMs: trace.latencyMs,
        });
        GenieLogger.log('error', 'tool_error', {
          tool: call.name,
          errorCode: 'TOOL_POLICY_VIOLATION',
          errorMessage: trace.error,
          argTypes: GenieLogger.argTypes(call.args),
        });
        onTrace?.(trace, 'failed', index);
        return {
          trace,
          result: { ok: false, errorCode: 'TOOL_POLICY_VIOLATION', errorMessage: trace.error } as ToolExecutionResult,
        };
      }

      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), TOOL_TIMEOUT_MS);
      try {
        const schema = TOOL_SCHEMAS[call.name as ToolName];
        if (!schema) throw new Error(`Unknown tool: ${call.name}`);
        const first = schema.safeParse(call.args);
        const parsed = first.success ? first : schema.safeParse(this.correctToolArgs(call.name, call.args));
        if (!parsed.success) {
          throw new Error(`Invalid arguments for ${call.name}: ${parsed.error.issues.map(issue => issue.path.join('.')).join(', ')}`);
        }
        const handler = this.resolveHandler(call.name);
        const result = await Promise.race([
          handler(parsed.data as Record<string, unknown>, userId),
          new Promise<never>((_, reject) => {
            controller.signal.addEventListener('abort', () => reject(new Error('Tool execution timed out')));
          }),
        ]);
        GenieLogger.log('info', 'tool_call', {
          tool: call.name,
          args: GenieLogger.safeToolArgs(parsed.data as Record<string, unknown>),
          status: 'success',
          latencyMs: Date.now() - trace.startedAt,
        });
        trace.success = true;
        trace.latencyMs = Date.now() - trace.startedAt;
        onTrace?.(trace, 'completed', index);
        return { trace, result: { ok: true, result } as ToolExecutionResult };
      } catch (err) {
        trace.success = false;
        trace.error = err instanceof Error ? err.message : 'unknown';
        trace.latencyMs = Date.now() - trace.startedAt;
        GenieLogger.log('error', 'tool_call', {
          tool: call.name,
          args: GenieLogger.safeToolArgs(call.args),
          status: 'fail',
          latencyMs: trace.latencyMs,
        });
        GenieLogger.log('error', 'tool_error', {
          tool: call.name,
          errorCode: (err as { code?: string }).code ?? 'TOOL_EXECUTION_ERROR',
          errorMessage: trace.error,
          argTypes: GenieLogger.argTypes(call.args),
        });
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
      get_usual_order: (_args, uid) => this.callRegistry('getUsualOrder', {}, uid),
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

  private correctToolArgs(toolName: string, args: Record<string, unknown>): Record<string, unknown> {
      if (toolName === 'view_cart') return {};
      const value = args && typeof args === 'object' && !Array.isArray(args) ? args : {};
      const stringValue = (key: string) => typeof value[key] === 'string' ? value[key] : undefined;
      const numberValue = (key: string) => {
        const raw = value[key];
        const number = typeof raw === 'number' ? raw : typeof raw === 'string' ? Number(raw) : undefined;
        return Number.isFinite(number) ? number : undefined;
      };
      if (toolName === 'get_menu') return { restaurantId: stringValue('restaurantId'), q: stringValue('q'), category: stringValue('category'), maxPrice: numberValue('maxPrice'), page: numberValue('page'), limit: numberValue('limit') };
      if (toolName === 'add_to_cart') return { dishId: stringValue('dishId'), quantity: numberValue('quantity'), customizations: value.customizations };
      if (toolName === 'place_order') return { confirmationId: stringValue('confirmationId'), idempotencyKey: stringValue('idempotencyKey'), explicitHighValueConfirmation: value.explicitHighValueConfirmation };
      if (toolName === 'track_order') return { orderId: stringValue('orderId'), latest: value.latest };
      if (toolName === 'cancel_order') return { orderId: stringValue('orderId'), reason: stringValue('reason') };
      if (toolName === 'preview_order') return { deliveryAddress: value.deliveryAddress, specialInstructions: stringValue('specialInstructions') };
      if (toolName === 'search_restaurants') return {
        city: stringValue('city'),
        cuisine: stringValue('cuisine'),
        q: stringValue('q'),
        vegOnly: value.vegOnly,
        maxBudget: numberValue('maxBudget'),
        minRating: numberValue('minRating'),
        maxEta: numberValue('maxEta'),
        spiceLevel: numberValue('spiceLevel'),
        limit: numberValue('limit'),
        offset: numberValue('offset'),
        deliveryLat: numberValue('deliveryLat'),
        deliveryLng: numberValue('deliveryLng'),
      };
    return value;
  }

  private async callRegistry(
    method: 'getUsualOrder' | 'searchRestaurants' | 'getMenu' | 'addToCart' | 'viewCart' | 'previewOrder' | 'placeOrder' | 'trackOrder' | 'cancelOrder',
    args: Record<string, unknown>,
    userId: string,
  ): Promise<Record<string, unknown>> {
    // Invoke the same underlying service methods the MCP tools use.
    const registry = this.toolRegistry as unknown as Record<string, (...a: unknown[]) => Promise<Record<string, unknown>>>;
    const fn = registry[method];
    if (typeof fn !== 'function') {
      throw new Error(`Registry method ${method} not found`);
    }
    if (method === 'viewCart') return fn.call(this.toolRegistry, userId);
    return fn.call(this.toolRegistry, args, userId);
  }
}
