import { Logger } from '@nestjs/common';
import { getRequestId } from '../../common/utils/request-context';

type GenieLogLevel = 'info' | 'warn' | 'error';

export class GenieLogger {
  private static readonly logger = new Logger('Genie');

  static log(level: GenieLogLevel, event: string, data: Record<string, unknown>): void {
    const configured = (process.env.LOG_LEVEL ?? 'info').toLowerCase();
    const priority = { debug: 10, info: 20, warn: 30, error: 40 };
    const selected = priority[configured as keyof typeof priority] ?? priority.info;
    const current = level === 'info' ? priority.info : level === 'warn' ? priority.warn : priority.error;
    if (current < selected) return;
    const payload = JSON.stringify({
      event,
      requestId: getRequestId(),
      ...data,
    });
    if (level === 'error') this.logger.error(payload);
    else if (level === 'warn') this.logger.warn(payload);
    else this.logger.log(payload);
  }

  static safeToolArgs(args: Record<string, unknown>): Record<string, unknown> {
    const safe: Record<string, unknown> = {};
    if (typeof args.dishId === 'string') safe.dishId = args.dishId;
    if (typeof args.restaurantId === 'string') safe.restaurantId = args.restaurantId;
    if (typeof args.quantity === 'number') safe.quantity = args.quantity;
    return safe;
  }

  static argTypes(args: Record<string, unknown>): Record<string, string> {
    return Object.fromEntries(Object.entries(args).map(([key, value]) => [key, value === null ? 'null' : Array.isArray(value) ? 'array' : typeof value]));
  }
}
