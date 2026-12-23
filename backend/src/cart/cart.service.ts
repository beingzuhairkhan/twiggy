import { Injectable, Logger, NotFoundException, ConflictException, BadRequestException, ForbiddenException } from '@nestjs/common';
import { Types } from 'mongoose';
import { ConfigService } from '@nestjs/config';
import { CartRepository } from './cart.repository';
import { PricingService } from './pricing.service';
import { Cart, CartDocument, CartItem } from './schemas/cart.schema';
import type { DishDocument } from '../menus/schemas/dish.schema';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';
import { UsersService } from '../users/users.service';
import { DomainError, NotFoundError, ConflictError } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { AppConfig } from '../config/configuration';
import { sha256Hex } from '../common/utils/crypto';
import { EventsService } from '../events/events.service';
import { getEnvNumber } from '../config/env.helper';

export interface CartProfile {
  dietaryPreference?: string;
  allergens?: string[];
  defaultBudget?: number;
}

@Injectable()
export class CartService {
  private readonly logger = new Logger(CartService.name);

  constructor(
    private readonly cartRepository: CartRepository,
    private readonly pricingService: PricingService,
    private readonly restaurantsRepository: RestaurantsRepository,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
    private readonly budgetGuard: BudgetGuardService,
    private readonly usersService: UsersService,
    private readonly config: ConfigService<AppConfig, true>,
    private readonly events: EventsService,
  ) {}

  private async getProfile(userId: string): Promise<CartProfile> {
    const user = await this.usersService.getProfile(userId);
    return {
      dietaryPreference: user.dietaryPreference,
      allergens: user.allergens,
      defaultBudget: user.defaultBudget,
    };
  }

  async getCart(userId: string, requestProfile?: CartProfile): Promise<CartDocument | null> {
    const cart = await this.cartRepository.findActiveByUser(userId);
    if (!cart) return null;
    const [profile, dishes] = await Promise.all([
      requestProfile ?? this.getProfile(userId),
      this.restaurantsRepository.findDishesByIds(cart.items.map((item) => String(item.dishId))),
    ]);
    this.validateCartAllowed(cart, profile, dishes);
    return cart;
  }

  private async assertCartAllowed(cart: CartDocument, profile: CartProfile): Promise<void> {
    const dishes = await this.restaurantsRepository.findDishesByIds(
      cart.items.map((item) => String(item.dishId)),
    );
    this.validateCartAllowed(cart, profile, dishes);
  }

