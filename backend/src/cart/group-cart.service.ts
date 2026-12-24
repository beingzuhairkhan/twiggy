import { Inject, Injectable, Logger, forwardRef } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { GroupCart, GroupCartDocument, GroupCartItem, GroupCartStatus } from './schemas/group-cart.schema';
import { CartService } from './cart.service';
import { CartRepository } from './cart.repository';
import { PricingService } from './pricing.service';
import { CartItem } from './schemas/cart.schema';
import { UsersService } from '../users/users.service';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { RestaurantsService } from '../restaurants/restaurants.service';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { BudgetGuardService } from '../ai/guardrails/budget-guard.service';
import { ConfirmationsService } from '../confirmations/confirmations.service';
import { OrdersService } from '../orders/orders.service';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';

@Injectable()
export class GroupCartService {
  private readonly logger = new Logger(GroupCartService.name);
  constructor(
    @InjectModel(GroupCart.name) private readonly groupModel: Model<GroupCartDocument>,
    private readonly cartService: CartService,
    private readonly cartRepository: CartRepository,
    private readonly pricingService: PricingService,
    private readonly usersService: UsersService,
    private readonly restaurantsRepository: RestaurantsRepository,
    private readonly restaurantsService: RestaurantsService,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
    private readonly budgetGuard: BudgetGuardService,
    private readonly confirmationsService: ConfirmationsService,
    @Inject(forwardRef(() => OrdersService)) private readonly ordersService: OrdersService,
  ) {}

  async create(ownerUserId: string, restaurantId: string) {
    const restaurant = await this.restaurantsService.getById(restaurantId);
    if (!restaurant.isOpen) {
      throw new AppException(ERROR_CODES.RESTAURANT_CLOSED, 'This restaurant is closed.', 422);
    }
    const token = randomBytes(18).toString('base64url');
    const group = await this.groupModel.create({
      token,
      ownerUserId: new Types.ObjectId(ownerUserId),
      restaurantId: new Types.ObjectId(restaurantId),
      participantUserIds: [new Types.ObjectId(ownerUserId)],
      items: [],
      status: GroupCartStatus.OPEN,
      expiresAt: new Date(Date.now() + 24 * 60 * 60 * 1000),
    });
    return this.view(group, ownerUserId);
  }

  async get(token: string, userId: string) {
    const group = await this.findActive(token);
    await this.join(group, userId);
    return this.view(group, userId);
  }

