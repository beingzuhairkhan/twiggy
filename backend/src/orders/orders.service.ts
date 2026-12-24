import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { Order, OrderDocument, OrderStatus, OrderItem, PricingSnapshot } from './schemas/order.schema';
import { CartDocument } from '../cart/schemas/cart.schema';
import { CartRepository } from '../cart/cart.repository';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';
import { ConfirmationsService } from '../confirmations/confirmations.service';
import { IdempotencyService } from './idempotency.service';
import { OrderLifecycleService } from './order-lifecycle.service';
import { EtaEstimatorService } from '../restaurants/eta-estimator.service';
import { EventsService } from '../events/events.service';
import { DomainError, NotFoundError, ConflictError } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { AppConfig } from '../config/configuration';
import { UsersService } from '../users/users.service';
import { sha256Hex } from '../common/utils/crypto';
import { OrderQueueService } from './order-queue.service';

function generateOrderNumber(): string {
  const ts = Date.now().toString(36).toUpperCase();
  const rand = Math.floor(Math.random() * 46656).toString(36).toUpperCase().padStart(3, '0');
  return `TWG-${ts}-${rand}`;
}

@Injectable()
export class OrdersService {
  private readonly logger = new Logger(OrdersService.name);

  constructor(
    @InjectModel(Order.name) private readonly orderModel: Model<OrderDocument>,
    private readonly cartRepository: CartRepository,
    private readonly restaurantsRepository: RestaurantsRepository,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
    private readonly budgetGuard: BudgetGuardService,
    private readonly confirmationsService: ConfirmationsService,
    private readonly idempotencyService: IdempotencyService,
    private readonly lifecycle: OrderLifecycleService,
    private readonly etaEstimator: EtaEstimatorService,
    private readonly events: EventsService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly usersService: UsersService,
    private readonly orderQueue: OrderQueueService,
  ) {}

  async placeOrderFromConfirmation(params: {
    userId: string;
    confirmationId: string;
    idempotencyKey: string;
    explicitHighValueConfirmation?: boolean;
  }): Promise<OrderDocument> {
    const { userId, confirmationId, idempotencyKey } = params;
    let persistedOrder: OrderDocument | undefined;
    let idempotencyCompleted = false;

    const idemClaim = await this.idempotencyService.tryClaim({
      userId,
      operation: 'place_order',
      idempotencyKey,
    });
    if (idemClaim.status === 'exists') {
      if (idemClaim.existing?.resultRefId) {
        const existing = await this.orderModel.findById(idemClaim.existing.resultRefId);
        if (existing) {
          if (existing.sourceCartId) await this.cartRepository.markConverted(String(existing.sourceCartId));
          await this.orderQueue.scheduleTransition(String(existing._id), existing.status);
          return existing;
        }
      }
      throw new ConflictError(ERROR_CODES.IDempotency_CONFLICT, 'A request with this idempotency key is already in progress.');
    }

    try {
      const cart = await this.cartRepository.findActiveByUser(userId);
      if (!cart || cart.items.length === 0) {
        throw new NotFoundError(ERROR_CODES.CART_EMPTY, 'No active cart to place order from.');
      }

      const confirmation = await this.confirmationsService.consumeAtomically({
        confirmationId,
        userId,
        cartId: String(cart._id),
        cartVersion: cart.version,
        cartHash: this.cartHashOf(cart),
        pricingSnapshot: {
          subtotal: cart.subtotal,
          deliveryFee: cart.deliveryFee,
          tax: cart.tax,
          total: cart.total,
          currency: 'INR',
        },
        explicitHighValueConfirmation: params.explicitHighValueConfirmation,
      });
      if ('error' in confirmation) {
        throw new DomainError(confirmation.code as never, confirmation.error);
      }

      const [restaurant, profile, dishes] = await Promise.all([
        this.restaurantsRepository.findById(String(cart.restaurantId)),
        this.getProfile(userId),
        this.restaurantsRepository.findDishesByIds(cart.items.map((item) => String(item.dishId))),
      ]);
      if (!restaurant) {
        throw new NotFoundError(ERROR_CODES.RESTAURANT_NOT_FOUND, 'Restaurant not found.');
      }
      if (!restaurant.isOpen) {
        throw new DomainError(ERROR_CODES.RESTAURANT_CLOSED, 'This restaurant closed after preview. Please start a new order.');
      }

      // Revalidate dish availability + guardrails at final place_order
      const dishesById = new Map(dishes.map((dish) => [String(dish._id), dish]));
      for (const item of cart.items) {
        const dish = dishesById.get(String(item.dishId));
        if (!dish || !dish.isAvailable) {
          throw new DomainError(ERROR_CODES.DISH_NOT_AVAILABLE, `Dish "${item.name}" is no longer available. Please preview again.`);
        }
        this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: profile.dietaryPreference as never }, dish.name);
        this.allergenGuard.assertDishSafe(dish, profile.allergens ?? [], dish.name);
        if (dish.price !== item.unitPriceSnapshot) {
          throw new DomainError(ERROR_CODES.CONFIRMATION_STALE, `Price of "${item.name}" changed since preview. Please preview again.`);
        }
      }

