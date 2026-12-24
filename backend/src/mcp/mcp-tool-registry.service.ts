import { Injectable, Logger } from '@nestjs/common';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js';
import { z } from 'zod';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { CartService } from '../cart/cart.service';
import { OrdersService } from '../orders/orders.service';
import { ConfirmationsService } from '../confirmations/confirmations.service';
import { UsersService } from '../users/users.service';
import { PricingService } from '../cart/pricing.service';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';
import { PromptInjectionGuardService } from '../ai/guardrails/prompt-injection-guard.service';
import { EtaEstimatorService } from '../restaurants/eta-estimator.service';
import { AppException } from '../common/exceptions/app-exception';
import { RateLimiterService } from '../common/guards/rate-limiter.service';

type McpToolHandler = (args: Record<string, unknown>, userId: string) => Promise<Record<string, unknown>>;

const TOOL_OUTPUT_SCHEMA = z.object({}).passthrough();

@Injectable()
export class McpToolRegistryService {
  private readonly logger = new Logger(McpToolRegistryService.name);

  async getUsualOrder(_args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    return await this.ordersService.getUsualOrder(userId) ?? { usual: null };
  }

  constructor(
    private readonly restaurantsService: RestaurantsService,
    private readonly restaurantsRepository: RestaurantsRepository,
    private readonly cartService: CartService,
    private readonly ordersService: OrdersService,
    private readonly confirmationsService: ConfirmationsService,
    private readonly usersService: UsersService,
    private readonly pricingService: PricingService,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
    private readonly budgetGuard: BudgetGuardService,
    private readonly injectionGuard: PromptInjectionGuardService,
    private readonly etaEstimator: EtaEstimatorService,
    private readonly rateLimiter: RateLimiterService,
  ) {}

  private toToolResponse(result: Record<string, unknown>): CallToolResult {
    return {
      content: [{ type: 'text', text: JSON.stringify(result) }],
      structuredContent: result,
    };
  }

  private toToolError(code: string, message: string): CallToolResult {
    return {
      content: [{ type: 'text', text: JSON.stringify({ error: { code, message } }) }],
      isError: true,
    };
  }

