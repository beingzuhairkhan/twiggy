import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RestaurantsRepository, RestaurantSearchFilters } from './restaurants.repository';
import { EtaEstimatorService, EtaResult } from './eta-estimator.service';
import { RestaurantDocument } from './schemas/restaurant.schema';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';
import { RedisService } from '../redis/redis.service';

type RestaurantPage = { items: RestaurantView[]; total: number; page: number; limit: number };
type DiscoverFeeds = { popular: RestaurantView[]; fastest: RestaurantView[]; budget: RestaurantView[]; vegetarian: RestaurantView[] };

export interface RestaurantView {
  id: string;
  name: string;
  description: string;
  cuisine: string;
  city: string;
  address?: string;
  rating: number;
  isOpen: boolean;
  openingHours?: string;
  deliveryFee: number;
  minimumOrderAmount: number;
  averagePreparationTime: number;
  eta: EtaResult;
  injectionFlagged?: boolean;
}

@Injectable()
export class RestaurantsService {
  private readonly logger = new Logger(RestaurantsService.name);

  constructor(
    private readonly repository: RestaurantsRepository,
    private readonly etaEstimator: EtaEstimatorService,
    private readonly redis: RedisService,
  ) {}

  async search(filters: RestaurantSearchFilters, profile?: { dietaryPreference?: string; allergens?: string[] }) {
    const profileKey = profile
      ? { dietaryPreference: profile.dietaryPreference, allergens: [...(profile.allergens ?? [])].sort() }
      : undefined;
    return this.cached<RestaurantPage>('search', { filters, profile: profileKey }, 60_000, async () => {
      const paginateAfterEta = filters.maxEtaMinutes !== undefined || filters.sortBy === 'eta';
      const { items, total: repositoryTotal } = await this.repository.search(filters, profile, { paginate: !paginateAfterEta });
      const deliveryLocation = this.deliveryLocation(filters.deliveryLat, filters.deliveryLng);
      let views = await Promise.all(items.map((r) => this.toView(r, deliveryLocation)));
      if (filters.maxEtaMinutes !== undefined) {
        const maxEtaMinutes = filters.maxEtaMinutes;
        views = views.filter((restaurant) => restaurant.eta.totalMinutes <= maxEtaMinutes);
      }
      if (filters.sortBy === 'eta') views.sort((a, b) => a.eta.totalMinutes - b.eta.totalMinutes);
      const page = filters.page ?? 1;
      const limit = Math.min(filters.limit ?? 20, 50);
      const offset = filters.offset ?? (page - 1) * limit;
      return {
        items: paginateAfterEta ? views.slice(offset, offset + limit) : views,
        total: paginateAfterEta ? views.length : repositoryTotal,
        page,
        limit,
      };
    });
  }

  async getCategories(): Promise<string[]> {
    return this.cached('categories', 'all', 300_000, () => this.repository.findCuisines());
  }

  async getDiscover(profile?: { dietaryPreference?: string; allergens?: string[] }): Promise<DiscoverFeeds> {
    const profileKey = profile
      ? { dietaryPreference: profile.dietaryPreference, allergens: [...(profile.allergens ?? [])].sort() }
      : undefined;
    return this.cached<DiscoverFeeds>('discover', profileKey ?? 'public', 300_000, async () => {
      const [popular, fastest, budget, vegetarian] = await Promise.all([
        this.search({ page: 1, limit: 24, sortBy: 'rating' }, profile),
        this.search({ page: 1, limit: 24, sortBy: 'eta' }, profile),
        this.search({ page: 1, limit: 24, sortBy: 'deliveryFee' }, profile),
        this.search({ page: 1, limit: 24, sortBy: 'rating', vegOnly: true }, profile),
      ]);
      return {
        popular: popular.items,
        fastest: fastest.items,
        budget: budget.items,
        vegetarian: vegetarian.items,
      };
    });
  }

  async getSuggestions(
    profile?: { dietaryPreference?: string; allergens?: string[]; city?: string },
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
  ) {
    const hour = new Date().getHours();
    const period = hour < 11 ? 'morning' : hour < 16 ? 'afternoon' : hour < 21 ? 'evening' : 'night';
    let weather = 'clear';
    if (deliveryLocation) {
      const controller = new AbortController();
      const timeout = setTimeout(() => controller.abort(), 2500);
      try {
        const [lng, lat] = deliveryLocation.coordinates;
        const response = await fetch(
          `https://api.open-meteo.com/v1/forecast?latitude=${lat}&longitude=${lng}&current=temperature_2m,weather_code`,
          { signal: controller.signal },
        );
        if (response.ok) {
          const data = await response.json() as { current?: { weather_code?: number } };
          const code = data.current?.weather_code ?? 0;
          weather = code >= 51 && code <= 82 ? 'rainy' : code >= 95 ? 'stormy' : code >= 45 && code <= 48 ? 'foggy' : 'clear';
        }
      } catch {
        weather = 'clear';
      } finally {
        clearTimeout(timeout);
      }
    }
    const cuisine = weather === 'rainy' || weather === 'stormy'
      ? 'healthy'
      : period === 'morning'
        ? 'cafe'
        : period === 'afternoon'
          ? 'north indian'
          : period === 'evening'
            ? 'chinese'
            : 'biryani';
    const result = await this.search(
      { city: profile?.city, cuisine, limit: 6, openOnly: true },
      profile,
    );
    return {
      period,
      weather,
      cuisine,
      reason: weather === 'rainy' || weather === 'stormy'
        ? 'Warm comfort food is a good fit for rainy weather.'
        : period === 'morning'
          ? 'A light breakfast or cafe pick fits the morning.'
          : period === 'night'
            ? 'A hearty late-night favourite is a good fit.'
            : 'A popular meal for this part of the day.',
      restaurants: result.items,
      suggestions: [
        `${cuisine.charAt(0).toUpperCase()}${cuisine.slice(1)} for ${period}`,
        weather === 'rainy' || weather === 'stormy'
            ? 'Something warm and comforting'
            : period === 'night'
              ? 'A hearty late-night meal'
              : 'A popular local favourite',
      ],
    };
  }

