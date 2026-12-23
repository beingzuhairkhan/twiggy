import { Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { AppConfig } from '../config/configuration';
import { CartItem } from '../cart/schemas/cart.schema';
import { getEnvNumber } from '../config/env.helper';

export const TAX_RATE_PERCENT = 5; // GST on food, configurable per env override

@Injectable()
export class PricingService {
  private readonly logger = new Logger(PricingService.name);
  private readonly taxPercent: number;

  constructor(private readonly config: ConfigService<AppConfig, true>) {
    this.taxPercent = getEnvNumber(this.config, 'TAX_RATE_PERCENT', TAX_RATE_PERCENT);
  }

  recalculate(
    items: CartItem[],
    deliveryFee: number,
  ): { subtotal: number; deliveryFee: number; tax: number; total: number } {
    const subtotal = items.reduce((sum, item) => sum + item.itemTotal, 0);
    const tax = Math.floor((subtotal * this.taxPercent) / 100);
    const total = subtotal + deliveryFee + tax;
    return { subtotal, deliveryFee, tax, total };
  }
}
