import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { getEnvNumber } from '../config/env.helper';

export interface EtaInput {
  restaurantLocation?: { coordinates: [number, number] } | null;
  deliveryLocation?: { coordinates: [number, number] } | null;
  deliveryRadiusMeters: number;
  preparationTimeMinutes: number;
}

export interface EtaResult {
  totalMinutes: number;
  isEstimate: true;
  components: {
    preparationMinutes: number;
    travelMinutes: number;
    trafficBufferMinutes: number;
  };
  withinDeliveryRadius: boolean;
  distanceKm?: number;
}

const AVERAGE_SPEED_KMH = 18; // urban two-wheeler average
const DEFAULT_TRAFFIC_BUFFER_MIN = 0;

/**
 * Haversine distance in km between two [lng, lat] points.
 */
export function haversineKm(a: [number, number], b: [number, number]): number {
  const R = 6371;
  const dLat = ((b[1] - a[1]) * Math.PI) / 180;
  const dLon = ((b[0] - a[0]) * Math.PI) / 180;
  const lat1 = (a[1] * Math.PI) / 180;
  const lat2 = (b[1] * Math.PI) / 180;
  const h =
    Math.sin(dLat / 2) ** 2 + Math.cos(lat1) * Math.cos(lat2) * Math.sin(dLon / 2) ** 2;
  return 2 * R * Math.asin(Math.sqrt(h));
}

@Injectable()
export class EtaEstimatorService {
  private readonly logger = new Logger(EtaEstimatorService.name);
  private trafficBufferMin: number;

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    this.trafficBufferMin = Math.max(
      0,
      getEnvNumber(this.config, 'TRAFFIC_BUFFER_MINUTES', DEFAULT_TRAFFIC_BUFFER_MIN),
    );
  }

  /**
   * Deterministic fallback ETA. If external routing provider credentials are
   * configured (ROUTING_PROVIDER_URL), a future adapter can replace travel
   * time computation; this implementation always uses the documented
   * distance-based fallback and never claims live traffic accuracy.
   */
  async estimate(input: EtaInput): Promise<EtaResult> {
    const { restaurantLocation, deliveryLocation, deliveryRadiusMeters, preparationTimeMinutes } = input;

    if (!restaurantLocation || !deliveryLocation) {
      // Coordinates unavailable: use a conservative flat travel estimate.
      const fallbackTravel = 15;
      return {
        totalMinutes: preparationTimeMinutes + fallbackTravel + this.trafficBufferMin,
        isEstimate: true,
        components: {
          preparationMinutes: preparationTimeMinutes,
          travelMinutes: fallbackTravel,
          trafficBufferMinutes: this.trafficBufferMin,
        },
        withinDeliveryRadius: true,
      };
    }

    const distanceKm = haversineKm(restaurantLocation.coordinates, deliveryLocation.coordinates);
    const withinRadius = distanceKm * 1000 <= deliveryRadiusMeters;
    const travelMinutes = Math.ceil((distanceKm / AVERAGE_SPEED_KMH) * 60);

    return {
      totalMinutes: preparationTimeMinutes + travelMinutes + this.trafficBufferMin,
      isEstimate: true,
      components: {
        preparationMinutes: preparationTimeMinutes,
        travelMinutes,
        trafficBufferMinutes: this.trafficBufferMin,
      },
      withinDeliveryRadius: withinRadius,
      distanceKm: Math.round(distanceKm * 100) / 100,
    };
  }
}
