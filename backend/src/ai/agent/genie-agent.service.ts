import { Injectable, Logger } from '@nestjs/common';
import { AiProviderFactory } from '../providers/ai-provider.factory';
import { AiProviderError } from '../providers/ai-provider.interface';
import { ConversationService } from './conversation.service';
import { AgentStateService, AgentState } from './agent-state.service';
import { MAX_TOOL_CALLS_PER_TURN, ToolExecutorService, ToolTrace, ToolExecutionResult } from './tool-executor.service';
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

type AddToCartFollowUp =
  | { call: { name: 'add_to_cart'; args: Record<string, unknown> } }
  | { reply: string };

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
      let turnCalls: { name: string; args: Record<string, unknown> }[] = [];
      let turnResults: ToolExecutionResult[] = [];

      if (modelToolCalls.length > 0) {
        turnCalls = modelToolCalls.map((tc) => {
          let args: Record<string, unknown> = {};
          try { args = JSON.parse(tc.arguments) as Record<string, unknown>; } catch { args = {}; }
          // Never allow model-supplied userId
          delete args.userId;
          return { name: tc.name, args };
        });
        for (const call of turnCalls) {
          this.events.emitToUser(userId, 'agent.tool.started', { tool: call.name, conversationId: convo.conversationId });
        }
        const executed = await this.toolExecutor.executeForTurn(userId, turnCalls, {
          explicitUserConfirmation: false,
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
          await this.conversationService.setState(convo.conversationId, userId, 'AWAITING_CONFIRMATION');
        }

        if (intent.wantsToAddToCart && !turnCalls.some((call) => call.name === 'add_to_cart')) {
          const followUp = this.prepareAddToCartFollowUp(message, turnCalls, turnResults);
          if (followUp && 'reply' in followUp) {
            cartActionReply = followUp.reply;
          } else if (followUp && toolTraces.length >= MAX_TOOL_CALLS_PER_TURN) {
            cartActionReply = 'I could not add that item because this request reached the tool-call limit. Please try again.';
          } else if (followUp && 'call' in followUp) {
            this.events.emitToUser(userId, 'agent.tool.started', {
              tool: followUp.call.name,
              conversationId: convo.conversationId,
            });
            const traceOffset = toolTraces.length;
            const addition = await this.toolExecutor.executeForTurn(
              userId,
              [followUp.call],
              { explicitUserConfirmation: false },
              params.onToolTrace
                ? (trace, status, index) => params.onToolTrace?.(trace, status, traceOffset + index)
                : undefined,
            );
            turnCalls = [...turnCalls, followUp.call];
            turnResults = [...turnResults, ...addition.results];
            toolTraces.push(...addition.traces);
            autoAddedToCart = addition.results[0]?.ok === true;
            for (const trace of addition.traces) {
              this.events.emitToUser(userId, 'agent.tool.completed', {
                tool: trace.tool,
                success: trace.success === true,
                latencyMs: trace.latencyMs,
              });
            }
          }
        }

        toolResults = turnResults.map((result, index) => ({
          tool: turnCalls[index]?.name ?? 'unknown',
          ok: result.ok,
          ...(result.result ? { result: result.result } : {}),
        })).filter((result) => !(autoAddedToCart && result.tool === 'get_menu'));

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
    if (intent.wantsToAddToCart) return 'CART_MODIFICATION';
    if (intent.cuisines.length > 0 || intent.maxBudgetRupees !== undefined) return 'SEARCHING';
    if (intent.ambiguity.length > 0) return 'NEEDS_CLARIFICATION';
    return 'UNDERSTANDING_REQUEST';
  }

  private buildToolDefinitions() {
    return [
      { name: 'search_restaurants', description: 'Search restaurants by city, cuisine, dietary preference, budget, rating, and ETA. Set vegOnly when the user asks for vegetarian food.', parameters: { type: 'object', properties: { city: { type: 'string' }, cuisine: { type: 'string' }, vegOnly: { type: 'boolean', description: 'Set true when the user asks for vegetarian restaurants or food.' }, maxBudget: { type: 'number' }, minRating: { type: 'number' }, maxEta: { type: 'number' }, spiceLevel: { type: 'number' }, limit: { type: 'number' } } } },
      { name: 'get_menu', description: 'Search a restaurant menu by dish name when the user asks for a particular dish; omit q to browse the menu. Dietary and allergen restrictions are enforced.', parameters: { type: 'object', properties: { restaurantId: { type: 'string' }, q: { type: 'string', description: 'Dish name or search phrase to find relevant menu items.' }, category: { type: 'string' }, maxPrice: { type: 'number' } }, required: ['restaurantId'] } },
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
    const match = message.match(
      /\b(?:add|put|include)\s+(?:(?:zero|one|two|three|four|five|six|seven|eight|nine|ten|eleven|twelve|dozen|\d+)\s+)?(.+?)\s+(?:to|into|in)\s+(?:my\s+)?(?:cart|basket)\b/i,
    );
    return match?.[1].trim().replace(/^(?:a|an|the)\s+/i, '');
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
    return this.displayToolText(value).replace(/\s+/g, ' ').toLowerCase();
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
      return `Your order ${this.displayToolText(result.orderNumber) || 'has been placed'}${typeof result.total === 'number' ? ` for ₹${result.total.toFixed(2)}` : ''}.`;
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
