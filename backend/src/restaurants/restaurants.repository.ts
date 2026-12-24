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

function escapeRegex(value: string): string {
  return value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function allergenQueryValues(values: string[]): string[] {
  const canonical = values.map(canonicalAllergen);
  return [...new Set(canonical.flatMap((value) => [
    value,
    ...Object.entries(ALLERGEN_ALIASES)
      .filter(([, target]) => target === value)
      .map(([alias]) => alias),
  ]))];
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
    if (filters.cuisine?.trim()) query.cuisine = new RegExp(escapeRegex(filters.cuisine.trim()), 'i');
    if (filters.q?.trim()) {
      const escaped = escapeRegex(filters.q.trim());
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
    const excludedAllergens = [...(filters.excludeAllergens ?? []), ...(profile?.allergens ?? [])];
    if (excludedAllergens.length > 0) {
      dishQuery.allergens = { $nin: allergenQueryValues(excludedAllergens) };
      if (excludedAllergens.some((allergen) => canonicalAllergen(allergen) === 'eggs')) {
        dishQuery.containsEgg = { $ne: true };
      }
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

    let restaurantQuery = this.restaurantModel
      .find(query)
      .select('name description cuisine city address rating isOpen openingHours deliveryFee minimumOrderAmount averagePreparationTime location deliveryRadius')
      .sort({ ...sort, _id: 1 });
    if (options.paginate !== false) {
      restaurantQuery = restaurantQuery.skip(offset).limit(limit);
    }
    const [items, total] = await Promise.all([restaurantQuery, this.restaurantModel.countDocuments(query)]);
    return { items, total };
  }

  async findById(id: string): Promise<RestaurantDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.restaurantModel
      .findById(id)
      .select('name description cuisine city address rating isOpen openingHours deliveryFee minimumOrderAmount averagePreparationTime location deliveryRadius');
  }

  async findCuisines(): Promise<string[]> {
    return (await this.restaurantModel.distinct('cuisine')).sort();
  }

  async findDishesForRestaurant(
    restaurantId: string,
    opts: { category?: string; maxPrice?: number; vegOnly?: boolean; q?: string } = {},
  ): Promise<DishDocument[]> {
    const query = this.buildDishQuery(restaurantId, opts);
    if (!query) return [];
    return this.dishModel.find(query).sort({ category: 1, rating: -1 });
  }

  async findDishesPageForRestaurant(
    restaurantId: string,
    opts: {
      category?: string;
      maxPrice?: number;
      vegOnly?: boolean;
      dietaryPreference?: string;
      allergens?: string[];
      q?: string;
      page: number;
      limit: number;
    },
  ): Promise<{ items: DishDocument[]; total: number }> {
    const query = this.buildDishQuery(restaurantId, opts);
    if (!query) return { items: [], total: 0 };
    const offset = (opts.page - 1) * opts.limit;
    const fields = 'sourceId restaurantId name description cuisine price isVeg isJainFriendly containsEgg containsMeat containsFish spiceLevel allergens preparationTime rating isAvailable category imageUrl createdAt updatedAt __v';
    const [items, total] = await Promise.all([
      this.dishModel.find(query).select(fields).sort({ category: 1, rating: -1 }).skip(offset).limit(opts.limit),
      this.dishModel.countDocuments(query),
    ]);
    return { items, total };
  }

  async findDishCategoriesForRestaurant(
    restaurantId: string,
    profile: { dietaryPreference?: string; allergens?: string[] },
  ): Promise<string[]> {
    const query = this.buildDishQuery(restaurantId, profile);
    if (!query) return [];
    const categories = await this.dishModel.distinct('category', query);
    return categories.filter((category): category is string => typeof category === 'string' && category.length > 0).sort();
  }

  private buildDishQuery(
    restaurantId: string,
    opts: { category?: string; maxPrice?: number; vegOnly?: boolean; dietaryPreference?: string; allergens?: string[]; q?: string },
  ): FilterQuery<Dish> | null {
    if (!Types.ObjectId.isValid(restaurantId)) return null;
    const query: FilterQuery<Dish> = { restaurantId: new Types.ObjectId(restaurantId) };
    if (opts.category) query.category = opts.category;
    if (opts.q?.trim()) query.name = new RegExp(escapeRegex(opts.q.trim()), 'i');
    if (opts.maxPrice !== undefined) query.price = { $lte: opts.maxPrice };
    if (opts.vegOnly || opts.dietaryPreference === 'veg' || opts.dietaryPreference === 'jain') query.isVeg = true;
    if (opts.dietaryPreference === 'jain') query.isJainFriendly = true;
    if (opts.dietaryPreference === 'eggetarian' && !opts.vegOnly) {
      query.$or = [{ isVeg: true }, { containsEgg: true, containsMeat: false, containsFish: false }];
    }
    if (opts.allergens?.length) {
      query.allergens = { $nin: allergenQueryValues(opts.allergens) };
      if (opts.allergens.some((allergen) => canonicalAllergen(allergen) === 'eggs')) {
        query.containsEgg = { $ne: true };
      }
    }
    return query;
  }

  async findDishById(id: string): Promise<DishDocument | null> {
    if (!Types.ObjectId.isValid(id)) return null;
    return this.dishModel.findById(id);
  }

  async findDishesByIds(ids: string[]): Promise<DishDocument[]> {
    const objectIds = [...new Set(ids)]
      .filter((id) => Types.ObjectId.isValid(id))
      .map((id) => new Types.ObjectId(id));
    if (objectIds.length === 0) return [];
    return this.dishModel
      .find({ _id: { $in: objectIds } })
      .select('name price isAvailable isVeg isJainFriendly containsEgg containsMeat containsFish allergens spiceLevel');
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
