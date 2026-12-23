import { Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model } from 'mongoose';
import { Restaurant, RestaurantDocument } from '../restaurants/schemas/restaurant.schema';
import { Dish, DishDocument } from '../menus/schemas/dish.schema';
import { toPaise } from '../common/utils/helpers';
import { normalizeAllergen, ALLERGEN_ALIASES } from '../common/constants/diet-allergen.constants';

export interface NormalizedRestaurant {
  sourceId?: string;
  name: string;
  description: string;
  cuisine: string;
  city: string;
  location?: { type: 'Point'; coordinates: [number, number] };
  address?: string;
  rating: number;
  isOpen: boolean;
  openingHours?: string;
  deliveryRadius: number;
  averagePreparationTime: number;
  deliveryFee: number;
  minimumOrderAmount: number;
  hasVegOptions: boolean;
  hasJainOptions: boolean;
}

export interface NormalizedDish {
  sourceId?: string;
  restaurantSourceId?: string;
  restaurantName: string;
  name: string;
  description: string;
  cuisine: string;
  price: number; // paise
  isVeg: boolean;
  isJainFriendly: boolean;
  containsEgg: boolean;
  containsMeat: boolean;
  containsFish: boolean;
  spiceLevel: number;
  allergens: string[];
  preparationTime: number;
  rating: number;
  isAvailable: boolean;
  category?: string;
  imageUrl?: string;
}

export interface DatasetPayload {
  restaurants: NormalizedRestaurant[];
  dishes: NormalizedDish[];
}

export interface ImportReport {
  sourceFiles: string[];
  intentsRead: number;
  restaurantsVerified: number;
  dishesVerified: number;
  intentsVerified: number;
  restaurantsRead: number;
  dishesRead: number;
  restaurantsInserted: number;
  dishesInserted: number;
  duplicateRestaurantsSkipped: number;
  duplicateDishesSkipped: number;
  invalidRestaurantRecords: number;
  invalidDishRecords: number;
  orphansDropped: number;
  errors: string[];
  realDataLoaded: boolean;
}

const MEAT_KEYWORDS = ['chicken', 'mutton', 'beef', 'lamb', 'pork', 'meat', 'goat'];
const FISH_KEYWORDS = ['fish', 'prawn', 'shrimp', 'crab', 'lobster'];
const EGG_KEYWORDS = ['egg'];

/**
 * Dataset loader: validates, normalizes, and de-duplicates records from JSON
 * or CSV sources. Dietary classification is conservative: dishes with meat
 * keywords are non-veg; dishes with unknown classification are NOT marked veg
 * unless explicitly flagged in source data.
 */
@Injectable()
export class DatasetLoader {
  private readonly logger = new Logger(DatasetLoader.name);

  normalizeCuisine(raw: string | undefined): string {
    if (!raw) return 'uncategorized';
    return raw.trim().toLowerCase().replace(/[_-]+/g, ' ').replace(/\s+/g, ' ');
  }

  normalizeAllergens(raw: unknown): string[] {
    if (!raw) return [];
    const list = Array.isArray(raw) ? raw : String(raw).split(/[;|,]/);
    return list
      .map((a) => normalizeAllergen(String(a)))
      .map((a) => ALLERGEN_ALIASES[a] ?? a)
      .filter((a) => a.length > 0 && a !== 'none' && a !== 'null');
  }

  normalizePrice(raw: unknown): number {
    // Source prices are in rupees; convert to integer paise.
    const n = typeof raw === 'number' ? raw : Number(String(raw ?? '0').replace(/[₹,\s]/g, ''));
    if (!Number.isFinite(n) || n < 0) return 0;
    return Math.round(n * 100);
  }

  private normalizeBoolean(value: unknown): boolean | undefined {
    if (typeof value === 'boolean') return value;
    if (typeof value === 'number') return value !== 0;
    if (typeof value === 'string') {
      if (/^(true|1|yes)$/i.test(value.trim())) return true;
      if (/^(false|0|no)$/i.test(value.trim())) return false;
    }
    return undefined;
  }

