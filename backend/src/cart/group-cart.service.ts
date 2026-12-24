import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { randomBytes } from 'node:crypto';
import { GroupCart, GroupCartDocument } from './schemas/group-cart.schema';
import { CartService } from './cart.service';
import { UsersService } from '../users/users.service';
import { RestaurantsRepository } from '../restaurants/restaurants.repository';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';

@Injectable()
export class GroupCartService {
  constructor(
    @InjectModel(GroupCart.name) private readonly groupModel: Model<GroupCartDocument>,
    private readonly cartService: CartService,
    private readonly usersService: UsersService,
    private readonly restaurantsRepository: RestaurantsRepository,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
  ) {}

  async create(ownerUserId: string) {
    const token = randomBytes(18).toString('base64url');
    const group = await this.groupModel.create({
      token,
      ownerUserId: new Types.ObjectId(ownerUserId),
      participantUserIds: [new Types.ObjectId(ownerUserId)],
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
    await this.join(group, userId);
    const [dish, participant] = await Promise.all([
      this.restaurantsRepository.findDishById(dishId),
      this.usersService.getProfile(userId),
    ]);
    if (!dish) throw new AppException(ERROR_CODES.DISH_NOT_FOUND, 'Dish not found.', 404);
    this.dietaryGuard.assertDishAllowed(dish, { dietaryPreference: participant.dietaryPreference as never }, dish.name);
    this.allergenGuard.assertDishSafe(dish, participant.allergens ?? [], dish.name);
    await this.cartService.addItem(String(group.ownerUserId), dishId, quantity);
    return this.view(group, userId);
  }

  private async findActive(token: string): Promise<GroupCartDocument> {
    const group = await this.groupModel.findOne({ token, expiresAt: { $gt: new Date() } });
    if (!group) throw new AppException(ERROR_CODES.NOT_FOUND, 'This group cart link is invalid or expired.', 404);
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
    const cart = await this.cartService.getCart(String(group.ownerUserId));
    return {
      token: group.token,
      ownerUserId: String(group.ownerUserId),
      participantCount: group.participantUserIds.length,
      isOwner: String(group.ownerUserId) === userId,
      expiresAt: group.expiresAt.toISOString(),
      cart,
    };
  }
}
