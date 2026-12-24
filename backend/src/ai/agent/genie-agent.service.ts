import { Injectable } from '@nestjs/common';
import { AiProviderFactory } from '../providers/ai-provider.factory';
import type { AiMessage } from '../providers/ai-provider.interface';
import { AiProviderError } from '../providers/ai-provider.interface';
import { ConversationService } from './conversation.service';
import { AgentStateService, AgentState } from './agent-state.service';
import { MAX_TOOL_CALLS_PER_TURN, ToolExecutorService, ToolTrace, ToolExecutionResult } from './tool-executor.service';
import { PromptBuilderService } from './prompt-builder.service';
import { IntentParserService, ParsedIntent } from './intent-parser.service';
import { UsersService } from '../../users/users.service';
import { ToolPolicyService } from '../guardrails/tool-policy.service';
import { EventsService } from '../../events/events.service';
import { GenieLogger } from './genie-logger';
import { getRequestId } from '../../common/utils/request-context';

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
  expiresAt?: string;
}

interface GenieOption {
  index: number;
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  pricePaise: number;
  rating: number;
  etaMinutes?: number;
  isOpen?: boolean;
}

interface PendingAction {
  type: 'add_to_cart';
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  quantity: number;
  pricePaise: number;
  totalPaise: number;
  expiresAt: string;
}

interface GenieSessionState {
  lastOptions?: GenieOption[];
  lastRestaurant?: { id: string; name: string };
  lastDish?: { dishId: string; dishName: string; restaurantId: string; restaurantName: string; pricePaise: number };
  pendingAction?: PendingAction;
  pendingConfirmation?: PendingConfirmation & { expiresAt?: string };
  cartId?: string;
}

type AddToCartFollowUp =
  | { call: { name: 'add_to_cart'; args: Record<string, unknown> } }
  | { reply: string };

interface MenuDishCandidate {
  restaurantId: string;
  restaurantName: string;
  dishId: string;
  dishName: string;
  price?: number;
  pricePaise?: number;
  rating?: number;
  etaMinutes?: number;
  isOpen?: boolean;
}

/**
 * Genie conversational agent: orchestrates LLM + tools with a persisted state
 * machine. Explicit user confirmation is required between preview_order and
 * place_order; the model alone can never authorize an order.
 */