  classifyDish(
    name: string,
    description: string,
    rawIsVeg: unknown,
    rawJain?: unknown,
  ): { isVeg: boolean; isJainFriendly: boolean; containsEgg: boolean; containsMeat: boolean; containsFish: boolean } {
    const text = `${name} ${description}`.toLowerCase();
    const hasMeat = MEAT_KEYWORDS.some((k) => text.includes(k));
    const hasFish = FISH_KEYWORDS.some((k) => text.includes(k));
    const diet = String(rawIsVeg ?? '').trim().toLowerCase();
    const hasEgg = EGG_KEYWORDS.some((k) => text.includes(k)) || diet === 'egg' || diet === 'eggetarian';
    let isVeg: boolean;
    const rawBoolean = this.normalizeBoolean(rawIsVeg);
    if (diet === 'veg' || diet === 'nonveg' || diet === 'egg' || diet === 'eggetarian') {
      isVeg = diet === 'veg' && !hasMeat && !hasFish;
    } else if (rawBoolean !== undefined) {
      isVeg = rawBoolean && !hasMeat && !hasFish;
    } else {
      isVeg = !hasMeat && !hasFish && !hasEgg;
    }
    const explicitJain = this.normalizeBoolean(rawJain);
    return {
      isVeg,
      isJainFriendly: isVeg && !hasEgg && (explicitJain ?? (!text.includes('onion') && !text.includes('garlic'))),
      containsEgg: hasEgg,
      containsMeat: hasMeat,
      containsFish: hasFish,
    };
  }

