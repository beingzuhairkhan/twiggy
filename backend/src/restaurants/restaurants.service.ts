import { HttpStatus, Injectable, NotFoundException } from '@nestjs/common';
import { RestaurantsRepository, RestaurantSearchFilters } from './restaurants.repository';
import { EtaEstimatorService, EtaResult } from './eta-estimator.service';
import { RestaurantDocument } from './schemas/restaurant.schema';
import { AppException } from '../common/exceptions/app-exception';
import { ERROR_CODES } from '../common/constants/error-codes';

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
  constructor(
    private readonly repository: RestaurantsRepository,
    private readonly etaEstimator: EtaEstimatorService,
  ) {}

  async search(filters: RestaurantSearchFilters, profile?: { dietaryPreference?: string; allergens?: string[] }) {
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
  }

  async getById(
    id: string,
    deliveryLocation?: { type: 'Point'; coordinates: [number, number] },
  ): Promise<RestaurantView> {
    const restaurant = await this.repository.findById(id);
    if (!restaurant) {
      throw new NotFoundException({ code: 'RESTAURANT_NOT_FOUND', message: 'Restaurant not found.' });
    }
    return this.toView(restaurant, deliveryLocation);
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
}
