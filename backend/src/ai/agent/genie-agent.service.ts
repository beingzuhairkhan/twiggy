import { Injectable, Logger } from '@nestjs/common';
import { AiProviderFactory } from '../providers/ai-provider.factory';
import { AiProviderError } from '../providers/ai-provider.interface';
import { ConversationService } from './conversation.service';
import { AgentStateService, AgentState } from './agent-state.service';
import { ToolExecutorService, ToolTrace } from './tool-executor.service';
import { PromptBuilderService } from './prompt-builder.service';
import { IntentParserService, ParsedIntent } from './intent-parser.service';
import { UsersService } from '../../users/users.service';
import { ToolPolicyService } from '../guardrails/tool-policy.service';
import { EventsService } from '../../events/events.service';

export interface GenieTurnResult {
  conversationId: string;
  reply: string;
  state: AgentState;
  toolTraces: ToolTrace[];
  toolResults?: { tool: string; ok: boolean; result?: Record<string, unknown> }[];
}

interface PendingConfirmation {
  confirmationId: string;
  cartVersion: number;
  requiresHighValueConfirmation: boolean;
}

/**
 * Genie conversational agent: orchestrates LLM + tools with a persisted state
 * machine. Explicit user confirmation is required between preview_order and
 * place_order; the model alone can never authorize an order.
 */
@Injectable()
export class GenieAgentService {
  private readonly logger = new Logger(GenieAgentService.name);
  private readonly pendingConfirmations = new Map<string, PendingConfirmation>();

  constructor(
    private readonly providerFactory: AiProviderFactory,
    private readonly conversationService: ConversationService,
    private readonly agentState: AgentStateService,
    private readonly toolExecutor: ToolExecutorService,
    private readonly promptBuilder: PromptBuilderService,
    private readonly intentParser: IntentParserService,
    private readonly usersService: UsersService,
    private readonly toolPolicy: ToolPolicyService,
    private readonly events: EventsService,
  ) {}

