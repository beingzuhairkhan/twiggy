import { Inject, Injectable, Logger } from '@nestjs/common';
import { InjectModel } from '@nestjs/mongoose';
import { Model, Types } from 'mongoose';
import { existsSync, readFileSync, readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { Restaurant, RestaurantDocument } from '../restaurants/schemas/restaurant.schema';
import { Dish, DishDocument } from '../menus/schemas/dish.schema';
import { DatasetIntent, DatasetIntentDocument } from './schemas/dataset-intent.schema';
import { DatasetLoader, ImportReport, NormalizedRestaurant, NormalizedDish } from './dataset-loader';
import { ConfigService } from '@nestjs/config';
import { getEnv } from '../config/env.helper';
import { RedisService } from '../redis/redis.service';

type DatasetFileKind = 'restaurants-json' | 'dishes-json' | 'intents-json' | 'restaurants-csv' | 'dishes-csv';
interface DatasetFile {
  path: string;
  kind: DatasetFileKind;
}
interface DatasetRecords {
  files: DatasetFile[];
  restaurants: Record<string, unknown>[];
  dishes: Record<string, unknown>[];
  intents: Record<string, unknown>[];
  zipFound: boolean;
}

const REQUIRED_COUNTS = { restaurants: 120, dishes: 3000, intents: 40 };

@Injectable()
export class SeedService {
  private readonly logger = new Logger(SeedService.name);

  constructor(
    @InjectModel(Restaurant.name) private readonly restaurantModel: Model<RestaurantDocument>,
    @InjectModel(Dish.name) private readonly dishModel: Model<DishDocument>,
    @InjectModel(DatasetIntent.name) private readonly intentModel: Model<DatasetIntentDocument>,
    @Inject(DatasetLoader) private readonly loader: DatasetLoader,
    private readonly config: ConfigService,
    private readonly redis: RedisService,
  ) {}

  locateDatasetFiles(): { files: DatasetFile[]; zipFound: boolean } {
    const dirs = [
      getEnv(this.config, 'TWIGGY_DATASET_DIR'),
      resolve(process.cwd(), '..', 'twiggy_genie_v1'),
      resolve(process.cwd(), 'data'),
    ].filter((dir): dir is string => Boolean(dir));
    const found = new Map<DatasetFileKind, DatasetFile>();
    let zipFound = false;
    for (const dir of dirs) {
      if (!existsSync(dir)) continue;
      for (const name of readdirSync(dir)) {
        const path = resolve(dir, name);
        if (name.toLowerCase().endsWith('.zip')) {
          zipFound = true;
          continue;
        }
        const lower = name.toLowerCase();
        let kind: DatasetFileKind | undefined;
        if (lower === 'restaurants.json') kind = 'restaurants-json';
        else if (lower === 'dishes.json') kind = 'dishes-json';
        else if (lower === 'intents.json') kind = 'intents-json';
        else if (lower === 'restaurants.csv') kind = 'restaurants-csv';
        else if (lower === 'dishes.csv') kind = 'dishes-csv';
        if (!kind || found.has(kind)) continue;
        found.set(kind, { path, kind });
      }
    }
    const files = [...found.values()];
    const preferred = new Set<DatasetFileKind>();
    for (const [json, csv] of [
      ['restaurants-json', 'restaurants-csv'],
      ['dishes-json', 'dishes-csv'],
    ] as const) {
      preferred.add(found.has(json) ? json : csv);
    }
    preferred.add('intents-json');
    return { files: files.filter((file) => preferred.has(file.kind)), zipFound };
  }

  private async readDataset(): Promise<DatasetRecords> {
    const { files, zipFound } = this.locateDatasetFiles();
    const records: DatasetRecords = { files, restaurants: [], dishes: [], intents: [], zipFound };
    for (const file of files) {
      const content = readFileSync(file.path, 'utf8');
      if (file.kind === 'intents-json') {
        records.intents = this.loader.loadIntents(content);
      } else if (file.kind === 'restaurants-csv' || file.kind === 'dishes-csv') {
        const csv = this.loader.loadFromCsv(
          file.kind === 'restaurants-csv' ? content : undefined,
          file.kind === 'dishes-csv' ? content : undefined,
        );
        records.restaurants.push(...csv.restaurants);
        records.dishes.push(...csv.dishes);
      } else {
        const parsed = JSON.parse(content) as unknown;
        const items = Array.isArray(parsed)
          ? parsed as Record<string, unknown>[]
          : parsed && typeof parsed === 'object'
            ? (parsed as Record<string, unknown>)[file.kind === 'restaurants-json' ? 'restaurants' : 'dishes'] as Record<string, unknown>[] ?? []
            : [];
        if (file.kind === 'restaurants-json') records.restaurants.push(...items);
        else records.dishes.push(...items);
      }
    }
    return records;
  }

  private normalize(records: DatasetRecords): {
    restaurants: NormalizedRestaurant[];
    dishes: NormalizedDish[];
    intents: Record<string, unknown>[];
    errors: string[];
    invalidRestaurants: number;
    invalidDishes: number;
    orphans: number;
  } {
    const restaurantResult = this.loader.normalizeRestaurants(records.restaurants);
    const restaurantIds = new Map(
      restaurantResult.valid
        .filter((restaurant) => restaurant.sourceId)
        .map((restaurant) => [restaurant.sourceId!, restaurant.name]),
    );
    const restaurantNames = new Set(restaurantResult.valid.map((restaurant) => restaurant.name));
    const dishResult = this.loader.normalizeDishes(records.dishes, restaurantNames, restaurantIds);
    const errors: string[] = [];
    if (restaurantResult.valid.length !== REQUIRED_COUNTS.restaurants) {
      errors.push(`Expected ${REQUIRED_COUNTS.restaurants} valid restaurants; found ${restaurantResult.valid.length}.`);
    }
    if (dishResult.valid.length !== REQUIRED_COUNTS.dishes) {
      errors.push(`Expected ${REQUIRED_COUNTS.dishes} valid dishes; found ${dishResult.valid.length}.`);
    }
    if (records.intents.length !== REQUIRED_COUNTS.intents) {
      errors.push(`Expected ${REQUIRED_COUNTS.intents} intents; found ${records.intents.length}.`);
    }
    if (restaurantResult.invalidCount || dishResult.invalidCount || dishResult.orphans) {
      errors.push(`Invalid records: restaurants=${restaurantResult.invalidCount}, dishes=${dishResult.invalidCount}, orphans=${dishResult.orphans}.`);
    }
    if (restaurantResult.valid.some((record) => !record.sourceId) || dishResult.valid.some((record) => !record.sourceId)) {
      errors.push('Every restaurant and dish must have a stable dataset id.');
    }
    const intentIds = records.intents.map((record) => String(record.id));
    if (new Set(intentIds).size !== intentIds.length) errors.push('Intent ids must be unique.');
    return {
      restaurants: restaurantResult.valid,
      dishes: dishResult.valid,
      intents: records.intents,
      errors,
      invalidRestaurants: restaurantResult.invalidCount,
      invalidDishes: dishResult.invalidCount,
      orphans: dishResult.orphans,
    };
  }

  async validateDataset(): Promise<ImportReport> {
    const records = await this.readDataset();
    const normalized = this.normalize(records);
    const report = this.newReport(records);
    report.restaurantsRead = normalized.restaurants.length;
    report.dishesRead = normalized.dishes.length;
    report.intentsRead = normalized.intents.length;
    report.invalidRestaurantRecords = normalized.invalidRestaurants;
    report.invalidDishRecords = normalized.invalidDishes;
    report.orphansDropped = normalized.orphans;
    report.errors.push(...normalized.errors);
    await this.verifyDatabaseCounts(normalized, report);
    return report;
  }

  async seedFromFiles(opts: { reset?: boolean } = {}): Promise<ImportReport> {
    const records = await this.readDataset();
    const normalized = this.normalize(records);
    const report = this.newReport(records);
    report.restaurantsRead = normalized.restaurants.length;
    report.dishesRead = normalized.dishes.length;
    report.intentsRead = normalized.intents.length;
    report.invalidRestaurantRecords = normalized.invalidRestaurants;
    report.invalidDishRecords = normalized.invalidDishes;
    report.orphansDropped = normalized.orphans;
    report.errors.push(...normalized.errors);
    if (normalized.errors.length > 0) return report;

    if (opts.reset) {
      const restaurantIds = normalized.restaurants.map((item) => item.sourceId!);
      const dishIds = normalized.dishes.map((item) => item.sourceId!);
      const intentIds = normalized.intents.map((item) => String(item.id));
      await this.afterCatalogWrite(Promise.all([
        this.restaurantModel.deleteMany({ sourceId: { $in: restaurantIds } }),
        this.dishModel.deleteMany({ sourceId: { $in: dishIds } }),
        this.intentModel.deleteMany({ intentId: { $in: intentIds } }),
      ]));
    }

    const restaurantDishFlags = new Map<string, { hasVegOptions: boolean; hasJainOptions: boolean }>();
    for (const dish of normalized.dishes) {
      const key = dish.restaurantSourceId ?? dish.restaurantName;
      const flags = restaurantDishFlags.get(key) ?? { hasVegOptions: false, hasJainOptions: false };
      flags.hasVegOptions ||= dish.isVeg;
      flags.hasJainOptions ||= dish.isJainFriendly;
      restaurantDishFlags.set(key, flags);
    }
    const restaurantOps = normalized.restaurants.map((restaurant) => ({
      updateOne: {
        filter: restaurant.sourceId
          ? { sourceId: restaurant.sourceId }
          : { name: restaurant.name, city: restaurant.city },
        update: {
          $set: {
            ...restaurant,
            ...(restaurantDishFlags.get(restaurant.sourceId ?? restaurant.name) ?? {}),
          },
        },
        upsert: true,
      },
    }));
    const restaurantWrite = await this.afterCatalogWrite(
      this.restaurantModel.bulkWrite(restaurantOps, { ordered: false }),
    );
    report.restaurantsInserted = restaurantWrite.upsertedCount;

    const restaurantDocs = await this.restaurantModel.find({
      sourceId: { $in: normalized.restaurants.map((restaurant) => restaurant.sourceId) },
    });
    const bySourceId = new Map(restaurantDocs.map((restaurant) => [restaurant.sourceId!, String(restaurant._id)]));
    const byName = new Map(restaurantDocs.map((restaurant) => [restaurant.name, String(restaurant._id)]));
    const dishOps = normalized.dishes.map((dish) => {
      const restaurantId = (dish.restaurantSourceId && bySourceId.get(dish.restaurantSourceId))
        ?? byName.get(dish.restaurantName);
      if (!restaurantId) throw new Error(`Dataset restaurant ${dish.restaurantName} was not persisted.`);
      const { restaurantName, restaurantSourceId, ...dishFields } = dish;
      return {
        updateOne: {
          filter: dish.sourceId
            ? { sourceId: dish.sourceId }
            : { restaurantId: new Types.ObjectId(restaurantId), name: dish.name },
          update: { $set: { ...dishFields, restaurantId: new Types.ObjectId(restaurantId) } },
          upsert: true,
        },
      };
    });
    const dishWrite = await this.afterCatalogWrite(this.dishModel.bulkWrite(dishOps, { ordered: false }));
    report.dishesInserted = dishWrite.upsertedCount;

    const intentOps = normalized.intents.map((intent) => ({
      updateOne: {
        filter: { intentId: String(intent.id) },
        update: { $set: { intentId: String(intent.id), payload: intent } },
        upsert: true,
      },
    }));
    await this.intentModel.bulkWrite(intentOps, { ordered: false });
    await this.verifyDatabaseCounts(normalized, report);
    if (!report.realDataLoaded) {
      this.logger.error(`Dataset seeding finished but verification failed: ${report.errors.join('; ')}`);
    } else {
      this.logger.log(`Verified dataset seed: ${report.restaurantsVerified} restaurants, ${report.dishesVerified} dishes, ${report.intentsVerified} intents.`);
    }
    return report;
  }

  private newReport(records: DatasetRecords): ImportReport {
    return {
      sourceFiles: records.files.map((file) => file.path),
      intentsRead: 0,
      restaurantsVerified: 0,
      dishesVerified: 0,
      intentsVerified: 0,
      restaurantsRead: 0,
      dishesRead: 0,
      restaurantsInserted: 0,
      dishesInserted: 0,
      duplicateRestaurantsSkipped: 0,
      duplicateDishesSkipped: 0,
      invalidRestaurantRecords: 0,
      invalidDishRecords: 0,
      orphansDropped: 0,
      errors: records.files.length ? [] : ['Dataset files not found; import is PENDING.'],
      realDataLoaded: false,
    };
  }

  private async invalidateCatalogCache(): Promise<void> {
    try {
      await this.redis.invalidateCatalogCache();
    } catch (error) {
      this.logger.warn(`Catalog cache invalidation failed: ${error instanceof Error ? error.message : error}`);
    }
  }

  private async afterCatalogWrite<T>(write: PromiseLike<T>): Promise<T> {
    try {
      return await write;
    } finally {
      await this.invalidateCatalogCache();
    }
  }

  private async verifyDatabaseCounts(
    normalized: { restaurants: NormalizedRestaurant[]; dishes: NormalizedDish[]; intents: Record<string, unknown>[] },
    report: ImportReport,
  ): Promise<void> {
    const restaurantIds = normalized.restaurants.map((item) => item.sourceId).filter((id): id is string => Boolean(id));
    const dishIds = normalized.dishes.map((item) => item.sourceId).filter((id): id is string => Boolean(id));
    const intentIds = normalized.intents.map((item) => String(item.id));
    [report.restaurantsVerified, report.dishesVerified, report.intentsVerified] = await Promise.all([
      this.restaurantModel.countDocuments({ sourceId: { $in: restaurantIds } }),
      this.dishModel.countDocuments({ sourceId: { $in: dishIds } }),
      this.intentModel.countDocuments({ intentId: { $in: intentIds } }),
    ]);
    report.realDataLoaded =
      report.errors.length === 0 &&
      report.restaurantsVerified === REQUIRED_COUNTS.restaurants &&
      report.dishesVerified === REQUIRED_COUNTS.dishes &&
      report.intentsVerified === REQUIRED_COUNTS.intents;
    if (!report.realDataLoaded && report.errors.length === 0) {
      report.errors.push(
        `Database verification pending/mismatch: restaurants=${report.restaurantsVerified}, dishes=${report.dishesVerified}, intents=${report.intentsVerified}.`,
      );
    }
  }
}
