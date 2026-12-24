import { HttpStatus, Injectable, Logger, NotFoundException } from '@nestjs/common';
import { createHash } from 'node:crypto';
import { RestaurantsRepository, RestaurantSearchFilters } from './restaurants.repository';
import { EtaEstimatorService, EtaResult } from './eta-estimator.service';
import { RestaurantDocument } from './schemas/restaurant.schema';
import { DishDocument } from '../menus/schemas/dish.schema';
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
  private readonly weatherCache = new Map<string, { expiresAt: number; temperature: number; weather: 'clear' | 'rain' | 'hot' | 'cold' }>();
  private readonly cityCoordinates: Record<string, { lat: number; lng: number }> = {
    bengaluru: { lat: 12.97, lng: 77.59 },
    mumbai: { lat: 19.07, lng: 72.88 },
    delhi: { lat: 28.61, lng: 77.21 },
    hyderabad: { lat: 17.38, lng: 78.48 },
    chennai: { lat: 13.08, lng: 80.27 },
    pune: { lat: 18.52, lng: 73.85 },
  };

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
    profile?: { dietaryPreference?: string; allergens?: string[]; city?: string; defaultBudget?: number },
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
    mockTime?: string,
    mockWeather?: string,
  ) {
    const city = profile?.city?.trim().toLowerCase() || 'bengaluru';
    const time = this.resolveSuggestionTime(mockTime);
    const timeSlot = time.hour < 11 ? 'breakfast' : time.hour < 15 ? 'lunch' : time.hour < 18 ? 'snacks' : time.hour < 23 ? 'dinner' : 'late-night';
    const weather = await this.resolveSuggestionWeather(city, deliveryLocation, mockWeather);
    const profileKey = {
      dietaryPreference: profile?.dietaryPreference,
      allergens: [...(profile?.allergens ?? [])].sort(),
    };
    const cityResult = await this.repository.search(
      { city, limit: 50, openOnly: true },
      profileKey,
    );
    const otherResult = await this.repository.search(
      { limit: 50, openOnly: true },
      profileKey,
    );
    const restaurants = [
      ...cityResult.items,
      ...otherResult.items.filter(restaurant => restaurant.city.toLowerCase() !== city),
    ];
    const candidates: { dish: DishDocument; restaurant: RestaurantView; score: number; reason: string }[] = [];
    for (const restaurant of restaurants) {
      if (!restaurant.isOpen) continue;
      const restaurantView = await this.toView(restaurant);
      const menu = await this.repository.findDishesPageForRestaurant(String(restaurant._id), {
        dietaryPreference: profile?.dietaryPreference,
        allergens: profile?.allergens,
        page: 1,
        limit: 50,
      });
      for (const dish of menu.items) {
        if (!dish.isAvailable || (profile?.defaultBudget && dish.price > profile.defaultBudget)) continue;
        const text = `${dish.name} ${dish.category ?? ''}`.toLowerCase();
        const timeMatch = this.timeMatch(text, timeSlot);
        const weatherMatch = this.weatherMatch(text, weather.kind);
        const budgetFit = profile?.defaultBudget ? Math.max(0, 1 - dish.price / profile.defaultBudget) : 1;
        const score = (timeMatch ? 40 : 0) + (weatherMatch ? 30 : 0) + (dish.rating / 5) * 20 + budgetFit * 10;
        const reason = this.suggestionReason(timeSlot, weather.kind, text);
        candidates.push({ dish, restaurant: restaurantView, score, reason });
      }
    }
    const dishes = candidates
      .sort((a, b) => b.score - a.score || b.dish.rating - a.dish.rating)
      .slice(0, 4)
      .map(({ dish, restaurant, reason }) => ({
        dishId: String(dish._id),
        name: dish.name,
        description: dish.description,
        pricePaise: dish.price,
        rating: dish.rating,
        isVeg: dish.isVeg,
        isJainFriendly: dish.isJainFriendly,
        allergens: dish.allergens,
        spiceLevel: dish.spiceLevel,
        preparationTimeMinutes: dish.preparationTime,
        restaurantId: restaurant.id,
        restaurantName: restaurant.name,
        city: restaurant.city,
        etaMinutes: restaurant.eta.totalMinutes,
        reason,
        imageUrl: dish.imageUrl,
      }));
    const weatherLine = weather.kind === 'rain'
      ? `${this.cityLabel(city)} ${weather.temperature.toFixed(0)}°C, baarish hai`
      : weather.kind === 'hot'
        ? `${this.cityLabel(city)} ${weather.temperature.toFixed(0)}°C, bahut garam hai`
        : weather.kind === 'cold'
          ? `${this.cityLabel(city)} ${weather.temperature.toFixed(0)}°C, thoda thanda hai`
          : `${this.cityLabel(city)} ${weather.temperature.toFixed(0)}°C, weather clear hai`;
    return {
      city: this.cityLabel(city),
      timeSlot,
      weather: weather.kind,
      temperature: weather.temperature,
      weatherLine,
      reason: weather.kind === 'rain'
        ? 'Baarish hai isliye garam aur comforting food.'
        : weather.kind === 'hot'
          ? 'Garmi mein light aur thanda food.'
          : weather.kind === 'cold'
            ? 'Thand mein garam soup/chai/spicy food.'
            : 'Aaj ke time ke hisaab se perfect picks.',
      dishes,
      suggestions: dishes.map(dish => `${dish.name} at ${dish.restaurantName}`),
    };
  }

  private resolveSuggestionTime(mockTime?: string): { hour: number; minute: number } {
    if (mockTime) {
      const match = mockTime.match(/^(\d{1,2}):(\d{2})$/);
      if (match) return { hour: Number(match[1]), minute: Number(match[2]) };
    }
    const parts = new Intl.DateTimeFormat('en-IN', {
      timeZone: 'Asia/Kolkata',
      hour: '2-digit',
      minute: '2-digit',
      hour12: false,
    }).formatToParts(new Date());
    const hour = Number(parts.find(part => part.type === 'hour')?.value ?? '0');
    const minute = Number(parts.find(part => part.type === 'minute')?.value ?? '0');
    return { hour, minute };
  }

  private async resolveSuggestionWeather(
    city: string,
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
    mockWeather?: string,
  ): Promise<{ temperature: number; kind: 'clear' | 'rain' | 'hot' | 'cold' }> {
    const mock = mockWeather?.toLowerCase();
    if (mock === 'rain' || mock === 'hot' || mock === 'cold' || mock === 'clear') {
      return {
        temperature: mock === 'hot' ? 37 : mock === 'cold' ? 16 : mock === 'rain' ? 24 : 27,
        kind: mock,
      };
    }
    const cached = this.weatherCache.get(city);
    if (cached && cached.expiresAt > Date.now()) return { temperature: cached.temperature, kind: cached.weather };
    const coordinates = deliveryLocation
      ? { lat: deliveryLocation.coordinates[1], lng: deliveryLocation.coordinates[0] }
      : this.cityCoordinates[city] ?? this.cityCoordinates.bengaluru;
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 2000);
    try {
      const response = await fetch(
        `https://api.open-meteo.com/v1/forecast?latitude=${coordinates.lat}&longitude=${coordinates.lng}&current=temperature_2m,weather_code`,
        { signal: controller.signal },
      );
      if (!response.ok) throw new Error(`Open-Meteo ${response.status}`);
      const data = await response.json() as { current?: { temperature_2m?: number; weather_code?: number } };
      const temperature = data.current?.temperature_2m ?? 27;
      const code = data.current?.weather_code ?? 0;
      const kind = [51, 53, 55, 61, 63, 65, 80, 81, 82, 95].includes(code)
        ? 'rain'
        : temperature >= 35
          ? 'hot'
          : temperature <= 18
            ? 'cold'
            : 'clear';
      this.weatherCache.set(city, { expiresAt: Date.now() + 30 * 60 * 1000, temperature, weather: kind });
      return { temperature, kind };
    } catch {
      return { temperature: 27, kind: 'clear' };
    } finally {
      clearTimeout(timeout);
    }
  }

  private timeMatch(text: string, slot: string): boolean {
    const groups: Record<string, string[]> = {
      breakfast: ['chai', 'coffee', 'dosa', 'idli', 'poha', 'paratha', 'sandwich', 'omelette', 'upma'],
      lunch: ['biryani', 'rice', 'thali', 'curry', 'paneer', 'dal', 'roti'],
      snacks: ['chai', 'coffee', 'pakoda', 'pakode', 'maggi', 'sandwich', 'samosa', 'soup'],
      dinner: ['biryani', 'curry', 'paneer', 'rice', 'thali', 'noodles', 'chinese'],
      'late-night': ['biryani', 'curry', 'maggi', 'noodles', 'rice', 'pizza'],
    };
    return (groups[slot] ?? []).some(keyword => text.includes(keyword));
  }

  private weatherMatch(text: string, weather: string): boolean {
    const groups: Record<string, string[]> = {
      rain: ['pakoda', 'pakode', 'chai', 'maggi', 'soup'],
      hot: ['lassi', 'cold', 'salad', 'light'],
      cold: ['soup', 'chai', 'coffee', 'spicy'],
      clear: [],
    };
    return (groups[weather] ?? []).some(keyword => text.includes(keyword));
  }

  private suggestionReason(slot: string, weather: string, text: string): string {
    if (weather === 'rain' && this.weatherMatch(text, 'rain')) return 'Baarish hai isliye garam aur comforting.';
    if (weather === 'hot' && this.weatherMatch(text, 'hot')) return 'Garmi mein light aur thanda.';
    if (weather === 'cold' && this.weatherMatch(text, 'cold')) return 'Thand mein garam aur spicy.';
    if (slot === 'breakfast') return 'Subah ke liye light breakfast pick.';
    if (slot === 'lunch') return 'Lunch ke liye satisfying meal.';
    if (slot === 'snacks') return 'Chai-time snack pick.';
    if (slot === 'dinner') return 'Dinner ke liye hearty favourite.';
    return 'Late-night open restaurant pick.';
  }

  private cityLabel(city: string): string {
    return city.charAt(0).toUpperCase() + city.slice(1);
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