  private validateCartAllowed(
    cart: CartDocument,
    profile: CartProfile,
    dishes: DishDocument[],
  ): void {
    const dishesById = new Map(dishes.map((dish) => [String(dish._id), dish]));
    for (const item of cart.items) {
      const dish = dishesById.get(String(item.dishId));
      if (!dish) throw new NotFoundError(ERROR_CODES.DISH_NOT_FOUND, 'A dish in your cart is no longer available.');
      this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: profile.dietaryPreference as never }, dish.name);
      this.allergenGuard.assertDishSafe(dish, profile.allergens ?? [], dish.name);
    }
  }

  async addItem(
    userId: string,
    dishId: string,
    quantity: number,
    customizations?: Record<string, string>,
    expectedVersion?: number,
  ): Promise<CartDocument> {
    const [profile, dish, activeCart] = await Promise.all([
      this.getProfile(userId),
      this.restaurantsRepository.findDishById(dishId),
      this.cartRepository.findActiveByUser(userId),
    ]);
    if (!dish) throw new NotFoundError(ERROR_CODES.DISH_NOT_FOUND, 'Dish not found.');
    const restaurant = await this.restaurantsRepository.findById(String(dish.restaurantId));
    if (!restaurant) throw new NotFoundError(ERROR_CODES.RESTAURANT_NOT_FOUND, 'Restaurant not found.');
    if (!restaurant.isOpen) throw new DomainError(ERROR_CODES.RESTAURANT_CLOSED, 'This restaurant is currently closed.');
    if (!dish.isAvailable) throw new DomainError(ERROR_CODES.DISH_NOT_AVAILABLE, 'This dish is currently unavailable.');
    if (activeCart?.items.length && activeCart.restaurantId && String(activeCart.restaurantId) !== String(dish.restaurantId)) {
      throw new DomainError(
        ERROR_CODES.MULTI_RESTAURANT_CART,
        'Your cart already contains items from another restaurant. Clear it before adding from a new restaurant.',
      );
    }
    if (activeCart) await this.assertCartAllowed(activeCart, profile);

    // Guardrails: dietary + allergen enforcement at the service layer.
    this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: profile.dietaryPreference as never }, dish.name);
    this.allergenGuard.assertDishSafe(dish, profile.allergens ?? [], dish.name);

    let cart = activeCart;
    if (!cart) {
      cart = await this.cartRepository.createActive(userId, dish.restaurantId as Types.ObjectId);
    }

    const existingItem = cart.items.find((i) => String(i.dishId) === dishId);
    const maxQty = getEnvNumber(this.config, 'MAX_QUANTITY_PER_DISH', 10);
    const maxItems = getEnvNumber(this.config, 'MAX_CART_ITEMS', 25);

    if (existingItem) {
      const newQty = existingItem.quantity + quantity;
      if (newQty > maxQty) {
        throw new DomainError(ERROR_CODES.QUANTITY_LIMIT_EXCEEDED, `Maximum ${maxQty} units per dish.`);
      }
      existingItem.quantity = newQty;
      existingItem.itemTotal = existingItem.quantity * existingItem.unitPriceSnapshot;
    } else {
      if (cart.items.length >= maxItems) {
        throw new DomainError(ERROR_CODES.CART_LIMIT_REACHED, `Maximum ${maxItems} distinct items per cart.`);
      }
      cart.items.push({
        dishId: dish._id as Types.ObjectId,
        name: dish.name,
        quantity,
        unitPriceSnapshot: dish.price,
        itemTotal: quantity * dish.price,
        selectedCustomizations: customizations ?? {},
        isVeg: dish.isVeg,
        isJainFriendly: dish.isJainFriendly,
        containsEgg: dish.containsEgg,
        containsMeat: dish.containsMeat,
        containsFish: dish.containsFish,
        allergens: dish.allergens,
        spiceLevel: dish.spiceLevel,
      });
    }

    const pricing = this.pricingService.recalculate(cart.items, restaurant.deliveryFee);
    this.budgetGuard.assertWithinBudget(pricing.total, profile.defaultBudget);
    const updated = await this.cartRepository.updateWithVersion(String(cart._id), expectedVersion, (c) => {
      c.items = cart.items;
      c.restaurantId = dish.restaurantId as Types.ObjectId;
      c.subtotal = pricing.subtotal;
      c.deliveryFee = pricing.deliveryFee;
      c.tax = pricing.tax;
      c.total = pricing.total;
    });
    if (!updated) {
      throw new ConflictError(ERROR_CODES.CART_VERSION_CONFLICT, 'Cart was modified concurrently. Retry with latest version.');
    }
    this.emitCartUpdated(userId, updated);
    return updated;
  }

  async updateItem(
    userId: string,
    dishId: string,
    quantity: number,
    expectedVersion?: number,
  ): Promise<CartDocument> {
    const [profile, cart] = await Promise.all([
      this.getProfile(userId),
      this.cartRepository.findActiveByUser(userId),
    ]);
    if (!cart) throw new NotFoundError(ERROR_CODES.CART_NOT_FOUND, 'No active cart.');
    const item = cart.items.find((i) => String(i.dishId) === dishId);
    if (!item) throw new NotFoundError(ERROR_CODES.DISH_NOT_FOUND, 'Dish not found in cart.');
    await this.assertCartAllowed(cart, profile);

    if (quantity === 0) {
      return this.removeItem(userId, dishId, expectedVersion);
    }
    const maxQty = getEnvNumber(this.config, 'MAX_QUANTITY_PER_DISH', 10);
    if (quantity > maxQty) {
      throw new DomainError(ERROR_CODES.QUANTITY_LIMIT_EXCEEDED, `Maximum ${maxQty} units per dish.`);
    }
    item.quantity = quantity;
    item.itemTotal = quantity * item.unitPriceSnapshot;

    const restaurant = await this.restaurantsRepository.findById(String(cart.restaurantId));
    const deliveryFee = restaurant?.deliveryFee ?? 0;

    const pricing = this.pricingService.recalculate(cart.items, deliveryFee);
    this.budgetGuard.assertWithinBudget(pricing.total, profile.defaultBudget);
    const updated = await this.cartRepository.updateWithVersion(String(cart._id), expectedVersion, (c) => {
      c.items = cart.items;
      c.subtotal = pricing.subtotal;
      c.deliveryFee = pricing.deliveryFee;
      c.tax = pricing.tax;
      c.total = pricing.total;
    });
    if (!updated) {
      throw new ConflictError(ERROR_CODES.CART_VERSION_CONFLICT, 'Cart was modified concurrently. Retry with latest version.');
    }
    this.emitCartUpdated(userId, updated);
    return updated;
  }

  async removeItem(userId: string, dishId: string, expectedVersion?: number): Promise<CartDocument> {
    const cart = await this.cartRepository.findActiveByUser(userId);
    if (!cart) throw new NotFoundError(ERROR_CODES.CART_NOT_FOUND, 'No active cart.');
    const item = cart.items.find((i) => String(i.dishId) === dishId);
    if (!item) throw new NotFoundError(ERROR_CODES.DISH_NOT_FOUND, 'Dish not found in cart.');

    cart.items = cart.items.filter((i) => String(i.dishId) !== dishId);
    const restaurant = await this.restaurantsRepository.findById(String(cart.restaurantId));
    const deliveryFee = restaurant?.deliveryFee ?? 0;

    const updated = await this.cartRepository.updateWithVersion(String(cart._id), expectedVersion, (c) => {
      c.items = cart.items;
      if (cart.items.length === 0) c.restaurantId = undefined;
      const pricing = this.pricingService.recalculate(cart.items, deliveryFee);
      c.subtotal = pricing.subtotal;
      c.deliveryFee = pricing.deliveryFee;
      c.tax = pricing.tax;
      c.total = pricing.total;
    });
    if (!updated) {
      throw new ConflictError(ERROR_CODES.CART_VERSION_CONFLICT, 'Cart was modified concurrently. Retry with latest version.');
    }
    this.emitCartUpdated(userId, updated);
    return updated;
  }

  async clearCart(userId: string): Promise<CartDocument | null> {
    const cart = await this.cartRepository.findActiveByUser(userId);
    if (!cart) throw new NotFoundError(ERROR_CODES.CART_NOT_FOUND, 'No active cart.');
    const cleared = await this.cartRepository.clearCart(String(cart._id));
    if (cleared) this.emitCartUpdated(userId, cleared);
    return cleared;
  }

  private emitCartUpdated(userId: string, cart: CartDocument): void {
    this.events.emitToUser(userId, 'cart.updated', {
      cartId: String(cart._id),
      version: cart.version,
      itemCount: cart.items.length,
      total: cart.total,
    });
  }

  cartHash(cart: CartDocument): string {
    return sha256Hex(
      JSON.stringify(
        [...cart.items]
          .sort((a, b) => String(a.dishId).localeCompare(String(b.dishId)))
          .map((i) => ({
          d: String(i.dishId),
          q: i.quantity,
          p: i.unitPriceSnapshot,
          c: i.selectedCustomizations,
          })),
      ),
    );
  }
}