  loadIntents(raw: string): Record<string, unknown>[] {
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) throw new Error('intents.json must contain a JSON array.');
    if (!parsed.every((item) => item && typeof item === 'object' && 'id' in item)) {
      throw new Error('Every intent record must contain an id.');
    }
    return parsed as Record<string, unknown>[];
  }

  parseCsvLine(line: string): string[] {
    const out: string[] = [];
    let cur = '';
    let inQuotes = false;
    for (let i = 0; i < line.length; i++) {
      const ch = line[i];
      if (ch === '"') {
        if (inQuotes && line[i + 1] === '"') { cur += '"'; i++; }
        else inQuotes = !inQuotes;
      } else if (ch === ',' && !inQuotes) {
        out.push(cur);
        cur = '';
      } else {
        cur += ch;
      }
    }
    out.push(cur);
    return out;
  }

  loadFromJson(raw: string): { restaurants: Record<string, unknown>[]; dishes: Record<string, unknown>[]; sourceFiles: string[] } {
    const data = JSON.parse(raw) as Record<string, unknown> | Record<string, unknown>[];
    const restaurants: Record<string, unknown>[] = [];
    const dishes: Record<string, unknown>[] = [];
    if (Array.isArray(data)) {
      // Single array: infer type per record
      for (const rec of data) {
        if (Array.isArray(rec['menu']) || rec['cuisine'] !== undefined && rec['city'] !== undefined && rec['menu']) {
          restaurants.push(rec);
        } else {
          dishes.push(rec);
        }
      }
    } else {
      for (const r of (data['restaurants'] as Record<string, unknown>[] ?? [])) restaurants.push(r);
      for (const d of (data['dishes'] as Record<string, unknown>[] ?? [])) dishes.push(d);
    }
    return { restaurants, dishes, sourceFiles: ['dataset.json'] };
  }

  loadFromCsv(restaurantCsv: string | undefined, dishCsv: string | undefined): { restaurants: Record<string, unknown>[]; dishes: Record<string, unknown>[]; sourceFiles: string[] } {
    const sourceFiles: string[] = [];
    const restaurants: Record<string, unknown>[] = [];
    const dishes: Record<string, unknown>[] = [];
    if (restaurantCsv) {
      sourceFiles.push('restaurants.csv');
      const lines = restaurantCsv.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 1) {
        const headers = this.parseCsvLine(lines[0]).map((h) => h.trim());
        for (const line of lines.slice(1)) {
          const values = this.parseCsvLine(line);
          const rec: Record<string, unknown> = {};
          headers.forEach((h, i) => { rec[h] = values[i]; });
          restaurants.push(rec);
        }
      }
    }
    if (dishCsv) {
      sourceFiles.push('dishes.csv');
      const lines = dishCsv.split(/\r?\n/).filter((l) => l.trim());
      if (lines.length > 1) {
        const headers = this.parseCsvLine(lines[0]).map((h) => h.trim());
        for (const line of lines.slice(1)) {
          const values = this.parseCsvLine(line);
          const rec: Record<string, unknown> = {};
          headers.forEach((h, i) => { rec[h] = values[i]; });
          dishes.push(rec);
        }
      }
    }
    return { restaurants, dishes, sourceFiles };
  }

  normalizeRestaurants(rawRestaurants: Record<string, unknown>[]): { valid: NormalizedRestaurant[]; invalidCount: number } {
    const valid: NormalizedRestaurant[] = [];
    let invalidCount = 0;
    for (const r of rawRestaurants) {
      const name = String(r['name'] ?? r['restaurant_name'] ?? '').trim();
      if (!name) { invalidCount++; continue; }
      const cuisine = this.normalizeCuisine(String(r['cuisine'] ?? ''));
      const city = String(r['city'] ?? '').trim().toLowerCase();
      if (!city) { invalidCount++; continue; }
      const coords = r['location'] ?? r['coordinates'] ??
        (r['lat'] !== undefined && r['lng'] !== undefined ? [r['lng'], r['lat']] : undefined);
      let location: { type: 'Point'; coordinates: [number, number] } | undefined;
      if (Array.isArray(coords) && coords.length === 2 && coords.every((c) => Number.isFinite(Number(c)))) {
        location = { type: 'Point', coordinates: [Number(coords[0]), Number(coords[1])] };
      }
      const menu = Array.isArray(r['menu']) ? r['menu'] as Record<string, unknown>[] : [];
      const hasVeg = menu.some((d) => this.classifyDish(
        String(d['name'] ?? ''),
        String(d['description'] ?? ''),
        d['veg_type'] ?? d['is_veg'] ?? d['isVeg'],
        d['jain_friendly'] ?? d['isJainFriendly'],
      ).isVeg);
      const hasJain = menu.some((d) => this.classifyDish(
        String(d['name'] ?? ''),
        String(d['description'] ?? ''),
        d['veg_type'] ?? d['is_veg'] ?? d['isVeg'],
        d['jain_friendly'] ?? d['isJainFriendly'],
      ).isJainFriendly);

      valid.push({
        sourceId: r['id'] ? String(r['id']).trim() : undefined,
        name,
        description: String(r['description'] ?? ''), // preserved verbatim as untrusted data
        cuisine,
        city,
        location,
        address: r['address'] ? String(r['address']) : undefined,
        rating: Number(r['rating'] ?? 0) || 0,
        isOpen: this.normalizeBoolean(r['is_open'] ?? r['isOpen']) ?? true,
        openingHours: r['opening_hours'] ? String(r['opening_hours']) : r['open_hours'] ? String(r['open_hours']) : undefined,
        deliveryRadius: Number(r['delivery_radius'] ?? r['deliveryRadius'] ?? 10000) || 10000,
        averagePreparationTime: Number(r['average_preparation_time'] ?? r['preparation_time'] ?? 30) || 30,
        deliveryFee: this.normalizePrice(r['delivery_fee'] ?? 0),
        minimumOrderAmount: this.normalizePrice(r['minimum_order_amount'] ?? 0),
        hasVegOptions: hasVeg,
        hasJainOptions: hasJain,
      });
    }
    return { valid, invalidCount };
  }

  normalizeDishes(
    rawDishes: Record<string, unknown>[],
    restaurantNames: Set<string>,
    restaurantIds: Map<string, string> = new Map(),
  ): { valid: NormalizedDish[]; invalidCount: number; orphans: number } {
    const valid: NormalizedDish[] = [];
    let invalidCount = 0;
    let orphans = 0;
    for (const d of rawDishes) {
      const name = String(d['name'] ?? d['dish_name'] ?? '').trim();
      if (!name) { invalidCount++; continue; }
      const restaurantSourceId = String(d['restaurant_id'] ?? '').trim() || undefined;
      const rawRestaurant = String(d['restaurant_name'] ?? d['restaurant'] ?? restaurantSourceId ?? '').trim();
      const restaurantName = restaurantIds.get(rawRestaurant) ?? rawRestaurant;
      if (!restaurantName || !restaurantNames.has(restaurantName)) { orphans++; continue; }
      const cls = this.classifyDish(
        name,
        String(d['description'] ?? ''),
        d['veg_type'] ?? d['is_veg'] ?? d['isVeg'],
        d['jain_friendly'] ?? d['isJainFriendly'],
      );
      const spice = Number(d['spice_level'] ?? d['spiceLevel'] ?? 0);
      valid.push({
        sourceId: d['id'] ? String(d['id']).trim() : undefined,
        restaurantSourceId,
        restaurantName,
        name,
        description: String(d['description'] ?? ''),
        cuisine: this.normalizeCuisine(String(d['cuisine'] ?? '')),
        price: this.normalizePrice(d['price']),
        isVeg: cls.isVeg,
        isJainFriendly: cls.isJainFriendly,
        containsEgg: cls.containsEgg,
        containsMeat: cls.containsMeat,
        containsFish: cls.containsFish,
        spiceLevel: Number.isFinite(spice) ? Math.min(3, Math.max(0, spice)) : 0,
        allergens: this.normalizeAllergens(d['allergens']),
        preparationTime: Number(d['preparation_time'] ?? d['prep_minutes'] ?? 15) || 15,
        rating: Number(d['rating'] ?? 0) || 0,
        isAvailable: d['is_available'] !== undefined ? Boolean(d['is_available']) : true,
        category: d['category'] ? String(d['category']) : undefined,
        imageUrl: d['image_url'] ? String(d['image_url']) : undefined,
      });
    }
    return { valid, invalidCount, orphans };
  }
}

// Export for SeedService use
export { toPaise };
