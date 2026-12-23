import { Injectable } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types, FilterQuery } from 'mongoose';
import { Restaurant, RestaurantDocument } from './schemas/restaurant.schema';
import { Dish, DishDocument } from '../menus/schemas/dish.schema';
import { DietaryGuardService } from '../ai/guardrails/dietary-guard.service';
import { AllergenGuardService } from '../ai/guardrails/allergen-guard.service';
import { ALLERGEN_ALIASES, normalizeAllergen } from '../common/constants/diet-allergen.constants';

export interface RestaurantSearchFilters {
  city?: string;
  cuisine?: string;
  vegOnly?: boolean;
  minRating?: number;
  maxPrice?: number; // paise on dish
  jainFriendly?: boolean;
  maxSpiceLevel?: number;
  excludeAllergens?: string[];
  maxEtaMinutes?: number;
  openOnly?: boolean;
  page?: number;
  limit?: number;
  offset?: number;
  deliveryLat?: number;
  deliveryLng?: number;
  sortBy?: 'rating' | 'deliveryFee' | 'name' | 'eta';
  q?: string;
}

function canonicalAllergen(value: string): string {
  const normalized = normalizeAllergen(value);
  return ALLERGEN_ALIASES[normalized] ?? normalized;
}

@Injectable()
export class RestaurantsRepository {
  constructor(
    @InjectModel(Restaurant.name) private readonly restaurantModel: Model<RestaurantDocument>,
    @InjectModel(Dish.name) private readonly dishModel: Model<DishDocument>,
    private readonly dietaryGuard: DietaryGuardService,
    private readonly allergenGuard: AllergenGuardService,
  ) {}

  async search(
    filters: RestaurantSearchFilters,
    profile?: { dietaryPreference?: string; allergens?: string[] },
    options: { paginate?: boolean } = {},
  ): Promise<{ items: RestaurantDocument[]; total: number }> {
    const query: FilterQuery<Restaurant> = {};
    if (filters.city) query.city = filters.city.toLowerCase();
    if (filters.cuisine) query.cuisine = filters.cuisine.toLowerCase();
    if (filters.q?.trim()) {
      const escaped = filters.q.trim().replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const regex = new RegExp(escaped, 'i');
      const matchingDishRestaurants = await this.dishModel.distinct('restaurantId', { isAvailable: true, name: regex });
      query.$or = [{ name: regex }, { cuisine: regex }, { description: regex }, { _id: { $in: matchingDishRestaurants } }];
    }
    if (filters.openOnly) query.isOpen = true;
    if (filters.minRating !== undefined) query.rating = { $gte: filters.minRating };
    if (filters.jainFriendly) query.hasJainOptions = true;
    if (filters.vegOnly) query.hasVegOptions = true;

    // Filters requiring dish-level joins
    const dishQuery: FilterQuery<Dish> = {};
    let needsDishJoin = false;
    if (filters.maxPrice !== undefined) {
      dishQuery.price = { $lte: filters.maxPrice };
      needsDishJoin = true;
    }
    if (filters.maxSpiceLevel !== undefined) {
      dishQuery.spiceLevel = { $lte: filters.maxSpiceLevel };
      needsDishJoin = true;
    }
    if (filters.excludeAllergens && filters.excludeAllergens.length > 0) {
      dishQuery.allergens = { $nin: filters.excludeAllergens.map(canonicalAllergen) };
      needsDishJoin = true;
    }
    if (profile?.dietaryPreference) {
      if (profile.dietaryPreference === 'veg' || profile.dietaryPreference === 'jain') {
        dishQuery.isVeg = true;
        needsDishJoin = true;
        if (profile.dietaryPreference === 'jain') {
          dishQuery.isJainFriendly = true;
        }
      } else if (profile.dietaryPreference === 'eggetarian') {
        dishQuery.$or = [
          { isVeg: true },
          { containsEgg: true, containsMeat: false, containsFish: false },
        ];
        needsDishJoin = true;
      }
    }
    if (profile?.allergens && profile.allergens.length > 0) {
      const normalized = profile.allergens.map(canonicalAllergen);
      dishQuery.allergens = { ...(dishQuery.allergens as object ?? {}), $nin: normalized };
      needsDishJoin = true;
    }

    if (needsDishJoin) {
      const restaurantIds = await this.dishModel.distinct('restaurantId', dishQuery);
      query._id = { $in: restaurantIds };
    }

    const page = filters.page ?? 1;
    const limit = Math.min(filters.limit ?? 20, 50);
    const offset = filters.offset ?? (page - 1) * limit;
    const sort: Record<string, 1 | -1> =
      filters.sortBy === 'deliveryFee'
        ? { deliveryFee: 1 }
        : filters.sortBy === 'name'
          ? { name: 1 }
          : { rating: -1 };

    let restaurantQuery = this.restaurantModel.find(query).sort(sort);
    if (options.paginate !== false) {
      restaurantQuery = restaurantQuery.skip(offset).limit(limit);
    }
    const [items, total] = await Promise.all([restaurantQuery, this.restaurantModel.countDocuments(query)]);
    return { items, total };
  }

  async findById(id: string): Promise<RestaurantDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.restaurantModel.findById(id);
  }

  async findDishesForRestaurant(
    restaurantId: string,
    opts: { category?: string; maxPrice?: number; vegOnly?: boolean } = {},
  ): Promise<DishDocument[]> {
    if (!Types.ObjectId.isValid(restaurantId)) return [];
    const query: FilterQuery<Dish> = { restaurantId: new Types.ObjectId(restaurantId), isAvailable: true };
    if (opts.category) query.category = opts.category;
    if (opts.maxPrice !== undefined) query.price = { $lte: opts.maxPrice };
    if (opts.vegOnly) query.isVeg = true;
    return this.dishModel.find(query).sort({ category: 1, rating: -1 });
  }

  async findDishById(id: string): Promise<DishDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.dishModel.findById(id);
  }

  async filterDishesForProfile(
    dishes: DishDocument[],
    profile: { dietaryPreference?: string; allergens?: string[] },
  ): Promise<DishDocument[]> {
    let filtered = dishes;
    if (profile.dietaryPreference) {
      filtered = this.dietaryGuard.filterAllowed(filtered, { dietaryPreference: profile.dietaryPreference as never });
    }
    if (profile.allergens && profile.allergens.length > 0) {
      filtered = this.allergenGuard.filterSafe(filtered, profile.allergens);
    }
    return filtered;
  }
}