  createServerForUser(userId: string, _token: string, sessionId: string): { server: McpServer; transport: StreamableHTTPServerTransport } {
    const server = new McpServer(
      { name: 'twiggy-genie', version: '1.0.0' },
      { instructions: 'Twiggy Genie: discover restaurants, manage cart, and place food orders. All guardrails enforced server-side.' },
    );

    const run = (toolName: string, handler: McpToolHandler) =>
      async (args: Record<string, unknown>): Promise<CallToolResult> => {
        try {
          const rateKey = await this.rateLimiter.userKey(`mcp-tool:${toolName}`, userId);
          const rate = await this.rateLimiter.consume(rateKey, 60, 60000);
          if (!rate.allowed) {
            return {
              content: [{ type: 'text', text: JSON.stringify({ error: { code: 'RATE_LIMITED', message: 'Tool rate limit exceeded.', retryAfterSec: rate.retryAfterSec } }) }],
              structuredContent: { error: { code: 'RATE_LIMITED', retryAfterSec: rate.retryAfterSec } },
              isError: true,
            };
          }
          const result = await handler(args, userId);
          return this.toToolResponse(result);
        } catch (err) {
          if (err instanceof AppException) {
            return this.toToolError(err.code, err.message);
          }
          const code = (err as { code?: string }).code ?? 'INTERNAL_ERROR';
          const message = err instanceof Error ? err.message : 'Tool execution failed.';
          return this.toToolError(code, message);
        }
      };
    // SDK's registerTool has deeply generic types; cast keeps our uniform handler shape.
    const register = server.registerTool.bind(server) as unknown as (
      name: string,
      opts: { title?: string; description?: string; inputSchema?: Record<string, unknown>; outputSchema?: Record<string, unknown> },
      handler: (args: Record<string, unknown>) => Promise<CallToolResult>,
    ) => void;

    // Tool 1: search_restaurants
    register('get_usual_order', {
      title: 'Get usual order',
      description: 'Suggest the eligible restaurant and dish most often ordered by the authenticated user.',
      inputSchema: {},
      outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
    }, run('get_usual_order', async () => (await this.ordersService.getUsualOrder(userId)) ?? { usual: null }));

    register(
      'search_restaurants',
      {
        title: 'Search restaurants',
        description: 'Search restaurants matching city, cuisine, dietary and budget constraints. Dietary and allergen restrictions from your profile are always enforced.',
        inputSchema: {
          city: z.string().optional(),
          cuisine: z.string().optional(),
          q: z.string().trim().min(1).max(100).optional().describe('Restaurant or dish search phrase'),
          maxBudget: z.number().int().positive().optional().describe('Max budget in rupees per order'),
          vegOnly: z.boolean().optional().describe('Set true when the user asks for vegetarian restaurants or food'),
          minRating: z.number().min(0).max(5).optional(),
          maxEta: z.number().int().positive().optional().describe('Max delivery ETA in minutes'),
          spiceLevel: z.number().int().min(0).max(3).optional(),
          limit: z.number().int().min(1).max(50).optional(),
          offset: z.number().int().min(0).optional(),
          deliveryLat: z.number().min(-90).max(90).optional(),
          deliveryLng: z.number().min(-180).max(180).optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('search_restaurants', async (args) => this.searchRestaurants(args, userId)),
    );

    // Tool 2: get_menu
    register(
      'get_menu',
      {
        title: 'Get restaurant menu',
        description: 'Search a restaurant menu by dish name or retrieve dishes by category. Profile-restricted dishes are filtered out.',
        inputSchema: {
          restaurantId: z.string().min(1),
          q: z.string().trim().min(1).max(100).optional().describe('Dish name or search phrase'),
          category: z.string().optional(),
          maxPrice: z.number().int().positive().optional().describe('Max dish price in rupees'),
          page: z.number().int().min(1).optional(),
          limit: z.number().int().min(1).max(50).optional(),
          deliveryLat: z.number().min(-90).max(90).optional(),
          deliveryLng: z.number().min(-180).max(180).optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('get_menu', async (args) => this.getMenu(args, userId)),
    );

    // Tool 3: add_to_cart
    register(
      'add_to_cart',
      {
        title: 'Add dish to cart',
        description: 'Add a dish to your cart after validating dietary, allergen, availability, and budget constraints.',
        inputSchema: {
          dishId: z.string().min(1),
          quantity: z.number().int().min(1).max(10),
          customizations: z.record(z.string()).optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('add_to_cart', async (args) => this.addToCart(args, userId)),
    );

    // Tool 4: view_cart
    register(
      'view_cart',
      {
        title: 'View cart',
        description: 'View your current cart with itemized pricing and dietary validation summary.',
        inputSchema: {},
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('view_cart', async () => this.viewCart(userId)),
    );

    // Tool 5: preview_order
    register(
      'preview_order',
      {
        title: 'Preview order',
        description: 'Generate a confirmation for the current cart. Does NOT place an order. Returns a confirmationId that must be passed to place_order after explicit user confirmation.',
        inputSchema: {
          deliveryAddress: z.record(z.string()).optional(),
          specialInstructions: z.string().max(500).optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('preview_order', async (args) => this.previewOrder(args, userId)),
    );

    // Tool 6: place_order
    register(
      'place_order',
      {
        title: 'Place order',
        description: 'Place an order using a valid confirmationId from preview_order. Requires idempotencyKey. Confirmation is mandatory and single-use.',
        inputSchema: {
          confirmationId: z.string().min(1),
          idempotencyKey: z.string().min(8).max(128),
          explicitHighValueConfirmation: z.boolean().optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('place_order', async (args) => this.placeOrder(args, userId)),
    );

    // Tool 7: track_order
    register(
      'track_order',
      {
        title: 'Track order',
        description: 'Track an order status and history by order ID.',
        inputSchema: {
          orderId: z.string().min(1).optional(),
          latest: z.boolean().optional(),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('track_order', async (args) => this.trackOrder(args, userId)),
    );

    // Tool 8: cancel_order
    register(
      'cancel_order',
      {
        title: 'Cancel order',
        description: 'Cancel an order if it is still in a cancellable status.',
        inputSchema: {
          orderId: z.string().min(1),
          reason: z.string().min(3).max(500),
        },
        outputSchema: TOOL_OUTPUT_SCHEMA as unknown as Record<string, unknown>,
      },
      run('cancel_order', async (args) => this.cancelOrder(args, userId)),
    );
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => sessionId,
      enableJsonResponse: false,
      onsessionclosed: (sid) => {
        this.logger.log(`MCP session ${sid} closed`);
      },
    });
    void server.connect(transport);
    return { server, transport };
  }

  private toRupees(paise: number): number {
    return paise / 100;
  }

  private async profileOf(userId: string): Promise<{ dietaryPreference?: string; allergens?: string[]; defaultBudget?: number }> {
    const user = await this.usersService.getProfile(userId);
    return { dietaryPreference: user.dietaryPreference, allergens: user.allergens, defaultBudget: user.defaultBudget };
  }

  private async searchRestaurants(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const profile = await this.profileOf(userId);
    const budgetPaise = args.maxBudget !== undefined ? Number(args.maxBudget) * 100 : undefined;
    const requestedCuisine = args.cuisine as string | undefined;
    const vegetarianCuisine = typeof requestedCuisine === 'string'
      && /^(?:pure\s*)?(?:veg|vegetarian)(?:\s+(?:food|restaurants?))?$/i.test(requestedCuisine.trim());
    const { items, total } = await this.restaurantsRepository.search(
      {
        city: args.city as string | undefined,
        cuisine: vegetarianCuisine ? undefined : requestedCuisine,
        q: args.q as string | undefined,
        vegOnly: args.vegOnly === true || vegetarianCuisine,
        minRating: args.minRating as number | undefined,
        maxSpiceLevel: args.spiceLevel as number | undefined,
        maxEtaMinutes: args.maxEta as number | undefined,
        deliveryLat: args.deliveryLat as number | undefined,
        deliveryLng: args.deliveryLng as number | undefined,
        maxPrice: budgetPaise,
        openOnly: true,
        limit: (args.limit as number) ?? 10,
        offset: (args.offset as number) ?? 0,
      },
      profile,
    );
    const restaurants = await Promise.all(items.map((r) => this.restaurantsService.toView(r)));
    return {
      total,
      restaurants: restaurants.map((r) => ({
        id: r.id,
        name: this.injectionGuard.fenceUntrusted(r.name),
        cuisine: r.cuisine,
        rating: r.rating,
        isOpen: r.isOpen,
        etaMinutes: r.eta.totalMinutes,
        etaIsEstimate: r.eta.isEstimate,
        deliveryFee: this.toRupees(r.deliveryFee),
        description: this.injectionGuard.fenceUntrusted(r.description),
        injectionFlagged: r.injectionFlagged ?? false,
      })),
    };
  }

  private async getMenu(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const profile = await this.profileOf(userId);
    const deliveryLat = args.deliveryLat as number | undefined;
    const deliveryLng = args.deliveryLng as number | undefined;
    if ((deliveryLat === undefined) !== (deliveryLng === undefined)) {
      throw new AppException('VALIDATION_ERROR', 'Both deliveryLat and deliveryLng are required.', 400);
    }
    const page = (args.page as number | undefined) ?? 1;
    const limit = Math.min((args.limit as number | undefined) ?? 10, 50);
    const menu = await this.restaurantsService.getMenu(args.restaurantId as string, {
      q: args.q as string | undefined,
      category: args.category as string | undefined,
      maxPrice: args.maxPrice !== undefined ? Number(args.maxPrice) * 100 : undefined,
      page,
      limit,
      deliveryLat,
      deliveryLng,
    }, profile);
    const safe = menu.dishes;
    const restaurant = menu.restaurant;
    return {
      restaurant: {
        id: restaurant.id,
        name: this.injectionGuard.fenceUntrusted(restaurant.name),
        cuisine: restaurant.cuisine,
        rating: restaurant.rating,
        isOpen: restaurant.isOpen,
        etaMinutes: restaurant.eta.totalMinutes,
        etaIsEstimate: restaurant.eta.isEstimate,
        deliveryFee: this.toRupees(restaurant.deliveryFee),
        minimumOrderAmount: this.toRupees(restaurant.minimumOrderAmount),
      },
      dishes: safe.map((d) => ({
        id: String(d._id),
        name: this.injectionGuard.fenceUntrusted(d.name),
        description: this.injectionGuard.fenceUntrusted(d.description),
        price: this.toRupees(d.price),
        isVeg: d.isVeg,
        isJainFriendly: d.isJainFriendly,
        containsEgg: d.containsEgg,
        containsMeat: d.containsMeat,
        containsFish: d.containsFish,
        spiceLevel: d.spiceLevel,
        allergens: d.allergens,
        preparationTimeMinutes: d.preparationTime,
        rating: d.rating,
        isAvailable: d.isAvailable,
        category: d.category,
      })),
      totalDishes: menu.total,
      filteredOutByProfile: 0,
      page,
      limit,
    };
  }

  private async addToCart(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const cart = await this.cartService.addItem(
      userId,
      args.dishId as string,
      args.quantity as number,
      args.customizations as Record<string, string> | undefined,
    );
    return this.cartView(cart);
  }

  private async viewCart(userId: string): Promise<Record<string, unknown>> {
    const cart = await this.cartService.getCart(userId);
    if (!cart) {
      return { empty: true, message: 'Your cart is empty.' };
    }
    return this.cartView(cart);
  }

  private cartView(cart: NonNullable<Awaited<ReturnType<CartService['getCart']>>>): Record<string, unknown> {
    return {
      cartId: String(cart._id),
      restaurantId: cart.restaurantId ? String(cart.restaurantId) : null,
      items: cart.items.map((i) => ({
        dishId: String(i.dishId),
        name: i.name,
        quantity: i.quantity,
        unitPrice: this.toRupees(i.unitPriceSnapshot),
        itemTotal: this.toRupees(i.itemTotal),
        customizations: i.selectedCustomizations,
        isVeg: i.isVeg,
        isJainFriendly: i.isJainFriendly,
        containsEgg: i.containsEgg,
        allergens: i.allergens,
        spiceLevel: i.spiceLevel,
      })),
      subtotal: this.toRupees(cart.subtotal),
      deliveryFee: this.toRupees(cart.deliveryFee),
      tax: this.toRupees(cart.tax),
      total: this.toRupees(cart.total),
      cartVersion: cart.version,
    };
  }

  private async previewOrder(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const cart = await this.cartService.getCart(userId);
    if (!cart || cart.items.length === 0) {
      throw new AppException('CART_EMPTY', 'Your cart is empty. Add items before previewing.', 422);
    }
    const profile = await this.profileOf(userId);
    // Revalidate guardrails at preview
    for (const item of cart.items) {
      this.dietaryGuard.assertDishAllowed(item, { dietaryPreference: profile.dietaryPreference as never }, item.name);
      this.allergenGuard.assertDishSafe(item, profile.allergens ?? [], item.name);
    }
    const restaurant = await this.restaurantsService.getById(String(cart.restaurantId));
    if (!restaurant.isOpen) {
      throw new AppException('RESTAURANT_CLOSED', 'This restaurant is currently closed.', 422);
    }
    const budgetResult = this.budgetGuard.check(cart.total, profile.defaultBudget);
    if (!budgetResult.ok) {
      throw new AppException('BUDGET_EXCEEDED', 'Cart total exceeds your configured budget.', 422);
    }

    const pricingSnapshot = {
      subtotal: cart.subtotal,
      deliveryFee: cart.deliveryFee,
      tax: cart.tax,
      total: cart.total,
      currency: 'INR' as const,
    };
    const confirmation = await this.confirmationsService.createConfirmation({
      userId,
      cart,
      cartHash: this.cartService.cartHash(cart),
      pricingSnapshot,
      requiresHighValueConfirmation: budgetResult.requiresExplicitConfirmation,
      deliveryAddress: args.deliveryAddress as Record<string, string> | undefined,
      specialInstructions: args.specialInstructions as string | undefined,
    });

    const highValueNotice = budgetResult.requiresExplicitConfirmation
      ? `This order exceeds the high-value threshold of ₹${this.toRupees(budgetResult.highValueThreshold)}. Explicit user confirmation is required before placing.`
      : undefined;

    return {
      confirmationId: confirmation.confirmationId,
      cartSummary: this.cartView(cart),
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        isOpen: restaurant.isOpen,
        etaMinutes: restaurant.eta.totalMinutes,
        etaIsEstimate: restaurant.eta.isEstimate,
      },
      pricing: {
        subtotal: this.toRupees(cart.subtotal),
        deliveryFee: this.toRupees(cart.deliveryFee),
        tax: this.toRupees(cart.tax),
        total: this.toRupees(cart.total),
      },
      expiresAt: confirmation.expiresAt.toISOString(),
      highValueNotice,
      instructions:
        'Present this summary to the user and wait for explicit confirmation. Then call place_order with this confirmationId and a fresh idempotencyKey. If the cart changes, call preview_order again.',
    };
  }

  private async placeOrder(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const order = await this.ordersService.placeOrderFromConfirmation({
      userId,
      confirmationId: args.confirmationId as string,
      idempotencyKey: args.idempotencyKey as string,
      explicitHighValueConfirmation: args.explicitHighValueConfirmation === true,
    });
    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      total: this.toRupees(order.total),
      status: order.status,
      estimatedDeliveryTime: order.estimatedDeliveryTime?.toISOString(),
    };
  }

  private async trackOrder(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    let orderId = typeof args.orderId === 'string' ? args.orderId : '';
    if (!orderId && args.latest !== false) {
      const latest = await this.ordersService.listOrders(userId, 1, 1);
      orderId = latest.items[0] ? String(latest.items[0]._id) : '';
    }
    if (!orderId) {
      throw new AppException('ORDER_NOT_FOUND', 'No previous order was found.', 404);
    }
    return this.ordersService.getTracking(userId, orderId);
  }

  private async cancelOrder(args: Record<string, unknown>, userId: string): Promise<Record<string, unknown>> {
    const order = await this.ordersService.cancelOrder(userId, args.orderId as string, args.reason as string);
    return {
      cancelled: true,
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      reason: order.cancellationReason,
    };
  }

}
