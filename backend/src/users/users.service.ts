import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { User, UserDocument } from './schemas/user.schema';
import { toPaise } from '../common/utils/helpers';

@Injectable()
export class UsersService {
  constructor(@InjectModel(User.name) private readonly userModel: Model<UserDocument>) {}

  async findActiveById(id: string): Promise<UserDocument | null> {
    if (!id || id.length !== 24) return null;
    return this.userModel.findOne({ _id: id, isActive: true });
  }

  async findById(id: string): Promise<UserDocument | null> {
    return this.userModel.findById(id);
  }

  async getProfile(id: string): Promise<UserDocument> {
    const user = await this.userModel.findById(id);
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    return user;
  }

  async updateProfile(id: string, patch: Partial<User>): Promise<UserDocument> {
    const normalizedPatch = { ...patch };
    if (normalizedPatch.defaultBudget !== undefined) normalizedPatch.defaultBudget = toPaise(normalizedPatch.defaultBudget);
    const user = await this.userModel.findByIdAndUpdate(
      id,
      { $set: normalizedPatch },
      { new: true, runValidators: true },
    );
    if (!user) {
      throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    }
    return user;
  }

  async setFavorite(id: string, kind: 'restaurant' | 'dish', itemId: string, saved: boolean): Promise<{ restaurantIds: string[]; dishIds: string[] }> {
    const field = kind === 'restaurant' ? 'favoriteRestaurantIds' : 'favoriteDishIds';
    const update = saved ? { $addToSet: { [field]: itemId } } : { $pull: { [field]: itemId } };
    const user = await this.userModel.findByIdAndUpdate(id, update, { new: true, runValidators: true, projection: { favoriteRestaurantIds: 1, favoriteDishIds: 1 } });
    if (!user) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    return { restaurantIds: user.favoriteRestaurantIds ?? [], dishIds: user.favoriteDishIds ?? [] };
  }

  async getFavorites(id: string): Promise<{ restaurantIds: string[]; dishIds: string[] }> {
    const user = await this.userModel.findById(id).select('favoriteRestaurantIds favoriteDishIds');
    if (!user) throw new NotFoundException({ code: 'NOT_FOUND', message: 'User not found.' });
    return { restaurantIds: user.favoriteRestaurantIds ?? [], dishIds: user.favoriteDishIds ?? [] };
  }

  async createEvaluationUser(params: {
    diet: string;
    allergens: string[];
    city: string;
    budget: number;
  }): Promise<UserDocument> {
    const suffix = Date.now().toString(36) + Math.random().toString(36).slice(2, 8);
    const user = await this.userModel.create({
      name: `Eval User ${suffix}`,
      email: `eval-${suffix}@eval.twiggy.internal`,
      // Random per-user password never used for login (evaluation users are token-only)
      passwordHash: await (await import('bcryptjs')).hash(randomSecret(), 4),
      city: params.city,
      dietaryPreference: params.diet,
      allergens: params.allergens,
      defaultBudget: toPaise(params.budget),
      preferredCuisines: [],
      spicePreference: 2,
      role: 'user',
      isActive: true,
    });
    return user;
  }
}

function randomSecret(): string {
  return require('node:crypto').randomBytes(24).toString('hex');
}