  async addItem(token: string, userId: string, dishId: string, quantity: number) {
    const group = await this.findActive(token);
    if (group.status !== GroupCartStatus.OPEN) {
      throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'This group order is locked or closed.', 409);
    }
    await this.join(group, userId);
    const [dish, participant] = await Promise.all([
      this.restaurantsRepository.findDishById(dishId),
      this.usersService.getProfile(userId),
    ]);
    if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND, 'Dish not found.', 404);
    if (String(dish.restaurantId) !== String(group.restaurantId)) {
      throw new AppException(ERROR_CODES.DISH_NOT_FOUND, 'This dish does not belong to the group restaurant.', 422);
    }
    const restaurant = await this.restaurantsService.getById(String(group.restaurantId));
    if (!restaurant.isOpen) {
      throw new AppException(ERROR_CODES.RESTAURANT_CLOSED, 'This restaurant is closed.', 422);
    }
    this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: participant.dietaryPreference as never }, dish.name);
    this.allergenGuard.assertDishSafe(dish, participant.allergens ?? [], dish.name);
    const existing = group.items.find(item =>
      String(item.memberUserId) === userId && String(item.dishId) === dishId);
    if (existing) {
      existing.quantity += quantity;
      existing.itemTotal = existing.quantity * existing.unitPriceSnapshot;
    } else {
      group.items.push({
        memberUserId: new Types.ObjectId(userId),
        dishId: dish._id as Types.ObjectId,
        name: dish.name,
        quantity,
        unitPriceSnapshot: dish.price,
        itemTotal: quantity * dish.price,
        isVeg: dish.isVeg,
        isJainFriendly: dish.isJainFriendly,
        containsEgg: dish.containsEgg,
        containsMeat: dish.containsMeat,
        containsFish: dish.containsFish,
        allergens: dish.allergens,
        spiceLevel: dish.spiceLevel,
      });
    }
    await group.save();
    this.logger.log(JSON.stringify({
      event: 'group_item_added',
      groupId: group.token,
      memberUserId: userId,
      restaurantId: String(group.restaurantId),
      dishId,
      quantity,
    }));
    return this.view(group, userId);
  }

  async removeItem(token: string, userId: string, dishId: string) {
    const group = await this.findActive(token);
    if (group.status !== GroupCartStatus.OPEN) {
      throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'This group order is locked or closed.', 409);
    }
    const before = group.items.length;
    group.items = group.items.filter(item =>
      !(String(item.memberUserId) === userId && String(item.dishId) === dishId));
    if (group.items.length === before) {
      throw new AppException(ERROR_CODES.DISH_NOT_FOUND, 'You can only remove your own item.', 404);
    }
    await group.save();
    return this.view(group, userId);
  }

  async lock(token: string, userId: string) {
    const group = await this.findActive(token);
    if (String(group.ownerUserId) !== userId) {
      throw new AppException(ERROR_CODES.FORBIDDEN, 'Only the host can lock this group order.', 403);
    }
    if (group.status !== GroupCartStatus.OPEN) {
      throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'This group order is already locked or placed.', 409);
    }
    group.status = GroupCartStatus.LOCKED;
    await group.save();
    return this.view(group, userId);
  }

  async place(token: string, userId: string) {
    const group = await this.findActive(token);
    if (String(group.ownerUserId) !== userId) {
      throw new AppException(ERROR_CODES.FORBIDDEN, 'Only the host can place this group order.', 403);
    }
    if (group.status !== GroupCartStatus.LOCKED) {
      throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'Lock the group order before placing it.', 409);
    }
    if (group.items.length === 0) {
      throw new AppException(ERROR_CODES.CART_EMPTY, 'The group cart is empty.', 422);
    }
    const memberProfiles = await Promise.all(
      [...new Set(group.items.map(item => String(item.memberUserId)))].map(id =>
        this.usersService.getProfile(id)),
    );
    const profileByMember = new Map(memberProfiles.map(profile =>
      [String(profile._id), profile] as const));
    const currentDishes = await this.restaurantsRepository.findDishesByIds(
      group.items.map(item => String(item.dishId)),
    );
    const dishById = new Map(currentDishes.map(dish => [String(dish._id), dish]));
    for (const item of group.items) {
      const dish = dishById.get(String(item.dishId));
      const profile = profileByMember.get(String(item.memberUserId));
      if (!dish || !profile) {
        throw new AppException(ERROR_CODES.DISH_NOT_FOUND, 'A group item is no longer available.', 422);
      }
      this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: profile.dietaryPreference as never }, dish.name);
      this.allergenGuard.assertDishSafe(dish, profile.allergens ?? [], dish.name);
    }
    const restaurant = await this.restaurantsService.getById(String(group.restaurantId));
    if (!restaurant.isOpen) {
      throw new AppException(ERROR_CODES.RESTAURANT_CLOSED, 'This restaurant is closed.', 422);
    }
    const merged = new Map<string, CartItem>();
    for (const item of group.items) {
      const key = String(item.dishId);
      const current = merged.get(key);
      if (current) {
        current.quantity += item.quantity;
        current.itemTotal = current.quantity * current.unitPriceSnapshot;
      } else {
        merged.set(key, {
          dishId: item.dishId,
          name: item.name,
          quantity: item.quantity,
          unitPriceSnapshot: item.unitPriceSnapshot,
          itemTotal: item.itemTotal,
          selectedCustomizations: {},
          isVeg: item.isVeg,
          isJainFriendly: item.isJainFriendly,
          containsEgg: item.containsEgg,
          containsMeat: item.containsMeat,
          containsFish: item.containsFish,
          allergens: item.allergens,
          spiceLevel: item.spiceLevel,
        });
      }
    }
    let cart = await this.cartRepository.findActiveByUser(userId);
    if (!cart) {
      cart = await this.cartRepository.createActive(userId, group.restaurantId);
    } else {
      cart = await this.cartRepository.clearCart(String(cart._id));
      if (!cart) throw new AppException(ERROR_CODES.CART_NOT_FOUND, 'Could not prepare the host cart.', 404);
    }
    const items = [...merged.values()];
    const pricing = this.pricingService.recalculate(items, restaurant.deliveryFee);
    const updated = await this.cartRepository.updateWithVersion(String(cart._id), cart.version, (current) => {
      current.items = items;
      current.restaurantId = group.restaurantId;
      current.subtotal = pricing.subtotal;
      current.deliveryFee = pricing.deliveryFee;
      current.tax = pricing.tax;
      current.total = pricing.total;
    });
    if (!updated) throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'The host cart changed. Please try again.', 409);
    const host = await this.usersService.getProfile(userId);
    const budget = this.budgetGuard.check(updated.total, host.defaultBudget);
    const confirmation = await this.confirmationsService.createConfirmation({
      userId,
      cart: updated,
      cartHash: this.cartService.cartHash(updated),
      pricingSnapshot: {
        subtotal: updated.subtotal,
        deliveryFee: updated.deliveryFee,
        tax: updated.tax,
        total: updated.total,
        currency: 'INR',
      },
      requiresHighValueConfirmation: budget.requiresExplicitConfirmation,
    });
    const order = await this.ordersService.placeOrderFromConfirmation({
      userId,
      confirmationId: confirmation.confirmationId,
      idempotencyKey: crypto.randomUUID(),
      explicitHighValueConfirmation: budget.requiresExplicitConfirmation,
    });
    group.status = GroupCartStatus.PLACED;
    await group.save();
    return {
      orderId: String(order._id),
      orderNumber: order.orderNumber,
      status: order.status,
      total: order.total,
    };
  }

  private async findActive(token: string): Promise<GroupCartDocument> {
    const group = await this.groupModel.findOne({ token });
    if (!group) throw new AppException(ERROR_CODES.NOT_FOUND, 'This group order link is invalid.', 404);
    if (group.expiresAt.getTime() <= Date.now()) {
      throw new AppException(ERROR_CODES.NOT_FOUND, 'This group order link has expired.', 410);
    }
    if (group.status === GroupCartStatus.PLACED) {
      throw new AppException(ERROR_CODES.CART_VERSION_CONFLICT, 'This group order is closed.', 409);
    }
    return group;
  }

  private async join(group: GroupCartDocument, userId: string) {
    const id = new Types.ObjectId(userId);
    if (!group.participantUserIds.some(value => value.equals(id))) {
      group.participantUserIds.push(id);
      await group.save();
    }
  }

  private async view(group: GroupCartDocument, userId: string) {
    const [restaurant, currentUser, memberProfiles] = await Promise.all([
      this.restaurantsService.getById(String(group.restaurantId)),
      this.usersService.getProfile(userId),
      Promise.all(group.participantUserIds.map(id => this.usersService.findById(String(id)))),
    ]);
    const menu = await this.restaurantsRepository.findDishesPageForRestaurant(String(group.restaurantId), {
      dietaryPreference: currentUser.dietaryPreference,
      allergens: currentUser.allergens,
      page: 1,
      limit: 50,
    });
    const names = new Map(memberProfiles.flatMap(user => user ? [[String(user._id), user.name] as const] : []));
    const items = group.items.map(item => ({
      memberUserId: String(item.memberUserId),
      memberName: names.get(String(item.memberUserId)) ?? 'Member',
      dishId: String(item.dishId),
      name: item.name,
      quantity: item.quantity,
      unitPriceSnapshot: item.unitPriceSnapshot,
      itemTotal: item.itemTotal,
      isVeg: item.isVeg,
      allergens: item.allergens,
    }));
    const members = group.participantUserIds.map(id => {
      const memberItems = items.filter(item => item.memberUserId === String(id));
      return {
        userId: String(id),
        name: names.get(String(id)) ?? 'Member',
        itemCount: memberItems.reduce((sum, item) => sum + item.quantity, 0),
        totalPaise: memberItems.reduce((sum, item) => sum + item.itemTotal, 0),
      };
    });
    const pricing = this.pricingService.recalculate(
      items.map(item => ({
        dishId: new Types.ObjectId(item.dishId),
        name: item.name,
        quantity: item.quantity,
        unitPriceSnapshot: item.unitPriceSnapshot,
        itemTotal: item.itemTotal,
        selectedCustomizations: {},
        isVeg: item.isVeg,
        isJainFriendly: false,
        containsEgg: false,
        containsMeat: false,
        containsFish: false,
        allergens: item.allergens,
        spiceLevel: 0,
      })),
      restaurant.deliveryFee,
    );
    return {
      groupId: group.token,
      currentUserId: userId,
      hostUserId: String(group.ownerUserId),
      hostName: names.get(String(group.ownerUserId)) ?? 'Host',
      restaurant: {
        id: restaurant.id,
        name: restaurant.name,
        cuisine: restaurant.cuisine,
        city: restaurant.city,
        isOpen: restaurant.isOpen,
        etaMinutes: restaurant.eta.totalMinutes,
      },
      menu: menu.items.map(dish => ({
        dishId: String(dish._id),
        name: dish.name,
        pricePaise: dish.price,
        isVeg: dish.isVeg,
        isJainFriendly: dish.isJainFriendly,
        allergens: dish.allergens,
        spiceLevel: dish.spiceLevel,
        isAvailable: dish.isAvailable,
      })),
      members,
      items,
      status: group.status,
      isOwner: String(group.ownerUserId) === userId,
      canAdd: group.status === GroupCartStatus.OPEN,
      expiresAt: group.expiresAt.toISOString(),
      subtotal: pricing.subtotal,
      deliveryFee: pricing.deliveryFee,
      tax: pricing.tax,
      total: pricing.total,
    };
  }
}