      // Final pricing recalculation from current cart state
      const subtotal = cart.items.reduce((s, i) => s + i.itemTotal, 0);
      const tax = Math.floor((subtotal * 5) / 100);
      const total = subtotal + restaurant.deliveryFee + tax;
      const confirmedPricing = confirmation.consumed.pricingSnapshot;
      if (
        subtotal !== confirmedPricing.subtotal ||
        restaurant.deliveryFee !== confirmedPricing.deliveryFee ||
        tax !== confirmedPricing.tax ||
        total !== confirmedPricing.total ||
        confirmedPricing.currency !== 'INR'
      ) {
        throw new DomainError(ERROR_CODES.CONFIRMATION_STALE, 'Final pricing differs from confirmation. Please preview again.');
      }

      // Budget enforcement at final checkout
      const userBudget = profile.defaultBudget;
      const budgetResult = this.budgetGuard.check(total, userBudget, params.explicitHighValueConfirmation ?? false);
      if (budgetResult.requiresExplicitConfirmation) {
        throw new DomainError(ERROR_CODES.CONFIRMATION_STALE, 'Orders above the high-value threshold require explicit user confirmation.');
      }
      if (!budgetResult.ok) {
        throw new DomainError(ERROR_CODES.BUDGET_EXCEEDED, 'Order total exceeds your budget.');
      }

      const eta = await this.etaEstimator.estimate({
        restaurantLocation: restaurant.location,
        deliveryLocation: undefined,
        deliveryRadiusMeters: restaurant.deliveryRadius,
        preparationTimeMinutes: restaurant.averagePreparationTime,
      });

      const order = await this.orderModel.create({
        userId: new Types.ObjectId(userId),
        restaurantId: restaurant._id as Types.ObjectId,
        sourceCartId: cart._id as Types.ObjectId,
        orderNumber: generateOrderNumber(),
        items: cart.items.map((i) => ({ ...i, dishId: i.dishId as Types.ObjectId })),
        deliveryAddressSnapshot: confirmation.consumed.deliveryAddress ?? {},
        pricingSnapshot: { subtotal, deliveryFee: restaurant.deliveryFee, tax, total, currency: 'INR' },
        subtotal,
        deliveryFee: restaurant.deliveryFee,
        tax,
        total,
        status: OrderStatus.PLACED,
        estimatedDeliveryTime: new Date(Date.now() + eta.totalMinutes * 60000),
        statusHistory: [{ status: OrderStatus.PLACED, timestamp: new Date(), note: 'Order placed' }],
        idempotencyKey,
      });