  async getMenu(
    id: string,
    filters: RestaurantSearchFilters & { category?: string },
    profile: { dietaryPreference?: string; allergens?: string[] } = {},
  ) {
    const page = filters.page ?? 1;
    const limit = Math.min(filters.limit ?? 20, 50);
    const profileKey = { dietaryPreference: profile.dietaryPreference, allergens: [...(profile.allergens ?? [])].sort() };
    return this.cached('menu', { id, filters, profile: profileKey }, 60_000, async () => {
      const deliveryLocation = this.deliveryLocation(filters.deliveryLat, filters.deliveryLng);
      const [restaurant, menu] = await Promise.all([
        this.getById(id, deliveryLocation),
        this.repository.findDishesPageForRestaurant(id, {
          category: filters.category,
          maxPrice: filters.maxPrice,
          vegOnly: filters.vegOnly,
          dietaryPreference: profile.dietaryPreference,
          allergens: profile.allergens,
          q: filters.q,
          page,
          limit,
        }),
      ]);
      const dishes = await this.repository.filterDishesForProfile(menu.items, profile);
      return { restaurant, dishes, total: menu.total, page, limit };
    });
  }

  async getMenuCategories(id: string, profile: { dietaryPreference?: string; allergens?: string[] } = {}): Promise<string[]> {
    const profileKey = { dietaryPreference: profile.dietaryPreference, allergens: [...(profile.allergens ?? [])].sort() };
    return this.cached('menu-categories', { id, profile: profileKey }, 60_000, () =>
      this.repository.findDishCategoriesForRestaurant(id, profile),
    );
  }

  async getById(
    id: string,
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
  ): Promise<RestaurantView> {
    return this.cached('detail', { id, deliveryLocation }, 30_000, async () => {
      const restaurant = await this.repository.findById(id);
      if (!restaurant) {
        throw new NotFoundException({ code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
      }
      return this.toView(restaurant, deliveryLocation);
    });
  }

  async toView(
    restaurant: RestaurantDocument,
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
  ): Promise<RestaurantView> {
    const eta = await this.etaEstimator.estimate({
      restaurantLocation: restaurant.location,
      deliveryLocation,
      deliveryRadiusMeters: restaurant.deliveryRadius,
      preparationTimeMinutes: restaurant.averagePreparationTime,
    });
    return {
      id: String(restaurant._id),
      name: restaurant.name,
      description: restaurant.description,
      cuisine: restaurant.cuisine,
      city: restaurant.city,
      address: restaurant.address,
      rating: restaurant.rating,
      isOpen: restaurant.isOpen,
      openingHours: restaurant.openingHours,
      deliveryFee: restaurant.deliveryFee,
      minimumOrderAmount: restaurant.minimumOrderAmount,
      averagePreparationTime: restaurant.averagePreparationTime,
      eta,
    };
  }

  private deliveryLocation(
    latitude?: number,
    longitude?: number,
  ): { type: 'Point'; coordinates: [number, number] } | undefined {
    if (latitude === undefined && longitude === undefined) return undefined;
    if (latitude === undefined || longitude === undefined) {
      throw new AppException(
        ERROR_CODES.VALIDATION_ERROR,
        'Both deliveryLat and deliveryLng are required.',
        HttpStatus.BAD_REQUEST,
      );
    }
    return { type: 'Point', coordinates: [longitude, latitude] };
  }

  private async cached<T>(namespace: string, value: unknown, ttlMs: number, load: () => Promise<T>): Promise<T> {
    const digest = createHash('sha256').update(JSON.stringify(value)).digest('hex');
    const key = `api-cache:${namespace}:${digest}`;
    try {
      const cached = await this.redis.get(key);
      if (cached) return JSON.parse(cached) as T;
    } catch (error) {
      this.logger.warn(`Redis cache read failed for ${namespace}: ${error instanceof Error ? error.message : error}`);
    }
    const result = await load();
    try {
      await this.redis.set(key, JSON.stringify(result), ttlMs);
    } catch (error) {
      this.logger.warn(`Redis cache write failed for ${namespace}: ${error instanceof Error ? error.message : error}`);
    }
    return result;
  }
}