@Injectable()
export class GenieAgentService {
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
    GenieLogger.log('info', 'genie_request', {
      sessionId: convo.conversationId,
      userId,
      userMessage: message.slice(0, 100),
      resolvedIntent: intent,
    });
    const session = await this.conversationService.getAgentContext(convo.conversationId, userId);
    if (/\b(?:kuch|kuchh|something|anything)\s+(?:khana|eat|food)\b/i.test(message.trim())) {
      const reply = 'Veg ya non-veg, budget kitna, kis type ka khana?';
      await this.conversationService.appendMessage(convo.conversationId, userId, { role: 'assistant', content: reply, timestamp: new Date() });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: reply });
      await this.conversationService.setState(convo.conversationId, userId, 'NEEDS_CLARIFICATION');
      return { conversationId: convo.conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces: [], toolResults: [] };
    }
    const pending = session.pendingConfirmation as GenieSessionState['pendingConfirmation']
      ?? this.pendingConfirmations.get(convo.conversationId);

    if (pending?.expiresAt && new Date(pending.expiresAt).getTime() <= Date.now()) {
      await this.conversationService.clearAgentContextKeys(
        convo.conversationId,
        userId,
        ['pendingConfirmation'],
      );
      this.pendingConfirmations.delete(convo.conversationId);
      const reply = 'That order preview expired. Please review your cart again.';
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      return { conversationId: convo.conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces: [], toolResults: [] };
    }

    if (/^(?:no|nope|not yet|cancel)$/i.test(message.trim())) {
      await this.conversationService.clearAgentContextKeys(
        convo.conversationId,
        userId,
        ['pendingAction', 'pendingConfirmation'],
      );
      this.pendingConfirmations.delete(convo.conversationId);
      const reply = 'Okay. I cleared the pending action. Your cart was not changed.';
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      return { conversationId: convo.conversationId, reply, state: 'IDLE', toolTraces: [], toolResults: [] };
    }

    const pendingAction = session.pendingAction as PendingAction | undefined;
    if (pendingAction && intent.wantsToConfirm) {
      const result = await this.resumePendingAction(
        userId,
        convo.conversationId,
        pendingAction,
        params.onToolTrace,
      );
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: result.reply,
        timestamp: new Date(),
      });
      return result;
    }

    if (/\b(?:usual|last time|same as before|wahi wala|pichli baar|mera usual)\b/i.test(message)) {
      const { results, traces } = await this.toolExecutor.executeForTurn(userId, [{ name: 'get_usual_order', args: {} }], { explicitUserConfirmation: false, allowCartMutation: false }, params.onToolTrace);
      const usual = results[0]?.ok ? results[0].result as { restaurant?: { id: string; name: string }; items?: { dishId: string; name: string; quantity: number; price: number }[]; count?: number } : undefined;
      const item = usual?.items?.[0];
      let reply = 'I could not find an available usual order that fits your current dietary preferences.';
      if (usual?.restaurant && item) {
        await this.conversationService.mergeAgentContext(convo.conversationId, userId, { pendingAction: { type: 'add_to_cart', restaurantId: usual.restaurant.id, restaurantName: usual.restaurant.name, dishId: item.dishId, dishName: item.name, quantity: 1, pricePaise: Math.round(item.price * 100), totalPaise: Math.round(item.price * 100), expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() } });
        reply = `Tumhara usual hai ${usual.restaurant.name} se ${item.name}, wahi add karu?`;
      }
      await this.conversationService.appendMessage(convo.conversationId, userId, { role: 'assistant', content: reply, timestamp: new Date() });
      return { conversationId: convo.conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces: traces, toolResults: results.map((result) => ({ tool: 'get_usual_order', ok: result.ok, ...(result.result ? { result: result.result } : {}) })) };
    }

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
      await this.conversationService.clearAgentContextKeys(
        convo.conversationId,
        userId,
        ['pendingConfirmation'],
      );
      const r = results[0];
      GenieLogger.log(r.ok ? 'info' : 'error', 'order_event', {
        sessionId: convo.conversationId,
        orderId: r.ok ? r.result?.orderId : undefined,
        status: r.ok ? r.result?.status : 'FAILED',
      });
      const reply = r.ok ? this.formatOrderPlaced(r.result!) : `Sorry, I couldn't place the order: ${r.errorMessage}`;
      await this.conversationService.setState(convo.conversationId, userId, r.ok ? 'ORDER_PLACED' : 'ERROR');
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: reply });
      return { conversationId: convo.conversationId, reply, state: r.ok ? 'ORDER_PLACED' : 'ERROR', toolTraces: traces, toolResults: [{ tool: 'place_order', ok: r.ok, ...(r.result ? { result: r.result } : {}) }] };
    }

    const state = await this.decideState(intent, pending !== undefined);
    await this.conversationService.setState(convo.conversationId, userId, state);

    const history = await this.conversationService.getContext(convo.conversationId, userId);
    const contextSummary = this.conversationService.summarize(history.slice(0, -1));

    if (intent.wantsToConfirm) {
      const reply = 'There is no pending action to confirm. Tell me what you would like to add or order.';
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      return { conversationId: convo.conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces: [], toolResults: [] };
    }

    if (intent.wantsToAddToCart) {
      const option = this.resolveOptionSelection(message, session.lastOptions as GenieOption[] | undefined);
      const result = option
        ? await this.handleSavedOption(
          userId,
          convo.conversationId,
          option,
          intent.quantity ?? 1,
          params.onToolTrace,
        )
        : await this.handleDirectAdd(
          userId,
          convo.conversationId,
          message,
          intent,
          user,
          params.onToolTrace,
        );
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: result.reply,
        timestamp: new Date(),
      });
      return result;
    }

    if (this.isMakeItTwo(message) && history.slice(0, -1).length > 0) {
      const result = await this.handleMakeItTwo(
        userId,
        convo.conversationId,
        intent.quantity ?? 2,
        session.lastDish as GenieSessionState['lastDish'],
        params.onToolTrace,
      );
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: result.reply,
        timestamp: new Date(),
      });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: result.reply });
      return result;
    }

    if (intent.ambiguity.length > 0) {
      const reply = intent.ambiguity[0];
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: reply,
        timestamp: new Date(),
      });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: reply });
      return { conversationId: convo.conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces: [], toolResults: [] };
    }

    if (this.shouldUseDeterministicSearch(intent, message)) {
      const result = await this.handleDeterministicSearch(
        userId,
        convo.conversationId,
        message,
        intent,
        user,
        params.onToolTrace,
      );
      await this.conversationService.appendMessage(convo.conversationId, userId, {
        role: 'assistant',
        content: result.reply,
        timestamp: new Date(),
      });
      this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: result.reply });
      return result;
    }

    const systemPrompt = this.promptBuilder.buildSystemPrompt({
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget,
      name: user.name,
    });
    const toolDefs = this.buildToolDefinitions().filter(tool =>
      intent.wantsToAddToCart || !['add_to_cart', 'preview_order'].includes(tool.name),
    );
    try {
      let llmResult = await this.providerFactory.complete({
        messages: [
          { role: 'system', content: systemPrompt },
          { role: 'system', content: `Conversation so far:\n${contextSummary}` },
          { role: 'user', content: message },
        ],
        tools: toolDefs,
        toolChoice: 'required',
      });
      GenieLogger.log('info', 'llm_call', {
        sessionId: convo.conversationId,
        model: llmResult.model,
        latencyMs: llmResult.latencyMs,
        responseType: llmResult.toolCalls.length > 0 ? 'tool_calls' : 'text',
        inputTokens: llmResult.usage.inputTokens,
        outputTokens: llmResult.usage.outputTokens,
      });

      let cartActionReply: string | undefined;
      let modelToolCalls = llmResult.toolCalls;
      if (intent.wantsToAddToCart && modelToolCalls.length === 0) {
        const dishQuery = this.dishQueryFromMessage(message);
        const restaurants = this.recentRestaurantLinks(history.slice(0, -1));
        if (dishQuery && restaurants.length === 1) {
          modelToolCalls = [{
            id: 'deterministic-menu-lookup',
            name: 'get_menu',
            arguments: JSON.stringify({ restaurantId: restaurants[0].id, q: dishQuery }),
          }];
        } else {
          cartActionReply = this.cartClarification(dishQuery, restaurants);
        }
      }

      const toolTraces: ToolTrace[] = [];
      let toolResults: GenieTurnResult['toolResults'] = [];
      let reply = llmResult.content;
      let autoAddedToCart = false;
      let turnCalls: { id?: string; name: string; args: Record<string, unknown> }[] = [];
      let turnResults: ToolExecutionResult[] = [];

      if (modelToolCalls.length > 0) {
        const vegetarianRequested = user.dietaryPreference === 'veg'
          || user.dietaryPreference === 'jain'
          || /\b(?:veg|vegetarian)\b/i.test(message);
        turnCalls = modelToolCalls.map((tc) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc.arguments) as Record<string, unknown>; } catch { args = {}; }
          // Never allow model-supplied userId
          delete args.userId;
          if (tc.name === 'search_restaurants' && vegetarianRequested) args.vegOnly = true;
          return { id: tc.id, name: tc.name, args };
        });
        for (const call of turnCalls) {
          this.events.emitToUser(userId, 'agent.tool.started', { tool: call.name, conversationId: convo.conversationId });
        }
        const executed = await this.toolExecutor.executeForTurn(userId, turnCalls, {
          explicitUserConfirmation: false,
          allowCartMutation: intent.wantsToAddToCart,
        }, params.onToolTrace);
        turnResults = executed.results;
        toolTraces.push(...executed.traces);
        for (const trace of executed.traces) {
          this.events.emitToUser(userId, 'agent.tool.completed', {
            tool: trace.tool,
            success: trace.success === true,
            latencyMs: trace.latencyMs,
          });
        }

        const feedbackMessages: AiMessage[] = [
          { role: 'system', content: systemPrompt },
          { role: 'system', content: `Conversation so far:\n${contextSummary}` },
          { role: 'user', content: message },
          { role: 'assistant', content: llmResult.content, toolCalls: modelToolCalls },
          ...turnCalls.map((call, index) => ({
            role: 'tool' as const,
            content: JSON.stringify(turnResults[index]?.ok
              ? turnResults[index].result
              : { errorCode: turnResults[index]?.errorCode, error: turnResults[index]?.errorMessage }),
            toolCallId: call.id,
            toolName: call.name,
          })),
        ];
        llmResult = await this.providerFactory.complete({
          messages: feedbackMessages,
          tools: toolDefs,
          toolChoice: 'auto',
        });
        GenieLogger.log('info', 'llm_call', {
          sessionId: convo.conversationId,
          model: llmResult.model,
          latencyMs: llmResult.latencyMs,
          responseType: llmResult.toolCalls.length > 0 ? 'tool_calls' : 'text',
          inputTokens: llmResult.usage.inputTokens,
          outputTokens: llmResult.usage.outputTokens,
        });

        // If preview_order succeeded, store pending confirmation
        const previewIdx = turnCalls.findIndex((c) => c.name === 'preview_order');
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
          await this.conversationService.mergeAgentContext(convo.conversationId, userId, {
            pendingConfirmation: {
              confirmationId: preview.confirmationId,
              cartVersion: preview.cartSummary.cartVersion,
              requiresHighValueConfirmation: Boolean(preview.highValueNotice),
            },
          });
          await this.conversationService.setState(convo.conversationId, userId, 'AWAITING_CONFIRMATION');
        }

        if (intent.wantsToAddToCart && !turnCalls.some((call) => call.name === 'add_to_cart')) {
          let followUp = this.prepareAddToCartFollowUp(message, turnCalls, turnResults);
          if (!followUp && !turnCalls.some((call) => call.name === 'get_menu')) {
            const query = this.dishQueryFromMessage(message);
            const quantity = this.requestedQuantity(message);
            if (!query) {
              cartActionReply = 'Which dish would you like me to add? Your cart has not been changed.';
            } else if (quantity === null) {
              cartActionReply = 'Please choose a quantity from 1 to 10. I have not changed your cart.';
            } else {
              const search = this.restaurantCandidatesFromSearchResults(turnCalls, turnResults);
              let restaurants = search.restaurants;
              if (restaurants.length === 0) {
                const recent = this.recentRestaurantLinks(history.slice(0, -1));
                if (recent.length === 1) restaurants = recent;
                else cartActionReply = this.cartClarification(query, recent);
              }

              if (restaurants.length > 0) {
                const lookupCount = Math.min(
                  restaurants.length,
                  MAX_TOOL_CALLS_PER_TURN - turnCalls.length - 1,
                );
                if (lookupCount <= 0) {
                  cartActionReply = 'I could not check the menu because this request reached the tool-call limit. Please try again.';
                } else {
                  const exactMatches: MenuDishCandidate[] = [];
                  const suggestions: MenuDishCandidate[] = [];
                  let failedLookups = 0;
                  for (const restaurant of restaurants.slice(0, lookupCount)) {
                    const menuCall = {
                      name: 'get_menu',
                      args: { restaurantId: restaurant.id, q: query },
                    };
                    const menuSearch = await this.executeFollowUpCall(
                      userId,
                      convo.conversationId,
                      menuCall,
                      toolTraces.length,
                      params.onToolTrace,
                    );
                    turnCalls = [...turnCalls, menuCall];
                    turnResults.push(...menuSearch.results);
                    toolTraces.push(...menuSearch.traces);
                    const menuResult = menuSearch.results[0];
                    if (!menuResult?.ok) {
                      failedLookups += 1;
                      continue;
                    }
                    exactMatches.push(...this.menuDishCandidates(menuResult.result ?? {}, restaurant, query, true));
                    suggestions.push(...this.menuDishCandidates(menuResult.result ?? {}, restaurant, query, false));
                  }

                  const uniqueExactMatches = exactMatches.filter((item, index, all) =>
                    all.findIndex((candidate) => candidate.dishId === item.dishId) === index);
                  const completeSearch = search.total <= lookupCount
                    && restaurants.length <= lookupCount
                    && failedLookups === 0;
                  if (uniqueExactMatches.length === 1 && completeSearch) {
                    followUp = {
                      call: {
                        name: 'add_to_cart',
                        args: { dishId: uniqueExactMatches[0].dishId, quantity },
                      },
                    };
                  } else if (uniqueExactMatches.length > 0) {
                    const choices = uniqueExactMatches.slice(0, 5).map((item) =>
                      `${item.restaurantName}: ${item.dishName}${typeof item.price === 'number' ? ` — ₹${item.price.toFixed(2)}` : ''}`);
                    const suffix = uniqueExactMatches.length > choices.length
                      ? `, and ${uniqueExactMatches.length - choices.length} more`
                      : '';
                    const reason = uniqueExactMatches.length === 1
                      ? 'I found one exact match, but could not check every restaurant'
                      : 'I found multiple exact matches';
                    cartActionReply = `${reason} for "${query}": ${choices.join('; ')}${suffix}. Which restaurant or item should I use? Your cart has not been changed.`;
                  } else if (suggestions.length > 0) {
                    const choices = suggestions.slice(0, 5).map((item) =>
                      `${item.restaurantName}: ${item.dishName}${typeof item.price === 'number' ? ` — ₹${item.price.toFixed(2)}` : ''}`);
                    const suffix = suggestions.length > choices.length
                      ? `, and ${suggestions.length - choices.length} more`
                      : '';
                    cartActionReply = `I couldn't find an exact match for "${query}", but found: ${choices.join('; ')}${suffix}. Which one should I add? Your cart has not been changed.`;
                  } else if (failedLookups === lookupCount) {
                    cartActionReply = `I couldn't check the menu for "${query}". Your cart has not been changed; please try again.`;
                  } else {
                    cartActionReply = `I couldn't find an available exact match for "${query}" in those restaurants. Which restaurant should I check? Your cart has not been changed.`;
                  }
                }
              }
            }
          }
          if (followUp && 'reply' in followUp) {
            cartActionReply = followUp.reply;
          } else if (followUp && turnCalls.length >= MAX_TOOL_CALLS_PER_TURN) {
            cartActionReply = 'I could not add that item because this request reached the tool-call limit. Please try again.';
          } else if (followUp && 'call' in followUp) {
            const addition = await this.executeFollowUpCall(
              userId,
              convo.conversationId,
              followUp.call,
              toolTraces.length,
              params.onToolTrace,
            );
            turnCalls = [...turnCalls, followUp.call];
            turnResults = [...turnResults, ...addition.results];
            toolTraces.push(...addition.traces);
            autoAddedToCart = addition.results[0]?.ok === true;
          }
        }

        toolResults = turnResults.map((result, index) => ({
          tool: turnCalls[index]?.name ?? 'unknown',
          ok: result.ok,
          ...(result.result ? { result: result.result } : {}),
        })).filter((result) => !intent.wantsToAddToCart
          ? !(autoAddedToCart && result.tool === 'get_menu')
          : result.tool === 'add_to_cart');

        // Use concise summaries when the model did not provide a reply.
        const restaurantLinks = turnResults.flatMap((result, index) =>
          result.ok && turnCalls[index]?.name === 'search_restaurants'
            ? this.restaurantLinks(result.result ?? {})
            : [],
        );
        if (llmResult.content) {
          reply = llmResult.content;
          const missingLinks = restaurantLinks.filter((link) => !reply.includes(link));
          if (missingLinks.length > 0) {
            reply += `\n\nView restaurants: ${missingLinks.join(' · ')}`;
          }
        } else {
          reply = turnResults.map((result, index) => {
            if (!result.ok) {
              return `I couldn't ${turnCalls[index].name.replaceAll('_', ' ')}: ${result.errorMessage ?? 'Please try again.'}`;
            }
            return this.summarizeToolResult(turnCalls[index].name, result.result ?? {}, turnCalls[index].args);
          }).join('\n');
        }
      }

      if (intent.wantsToAddToCart) {
        const addToCartIndex = turnCalls.findIndex((call) => call.name === 'add_to_cart');
        if (addToCartIndex >= 0) {
          const result = turnResults[addToCartIndex];
          cartActionReply = result?.ok
            ? this.summarizeToolResult('add_to_cart', result.result ?? {}, turnCalls[addToCartIndex].args)
            : `I couldn't add that item to your cart: ${result?.errorMessage ?? 'Please try again.'}`;
        } else if (!cartActionReply) {
          cartActionReply = "I couldn't identify a menu item to add, so your cart hasn't changed. Please include the restaurant and dish name.";
        }
        reply = cartActionReply;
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
      if (this.shouldUseDeterministicSearch(intent, message)) {
        try {
          const fallback = await this.handleDeterministicSearch(
            userId,
            convo.conversationId,
            message,
            intent,
            user,
            params.onToolTrace,
          );
          await this.conversationService.appendMessage(convo.conversationId, userId, {
            role: 'assistant',
            content: fallback.reply,
            timestamp: new Date(),
          });
          this.events.emitToUser(userId, 'agent.message.delta', { conversationId: convo.conversationId, content: fallback.reply });
          return fallback;
        } catch (fallbackError) {
          GenieLogger.log('warn', 'llm_call', {
            sessionId: convo.conversationId,
            status: 'fallback',
            error: fallbackError instanceof Error ? fallbackError.message : 'unknown',
          });
        }
      }
      const requestId = getRequestId();
      const msg = err instanceof AiProviderError
        ? 'Genie could not reach its AI service just now. You can still ask for a specific dish or restaurant, and I’ll help with that.'
        : 'Sorry, something went wrong processing your request. Your cart has not been changed.';
      GenieLogger.log('error', 'llm_call', {
        sessionId: convo.conversationId,
        status: 'failed',
        error: err instanceof Error ? err.message : 'unknown',
      });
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
    if (intent.wantsToAddToCart) return 'CART_MODIFICATION';
    if (intent.cuisines.length > 0 || intent.maxBudgetRupees !== undefined) return 'SEARCHING';
    if (intent.ambiguity.length > 0) return 'NEEDS_CLARIFICATION';
    return 'UNDERSTANDING_REQUEST';
  }

  private buildToolDefinitions() {
    return [
      { name: 'search_restaurants', description: 'Search restaurants by city, cuisine, dish phrase, dietary preference, budget, rating, and ETA. Set vegOnly when the user asks for vegetarian food.', parameters: { type: 'object', properties: { city: { type: 'string' }, cuisine: { type: 'string' }, q: { type: 'string' }, vegOnly: { type: 'boolean', description: 'Set true when the user asks for vegetarian restaurants or food.' }, maxBudget: { type: 'number' }, minRating: { type: 'number' }, maxEta: { type: 'number' }, spiceLevel: { type: 'number' }, limit: { type: 'number' } } } },
      { name: 'get_menu', description: 'Search a restaurant menu by dish name when the user asks for a particular dish; omit q to browse the menu. Dietary and allergen restrictions are enforced.', parameters: { type: 'object', properties: { restaurantId: { type: 'string' }, q: { type: 'string', description: 'Dish name or search phrase to find relevant menu items.' }, category: { type: 'string' }, maxPrice: { type: 'number' } }, required: ['restaurantId'] } },
      { name: 'add_to_cart', description: 'Add dish to cart', parameters: { type: 'object', properties: { dishId: { type: 'string' }, quantity: { type: 'number' }, customizations: { type: 'object' } }, required: ['dishId', 'quantity'] } },
      { name: 'view_cart', description: 'View current cart', parameters: { type: 'object', properties: {} } },
      { name: 'preview_order', description: 'Generate preview confirmation for current cart (does not place order)', parameters: { type: 'object', properties: { deliveryAddress: { type: 'object' }, specialInstructions: { type: 'string' } } } },
      { name: 'place_order', description: 'Place order using confirmationId (requires explicit user confirmation)', parameters: { type: 'object', properties: { confirmationId: { type: 'string' }, idempotencyKey: { type: 'string' }, explicitHighValueConfirmation: { type: 'boolean' } }, required: ['confirmationId', 'idempotencyKey'] } },
      { name: 'track_order', description: 'Track the latest order or a specific order status', parameters: { type: 'object', properties: { orderId: { type: 'string' }, latest: { type: 'boolean' } } } },
      { name: 'cancel_order', description: 'Cancel an order if it is still cancellable', parameters: { type: 'object', properties: { orderId: { type: 'string' }, reason: { type: 'string' } }, required: ['orderId', 'reason'] } },
    ];
  }

  private formatOrderPlaced(result: Record<string, unknown>): string {
    const total = typeof result.total === 'number' ? this.formatRupees(Math.round(result.total * 100)) : '';
    return `Your order ${result.orderNumber} has been placed.${total ? ` Total ${total}.` : ''} Estimated delivery: ${result.estimatedDeliveryTime ?? 'being calculated'}. You can track it anytime.`;
  }

  private shouldUseDeterministicSearch(intent: ParsedIntent, message: string): boolean {
    if (intent.wantsToAddToCart || intent.wantsToTrack || intent.wantsToConfirm || intent.wantsToCancel) return false;
    if (intent.ambiguity.length > 0) return false;
    if (intent.cuisines.length > 0 || intent.maxBudgetRupees !== undefined || intent.maxEtaMinutes !== undefined || intent.spiceLevel !== undefined) {
      return true;
    }
    return /\b(prawn|chicken|paneer|egg|veg|vegetarian|jain|dessert|dinner|food|healthy|spicy)\b/i.test(message);
  }

  private isMakeItTwo(message: string): boolean {
    return /^(?:make it\s+(?:one|two|three|four|five|\d+)|do kar do|quantity badha do)$/i.test(message.trim());
  }

  private async handleMakeItTwo(
    userId: string,
    conversationId: string,
    desiredQuantity: number,
    lastDish?: GenieSessionState['lastDish'],
    onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
  ): Promise<GenieTurnResult> {
    const toolTraces: ToolTrace[] = [];
    const toolResults: GenieTurnResult['toolResults'] = [];
    const view = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'view_cart', args: {} },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...view.traces);
    const viewResult = view.results[0];
    if (!viewResult?.ok) {
      const reply = 'I could not read your current cart. Please try again.';
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    toolResults.push({ tool: 'view_cart', ok: true, result: viewResult.result });
    const items = Array.isArray(viewResult.result?.items)
      ? viewResult.result.items.filter((item): item is Record<string, unknown> =>
        typeof item === 'object' && item !== null && !Array.isArray(item))
      : [];
    if (items.length !== 1) {
      if (items.length === 0 && lastDish) {
        return this.executeAddWithConfirmation(userId, conversationId, {
          type: 'add_to_cart',
          restaurantId: lastDish.restaurantId,
          restaurantName: lastDish.restaurantName,
          dishId: lastDish.dishId,
          dishName: lastDish.dishName,
          quantity: desiredQuantity,
          pricePaise: lastDish.pricePaise,
          totalPaise: lastDish.pricePaise * desiredQuantity,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        }, false, onToolTrace);
      }
      const reply = items.length === 0
        ? 'Your cart is empty. Which dish would you like to add?'
        : 'Which cart item should I change?';
      await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
      return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
    }
    const item = items[0];
    const currentQuantity = typeof item.quantity === 'number' ? item.quantity : 0;
    const difference = desiredQuantity - currentQuantity;
    if (difference <= 0) {
      const reply = `Your cart already has ${currentQuantity} of ${this.displayToolText(item.name)}.`;
      await this.conversationService.setState(conversationId, userId, 'CART_MODIFICATION');
      return { conversationId, reply, state: 'CART_MODIFICATION', toolTraces, toolResults };
    }
    const dishId = this.displayToolText(item.dishId);
    if (!dishId) {
      const reply = 'I could not identify that cart item safely. Please try again.';
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    const add = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'add_to_cart', args: { dishId, quantity: difference } },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...add.traces);
    const addResult = add.results[0];
    if (!addResult?.ok) {
      const reply = `I couldn't update your cart: ${addResult?.errorMessage ?? 'Please try again.'}`;
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    toolResults.push({ tool: 'add_to_cart', ok: true, result: addResult.result });
    const reply = `Updated your cart to ${desiredQuantity} × ${this.displayToolText(item.name)}.`;
    await this.conversationService.setState(conversationId, userId, 'CART_MODIFICATION');
    return { conversationId, reply, state: 'CART_MODIFICATION', toolTraces, toolResults };
  }

    private resolveOptionSelection(message: string, options?: GenieOption[]): GenieOption | undefined {
      if (!options?.length) return undefined;
      const text = message.toLowerCase();
      if (/good\s*(?:rating|rated)|highest\s*rating|best\s*rated|top\s*rated/.test(text)) {
        return [...options].sort((a, b) => b.rating - a.rating)[0];
      }
      if (/cheapest|lowest\s*price|least\s*expensive/.test(text)) {
        return [...options].sort((a, b) => a.pricePaise - b.pricePaise)[0];
      }
      if (/fastest|quickest|lowest\s*eta/.test(text)) {
        return [...options].sort((a, b) => (a.etaMinutes ?? Number.MAX_SAFE_INTEGER) - (b.etaMinutes ?? Number.MAX_SAFE_INTEGER))[0];
      }
      const ordinal = text.match(/\b(?:first|second|third|fourth|fifth|one|two|three|four|five|1|2|3|4|5)\b/);
      if (ordinal) {
        const words: Record<string, number> = { first: 1, one: 1, 1: 1, second: 2, two: 2, 2: 2, third: 3, three: 3, 3: 3, fourth: 4, four: 4, 4: 4, fifth: 5, five: 5, 5: 5 };
        const index = words[ordinal[0]];
        if (index) return options.find(option => option.index === index);
      }
      const priceMatch = text.match(/₹\s*([\d,]+(?:\.\d+)?)/);
      const pricePaise = priceMatch ? Math.round(Number(priceMatch[1].replace(/,/g, '')) * 100) : undefined;
      const normalizedText = this.normalizeSelectionText(text);
      const matches = options.filter(option =>
        normalizedText.includes(this.normalizeSelectionText(option.restaurantName))
        && normalizedText.includes(this.normalizeSelectionText(option.dishName))
        && (pricePaise === undefined || option.pricePaise === pricePaise));
      if (matches.length === 1) return matches[0];
      return options.find(option =>
        normalizedText.includes(this.normalizeSelectionText(option.restaurantName))
        || normalizedText.includes(this.normalizeSelectionText(option.dishName)));
    }

    private async handleSavedOption(
      userId: string,
      conversationId: string,
      option: GenieOption,
      quantity: number,
      onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
    ): Promise<GenieTurnResult> {
      if (option.isOpen === false) {
        return {
          conversationId,
          reply: `${option.restaurantName} is closed. I haven't changed your cart.`,
          state: 'NEEDS_CLARIFICATION',
          toolTraces: [],
          toolResults: [],
        };
      }
      return this.executeAddWithConfirmation(
        userId,
        conversationId,
        {
          type: 'add_to_cart',
          restaurantId: option.restaurantId,
          restaurantName: option.restaurantName,
          dishId: option.dishId,
          dishName: option.dishName,
          quantity,
          pricePaise: option.pricePaise,
          totalPaise: option.pricePaise * quantity,
          expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString(),
        },
        false,
        onToolTrace,
      );
    }

    private async handleDirectAdd(
      userId: string,
      conversationId: string,
      message: string,
      intent: ParsedIntent,
      user: { city?: string; dietaryPreference?: string; allergens?: string[] },
      onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
    ): Promise<GenieTurnResult> {
      const query = this.dishQueryFromMessage(message);
      if (!query) {
        return {
          conversationId,
          reply: 'Which dish would you like to add?',
          state: 'NEEDS_CLARIFICATION',
          toolTraces: [],
          toolResults: [],
        };
      }
      const toolTraces: ToolTrace[] = [];
      const toolResults: GenieTurnResult['toolResults'] = [];
      const searchArgs: Record<string, unknown> = {
        city: user.city,
        q: query,
        limit: 10,
        ...(user.dietaryPreference === 'veg' || user.dietaryPreference === 'jain' || /\b(?:veg|vegetarian)\b/i.test(message) ? { vegOnly: true } : {}),
      };
      const search = await this.executeFollowUpCall(
        userId,
        conversationId,
        { name: 'search_restaurants', args: searchArgs },
        toolTraces.length,
        onToolTrace,
      );
      toolTraces.push(...search.traces);
      let searchResult = search.results[0];
      let restaurants = searchResult?.ok
        ? this.restaurantCandidatesFromSearchResults(
          [{ name: 'search_restaurants', args: searchArgs }],
          search.results,
        ).restaurants.slice(0, 4)
        : [];
      if (searchResult?.ok && restaurants.length === 0 && user.city) {
        const retryArgs = { ...searchArgs };
        delete retryArgs.city;
        const retry = await this.executeFollowUpCall(
          userId,
          conversationId,
          { name: 'search_restaurants', args: retryArgs },
          toolTraces.length,
          onToolTrace,
        );
        toolTraces.push(...retry.traces);
        searchResult = retry.results[0];
        restaurants = searchResult?.ok
          ? this.restaurantCandidatesFromSearchResults(
            [{ name: 'search_restaurants', args: retryArgs }],
            retry.results,
          ).restaurants.slice(0, 4)
          : [];
      }
      if (!searchResult?.ok || restaurants.length === 0) {
        const reply = `I couldn't find a safe restaurant match for "${query}". Try another dish or restaurant name.`;
        await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }
      toolResults.push({ tool: 'search_restaurants', ok: true, result: searchResult.result });

      const menuExecution = await this.toolExecutor.executeForTurn(
        userId,
        restaurants.map(restaurant => ({
          name: 'get_menu',
          args: { restaurantId: restaurant.id, q: query, limit: 10 },
        })),
        { explicitUserConfirmation: false },
        onToolTrace
          ? (trace, status, index) => onToolTrace(trace, status, toolTraces.length + index)
          : undefined,
      );
      toolTraces.push(...menuExecution.traces);
      const failedCalls = menuExecution.results.flatMap((result, index) =>
        result.ok ? [] : [{ name: 'get_menu', args: { restaurantId: restaurants[index].id, q: query, limit: 10 } }]);
      if (failedCalls.length > 0) {
        const retryExecution = await this.toolExecutor.executeForTurn(
          userId,
          failedCalls,
          { explicitUserConfirmation: false },
          onToolTrace
            ? (trace, status, index) => onToolTrace(trace, status, toolTraces.length + index)
            : undefined,
        );
        toolTraces.push(...retryExecution.traces);
        let retryIndex = 0;
        for (let index = 0; index < menuExecution.results.length; index += 1) {
          if (!menuExecution.results[index].ok) {
            menuExecution.results[index] = retryExecution.results[retryIndex++];
          }
        }
      }
      const candidates = menuExecution.results.flatMap((result, index) =>
        result.ok
          ? this.menuDishCandidates(result.result ?? {}, restaurants[index], query, false,
            user.dietaryPreference === 'veg' || user.dietaryPreference === 'jain' || /\b(?:veg|vegetarian)\b/i.test(message))
          : []);
      const deduplicated = new Map<string, MenuDishCandidate>();
      for (const option of candidates) {
        const key = `${option.restaurantId}|${this.normalizeDishName(option.dishName)}`;
        const existing = deduplicated.get(key);
        if (!existing ||
          (option.rating ?? 0) > (existing.rating ?? 0) ||
          ((option.rating ?? 0) === (existing.rating ?? 0) && (option.price ?? Number.MAX_SAFE_INTEGER) < (existing.price ?? Number.MAX_SAFE_INTEGER))) {
          deduplicated.set(key, option);
        }
      }
      const unique = [...deduplicated.values()]
        .sort((a, b) => (b.rating ?? 0) - (a.rating ?? 0) || (a.price ?? Number.MAX_SAFE_INTEGER) - (b.price ?? Number.MAX_SAFE_INTEGER))
        .slice(0, 5);
      if (unique.length === 0) {
        const reply = `I couldn't find an available exact match for "${query}". I haven't changed your cart.`;
        await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }
      if (unique.length > 1) {
        const options = unique.slice(0, 5).map((option, index): GenieOption => ({
          index: index + 1,
          restaurantId: option.restaurantId,
          restaurantName: option.restaurantName,
          dishId: option.dishId,
          dishName: option.dishName,
          pricePaise: option.pricePaise ?? Math.round((option.price ?? 0) * 100),
          rating: option.rating ?? 0,
          etaMinutes: option.etaMinutes,
          isOpen: option.isOpen,
        }));
        await this.conversationService.mergeAgentContext(conversationId, userId, {
          lastOptions: options,
          lastRestaurant: { id: options[0].restaurantId, name: options[0].restaurantName },
        });
        toolResults.push({ tool: 'options', ok: true, result: { options } });
        const reply = `I found ${options.length} matching options. Choose the highest rated, cheapest, fastest, or a numbered option.`;
        await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }
      const selected = unique[0];
      if (selected.isOpen === false) {
        const reply = `${selected.restaurantName} is closed. I haven't changed your cart.`;
        await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }
      const option: GenieOption = {
        index: 1,
        restaurantId: selected.restaurantId,
        restaurantName: selected.restaurantName,
        dishId: selected.dishId,
        dishName: selected.dishName,
        pricePaise: selected.pricePaise ?? Math.round((selected.price ?? 0) * 100),
        rating: selected.rating ?? 0,
        etaMinutes: selected.etaMinutes,
        isOpen: selected.isOpen,
      };
      return this.handleSavedOption(
        userId,
        conversationId,
        option,
        intent.quantity ?? 1,
        onToolTrace,
      );
    }

    private async resumePendingAction(
      userId: string,
      conversationId: string,
      pendingAction: PendingAction,
      onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
    ): Promise<GenieTurnResult> {
      if (new Date(pendingAction.expiresAt).getTime() <= Date.now()) {
        await this.conversationService.clearAgentContextKeys(conversationId, userId, ['pendingAction']);
        return {
          conversationId,
          reply: 'That confirmation expired. Please ask me to add the dish again.',
          state: 'NEEDS_CLARIFICATION',
          toolTraces: [],
          toolResults: [],
        };
      }
      return this.executeAddWithConfirmation(
        userId,
        conversationId,
        pendingAction,
        true,
        onToolTrace,
      );
    }

    private async executeAddWithConfirmation(
      userId: string,
      conversationId: string,
      action: PendingAction,
      confirmedHighValue: boolean,
      onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
    ): Promise<GenieTurnResult> {
      const toolTraces: ToolTrace[] = [];
      const toolResults: GenieTurnResult['toolResults'] = [];
      if (!/^[a-f\d]{24}$/i.test(action.dishId)) {
        const reply = 'I could not identify that dish safely. Please ask me to search it again.';
        await this.conversationService.clearAgentContextKeys(conversationId, userId, ['pendingAction']);
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }

      const view = await this.executeFollowUpCall(
        userId,
        conversationId,
        { name: 'view_cart', args: {} },
        toolTraces.length,
        onToolTrace,
      );
      toolTraces.push(...view.traces);
      const viewResult = view.results[0];
      if (!viewResult?.ok) {
        GenieLogger.log('warn', 'tool_call', {
          tool: 'view_cart',
          status: 'fallback',
          errorCode: viewResult?.errorCode,
        });
      }
      const currentTotalPaise = viewResult?.ok && typeof viewResult.result?.total === 'number'
        ? Math.round(viewResult.result.total * 100)
        : 0;
      const nextTotalPaise = currentTotalPaise + action.pricePaise * action.quantity;
      if (!confirmedHighValue && nextTotalPaise > 200000) {
        const pendingAction = { ...action, totalPaise: nextTotalPaise, expiresAt: new Date(Date.now() + 10 * 60 * 1000).toISOString() };
        await this.conversationService.mergeAgentContext(conversationId, userId, { pendingAction });
        const reply = `Current cart ${this.formatRupees(currentTotalPaise)} + ${action.quantity} × ${action.dishName} ${this.formatRupees(action.pricePaise * action.quantity)} = ${this.formatRupees(nextTotalPaise)}. This exceeds ₹2,000. Reply "yes confirm" to add it.`;
        await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
        return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
      }

      const add = await this.executeFollowUpCall(
        userId,
        conversationId,
        { name: 'add_to_cart', args: { dishId: action.dishId, quantity: action.quantity } },
        toolTraces.length,
        onToolTrace,
      );
      toolTraces.push(...add.traces);
      const addResult = add.results[0];
      if (!addResult?.ok) {
        await this.conversationService.clearAgentContextKeys(conversationId, userId, ['pendingAction']);
        const reply = 'I could not add that dish safely. Try another dish or restaurant.';
        await this.conversationService.setState(conversationId, userId, 'ERROR');
        return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
      }
      toolResults.push({ tool: 'add_to_cart', ok: true, result: addResult.result });
      await this.conversationService.clearAgentContextKeys(conversationId, userId, ['pendingAction']);
      await this.conversationService.mergeAgentContext(conversationId, userId, {
        lastDish: {
          dishId: action.dishId,
          dishName: action.dishName,
          restaurantId: action.restaurantId,
          restaurantName: action.restaurantName,
          pricePaise: action.pricePaise,
        },
        lastRestaurant: {
          id: action.restaurantId,
          name: action.restaurantName,
        },
        cartId: typeof addResult.result?.cartId === 'string' ? addResult.result.cartId : undefined,
      });

      const updatedView = await this.executeFollowUpCall(
        userId,
        conversationId,
        { name: 'view_cart', args: {} },
        toolTraces.length,
        onToolTrace,
      );
      toolTraces.push(...updatedView.traces);
      if (updatedView.results[0]?.ok) toolResults.push({ tool: 'view_cart', ok: true, result: updatedView.results[0].result });

      const preview = await this.executeFollowUpCall(
        userId,
        conversationId,
        { name: 'preview_order', args: {} },
        toolTraces.length,
        onToolTrace,
      );
      toolTraces.push(...preview.traces);
      const previewResult = preview.results[0];
      if (!previewResult?.ok) {
        const reply = 'The dish was added, but I could not preview the order. Review your cart and try again.';
        await this.conversationService.setState(conversationId, userId, 'ERROR');
        return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
      }
      toolResults.push({ tool: 'preview_order', ok: true, result: previewResult.result });
      const previewData = previewResult.result as {
        confirmationId?: string;
        cartSummary?: { cartVersion?: number };
        highValueNotice?: string;
        expiresAt?: string;
      };
      if (previewData.confirmationId) {
        await this.conversationService.mergeAgentContext(conversationId, userId, {
          pendingConfirmation: {
            confirmationId: previewData.confirmationId,
            cartVersion: previewData.cartSummary?.cartVersion ?? 0,
            requiresHighValueConfirmation: Boolean(previewData.highValueNotice),
            expiresAt: previewData.expiresAt,
          },
        });
      }
      const reply = `Added ${action.quantity} × ${action.dishName}. Review the preview and reply "yes confirm" to place it.`;
      await this.conversationService.setState(conversationId, userId, 'PREVIEW_READY');
      return { conversationId, reply, state: 'PREVIEW_READY', toolTraces, toolResults };
    }

    private normalizeSelectionText(value: string): string {
      return value.toLowerCase().replace(/[^a-z0-9]+/g, ' ').replace(/\s+/g, ' ').trim();
    }

  private async handleDeterministicSearch(
    userId: string,
    conversationId: string,
    message: string,
    intent: ParsedIntent,
    user: { city?: string; dietaryPreference?: string; allergens?: string[]; defaultBudget?: number },
    onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
  ): Promise<GenieTurnResult> {
    const quantity = intent.quantity ?? 1;

    const toolTraces: ToolTrace[] = [];
    const toolResults: GenieTurnResult['toolResults'] = [];
    const dishQuery = this.dishQueryForIntent(message);
    const searchArgs: Record<string, unknown> = {
      city: user.city,
      limit: 3,
      ...(dishQuery ? { q: dishQuery } : {}),
      ...(!dishQuery && intent.cuisines[0] ? { cuisine: intent.cuisines[0] } : {}),
      ...(intent.maxBudgetRupees ? { maxBudget: intent.maxBudgetRupees } : {}),
      ...(intent.maxEtaMinutes ? { maxEta: intent.maxEtaMinutes } : {}),
      ...(intent.spiceLevel ? { spiceLevel: intent.spiceLevel } : {}),
      ...(user.dietaryPreference === 'veg' || user.dietaryPreference === 'jain' || /\b(?:veg|vegetarian)\b/i.test(message) ? { vegOnly: true } : {}),
    };
    const search = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'search_restaurants', args: searchArgs },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...search.traces);
    let searchResult = search.results[0];
    let candidates = searchResult?.ok
      ? this.restaurantCandidatesFromSearchResults(
        [{ name: 'search_restaurants', args: searchArgs }],
        search.results,
      ).restaurants.slice(0, 3)
      : [];
    if (!searchResult?.ok) {
      const reply = `I couldn't search restaurants: ${searchResult?.errorMessage ?? 'Please try again.'}`;
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    toolResults.push({ tool: 'search_restaurants', ok: true, result: searchResult.result });

    if (candidates.length === 0) {
      const reply = "I couldn't find a restaurant matching your profile and constraints. Try another city or broaden the request.";
      await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
      return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
    }

    const menuCalls = candidates.map((restaurant) => ({
      name: 'get_menu',
      args: {
        restaurantId: restaurant.id,
        ...(dishQuery ? { q: dishQuery } : {}),
        ...(intent.maxBudgetRupees ? { maxPrice: Math.floor(intent.maxBudgetRupees * 0.85) } : {}),
        limit: 10,
      },
    }));
    const menuExecution = await this.toolExecutor.executeForTurn(
      userId,
      menuCalls,
      { explicitUserConfirmation: false },
      onToolTrace
        ? (trace, status, index) => onToolTrace(trace, status, toolTraces.length + index)
        : undefined,
    );
    toolTraces.push(...menuExecution.traces);
    for (const trace of menuExecution.traces) {
      this.events.emitToUser(userId, 'agent.tool.completed', {
        tool: trace.tool,
        success: trace.success === true,
        latencyMs: trace.latencyMs,
      });
    }
    menuExecution.results.forEach((result) => {
      if (result.ok) toolResults.push({ tool: 'get_menu', ok: true, result: result.result });
      else toolResults.push({ tool: 'get_menu', ok: false });
    });

    let selected: MenuDishCandidate | undefined;
    for (let index = 0; index < menuExecution.results.length; index += 1) {
      const result = menuExecution.results[index];
      if (!result?.ok) continue;
      const candidatesForMenu = dishQuery
        ? this.menuDishCandidates(result.result ?? {}, candidates[index], dishQuery, true,
          user.dietaryPreference === 'veg' || user.dietaryPreference === 'jain' || /\b(?:veg|vegetarian)\b/i.test(message))
        : [];
      const vegOnly = user.dietaryPreference === 'veg' || user.dietaryPreference === 'jain' || /\b(?:veg|vegetarian)\b/i.test(message);
      selected = candidatesForMenu[0] ?? this.firstAvailableDish(result.result ?? {}, candidates[index], vegOnly);
      if (selected) break;
    }

    if (!selected) {
      const reply = "I couldn't find a safe available dish for those preferences. I haven't changed your cart.";
      await this.conversationService.setState(conversationId, userId, 'NEEDS_CLARIFICATION');
      return { conversationId, reply, state: 'NEEDS_CLARIFICATION', toolTraces, toolResults };
    }

    if (!intent.wantsToAddToCart) {
      const price = typeof selected.price === 'number'
        ? ` for ${this.formatRupees(Math.round(selected.price * 100))}`
        : '';
      const reply = `I found ${selected.dishName} at ${selected.restaurantName}${price}. Say “add ${selected.dishName} to cart” if you want it.`;
      if (typeof selected.price === 'number') {
        await this.conversationService.mergeAgentContext(conversationId, userId, {
          lastDish: {
            dishId: selected.dishId,
            dishName: selected.dishName,
            restaurantId: selected.restaurantId,
            restaurantName: selected.restaurantName,
            pricePaise: Math.round(selected.price * 100),
          },
        });
      }
      await this.conversationService.setState(conversationId, userId, 'SEARCHING');
      return { conversationId, reply, state: 'SEARCHING', toolTraces, toolResults };
    }

    const add = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'add_to_cart', args: { dishId: selected.dishId, quantity } },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...add.traces);
    const addResult = add.results[0];
    if (!addResult?.ok) {
      const reply = `I couldn't add that dish: ${addResult?.errorMessage ?? 'Please try again.'}`;
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    toolResults.push({ tool: 'add_to_cart', ok: true, result: addResult.result });

    const view = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'view_cart', args: {} },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...view.traces);
    const viewResult = view.results[0];
    if (viewResult?.ok) toolResults.push({ tool: 'view_cart', ok: true, result: viewResult.result });

    const preview = await this.executeFollowUpCall(
      userId,
      conversationId,
      { name: 'preview_order', args: {} },
      toolTraces.length,
      onToolTrace,
    );
    toolTraces.push(...preview.traces);
    const previewResult = preview.results[0];
    if (!previewResult?.ok) {
      const reply = `I found a safe dish, but couldn't preview the order: ${previewResult?.errorMessage ?? 'Please try again.'}`;
      await this.conversationService.setState(conversationId, userId, 'ERROR');
      return { conversationId, reply, state: 'ERROR', toolTraces, toolResults };
    }
    toolResults.push({ tool: 'preview_order', ok: true, result: previewResult.result });
    const confirmation = previewResult.result as {
      confirmationId?: string;
      cartSummary?: { cartVersion?: number };
      highValueNotice?: string;
    };
    if (confirmation.confirmationId) {
      this.pendingConfirmations.set(conversationId, {
        confirmationId: confirmation.confirmationId,
        cartVersion: confirmation.cartSummary?.cartVersion ?? 0,
        requiresHighValueConfirmation: Boolean(confirmation.highValueNotice),
      });
      await this.conversationService.mergeAgentContext(conversationId, userId, {
        pendingConfirmation: {
          confirmationId: confirmation.confirmationId,
          cartVersion: confirmation.cartSummary?.cartVersion ?? 0,
          requiresHighValueConfirmation: Boolean(confirmation.highValueNotice),
          expiresAt: (previewResult.result as { expiresAt?: string }).expiresAt,
        },
      });
    }
    const pricing = typeof previewResult.result?.pricing === 'object' && previewResult.result.pricing !== null
      ? previewResult.result.pricing as Record<string, unknown>
      : {};
    const total = typeof pricing.total === 'number' ? ` for ${this.formatRupees(Math.round(pricing.total * 100))}` : '';
    const requestedAllergen = user.allergens?.find((allergen) => message.toLowerCase().includes(allergen.toLowerCase()));
    const alternative = requestedAllergen ? 'I found a safe alternative. ' : '';
    const reply = `${alternative}I found ${selected.dishName} at ${selected.restaurantName}${total}. Review the preview and reply "yes" to place the order.`;
    await this.conversationService.setState(conversationId, userId, 'PREVIEW_READY');
    return { conversationId, reply, state: 'PREVIEW_READY', toolTraces, toolResults };
  }

  private dishQueryForIntent(message: string): string | undefined {
    const text = message.toLowerCase();
    if (text.includes('chicken biryani')) return 'chicken biryani';
    if (text.includes('paneer')) return 'paneer';
    if (text.includes('prawn')) return 'prawn';
    if (text.includes('egg fried rice')) return 'egg fried rice';
    if (text.includes('dessert')) return undefined;
    if (text.includes('jain')) return undefined;
    if (text.includes('chinese')) return undefined;
    return undefined;
  }

  private firstAvailableDish(
    result: Record<string, unknown>,
    fallbackRestaurant: { id: string; name: string },
    vegOnly = false,
  ): MenuDishCandidate | undefined {
    const dishes = Array.isArray(result.dishes)
      ? result.dishes.filter((dish): dish is Record<string, unknown> =>
        typeof dish === 'object' && dish !== null && !Array.isArray(dish))
      : [];
    const dish = dishes.find((item) => item.isAvailable !== false && (!vegOnly || item.isVeg === true));
    if (!dish) return undefined;
    const id = this.displayToolText(dish.id);
    if (!id) return undefined;
    return {
      restaurantId: fallbackRestaurant.id,
      restaurantName: fallbackRestaurant.name,
      dishId: id,
      dishName: this.displayToolText(dish.name) || 'Menu item',
      ...(typeof dish.price === 'number' ? { price: dish.price } : {}),
    };
  }

  private async executeFollowUpCall(
    userId: string,
    conversationId: string,
    call: { name: string; args: Record<string, unknown> },
    traceOffset: number,
    onToolTrace?: (trace: ToolTrace, status: 'running' | 'completed' | 'failed', index: number) => void,
  ): Promise<{ results: ToolExecutionResult[]; traces: ToolTrace[] }> {
    this.events.emitToUser(userId, 'agent.tool.started', { tool: call.name, conversationId });
    const execution = await this.toolExecutor.executeForTurn(
      userId,
      [call],
      { explicitUserConfirmation: false },
      onToolTrace
        ? (trace, status, index) => onToolTrace(trace, status, traceOffset + index)
        : undefined,
    );
    for (const trace of execution.traces) {
      this.events.emitToUser(userId, 'agent.tool.completed', {
        tool: trace.tool,
        success: trace.success === true,
        latencyMs: trace.latencyMs,
      });
    }
    return execution;
  }

  private restaurantCandidatesFromSearchResults(
    calls: { name: string; args: Record<string, unknown> }[],
    results: ToolExecutionResult[],
  ): { restaurants: { id: string; name: string; rating?: number; etaMinutes?: number }[]; total: number } {
    const searchIndex = calls.findIndex((call) => call.name === 'search_restaurants');
    const searchResult = results[searchIndex];
    if (searchIndex < 0 || !searchResult?.ok) return { restaurants: [], total: 0 };

    const result = searchResult.result ?? {};
    const rawRestaurants = Array.isArray(result.restaurants)
      ? result.restaurants.filter((restaurant): restaurant is Record<string, unknown> =>
        typeof restaurant === 'object' && restaurant !== null && !Array.isArray(restaurant))
      : [];
    const seen = new Set<string>();
    const restaurants = rawRestaurants.flatMap((restaurant) => {
      const id = this.displayToolText(restaurant.id);
      if (!/^[a-f\d]{24}$/i.test(id) || seen.has(id)) return [];
      seen.add(id);
      return [{
        id,
        name: this.displayToolText(restaurant.name) || 'Restaurant',
        rating: typeof restaurant.rating === 'number' ? restaurant.rating : 0,
        etaMinutes: typeof restaurant.etaMinutes === 'number' ? restaurant.etaMinutes : undefined,
      }];
    });
    return {
      restaurants,
      total: typeof result.total === 'number' ? result.total : rawRestaurants.length,
    };
  }

  private menuDishCandidates(
    result: Record<string, unknown>,
    fallbackRestaurant: { id: string; name: string },
    query: string,
    exactOnly: boolean,
    vegOnly = false,
  ): MenuDishCandidate[] {
    const restaurant = typeof result.restaurant === 'object' && result.restaurant !== null
      ? result.restaurant as Record<string, unknown>
      : {};
    const restaurantId = this.displayToolText(restaurant.id) || fallbackRestaurant.id;
    const restaurantName = this.displayToolText(restaurant.name) || fallbackRestaurant.name;
    const dishes = Array.isArray(result.dishes)
      ? result.dishes.filter((dish): dish is Record<string, unknown> =>
        typeof dish === 'object' && dish !== null && !Array.isArray(dish))
      : [];
    const normalizedQuery = this.normalizeDishName(query);
    const queryTokens = normalizedQuery.split(' ').filter(Boolean);
    return dishes.flatMap((dish) => {
      const dishName = this.displayToolText(dish.name);
      const normalizedName = this.normalizeDishName(dishName);
      const matches = exactOnly
        ? normalizedName === normalizedQuery
        : normalizedName.includes(normalizedQuery)
          || queryTokens.every(token => normalizedName.includes(token))
          || normalizedQuery.split(' ').every(token => normalizedName.includes(token));
      if (!matches || dish.isAvailable === false || (vegOnly && dish.isVeg !== true)) return [];
      const dishId = this.displayToolText(dish.id);
      if (!dishId) return [];
      return [{
        restaurantId,
        restaurantName,
        dishId,
        dishName: dishName || 'Menu item',
        ...(typeof dish.price === 'number' ? { price: dish.price } : {}),
        ...(typeof dish.price === 'number' ? { pricePaise: Math.round(dish.price * 100) } : {}),
        ...(typeof dish.rating === 'number' ? { rating: dish.rating } : {}),
        ...(typeof result.etaMinutes === 'number' ? { etaMinutes: result.etaMinutes } : {}),
        ...(typeof restaurant.isOpen === 'boolean' ? { isOpen: restaurant.isOpen } : {}),
      }];
    });
  }

  private prepareAddToCartFollowUp(
    message: string,
    calls: { name: string; args: Record<string, unknown> }[],
    results: ToolExecutionResult[],
  ): AddToCartFollowUp | undefined {
    const menuIndex = calls.findIndex((call) => call.name === 'get_menu');
    if (menuIndex < 0) return undefined;
    const menuResult = results[menuIndex];
    if (!menuResult?.ok) {
      return { reply: "I couldn't check the menu, so I haven't changed your cart. Please try again." };
    }

    const menu = menuResult.result ?? {};
    const menuCall = calls[menuIndex];
    const query = typeof menuCall.args.q === 'string' && menuCall.args.q.trim()
      ? menuCall.args.q.trim()
      : this.dishQueryFromMessage(message);
    if (!query) {
      return { reply: 'Which dish would you like me to add? Your cart has not been changed.' };
    }

    const dishes = Array.isArray(menu.dishes)
      ? menu.dishes.filter((dish): dish is Record<string, unknown> =>
        typeof dish === 'object' && dish !== null && !Array.isArray(dish))
      : [];
    const available = dishes.filter((dish) => dish.isAvailable !== false);
    const exact = available.filter((dish) =>
      this.normalizeDishName(dish.name) === this.normalizeDishName(query));
    const quantity = this.requestedQuantity(message);
    if (quantity === null) {
      return { reply: 'Please choose a quantity from 1 to 10. I have not changed your cart.' };
    }

    if (exact.length === 1) {
      const dishId = exact[0].id;
      if (typeof dishId !== 'string' || !dishId.trim()) {
        return { reply: 'I found the dish, but could not identify it safely. Your cart has not been changed.' };
      }
      return { call: { name: 'add_to_cart', args: { dishId, quantity } } };
    }

    const choices = exact.length > 1 ? exact : available;
    const restaurant = typeof menu.restaurant === 'object' && menu.restaurant !== null
      ? menu.restaurant as Record<string, unknown>
      : {};
    const restaurantName = this.displayToolText(restaurant.name);
    if (choices.length === 0) {
      return {
        reply: `I couldn't find an available match for "${query}"${restaurantName ? ` at ${restaurantName}` : ''}. Your cart has not been changed.`,
      };
    }

    const options = choices.slice(0, 5).map((dish, index) => {
      const name = this.displayToolText(dish.name) || 'Menu item';
      const price = typeof dish.price === 'number' ? ` — ₹${dish.price.toFixed(2)}` : '';
      return `${index + 1}. ${name}${price}`;
    });
    const suffix = choices.length > options.length ? `, and ${choices.length - options.length} more` : '';
    const reason = exact.length > 1 ? 'I found multiple exact matches' : `I couldn't find an exact match for "${query}"`;
    return {
      reply: `${reason}${restaurantName ? ` at ${restaurantName}` : ''}: ${options.join('; ')}${suffix}. Which one should I add? Your cart has not been changed.`,
    };
  }

  private dishQueryFromMessage(message: string): string | undefined {
    const explicitCartMatch = message.match(
      /\b(?:add|put|include)\s+(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|\d+)\s+)?(.+?)\s+(?:to|into|in)\s+(?:my\s+)?(?:cart|basket)\b/i,
    );
    if (explicitCartMatch) {
      return explicitCartMatch[1].trim().replace(/^(?:this|that|a|an|the)\s+/i, '');
    }
    const directAddMatch = message.match(
      /^\s*(?:add|put|include)\s+(?:(?:this|that|a|an|zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|\d+)\s+)?(.+?)\s*$/i,
    );
    return directAddMatch?.[1].trim();
  }

  private recentRestaurantLinks(history: { role: string; content: string }[]): { id: string; name: string }[] {
    for (let index = history.length - 1; index >= 0; index -= 1) {
      const message = history[index];
      if (message.role !== 'assistant') continue;
      const restaurants = Array.from(message.content.matchAll(/\[([^\]]+)\]\(\/restaurants\/([a-f\d]{24})\)/gi))
        .map((match) => ({ id: match[2], name: match[1] }))
        .filter((restaurant, currentIndex, all) =>
          all.findIndex((candidate) => candidate.id === restaurant.id) === currentIndex);
      if (restaurants.length > 0) return restaurants;
    }
    return [];
  }

  private cartClarification(
    dishQuery: string | undefined,
    restaurants: { id: string; name: string }[],
  ): string {
    if (dishQuery && restaurants.length > 1) {
      return `I can add ${dishQuery}, but which restaurant should I use: ${restaurants.map((restaurant) => restaurant.name).join(', ')}? Your cart has not been changed.`;
    }
    if (dishQuery) {
      return `I can add ${dishQuery} to your cart. Which restaurant should I use? Your cart has not been changed.`;
    }
    return 'Which dish and restaurant would you like? Your cart has not been changed.';
  }

  private requestedQuantity(message: string): number | null {
    const match = message.match(/\b(?:add|put|include)\s+(zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|\d+)\b/i);
    if (!match) return 1;
    const words: Record<string, number> = {
      zero: 0, one: 1, two: 2, three: 3, four: 4, five: 5,
      six: 6, seven: 7, eight: 8, nine: 9, ten: 10, eleven: 11, twelve: 12, dozen: 12,
    };
    const quantity = words[match[1].toLowerCase()] ?? Number(match[1]);
    return Number.isInteger(quantity) && quantity >= 1 && quantity <= 10 ? quantity : null;
  }

  private normalizeDishName(value: unknown): string {
    return this.displayToolText(value)
      .toLowerCase()
      .replace(/\((?:regular|small|medium|large|jumbo|mini|combo|special|single|double|half|full|family|quarter)\)/g, '')
      .replace(/[^a-z0-9]+/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  private formatRupees(paise: number): string {
    return `₹${new Intl.NumberFormat('en-IN', {
      minimumFractionDigits: 0,
      maximumFractionDigits: 2,
    }).format(paise / 100)}`;
  }

  private summarizeToolResult(
    tool: string,
    result: Record<string, unknown>,
    args: Record<string, unknown> = {},
  ): string {
    if (tool === 'search_restaurants') {
      const restaurants = Array.isArray(result.restaurants)
        ? result.restaurants.filter((item): item is Record<string, unknown> =>
          typeof item === 'object' && item !== null && !Array.isArray(item))
        : [];
      const total = typeof result.total === 'number' ? result.total : restaurants.length;
      if (total === 0) {
        return "I couldn't find restaurants matching those preferences. Try another area or broaden your search.";
      }
      const names = restaurants.map((restaurant) => {
        const linkedName = this.restaurantLink(restaurant);
        const details = [
          this.displayToolText(restaurant.cuisine),
          typeof restaurant.rating === 'number' ? `${restaurant.rating.toFixed(1)} stars` : '',
          typeof restaurant.etaMinutes === 'number' ? `about ${restaurant.etaMinutes} min` : '',
        ].filter(Boolean);
        return details.length ? `${linkedName} (${details.join(', ')})` : linkedName;
      });
      const suffix = total > names.length ? `, and ${total - names.length} more` : '';
      return `I found ${total} restaurant${total === 1 ? '' : 's'}${names.length ? `: ${names.join('; ')}${suffix}` : '.'}`;
    }

    if (tool === 'get_menu') {
      const count = typeof result.totalDishes === 'number'
        ? result.totalDishes
        : Array.isArray(result.dishes) ? result.dishes.length : 0;
      if (count === 0) return "I couldn't find any menu items matching that search.";
      const restaurant = typeof result.restaurant === 'object' && result.restaurant !== null
        ? (result.restaurant as Record<string, unknown>)
        : {};
      const name = this.displayToolText(restaurant.name);
      return `I found ${count} dish${count === 1 ? '' : 'es'}${name ? ` at ${name}` : ''}.`;
    }

    if (tool === 'view_cart' || tool === 'add_to_cart') {
      const items = Array.isArray(result.items) ? result.items : [];
      const count = items.reduce((sum, item) => {
        if (typeof item !== 'object' || item === null || Array.isArray(item)) return sum;
        const quantity = (item as Record<string, unknown>).quantity;
        return sum + (typeof quantity === 'number' ? quantity : 0);
      }, 0);
      if (result.empty === true || count === 0) return 'Your cart is empty.';
      if (tool === 'add_to_cart') {
        const dishId = args.dishId;
        const addedItem = items.find((item) =>
          typeof item === 'object' && item !== null && !Array.isArray(item)
          && (item as Record<string, unknown>).dishId === dishId);
        const addedRecord = typeof addedItem === 'object' && addedItem !== null && !Array.isArray(addedItem)
          ? addedItem as Record<string, unknown>
          : undefined;
        const name = this.displayToolText(addedRecord?.name);
        const quantity = typeof args.quantity === 'number' ? args.quantity : 1;
        const added = name ? `Added ${quantity} × ${name} to your cart.` : 'Added the dish to your cart.';
        return `${added} Your cart has ${count} item${count === 1 ? '' : 's'}${typeof result.total === 'number' ? `, totaling ₹${result.total.toFixed(2)}` : ''}.`;
      }
      return `Your cart is updated with ${count} item${count === 1 ? '' : 's'}${typeof result.total === 'number' ? `, totaling ₹${result.total.toFixed(2)}` : ''}.`;
    }

    if (tool === 'preview_order') {
      const pricing = typeof result.pricing === 'object' && result.pricing !== null
        ? (result.pricing as Record<string, unknown>)
        : {};
      const total = typeof pricing.total === 'number' ? ` for ₹${pricing.total.toFixed(2)}` : '';
      return `Your order preview is ready${total}. Review it and confirm before I place the order.`;
    }

    if (tool === 'place_order') {
      return `Your order ${this.displayToolText(result.orderNumber) || 'has been placed'}${typeof result.total === 'number' ? ` for ${this.formatRupees(Math.round(result.total * 100))}` : ''}.`;
    }

    if (tool === 'track_order') {
      const status = this.displayToolText(result.status);
      return status ? `Your order status is ${status.replaceAll('_', ' ')}.` : 'I found your order tracking details.';
    }

    if (tool === 'cancel_order') return 'Your order cancellation was processed.';
    return 'Done. See the details above.';
  }

  private displayToolText(value: unknown): string {
    return typeof value === 'string'
      ? value.replace(/<\/?untrusted_data>/gi, '').trim()
      : '';
  }

  private restaurantLink(restaurant: Record<string, unknown>): string {
    const name = this.displayToolText(restaurant.name) || 'Restaurant';
    const id = this.displayToolText(restaurant.id);
    if (!id) return name;
    const label = name.replace(/\\/g, '\\\\').replace(/\[/g, '\\[').replace(/\]/g, '\\]');
    return `[${label}](/restaurants/${encodeURIComponent(id)})`;
  }

  private restaurantLinks(result: Record<string, unknown>): string[] {
    if (!Array.isArray(result.restaurants)) return [];
    const seen = new Set<string>();
    return result.restaurants.flatMap((item) => {
      if (typeof item !== 'object' || item === null || Array.isArray(item)) return [];
      const restaurant = item as Record<string, unknown>;
      const id = this.displayToolText(restaurant.id);
      if (!id || seen.has(id)) return [];
      seen.add(id);
      return [this.restaurantLink(restaurant)];
    });
  }
}