  async handleMessage(params: {
    userId: string;
    message: string;
    conversationId?: string;
    onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void;
  }): Promise<GenieTurnResult> {
    const { userId, message } = params;
    const convo = await this.conversationService.getOrCreate(userId, params.conversationId);
    const user = await this.usersService.getProfile(userId);

    await this.conversationService.appendMessage(convo.conversationId, userId, {
      role: 'user',
      content: message,
      timestamp: new Date(),
    });

    const intent = this.intentParser.parse(message);
    const pending = this.pendingConfirmations.get(convo.conversationId);

    // Explicit confirmation flow: user must say "confirm" when a preview is pending.
    if (pending && intent.wantsToConfirm) {
      this.events.emitToUser(userId, 'agent.tool.started', { tool: 'place_order', conversationId: convo.conversationId });
      const { results, traces } = await this.toolExecutor.executeForTurn(
        userId,
        [{
          name: 'place_order',
          args: {
            confirmationId: pending.confirmationId,
            idempotencyKey: crypto.randomUUID(),
            explicitHighValueConfirmation: pending.requiresHighValueConfirmation,
          },
        }],
        { explicitUserConfirmation: true, confirmedCartVersion: pending.cartVersion, currentCartVersion: pending.cartVersion },
        params.onToolTrace,
      );
      for (const trace of traces) {
        this.events.emitToUser(userId, 'agent.tool.completed', {
          tool: trace.tool,
          success: trace.success === true,
          latencyMs: trace.latencyMs,
        });
      }
      this.pendingConfirmations.delete(convo.conversationId);
      const r = results[0];
      await this.conversationService.setState(convo.conversationId, userId, r.ok ? 'ORDER_PLACED' : 'ERROR');
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: r.ok ? `Order placed: ${JSON.stringify(r.result)}` : `Failed to place order: ${r.errorMessage}`,
        timestamp: new Date(),
      });
      const reply = r.ok ? this.formatOrderPlaced(r.result!) : `Sorry, I couldn't place the order: ${r.errorMessage}`;
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: reply });
      return { conversationId: convo.conversationId, reply, state: r.ok ? 'ORDER_PLACED' : 'ERROR', toolTraces: traces, toolResults: [{ tool: 'place_order', ok: r.ok, ...(r.result ? { result: r.result } : {}) }] };
    }

    const state = await this.decideState(intent, pending !== undefined);
    await this.conversationService.setState(convo.conversationId, userId, state);

    const systemPrompt = this.promptBuilder.buildSystemPrompt({
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget,
      name: user.name,
    });
    const history = await this.conversationService.getContext(convo.conversationId, userId);
    const contextSummary = this.conversationService.summarize(history.slice(0, -1));

    const toolDefs = this.buildToolDefinitions();
    try {
      const llmResult = await this.providerFactory.complete({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'system', content: `Conversation so far:\n${contextSummary}` },
          { role: 'user', content: message },
        ],
        tools: toolDefs,
      });

      const toolTraces: ToolTrace[] = [];
      let toolResults: GenieTurnResult['toolResults'] = [];
      let reply = llmResult.content;

      if (llmResult.toolCalls.length > 0) {
        const calls = llmResult.toolCalls.map((tc) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc.arguments) as Record<string, unknown>; } catch { args = {}; }
          // Never allow model-supplied userId
          delete args.userId;
          return { name: tc.name, args };
        });
        for (const call of calls) {
          this.events.emitToUser(userId, 'agent.tool.started', { tool: call.name, conversationId: convo.conversationId });
        }
        const executed = await this.toolExecutor.executeForTurn(userId, calls, {
          explicitUserConfirmation: false,
        }, params.onToolTrace);
        toolResults = executed.results.map((result, index) => ({
          tool: calls[index]?.name ?? 'unknown',
          ok: result.ok,
          ...(result.result ? { result: result.result } : {}),
        }));
        toolTraces.push(...executed.traces);
        for (const trace of executed.traces) {
          this.events.emitToUser(userId, 'agent.tool.completed', {
            tool: trace.tool,
            success: trace.success === true,
            latencyMs: trace.latencyMs,
          });
        }

        // If preview_order succeeded, store pending confirmation
        const previewIdx = calls.findIndex((c) => c.name === 'preview_order');
        if (previewIdx >= 0 && executed.results[previewIdx]?.ok) {
          const preview = executed.results[previewIdx].result as {
            confirmationId: string;
            cartSummary: { cartVersion: number };
            highValueNotice?: string;
          };
          this.pendingConfirmations.set(convo.conversationId, {
            confirmationId: preview.confirmationId,
            cartVersion: preview.cartSummary.cartVersion,
            requiresHighValueConfirmation: Boolean(preview.highValueNotice),
          });
          await this.conversationService.setState(convo.conversationId, userId, 'AWAITING_CONFIRMATION');
        }

        // Ask the model to phrase tool results; if unconfigured, use raw result summary
        if (llmResult.content) {
          reply = llmResult.content;
        } else {
          reply = executed.results.map((r, i) => `${calls[i].name}: ${r.ok ? JSON.stringify(r.result) : `Error ${r.errorCode}: ${r.errorMessage}`}`).join('\n');
        }
      }

      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: reply });
      return {
        conversationId: convo.conversationId,
        reply,
        state,
        toolTraces,
        toolResults,
      };
    } catch (err) {
      const msg = err instanceof AiProviderError
        ? `AI provider unavailable (${err.provider}). Please try again shortly.`
        : 'Sorry, something went wrong processing your request.';
      this.logger.error(`Genie agent error: ${err instanceof Error ? err.message : err}`);
      await this.conversationService.setState(convo.conversationId, userId, 'ERROR');
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: msg,
        timestamp: new Date(),
      });
      return { conversationId: convo.conversationId, reply: msg, state: 'ERROR', toolTraces: [] };
    }
  }

  listConversations(userId: string) {
    return this.conversationService.list(userId);
  }

  getConversation(conversationId: string, userId: string) {
    return this.conversationService.get(conversationId, userId);
  }

  async deleteConversation(conversationId: string, userId: string): Promise<boolean> {
    const deleted = await this.conversationService.delete(conversationId, userId);
    if (deleted) this.pendingConfirmations.delete(conversationId);
    return deleted;
  }

  private async decideState(intent: ParsedIntent, hasPending: boolean): Promise<AgentState> {
    if (intent.wantsToTrack) return 'TRACKING_ORDER';
    if (hasPending) return 'AWAITING_CONFIRMATION';
    if (intent.cuisines.length > 0 || intent.maxBudgetRupees !== undefined) return 'SEARCHING';
    if (intent.ambiguity.length > 0) return 'NEEDS_CLARIFICATION';
    return 'UNDERSTANDING_REQUEST';
  }

  private buildToolDefinitions() {
    return [
      { name: 'search_restaurants', description: 'Search restaurants by city, cuisine, budget, rating, ETA', parameters: { type: 'object', properties: { city: { type: 'string' }, cuisine: { type: 'string' }, maxBudget: { type: 'number' }, minRating: { type: 'number' }, maxEta: { type: 'number' }, spiceLevel: { type: 'number' }, limit: { type: 'number' } } } },
      { name: 'get_menu', description: 'Get restaurant menu with dietary and allergen info', parameters: { type: 'object', properties: { restaurantId: { type: 'string' }, category: { type: 'string' }, maxPrice: { type: 'number' } }, required: ['restaurantId'] } },
      { name: 'add_to_cart', description: 'Add dish to cart', parameters: { type: 'object', properties: { dishId: { type: 'string' }, quantity: { type: 'number' }, customizations: { type: 'object' } }, required: ['dishId', 'quantity'] } },
      { name: 'view_cart', description: 'View current cart', parameters: { type: 'object', properties: {} } },
      { name: 'preview_order', description: 'Generate preview confirmation for current cart (does not place order)', parameters: { type: 'object', properties: { deliveryAddress: { type: 'object' }, specialInstructions: { type: 'string' } } } },
      { name: 'place_order', description: 'Place order using confirmationId (requires explicit user confirmation)', parameters: { type: 'object', properties: { confirmationId: { type: 'string' }, idempotencyKey: { type: 'string' } }, required: ['confirmationId', 'idempotencyKey'] } },
      { name: 'track_order', description: 'Track order status', parameters: { type: 'object', properties: { orderId: { type: 'string' } }, required: ['orderId'] } },
    ];
  }

  private formatOrderPlaced(result: Record<string, unknown>): string {
    return `Your order ${result.orderNumber} has been placed. Total ₹${result.total}. Estimated delivery: ${result.estimatedDeliveryTime ?? 'being calculated'}. You can track it anytime.`;
  }
}