      persistedOrder = order;
      await this.cartRepository.markConverted(String(cart._id));
      await this.idempotencyService.complete(
        { userId, operation: 'place_order', idempotencyKey },
        String(order._id),
        JSON.stringify({ orderNumber: order.orderNumber, total }),
      );
      idempotencyCompleted = true;
      await this.orderQueue.scheduleTransition(String(order._id), OrderStatus.PLACED);
      await this.events.emitToUser(userId, 'order_status', {
        type: 'order_status',
        orderId: String(order._id),
        orderNumber: order.orderNumber,
        status: order.status,
        total,
      });
      return order;
    } catch (err) {
      if (persistedOrder && !idempotencyCompleted) {
        await this.idempotencyService.complete(
          { userId, operation: 'place_order', idempotencyKey },
          String(persistedOrder._id),
          JSON.stringify({ orderNumber: persistedOrder.orderNumber, total: persistedOrder.total }),
        );
      } else if (!persistedOrder && !(err instanceof ConflictError)) {
        await this.idempotencyService.release({ userId, operation: 'place_order', idempotencyKey });
      }
      throw err;
    }
  }

  private cartHashOf(cart: CartDocument): string {
    return sha256Hex(JSON.stringify(
      [...cart.items]
        .sort((a, b) => String(a.dishId).localeCompare(String(b.dishId)))
        .map((i) => ({
          d: String(i.dishId),
          q: i.quantity,
          p: i.unitPriceSnapshot,
          c: i.selectedCustomizations,
        })),
    ));
  }

  private async getProfile(userId: string): Promise<{ dietaryPreference?: string; allergens?: string[]; defaultBudget?: number }> {
    const user = await this.usersService.getProfile(userId);
    return { dietaryPreference: user.dietaryPreference, allergens: user.allergens, defaultBudget: user.defaultBudget };
  }

  async listOrders(userId: string, page = 1, limit = 20): Promise<{ items: OrderDocument[]; total: number; page: number; limit: number }> {
    const filter = { userId: new Types.ObjectId(userId) };
    const [items, total] = await Promise.all([
      this.orderModel
        .find(filter)
        .sort({ createdAt: -1 })
        .skip((page - 1) * limit)
        .limit(limit),
      this.orderModel.countDocuments(filter),
    ]);
    return { items, total, page, limit };
  }

  async getUsualOrder(userId: string): Promise<Record<string, unknown> | null> {
    const history = await this.orderModel.find({ userId: new Types.ObjectId(userId), status: { $ne: OrderStatus.CANCELLED } }).sort({ createdAt: -1 }).limit(500);
    const groups = new Map<string, { restaurantId: string; dishId: string; count: number; lastOrderedAt: Date; item: OrderItem }>();
    for (const order of history) for (const item of order.items) {
      const restaurantId = String(order.restaurantId); const dishId = String(item.dishId); const key = `${restaurantId}:${dishId}`;
      const createdAt = order.createdAt ?? new Date(0);
      const group = groups.get(key) ?? { restaurantId, dishId, count: 0, lastOrderedAt: createdAt, item };
      group.count += item.quantity;
      if (createdAt > group.lastOrderedAt) { group.lastOrderedAt = createdAt; group.item = item; }
      groups.set(key, group);
    }
    const ranked = [...groups.values()].sort((a, b) => b.count - a.count || b.lastOrderedAt.getTime() - a.lastOrderedAt.getTime());
    const profile = await this.getProfile(userId);
    for (const group of ranked) {
      const [restaurant, dishes] = await Promise.all([
        this.restaurantsRepository.findById(group.restaurantId),
        this.restaurantsRepository.findDishesByIds([group.dishId]),
      ]);
      const dish = dishes[0];
      if (!restaurant?.isOpen || !dish?.isAvailable) continue;
      if (profile.dietaryPreference && this.dietaryGuard.filterAllowed([dish], { dietaryPreference: profile.dietaryPreference as never }).length === 0) continue;
      if ((profile.allergens?.length ?? 0) > 0 && this.allergenGuard.filterSafe([dish], profile.allergens ?? []).length === 0) continue;
      return { restaurant: { id: group.restaurantId, name: restaurant.name, city: restaurant.city }, items: [{ dishId: group.dishId, name: dish.name, quantity: group.count, price: dish.price / 100 }], count: group.count, lastOrderedAt: group.lastOrderedAt };
    }
    return null;
  }

  async getOrder(userId: string, orderId: string): Promise<OrderDocument> {
    if (!Types.ObjectId.isValid(orderId)) {
      throw new NotFoundError(ERROR_CODES.ORDER_NOT_FOUND, 'Order not found.');
    }
    const order = await this.orderModel.findOne({ _id: orderId, userId: new Types.ObjectId(userId) });
    if (!order) {
      throw new NotFoundError(ERROR_CODES.ORDER_NOT_FOUND, 'Order not found.');
    }
    return order;
  }

  async cancelOrder(userId: string, orderId: string, reason: string): Promise<OrderDocument> {
    const order = await this.getOrder(userId, orderId);
    this.lifecycle.assertCancellable(order.status);
    if (order.status === OrderStatus.CANCELLED) {
      throw new DomainError(ERROR_CODES.ORDER_NOT_CANCELLABLE, 'Order already cancelled.');
    }
    this.lifecycle.assertTransition(order.status, OrderStatus.CANCELLED);

    const updated = await this.orderModel.findOneAndUpdate(
      { _id: orderId, userId: new Types.ObjectId(userId), status: { $in: ['PLACED', 'ACCEPTED'] } },
      {
        $set: { status: OrderStatus.CANCELLED, cancellationReason: reason },
        $push: { statusHistory: { status: OrderStatus.CANCELLED, timestamp: new Date(), note: reason } },
      },
      { new: true },
    );
    if (!updated) {
      throw new ConflictError(ERROR_CODES.ORDER_NOT_CANCELLABLE, 'Order can no longer be cancelled.');
    }
    await this.events.emitToUser(userId, 'order_status', {
      type: 'order_status',
      orderId: String(updated._id),
      orderNumber: updated.orderNumber,
      status: updated.status,
      reason,
    });
    return updated;
  }

  async getTracking(userId: string, orderId: string): Promise<{
    orderNumber: string;
    status: OrderStatus;
    statusHistory: { status: OrderStatus; timestamp: Date; note?: string }[];
    estimatedDeliveryTime?: Date;
    latestUpdate?: string;
  }> {
    const order = await this.getOrder(userId, orderId);
    const latest = order.statusHistory[order.statusHistory.length - 1];
    return {
      orderNumber: order.orderNumber,
      status: order.status,
      statusHistory: order.statusHistory,
      estimatedDeliveryTime: order.estimatedDeliveryTime,
      latestUpdate: latest?.note,
    };
  }
}
